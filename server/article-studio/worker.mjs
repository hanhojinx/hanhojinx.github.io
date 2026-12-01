import { pretendardStylesheet } from "../../site.config.mjs";
import {
  credentialRequest, loginPath, logout, logoutPath, privateHeaders, redirect, setupPath, signedIn,
  studioPath,
} from "./auth.mjs";
import { idPattern, publicationApi, publishApi, publishDraft, readPublications } from "./publications.mjs";

const draftApi = "/api/article-studio/drafts/";
const draftFields = "d.document, d.revision, d.saved_at, p.revision AS published_revision";
const draftTable = " FROM article_drafts d LEFT JOIN article_publications p ON p.id = d.id";
const fontSubset = /^\/fonts\/pretendard\/woff2-dynamic-subset\/PretendardVariable\.subset\.\d+\.woff2$/;

function json(data, status = 200) {
  return Response.json(data, { status, headers: privateHeaders });
}

function record(row) {
  return row ? {
    ...JSON.parse(row.document), revision: row.revision, savedAt: row.saved_at,
    publishedRevision: row.published_revision ?? undefined,
  } : null;
}

async function requestJson(request, url, maximumBytes) {
  if (request.headers.get("Origin") !== url.origin) return { error: json({ error: "편집 화면에서 다시 시도해 주세요." }, 403) };
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") return { error: json({ error: "잘못된 형식입니다." }, 415) };
  const reader = request.body?.getReader();
  if (!reader) return { error: json({ error: "보낼 내용이 없습니다." }, 400) };
  const decoder = new TextDecoder();
  let bytes = 0;
  let raw = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > maximumBytes) {
      await reader.cancel();
      return { error: json({ error: "온라인에 저장하기에는 글이 너무 깁니다." }, 413) };
    }
    raw += decoder.decode(value, { stream: true });
  }
  raw += decoder.decode();
  try { return { data: JSON.parse(raw) }; }
  catch { return { error: json({ error: "글 형식을 읽을 수 없습니다." }, 400) }; }
}

async function draftRequest(request, env, url) {
  if (request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT " + draftFields + draftTable + " ORDER BY d.saved_at DESC").all();
    return json({ drafts: results.map(record) });
  }
  if (request.method !== "PUT") return json({ error: "지원하지 않는 요청입니다." }, 405);
  const { data: draft, error } = await requestJson(request, url, 250_000);
  if (error) return error;
  if (!draft || typeof draft.id !== "string" || !idPattern.test(draft.id) || !Number.isSafeInteger(draft.revision) || draft.revision < 0
    || !["ko", "en"].includes(draft.language) || !["auto", "show", "hide"].includes(draft.toc)
    || typeof draft.title !== "string" || draft.title.length > 140
    || typeof draft.description !== "string" || draft.description.length > 320
    || typeof draft.tags !== "string" || draft.tags.length > 200
    || draft.body?.type !== "doc" || !Array.isArray(draft.body.content)) {
    return json({ error: "제목과 글 형식을 확인해 주세요." }, 400);
  }
  const doc = JSON.stringify({
    id: draft.id, title: draft.title, description: draft.description, tags: draft.tags,
    language: draft.language, toc: draft.toc, body: draft.body,
  });
  const savedAt = new Date().toISOString();
  const returning = ` RETURNING document, revision, saved_at,
    (SELECT revision FROM article_publications WHERE id = article_drafts.id) AS published_revision`;
  const result = draft.revision === 0
    ? await env.DB.prepare("INSERT INTO article_drafts(id, document, saved_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING" + returning)
      .bind(draft.id, doc, savedAt).first()
    : await env.DB.prepare("UPDATE article_drafts SET document = ?, saved_at = ?, revision = revision + 1 WHERE id = ? AND revision = ?" + returning)
      .bind(doc, savedAt, draft.id, draft.revision).first();
  if (result) return json({ draft: record(result) });
  const latest = await env.DB.prepare("SELECT " + draftFields + draftTable + " WHERE d.id = ?").bind(draft.id).first();
  return json({ draft: record(latest) }, 409);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === publicationApi) return readPublications(request, env, url);
    if ((request.method === "GET" || request.method === "HEAD")
      && (path === pretendardStylesheet || fontSubset.test(path))) {
      return env.ASSETS.fetch(request);
    }
    try {
      if (path === setupPath || path === loginPath) return await credentialRequest(request, env, url);
      if (path === logoutPath) return await logout(request, env, url);
      if (!await signedIn(request, env)) {
        if (path === "/" || path === studioPath || path === studioPath.slice(0, -1)) return redirect(loginPath);
        return json({ error: "작성자 로그인이 필요합니다." }, 401);
      }
    } catch {
      return json({ error: "로그인 서비스에 연결할 수 없습니다. 잠시 뒤 다시 시도해 주세요." }, 503);
    }

    if (path === draftApi || path === publishApi) {
      try {
        if (path === draftApi) return await draftRequest(request, env, url);
        if (request.method !== "POST") return json({ error: "지원하지 않는 요청입니다." }, 405);
        const { data, error } = await requestJson(request, url, 1024);
        return error ?? await publishDraft(env, data, json);
      }
      catch { return json({ error: "온라인 저장소에 연결할 수 없습니다." }, 503); }
    }
    if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "지원하지 않는 요청입니다." }, 405);
    if (path === "/" || path === studioPath.slice(0, -1)) return redirect(studioPath);
    if (path !== studioPath && !path.startsWith("/_astro/") && !path.startsWith("/fonts/iropke-batang/") && path !== "/favicon.svg") {
      return new Response("Not found", { status: 404, headers: privateHeaders });
    }
    const asset = await env.ASSETS.fetch(request);
    const headers = new Headers(asset.headers);
    for (const [key, value] of Object.entries(privateHeaders)) headers.set(key, value);
    return new Response(asset.body, { status: asset.status, headers });
  },
};
