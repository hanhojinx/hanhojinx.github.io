// Deploy separately from GitHub Pages. No credentials belong in the site bundle.
export default {
 async fetch(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = env.SITE_ORIGIN;
  const headers = {"Content-Type":"application/json","Cache-Control":"no-store","Vary":"Origin"};
  if(origin===allowed) Object.assign(headers,{"Access-Control-Allow-Origin":allowed,"Access-Control-Allow-Methods":"GET,POST,OPTIONS","Access-Control-Allow-Headers":"Content-Type"});
  const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
  if(request.method==="OPTIONS") return new Response(null,{status:204,headers});
  if(new URL(request.url).pathname!=="/notes") return json({error:"Not found"},404);
  try {
   if(request.method==="GET") {
    const {results}=await env.DB.prepare("SELECT id,message,created_at,reply FROM notes WHERE hidden=0 ORDER BY created_at DESC LIMIT 100").all();
    return json({notes:results});
   }
   if(request.method!=="POST") return json({error:"Method not allowed"},405);
   if(origin!==allowed) return json({error:"Origin not allowed"},403);
   if(!env.RATE_SALT) return json({error:"Guestbook is not configured."},503);
   if(!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) {
    return json({error:"Unsupported content type."},415);
   }
   if(Number(request.headers.get("Content-Length"))>8000) return json({error:"Note is too long."},413);
   const reader=request.body?.getReader();
   if(!reader) return json({error:"Enter a message first."},400);
   const decoder=new TextDecoder();
   let raw="";
   let received=0;
   while(true) {
    const {done,value}=await reader.read();
    if(done) break;
    received+=value.byteLength;
    if(received>8000) {
     await reader.cancel();
     return json({error:"Note is too long."},413);
    }
    raw+=decoder.decode(value,{stream:true});
   }
   raw+=decoder.decode();
   let data;
   try { data=JSON.parse(raw); }
   catch { return json({error:"Invalid message format."},400); }
   if(typeof data?.message!=="string" || !data.message.trim() || data.message.length>1000 || data.website) return json({error:"Please write a message of 1–1,000 characters."},400);
   // Store a rotating salted hash for rate limiting, never expose it in the public feed.
   const now=Date.now();
   const keyBytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(env.RATE_SALT+new Date(now).toISOString().slice(0,10)+(request.headers.get("CF-Connecting-IP")||"unknown")));
   const key=Array.from(new Uint8Array(keyBytes),b=>b.toString(16).padStart(2,"0")).join("");
   const limit=await env.DB.prepare("INSERT INTO rate_limits(key,last_post) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET last_post=excluded.last_post WHERE rate_limits.last_post < ? RETURNING key").bind(key,now,now-60000).first();
   if(!limit) return json({error:"Please wait a minute before posting another note."},429);
   await env.DB.prepare("DELETE FROM rate_limits WHERE last_post < ?").bind(now-86400000).run();
   const note={id:crypto.randomUUID(),message:data.message.trim(),created_at:new Date(now).toISOString(),reply:null};
   await env.DB.prepare("INSERT INTO notes(id,message,created_at) VALUES(?,?,?)").bind(note.id,note.message,note.created_at).run();
   return json({note},201);
  } catch {return json({error:"Unable to process this note. Please try again."},500);}
 }
};
