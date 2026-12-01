import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../server/guestbook/worker.mjs";
const db=new DatabaseSync(":memory:");
db.exec(readFileSync("server/guestbook/schema.sql","utf8"));
db.exec(readFileSync("server/guestbook/media-schema.sql","utf8"));
const statement = (sql, args = []) => ({
 async first() { return db.prepare(sql).get(...args); },
 async all() { return { results: db.prepare(sql).all(...args) }; },
 run() { return db.prepare(sql).run(...args); },
 bind(...values) { return statement(sql, values); },
});
const DB = {
 prepare: statement,
 async batch(statements) {
  db.exec("BEGIN");
  try {
   const results = statements.map(item => item.run());
   db.exec("COMMIT");
   return results;
  } catch (error) {
   db.exec("ROLLBACK");
   throw error;
  }
 },
};
const env={DB,SITE_ORIGIN:"https://hanhojinx.github.io",RATE_SALT:"test-only"};
function request(method,body,origin=env.SITE_ORIGIN,ip="1.1.1.1"){
 return new Request("https://test.invalid/notes",{method,headers:{"Origin":origin,"Content-Type":"application/json","CF-Connecting-IP":ip},...(body?{body:JSON.stringify(body)}:{})});
}
let response=await worker.fetch(request("GET"),env);
assert.deepEqual((await response.json()).notes,[]);
assert.equal((await worker.fetch(request("POST",{message:"  "}),env)).status,400);
assert.equal((await worker.fetch(request("POST",{message:"x".repeat(1001)}),env)).status,400);
assert.equal((await worker.fetch(request("POST",{message:"hello"},"https://other.invalid"),env)).status,403);
assert.equal((await worker.fetch(request("POST",{message:"hello",website:"bot"}),env)).status,400);
const content="익명 테스트 <script>alert(1)</script> ' SQL";
response=await worker.fetch(request("POST",{message:content,website:""}),env);
assert.equal(response.status,201);
const note=(await response.json()).note;
assert.equal(note.message,content);
assert.equal((await worker.fetch(request("POST",{message:"duplicate"}),env)).status,429);
db.prepare("UPDATE notes SET reply=? WHERE id=?").run("Owner reply",note.id);
const notes=(await (await worker.fetch(request("GET"),env)).json()).notes;
assert.equal(notes[0].reply,"Owner reply");
assert.deepEqual(Object.keys(notes[0]).sort(),["created_at","id","message","reply"]);
db.prepare("UPDATE notes SET hidden=1 WHERE id=?").run(note.id);
assert.deepEqual((await (await worker.fetch(request("GET"),env)).json()).notes,[]);
function upload(file, ip, message = "") {
 const data = new FormData();
 data.set("message", message);
 data.set("attachment", file);
 return worker.fetch(new Request("https://test.invalid/notes", {
  method: "POST", headers: { "Origin": env.SITE_ORIGIN, "CF-Connecting-IP": ip }, body: data,
 }), env);
}
const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
response = await upload(new File([gif], "private-filename.gif", { type: "image/gif" }), "1.1.1.2");
assert.equal(response.status, 201, await response.clone().text());
const attachmentNote = (await response.json()).note;
assert.equal(attachmentNote.message, "");
assert.deepEqual(attachmentNote.attachment, { type: "image/gif" });
const feedWithMedia = (await (await worker.fetch(request("GET"), env)).json()).notes;
assert.deepEqual(feedWithMedia, [attachmentNote]);
assert.doesNotMatch(JSON.stringify(feedWithMedia), /private-filename/);
const assetPath = "https://test.invalid/notes/media/" + attachmentNote.id;
const asset = await worker.fetch(new Request(assetPath), env);
assert.equal(asset.headers.get("Content-Type"), "image/gif");
assert.deepEqual(Buffer.from(await asset.arrayBuffer()), gif);
assert.equal((await upload(new File(["<svg/>"], "fake.png", { type: "image/png" }), "1.1.1.3")).status, 415);
db.prepare("UPDATE notes SET hidden=1 WHERE id=?").run(attachmentNote.id);
assert.equal((await worker.fetch(new Request(assetPath), env)).status, 404);

const video = Buffer.alloc(512 * 1024 + 128);
Buffer.from("0000ftypisom0000").copy(video);
video.fill(0x57, 512 * 1024);
response = await upload(new File([video], "test.mp4", { type: "video/mp4" }), "1.1.1.4", "동영상");
assert.equal(response.status, 201, await response.clone().text());
const videoPath = "https://test.invalid/notes/media/" + (await response.json()).note.id;
const range = await worker.fetch(new Request(videoPath, { headers: { Range: "bytes=524284-524292" } }), env);
assert.equal(range.status, 206);
assert.equal(range.headers.get("Content-Range"), "bytes 524284-524292/" + video.length);
assert.deepEqual(Buffer.from(await range.arrayBuffer()), video.subarray(524284, 524293));
assert.equal((await worker.fetch(new Request(videoPath, { headers: { Range: "bytes=9999999-" } }), env)).status, 416);
assert.equal((await worker.fetch(new Request(videoPath, { method: "HEAD" }), env)).headers.get("Accept-Ranges"), "bytes");
const client=readFileSync("src/scripts/guestbook.ts","utf8");
assert.ok(client.includes("el.textContent = value"));
assert.doesNotMatch(client,/innerHTML|localStorage/);
const page=readFileSync("src/pages/guestbook/index.astro","utf8");
assert.doesNotMatch(page,/formsubmit|issues\/new|name="email"|name="name"/);
assert.match(page,/aria-label="새로고침"/);
assert.match(page,/aria-label="메시지 보내기"/);
assert.match(page,/maxlength="1000"/);
assert.doesNotMatch(page,/public-notice|note-count/);
assert.match(page,/withBase\("\/api\/guestbook\/"\)/);
db.close();
console.log("PASS: anonymous messages, moderation, uploads, binary responses, video seeks, and safe rendering");
