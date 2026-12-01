import { createRemoteJWKSet, jwtVerify } from "jose";
import { pretendardStylesheet } from "../../site.config.mjs";

export const loginPath = "/auth/login/";
export const setupPath = "/auth/setup/";
export const logoutPath = "/auth/logout/";
export const studioPath = "/studio/articles/editor/";
export const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "Strict-Transport-Security": "max-age=31536000",
};

const cookieName = "__Host-hojin-studio";
const sessionLength = 7 * 24 * 60 * 60;
const minPasswordLength = 15;
const maxPasswordLength = 256;
const loginBurst = 8;
const loginRefillSeconds = 60;
const encoder = new TextEncoder();
const issuers = new Map();

function hex(buffer) {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function seconds() {
  return Math.floor(Date.now() / 1000);
}

export function redirect(location, cookie) {
  const headers = new Headers({ ...privateHeaders, Location: location });
  if (cookie) headers.set("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

async function accessOwner(request, env) {
  const { ACCESS_ISSUER, ACCESS_AUDIENCE, OWNER_EMAIL } = env;
  if (!ACCESS_AUDIENCE || !OWNER_EMAIL || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(ACCESS_ISSUER ?? "")) {
    return false;
  }
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return false;
  let keys = issuers.get(ACCESS_ISSUER);
  if (!keys) {
    keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", ACCESS_ISSUER));
    issuers.set(ACCESS_ISSUER, keys);
  }
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer: ACCESS_ISSUER, audience: ACCESS_AUDIENCE, algorithms: ["RS256"], requiredClaims: ["exp", "email"],
    });
    return typeof payload.email === "string" && payload.email.toLowerCase() === OWNER_EMAIL.trim().toLowerCase();
  } catch {
    return false;
  }
}

