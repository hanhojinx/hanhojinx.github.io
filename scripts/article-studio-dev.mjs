import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const draftsDirectory = new URL("../.local/", import.meta.url);
const articlesDirectory = new URL("../src/content/articles/local/", import.meta.url);
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const maxRequestBytes = 512_000;

function boundedText(value, limit) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= limit;
}

export default function articleStudioDev() {
  return {
    name: "local-article-studio",
    hooks: {
      "astro:config:setup": ({ command, config, updateConfig }) => {
        if (command !== "dev") return;
        const base = config.base.replace(/\/$/, "");
        updateConfig({ vite: { plugins: [{
          name: "article-studio-api",
          enforce: "pre",
          configureServer(server) {
            server.middlewares.use(base + "/api/article-studio/publish/", async (request, response) => {
              const send = (status, data) => {
                response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
                response.end(JSON.stringify(data));
              };
              if (request.method !== "POST") return send(405, { error: "POST 요청만 지원합니다." });
              const host = request.headers.host;
              if (!loopback.has(request.socket.remoteAddress) || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)
                || request.headers.origin !== "http://" + host) {
                return send(403, { error: "이 컴퓨터의 편집 화면에서만 발행할 수 있습니다." });
              }
              if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
                return send(415, { error: "지원하지 않는 요청 형식입니다." });
              }
              try {
                let bytes = 0;
                const chunks = [];
                for await (const chunk of request) {
                  bytes += chunk.length;
                  if (bytes > maxRequestBytes) return send(413, { error: "본문이 너무 깁니다." });
                  chunks.push(chunk);
                }
                let draft;
                try { draft = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
                catch { return send(400, { error: "글 내용을 확인해 주세요." }); }
                if (!idPattern.test(draft?.id) || !boundedText(draft.title, 140)
                  || !boundedText(draft.description, 320) || !boundedText(draft.markdown, 300_000)
                  || !["ko", "en"].includes(draft.language) || typeof draft.tags !== "string" || draft.tags.length > 200) {
                  return send(400, { error: "제목, 소개, 본문과 글 길이를 확인해 주세요." });
                }
                const slug = "article-" + draft.id;
                const path = base + "/articles/local/" + slug + "/";
                const metadata = {
                  title: draft.title.trim(),
                  description: draft.description.trim(),
                  language: draft.language,
                  toc: ["show", "hide"].includes(draft.toc) ? draft.toc : "auto",
                  tags: [...new Set(draft.tags.split(",").map(tag => tag.trim()).filter(Boolean))],
                  draft: false,
                };
                const frontmatter = Object.entries(metadata).map(([field, value]) => field + ": " + JSON.stringify(value)).join("\n");
                const content = frontmatter + "\n---\n\n" + draft.markdown.trim() + "\n";
                const target = new URL(slug + ".md", articlesDirectory);
                await mkdir(draftsDirectory, { recursive: true });
                await mkdir(articlesDirectory, { recursive: true });
                const staging = new URL("article-publish-" + randomUUID() + ".tmp", draftsDirectory);
                await writeFile(staging, "---\npublishedAt: " + JSON.stringify(new Date().toISOString()) + "\n" + content, { flag: "wx" });
                try {
                  // A hard link exposes a complete file without replacing an existing article.
                  await link(staging, target);
                  return send(201, { path });
                } catch (error) {
                  if (error.code !== "EEXIST") throw error;
                  const current = await readFile(target, "utf8");
                  if (current.replace(/^---\r?\npublishedAt: [^\r\n]+\r?\n/, "").replaceAll("\r\n", "\n") !== content) {
                    return send(409, { error: "이 글은 이미 로컬에 발행됐습니다. 다른 글로 발행하려면 새 글을 만들어 주세요." });
                  }
                  return send(200, { path });
                } finally {
                  await unlink(staging).catch(() => {});
                }
              } catch {
                return send(500, { error: "글을 로컬 저장소에 기록하지 못했습니다." });
              }
            });
          },
        }] } });
      },
    },
  };
}
