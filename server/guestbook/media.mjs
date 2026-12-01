import { Buffer } from "node:buffer";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const chunkSize = 512 * 1024;

export function attachmentStatements(db, note, bytes) {
  const statements = [db.prepare("INSERT INTO note_media(note_id,media_type,size_bytes,created_at) VALUES(?,?,?,?)")
    .bind(note.id, note.attachment.type, bytes.byteLength, note.created_at)];
  for (let start = 0, index = 0; start < bytes.byteLength; start += chunkSize, index++) {
    const length = Math.min(chunkSize, bytes.byteLength - start);
    const encoded = Buffer.from(bytes.buffer, bytes.byteOffset + start, length).toString("base64");
    statements.push(db.prepare("INSERT INTO note_media_chunks(note_id,chunk_index,bytes_b64) VALUES(?,?,?)")
      .bind(note.id, index, encoded));
  }
  return statements;
}

function rangeFor(header, size) {
  if (header === null) return { start: 0, end: size };
  const range = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!range || (!range[1] && !range[2])) return;
  if (!range[1]) {
    const suffix = Number(range[2]);
    if (!Number.isSafeInteger(suffix) || suffix === 0) return;
    return { start: Math.max(0, size - suffix), end: size };
  }
  const start = Number(range[1]);
  const last = range[2] ? Number(range[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(last) || start >= size || start > last) return;
  return { start, end: Math.min(last + 1, size) };
}

export async function serveMedia(request, db, id) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
  if (!uuid.test(id)) return new Response(null, { status: 404 });
  const item = await db.prepare(`
    SELECT m.media_type, m.size_bytes FROM note_media m
    JOIN notes n ON n.id = m.note_id WHERE m.note_id = ? AND n.hidden = 0
  `).bind(id).first();
  if (!item) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const size = item.size_bytes;
  const rangeHeader = request.headers.get("Range");
  const range = rangeFor(rangeHeader, size);
  const headers = {
    "Content-Type": item.media_type,
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Accept-Ranges": "bytes",
  };
  if (!range) return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
  const { start, end } = range;
  const status = rangeHeader === null ? 200 : 206;
  if (status === 206) headers["Content-Range"] = `bytes ${start}-${end - 1}/${size}`;
  headers["Content-Length"] = String(end - start);
  if (request.method === "HEAD") return new Response(null, { status, headers });

  const first = Math.floor(start / chunkSize);
  const last = Math.floor((end - 1) / chunkSize);
  const { results } = await db.prepare(`
    SELECT c.chunk_index, c.bytes_b64 FROM note_media_chunks c
    JOIN notes n ON n.id = c.note_id
    WHERE c.note_id = ? AND c.chunk_index BETWEEN ? AND ? AND n.hidden = 0 ORDER BY c.chunk_index
  `).bind(id, first, last).all();
  if (results.length !== last - first + 1) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const body = new Uint8Array(end - start);
  let received = 0;
  for (const row of results) {
    const bytes = Buffer.from(row.bytes_b64, "base64");
    const offset = row.chunk_index * chunkSize;
    const part = bytes.subarray(Math.max(0, start - offset), Math.min(bytes.byteLength, end - offset));
    body.set(part, received);
    received += part.byteLength;
  }
  if (received !== body.byteLength) return new Response(null, { status: 503 });
  return new Response(body, { status, headers });
}