function passwordCookie(token, maxAge) {
  return `${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
}

async function sessionHash(request) {
  const cookie = request.headers.get("Cookie")?.split(";").map((item) => item.trim())
    .find((item) => item.startsWith(cookieName + "="));
  const token = cookie?.slice(cookieName.length + 1);
  return /^[a-f0-9]{64}$/.test(token ?? "") ? hex(await crypto.subtle.digest("SHA-256", encoder.encode(token))) : null;
}

export async function signedIn(request, env) {
  const hash = await sessionHash(request);
  return !!hash && !!await env.DB.prepare("SELECT 1 FROM studio_sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(hash, seconds()).first();
}

async function digestPassword(password, salt, pepper) {
  const secret = await crypto.subtle.importKey("raw", encoder.encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const prehash = await crypto.subtle.sign("HMAC", secret, encoder.encode(password));
  const passwordKey = await crypto.subtle.importKey("raw", prehash, "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({
    name: "PBKDF2", salt: encoder.encode(salt), hash: "SHA-256", iterations: 100_000,
  }, passwordKey, 256);
}

async function passwordIsExposed(password) {
  const hash = hex(await crypto.subtle.digest("SHA-1", encoder.encode(password))).toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  const response = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
    headers: { "Add-Padding": "true" },
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Password screening failed");
  const lines = (await response.text()).trim().split(/\r?\n/);
  if (lines.length < 800 || !lines.every((line) => /^[A-F0-9]{35}:\d+$/.test(line))) {
    throw new Error("Invalid password screening response");
  }
  return lines.some((line) => line.startsWith(suffix + ":") && Number(line.slice(36)) > 0);
}

async function allowLogin(env) {
  const now = seconds();
  // Reserve one attempt before checking credentials. This single D1 row applies across all IPs and regions.
  return !!await env.DB.prepare(`
    INSERT INTO studio_login_throttle (id, next_slot_at) VALUES (1, ? + ?)
    ON CONFLICT(id) DO UPDATE SET next_slot_at = max(next_slot_at, ?) + ?
    WHERE next_slot_at <= ?
    RETURNING id
  `).bind(now, loginRefillSeconds, now, loginRefillSeconds, now + (loginBurst - 1) * loginRefillSeconds).first();
}

function credentialPage(setup, message = "", status = 200) {
  const title = setup ? "작성자 계정 설정" : "아티클 편집기 로그인";
  const passwordType = setup ? "new-password" : "current-password";
  return new Response(`<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${title} — Hojin's Page</title>
<link rel="stylesheet" href="${pretendardStylesheet}">
<style>
  :root { color-scheme: light dark; font-family: "Pretendard Variable", system-ui, sans-serif; }
  body { margin: 0; background: #f9f8f5; color: #22252a; }
  main { box-sizing: border-box; margin-inline: auto; padding: clamp(3rem, 12vh, 8rem) 1.5rem 3rem; max-width: 26rem; }
  h1 { font-size: 1.55rem; line-height: 1.4; margin: 0 0 1.5rem; }
  form, label { display: grid; gap: .5rem; }
  form { gap: 1.1rem; } label { font-weight: 550; }
  input, button { min-width: 0; min-height: 2.75rem; border: 1px solid #8a8e94; border-radius: .4rem; padding: .35rem .75rem; font: inherit; }
  input { color: inherit; background: transparent; }
  button { background: #234a3e; border-color: #234a3e; color: white; cursor: pointer; font-weight: 650; margin-block-start: .3rem; }
  a { color: inherit; } small, .alert { font-weight: 400; line-height: 1.55; }
  .alert { margin: 0; color: #a32e2b; }
  @media (prefers-color-scheme: dark) {
    body { background: #2b2f36; color: #e4e6eb; }
    button { background: #9bd5bf; border-color: #9bd5bf; color: #20332b; }
    .alert { color: #ffb7b2; }
  }
</style></head>
<body><main><h1>${title}</h1>
<form action="${setup ? setupPath : loginPath}" method="post">
  ${message ? `<p class="alert" role="alert">${message}</p>` : ""}
  <label>아이디<input name="username" type="text" maxlength="64" autocomplete="username" autocapitalize="none" spellcheck="false" required>
    ${setup ? "<small>영문, 숫자, 점, 밑줄, 하이픈으로 3~64자를 입력해 주세요.</small>" : ""}</label>
  <label>비밀번호<input name="password" type="password" maxlength="${maxPasswordLength}" autocomplete="${passwordType}" ${setup ? `minlength="${minPasswordLength}"` : ""} required>
    ${setup ? `<small>이 편집기에서만 쓰는 비밀번호를 ${minPasswordLength}자 이상으로 정해 주세요.</small>` : ""}</label>
  ${setup ? `<label>비밀번호 확인<input name="confirmation" type="password" minlength="${minPasswordLength}" maxlength="${maxPasswordLength}" autocomplete="new-password" required></label>` : ""}
  <button type="submit">${setup ? "계정 설정" : "로그인"}</button>
</form></main></body></html>`, {
    status,
    headers: {
      ...privateHeaders,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      ...(status === 429 && { "Retry-After": String(loginRefillSeconds) }),
    },
  });
}

async function credentialForm(request, url) {
  if (request.headers.get("Origin") !== url.origin
    || request.headers.get("Content-Type")?.split(";")[0] !== "application/x-www-form-urlencoded") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let bytes = 0;
  let form = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > 12_288) {
      await reader.cancel();
      return null;
    }
    form += decoder.decode(value, { stream: true });
  }
  return new URLSearchParams(form + decoder.decode());
}

export async function credentialRequest(request, env, url) {
  const setup = url.pathname === setupPath;
  if (setup && (env.ALLOW_ACCESS_SETUP !== "true" || !await accessOwner(request, env))) {
    return new Response(null, { status: 404, headers: privateHeaders });
  }
  if (!env.AUTH_PEPPER) return new Response(null, { status: 503, headers: privateHeaders });
  if (request.method === "GET" || request.method === "HEAD") {
    if (setup && await env.DB.prepare("SELECT 1 FROM studio_owner WHERE id = 1").first()) return redirect(loginPath);
    if (!setup && await signedIn(request, env)) return redirect(studioPath);
    return credentialPage(setup);
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers: privateHeaders });
  const form = await credentialForm(request, url);
  if (!form) return credentialPage(setup, "페이지를 새로고침한 뒤 다시 시도해 주세요.", 403);

  const username = (form.get("username") ?? "").trim().toLowerCase();
  const password = form.get("password") ?? "";
  const validCredentials = /^[a-z0-9._-]{3,64}$/.test(username)
    && password.length <= maxPasswordLength && [...password].length >= minPasswordLength;
  if (setup) {
    if (await env.DB.prepare("SELECT 1 FROM studio_owner WHERE id = 1").first()) return redirect(loginPath);
    if (!validCredentials) return credentialPage(true, "아이디와 비밀번호의 입력 조건을 확인해 주세요.", 400);
    if (password !== form.get("confirmation")) return credentialPage(true, "두 비밀번호가 일치하는지 확인해 주세요.", 400);
    try {
      if (await passwordIsExposed(password)) {
        return credentialPage(true, "유출 이력이 있는 비밀번호입니다. 다른 비밀번호를 입력해 주세요.", 400);
      }
    } catch {
      return credentialPage(true, "비밀번호 유출 이력을 확인할 수 없습니다. 잠시 뒤 다시 시도해 주세요.", 503);
    }
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    const hash = hex(await digestPassword(password, salt, env.AUTH_PEPPER));
    await env.DB.prepare("INSERT INTO studio_owner VALUES (1, ?, ?, ?) ON CONFLICT(id) DO NOTHING").bind(username, salt, hash).run();
    return redirect(loginPath);
  }

  const { success } = await env.LOGIN_LIMITER.limit({ key: request.headers.get("CF-Connecting-IP") ?? "unknown" });
  const throttled = () => credentialPage(false, "로그인 시도가 많습니다. 1분 뒤에 다시 시도해 주세요.", 429);
  if (!success) return throttled();
  const incorrect = () => credentialPage(false, "아이디 또는 비밀번호를 확인해 주세요.", 401);
  if (!validCredentials) return incorrect();
  if (!await allowLogin(env)) return throttled();
  const owner = await env.DB.prepare("SELECT username, password_salt, password_hash FROM studio_owner WHERE id = 1").first();
  if (!owner) return incorrect();
  const candidate = await digestPassword(password, owner.password_salt, env.AUTH_PEPPER);
  const stored = Uint8Array.from(owner.password_hash.match(/../g), (byte) => Number.parseInt(byte, 16));
  if (!crypto.subtle.timingSafeEqual(candidate, stored) || username !== owner.username) return incorrect();

  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = hex(await crypto.subtle.digest("SHA-256", encoder.encode(token)));
  const now = seconds();
  const previousHash = await sessionHash(request);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM studio_sessions WHERE expires_at <= ? OR token_hash = ?").bind(now, previousHash),
    env.DB.prepare("INSERT INTO studio_sessions (token_hash, expires_at) VALUES (?, ?)").bind(tokenHash, now + sessionLength),
  ]);
  return redirect(studioPath, passwordCookie(token, sessionLength));
}

export async function logout(request, env, url) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: privateHeaders });
  if (request.headers.get("Origin") !== url.origin) return new Response(null, { status: 403, headers: privateHeaders });
  const hash = await sessionHash(request);
  if (hash) await env.DB.prepare("DELETE FROM studio_sessions WHERE token_hash = ?").bind(hash).run();
  return new Response(null, { status: 204, headers: { ...privateHeaders, "Set-Cookie": passwordCookie("", 0) } });
}
