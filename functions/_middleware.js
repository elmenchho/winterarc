// Login-Sperre für die App auf Cloudflare Pages.
// Passwort steht nur als geheime Variable APP_PASSWORD bei Cloudflare, nie im Code.
const COOKIE = "ls_s";
const DAYS = 180;
const PUBLIC = new Set(["/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"]);
const enc = new TextEncoder();
async function hmac(key, msg) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
  return btoa(String.fromCharCode(...s)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function same(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
const page = (err, status) => new Response(`<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="theme-color" content="#05080b">
<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><title>JARVIS</title>
<style>*{box-sizing:border-box;margin:0}body{min-height:100vh;display:grid;place-items:center;background:radial-gradient(ellipse 90% 40% at 50% 0%,rgba(200,170,110,.12),transparent 70%),#05080b;color:#f2f6f8;font-family:-apple-system,system-ui,sans-serif;padding:24px}
form{width:100%;max-width:340px;text-align:center}img{width:88px;height:88px;border-radius:22px;margin-bottom:22px;box-shadow:0 10px 40px rgba(0,0,0,.6)}h1{font:600 22px -apple-system,system-ui;margin-bottom:6px}p{color:#7d8a94;font-size:14px;margin-bottom:22px}
input{width:100%;font:16px -apple-system,system-ui;color:#fff;background:#121a20;border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:14px;outline:none;text-align:center}input:focus{border-color:rgba(200,170,110,.6)}
button{width:100%;margin-top:10px;font:600 16px -apple-system,system-ui;color:#1a1407;background:linear-gradient(90deg,#c9a25a,#f0d9a0,#c9a25a);border:0;border-radius:14px;padding:14px}.e{color:#ff6b5f;font-size:13px;min-height:18px;margin-top:12px}</style></head>
<body><form method="post" action="/__login"><img src="/apple-touch-icon.png" alt=""><h1>Willkommen zurück</h1><p>Privat. Nur mit deinem Passwort.</p>
<input name="pw" type="password" autocomplete="current-password" placeholder="Passwort" autofocus required><button>Entsperren</button><div class="e">${err}</div></form></body></html>`,
  { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "x-robots-tag": "noindex" } });

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url), pw = env.APP_PASSWORD;
  if (!pw) return new Response("APP_PASSWORD ist bei Cloudflare noch nicht gesetzt.", { status: 500 });
  if (PUBLIC.has(url.pathname)) return next();
  if (url.pathname === "/__login" && request.method === "POST") {
    const f = await request.formData().catch(() => null), p = String((f && f.get("pw")) || "");
    await new Promise(r => setTimeout(r, 500));
    if (!same(await hmac("check", p), await hmac("check", pw))) return page("Passwort falsch.", 401);
    const exp = String(Date.now() + DAYS * 864e5), tok = exp + "." + await hmac(pw, exp);
    return new Response(null, { status: 303, headers: { location: "/", "set-cookie": `${COOKIE}=${tok}; Path=/; Max-Age=${DAYS * 86400}; HttpOnly; Secure; SameSite=Lax` } });
  }
  const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)ls_s=([^;]+)/);
  if (m) {
    const [exp, sig] = m[1].split(".");
    if (+exp > Date.now() && sig && same(sig, await hmac(pw, exp))) {
      const res = await next(), r = new Response(res.body, res);
      r.headers.set("x-robots-tag", "noindex"); return r;
    }
  }
  if (url.pathname === "/" || url.pathname.endsWith(".html") || (request.headers.get("accept") || "").includes("text/html")) return page("", 401);
  return new Response("nicht angemeldet", { status: 401 });
}
