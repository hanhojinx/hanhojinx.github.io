import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../server/guestbook/worker.mjs";
const db=new DatabaseSync(":memory:");
db.exec(readFileSync("server/guestbook/schema.sql","utf8"));
const DB={prepare(sql){return {bind(...args){return {
 async first(){return db.prepare(sql).get(...args);},
 async run(){return db.prepare(sql).run(...args);},
 };}, async all(){return {results:db.prepare(sql).all()};}};}};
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
console.log("PASS: anonymous public storage, validation, origin/rate limits, reply, moderation, public field allowlist, safe text rendering");
