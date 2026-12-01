import { siteUrl } from "../../site.config.mjs";
import { privateHeaders } from "./auth.mjs";

export const publicationApi = "/api/article-studio/publications/";
export const publishApi = "/api/article-studio/publish/";
export const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const publicHeaders = {
  "Access-Control-Allow-Origin": siteUrl,
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Strict-Transport-Security": privateHeaders["Strict-Transport-Security"],
};

const summaryFields = `id, published_at, updated_at, reading_minutes,
  json_extract(document, '$.title') AS title, json_extract(document, '$.description') AS description,
  json_extract(document, '$.language') AS language, json_extract(document, '$.tags') AS tags`;

function summary(row) {
  return {
    id: row.id, title: row.title, description: row.description, language: row.language,
    tags: JSON.parse(row.tags), publishedAt: row.published_at, updatedAt: row.updated_at, readingMinutes: row.reading_minutes,
  };
}

export async function readPublications(request, env, url) {
  const respond = (data, status = 200) => request.method === "HEAD"
    ? new Response(null, { status, headers: publicHeaders })
    : Response.json(data, { status, headers: publicHeaders });
  if (request.method !== "GET" && request.method !== "HEAD") return respond({ error: "Method not allowed" }, 405);
  try {
    const id = url.searchParams.get("id");
    if (id !== null) {
      if (!idPattern.test(id)) return respond({ error: "Article not found" }, 404);
      const row = await env.DB.prepare("SELECT " + summaryFields + ", document FROM article_publications WHERE id = ?").bind(id).first();
      if (!row) return respond({ error: "Article not found" }, 404);
      const { toc, body } = JSON.parse(row.document);
      return respond({ article: { ...summary(row), toc, body } });
    }
    const { results } = await env.DB.prepare("SELECT " + summaryFields + " FROM article_publications ORDER BY published_at DESC, id").all();
    return respond({ articles: results.map(summary) });
  } catch {
    return respond({ error: "Articles are temporarily unavailable" }, 503);
  }
}

function inspectBody(body) {
  const text = [];
  const pending = [body];
  let hasMedia = false;
  while (pending.length) {
    const node = pending.pop();
    if (!node || typeof node !== "object") continue;
    if (typeof node.text === "string") text.push(node.text);
    if (node.type === "articleFigure" && typeof node.attrs?.src === "string" && node.attrs.src.trim()) hasMedia = true;
    if ((node.type === "blockMath" || node.type === "inlineMath") && typeof node.attrs?.latex === "string" && node.attrs.latex.trim()) hasMedia = true;
    if (Array.isArray(node.content)) for (const child of node.content) pending.push(child);
  }
  const prose = text.join(" ").trim();
  if (!prose && !hasMedia) return 0;
  const latin = prose.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g)?.length ?? 0;
  const korean = prose.match(/[가-힣]/g)?.length ?? 0;
  return Math.max(1, Math.ceil((latin + korean / 2.5) / 220));
}

export async function publishDraft(env, input, respond) {
  if (typeof input?.id !== "string" || !idPattern.test(input.id)
    || !Number.isSafeInteger(input.revision) || input.revision < 1) {
    return respond({ error: "저장된 초안을 선택해 주세요." }, 400);
  }
  const { id, revision } = input;
  const draft = await env.DB.prepare("SELECT document FROM article_drafts WHERE id = ? AND revision = ?").bind(id, revision).first();
  const conflict = () => respond({ error: "초안이 다른 탭에서 변경됐습니다. 최신 초안을 확인한 뒤 다시 발행해 주세요." }, 409);
  if (!draft) return conflict();

  const { title, description, tags, language, toc, body } = JSON.parse(draft.document);
  const readingMinutes = inspectBody(body);
  if (!title.trim() || !description.trim() || !readingMinutes) {
    return respond({ error: "제목, 소개, 본문을 입력해 주세요." }, 400);
  }
  const document = JSON.stringify({
    title: title.trim(), description: description.trim(),
    tags: [...new Set(tags.split(",").map(tag => tag.trim()).filter(Boolean))],
    language, toc, body,
  });
  const now = new Date().toISOString();
  // Publish the exact revision selected by the editor, even if another tab saves concurrently.
  const result = await env.DB.prepare(`
    INSERT INTO article_publications (id, document, revision, published_at, updated_at, reading_minutes)
    SELECT id, ?, revision, ?, ?, ? FROM article_drafts WHERE id = ? AND revision = ?
    ON CONFLICT(id) DO UPDATE SET document = excluded.document, revision = excluded.revision,
      updated_at = excluded.updated_at, reading_minutes = excluded.reading_minutes
    WHERE article_publications.revision < excluded.revision
    RETURNING revision
  `).bind(document, now, now, readingMinutes, id, revision).first()
    ?? await env.DB.prepare("SELECT revision FROM article_publications WHERE id = ? AND revision = ?").bind(id, revision).first();
  return result ? respond({ revision: result.revision }) : conflict();
}
