import { mkdirSync, readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import worker from "../server/guestbook/worker.mjs";

export default function guestbookDev() {
  return {
    name: "local-guestbook",
    hooks: {
      "astro:config:setup": ({ command, updateConfig }) => {
        if (command !== "dev") return;
        updateConfig({ vite: { plugins: [{
          name: "guestbook-api",
          enforce: "pre",
          async configureServer(server) {
            const { DatabaseSync } = await import("node:sqlite");
            mkdirSync(new URL("../.local/", import.meta.url), { recursive: true });
            const db = new DatabaseSync(fileURLToPath(new URL("../.local/guestbook.sqlite", import.meta.url)));
            for (const schema of ["schema.sql", "media-schema.sql"]) {
              db.exec(readFileSync(new URL("../server/guestbook/" + schema, import.meta.url), "utf8"));
            }
            const statement = (sql, args = []) => ({
              first: async () => db.prepare(sql).get(...args) ?? null,
              all: async () => ({ results: db.prepare(sql).all(...args) }),
              run: () => db.prepare(sql).run(...args),
              bind: (...values) => statement(sql, values),
            });
            const DB = {
              prepare: statement,
              async batch(statements) {
                db.exec("BEGIN");
                try {
                  const changes = statements.map(item => item.run());
                  db.exec("COMMIT");
                  return changes;
                } catch (error) {
                  db.exec("ROLLBACK");
                  throw error;
                }
              },
            };

            server.middlewares.use("/api/guestbook", async (incoming, outgoing) => {
              const origin = "http://" + incoming.headers.host;
              const incomingUrl = new URL(incoming.url ?? "/", origin);
              const suffix = incomingUrl.pathname === "/" ? "" : incomingUrl.pathname;
              const request = new Request(origin + "/notes" + suffix + incomingUrl.search, {
                method: incoming.method,
                headers: incoming.headers,
                ...(incoming.method !== "GET" && incoming.method !== "HEAD" && {
                  body: Readable.toWeb(incoming), duplex: "half",
                }),
              });
              const response = await worker.fetch(request, { DB, SITE_ORIGIN: origin, RATE_SALT: "local-preview" });
              outgoing.writeHead(response.status, Object.fromEntries(response.headers));
              if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
              else outgoing.end();
            });
            server.httpServer?.once("close", () => db.close());
          },
        }] } });
      },
    },
  };
}
