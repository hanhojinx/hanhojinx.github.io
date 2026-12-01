import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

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
            db.exec(readFileSync(new URL("../server/guestbook/schema.sql", import.meta.url), "utf8"));

            server.middlewares.use("/api/guestbook", async (request, response) => {
              const send = (status, data) => {
                response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
                response.end(JSON.stringify(data));
              };
              if (request.method === "GET") {
                return send(200, { notes: db.prepare("SELECT id,message,created_at,reply FROM notes WHERE hidden=0 ORDER BY created_at DESC LIMIT 100").all() });
              }
              if (request.method !== "POST") return send(405, { error: "Method not allowed" });
              if (request.headers.origin !== "http://" + request.headers.host) return send(403, { error: "Origin not allowed" });

              try {
                let raw = "";
                for await (const chunk of request) {
                  raw += chunk;
                  if (raw.length > 8000) return send(413, { error: "Note is too long." });
                }
                const data = JSON.parse(raw);
                if (typeof data?.message !== "string" || !data.message.trim() || data.message.length > 1000 || data.website) {
                  return send(400, { error: "Please write a message of 1–1,000 characters." });
                }
                const note = { id: crypto.randomUUID(), message: data.message.trim(), created_at: new Date().toISOString(), reply: null };
                db.prepare("INSERT INTO notes(id,message,created_at) VALUES(?,?,?)").run(note.id, note.message, note.created_at);
                return send(201, { note });
              } catch {
                return send(400, { error: "Couldn’t save the message. Please try again." });
              }
            });

            server.httpServer?.once("close", () => db.close());
          },
        }] } });
      },
    },
  };
}
