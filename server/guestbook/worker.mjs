import { maxAttachmentSize, maxImageSize, mediaType } from "../../src/lib/guestbook-attachment.mjs";
import { attachmentStatements, serveMedia } from "./media.mjs";

async function readPayload(request) {
  const type = request.headers.get("Content-Type") ?? "";
  const multipart = /^multipart\/form-data\s*;/i.test(type);
  if (!multipart && !/^application\/json(?:\s*;|$)/i.test(type)) return { error: "unsupported_type", status: 415 };
  const maximum = multipart ? maxAttachmentSize + 16 * 1024 : 8000;
  if (Number(request.headers.get("Content-Length")) > maximum) return { error: "too_large", status: 413 };
  const reader = request.body?.getReader();
  if (!reader) return { error: "empty", status: 400 };
  const parts = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maximum) {
      await reader.cancel();
      return { error: "too_large", status: 413 };
    }
    parts.push(value);
  }
  try {
    const body = new Response(new Blob(parts), { headers: { "Content-Type": type } });
    if (!multipart) return { data: await body.json() };
    const form = await body.formData();
    const files = form.getAll("attachment");
    if (files.length !== 1 || !(files[0] instanceof File)) return { error: "unsupported_media", status: 415 };
    const file = files[0];
    const detected = mediaType(new Uint8Array(await file.slice(0, 4104).arrayBuffer()));
    if (!detected) return { error: "unsupported_media", status: 415 };
    if (file.size > (detected.startsWith("video/") ? maxAttachmentSize : maxImageSize)) {
      return { error: "too_large", status: 413 };
    }
    return { data: { message: form.get("message"), website: form.get("website") }, file, detected };
  } catch {
    return { error: "invalid_format", status: 400 };
  }
}

// Deploy separately from GitHub Pages. No credentials belong in the site bundle.
export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const allowed = env.SITE_ORIGIN;
    const headers = { "Content-Type": "application/json", "Cache-Control": "no-store", "Vary": "Origin" };
    if (origin === allowed) Object.assign(headers, {
      "Access-Control-Allow-Origin": allowed, "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers });
    const path = new URL(request.url).pathname;
    try {
      if (path.startsWith("/notes/media/")) return await serveMedia(request, env.DB, path.slice("/notes/media/".length));
      if (path !== "/notes") return json({ error: "Not found" }, 404);
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
      if (request.method === "GET") {
        const { results } = await env.DB.prepare(`
          SELECT n.id, trim(n.message) AS message, n.created_at, n.reply, m.media_type
          FROM notes n LEFT JOIN note_media m ON m.note_id = n.id
          WHERE n.hidden = 0 ORDER BY n.created_at DESC LIMIT 100
        `).all();
        return json({ notes: results.map(({ media_type, ...note }) => media_type
          ? { ...note, attachment: { type: media_type } } : note) });
      }
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
      if (origin !== allowed) return json({ error: "Origin not allowed" }, 403);
      if (!env.RATE_SALT) return json({ error: "Guestbook is not configured." }, 503);

      const { data, error, status, file, detected } = await readPayload(request);
      if (error) return json({ error }, status);
      if (typeof data?.message !== "string" || data.message.length > 1000 || data.website
        || (!file && !data.message.trim())) return json({ error: "invalid_message" }, 400);

      // Store a rotating salted hash for rate limiting, never expose it in the public feed.
      const now = Date.now();
      const keyBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(
        env.RATE_SALT + new Date(now).toISOString().slice(0, 10) + (request.headers.get("CF-Connecting-IP") || "unknown"),
      ));
      const key = Array.from(new Uint8Array(keyBytes), byte => byte.toString(16).padStart(2, "0")).join("");
      const limit = await env.DB.prepare(`
        INSERT INTO rate_limits(key,last_post) VALUES(?,?)
        ON CONFLICT(key) DO UPDATE SET last_post=excluded.last_post WHERE rate_limits.last_post < ? RETURNING key
      `).bind(key, now, now - 60000).first();
      if (!limit) return json({ error: "rate_limited" }, 429);
      await env.DB.prepare("DELETE FROM rate_limits WHERE last_post < ?").bind(now - 86400000).run();

      const note = { id: crypto.randomUUID(), message: data.message.trim(), created_at: new Date(now).toISOString(), reply: null };
      // Preserve the existing notes table's non-empty constraint for file-only messages.
      const insert = env.DB.prepare("INSERT INTO notes(id,message,created_at) VALUES(?,?,?)")
        .bind(note.id, note.message || " ", note.created_at);
      if (file) {
        note.attachment = { type: detected };
        const bytes = new Uint8Array(await file.arrayBuffer());
        await env.DB.batch([insert, ...attachmentStatements(env.DB, note, bytes)]);
      } else {
        await insert.run();
      }
      return json({ note }, 201);
    } catch (error) {
      if (String(error?.message).includes("guestbook_media_quota")) return json({ error: "media_quota" }, 507);
      return json({ error: "Unable to process this note. Please try again." }, 500);
    }
  },
};
