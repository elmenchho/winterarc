#!/usr/bin/env node
// JARVIS Home-Base Server – zero dependencies (Node >= 20)
// Hält: Claude-API-Schlüssel, deine App-Daten (AES-256-GCM verschlüsselt auf der Platte), Geräte-Zugänge.
"use strict";
const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const DATA = process.env.JARVIS_DATA || "/var/lib/jarvis";
const KEYDIR = process.env.JARVIS_KEYS || "/etc/jarvis";
const PORT = +process.env.JARVIS_PORT || 8787;
const ORIGINS = (process.env.JARVIS_ORIGINS || "https://elmenchho.github.io").split(",");
const MODELS = ["claude-haiku-4-5-20251001", "claude-sonnet-5-5", "claude-opus-5-5"];
const MAX_TOKENS = 1500;
const MAX_BODY = 2 * 1024 * 1024;

const rd = f => fs.readFileSync(path.join(KEYDIR, f), "utf8").trim();
const MASTER = Buffer.from(rd("master.key"), "base64"); // 32 bytes
if (MASTER.length !== 32) { console.error("master.key ungültig"); process.exit(1); }

// ---------- verschlüsselte Ablage ----------
function seal(obj) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", MASTER, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}
function unseal(s) {
  const b = Buffer.from(s, "base64"), d = crypto.createDecipheriv("aes-256-gcm", MASTER, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"));
}
function load(name, def) { try { return unseal(fs.readFileSync(path.join(DATA, name + ".enc"), "utf8")); } catch { return def; } }
function save(name, obj) {
  const f = path.join(DATA, name + ".enc"), t = f + ".tmp";
  fs.writeFileSync(t, seal(obj), { mode: 0o600 }); fs.renameSync(t, f);
}
const sha = s => crypto.createHash("sha256").update(s).digest("hex");

// ---------- Geräte & Kopplung ----------
// Kopplungscode erzeugen:  sudo -u jarvis node /opt/jarvis/jarvis-server.js pair
function newPairCode() {
  const code = Array.from(crypto.randomBytes(5)).map(b => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("") + "-" +
               Array.from(crypto.randomBytes(5)).map(b => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("");
  const p = load("pair", []); p.push({ h: sha(code), exp: Date.now() + 15 * 60e3 }); save("pair", p.filter(x => x.exp > Date.now()));
  return code;
}
if (process.argv[2] === "pair") {
  const code = newPairCode();
  console.log("\n  Kopplungscode (15 Min gültig, nur 1x):  " + code + "\n");
  process.exit(0);
}
if (process.argv[2] === "setpass") {
  const pw = String(process.env.JARVIS_NEWPASS || "");
  if (pw.length < 10) { console.error("Passwort zu kurz (mind. 10 Zeichen)."); process.exit(1); }
  const salt = crypto.randomBytes(16).toString("hex"), h = crypto.scryptSync(pw, salt, 64).toString("hex");
  save("login", { salt, h, at: Date.now() }); save("devices", load("devices", []).filter(d => !d.web));
  console.log("Passwort gesetzt. Alle alten Browser-Logins wurden abgemeldet."); process.exit(0);
}
if (process.argv[2] === "devices") { const d = load("devices", []); d.forEach(x => console.log(x.id, x.name, new Date(x.at).toLocaleString("de-DE"), x.last ? "zuletzt " + new Date(x.last).toLocaleString("de-DE") : "")); process.exit(0); }
if (process.argv[2] === "revoke") { const d = load("devices", []).filter(x => x.id !== process.argv[3]); save("devices", d); console.log("Entfernt. Verbleibend:", d.length); process.exit(0); }

const APIKEY = rd("anthropic.key");

// ---------- Web-Push ----------
let webpush = null;
try { webpush = require("/opt/jarvis/node_modules/web-push"); } catch { try { webpush = require("web-push"); } catch {} }
let VAPID = load("vapid", null);
if (webpush && !VAPID) { VAPID = webpush.generateVAPIDKeys(); save("vapid", VAPID); }
if (webpush && VAPID) webpush.setVapidDetails("mailto:jarvis@localhost", VAPID.publicKey, VAPID.privateKey);
async function pushAll(msg) {
  if (!webpush) return 0;
  const subs = load("subs", []); let ok = 0, keep = [];
  for (const s of subs) {
    try { await webpush.sendNotification(s.sub, JSON.stringify(msg), { TTL: 3600, urgency: "high" }); ok++; keep.push(s); }
    catch (e) { if (e.statusCode !== 404 && e.statusCode !== 410) keep.push(s); }
  }
  if (keep.length !== subs.length) save("subs", keep);
  return ok;
}

// ---------- Jarvis meldet sich selbst ----------
const SCHEDULE = [
  ["11:57", "Vormittag-Check: Was ist erledigt, was fehlt bis Mittag?"],
  ["12:57", "Nachmittag startet: Gym (vor 16 Uhr) und 2 Std Business."],
  ["14:57", "Gym-Check: Warst du schon trainieren?"],
  ["16:57", "Nachmittag-Check: Business und Essen."],
  ["19:27", "Abend: Abendessen, Lesen/Englisch, nichts Dummes."],
  ["21:25", "Abend-Check: Alles abhaken, Tagebuch."],
  ["21:57", "Handy weg. Schlafen."]
];
function berlin() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: p.year + "-" + p.month + "-" + p.day, hm: p.hour + ":" + p.minute, y: +p.year, m: +p.month, d: +p.day };
}
function lagebild() {
  const st = load("state", null), S = st && st.data; if (!S) return "Keine Daten.";
  const b = berlin(), day = Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(2026, 9, 30)) / 864e5) + 1;
  const dd = (S.days || {})[day] || {}, h = dd.h || {};
  const done = Object.keys(h).filter(k => h[k]);
  const todos = (S.todos || []).filter(t => !t.done).slice(0, 5).map(t => t.t);
  const food = (dd.food || []).reduce((a, x) => a + (+x.k || 0), 0), prot = (dd.food || []).reduce((a, x) => a + (+x.p || 0), 0);
  const sd = dd.sd || {}, slots = S.slots || {}, open = [];
  for (const k of ["mo", "vm", "nm", "ab"]) for (const x of (slots[k] || [])) if (!sd[x.id]) open.push(x.n);
  return `Tag ${day}/251, ${b.hm} Uhr. Erledigte Habits: ${done.join(", ") || "keine"}. Offene Tagesplan-Punkte: ${open.slice(0, 8).join("; ") || "keine"}. Offene To-dos: ${todos.join("; ") || "keine"}. Essen: ${food} kcal, ${prot} g Eiweiß.`;
}
const EDGE_BIN = process.env.JARVIS_EDGE || "/opt/jarvis/venv/bin/edge-tts";
const EDGE_VOICES = [
  { id: "edge:de-DE-ConradNeural", name: "Conrad (tief, ruhig)" },
  { id: "edge:de-DE-FlorianMultilingualNeural", name: "Florian (natürlich)" },
  { id: "edge:de-DE-KillianNeural", name: "Killian (jung)" },
  { id: "edge:de-AT-JonasNeural", name: "Jonas (Österreich)" }
];
const edgeOk = () => { try { fs.accessSync(EDGE_BIN, fs.constants.X_OK); return true; } catch { return false; } };
const oaKey = () => { try { return rd("openai.key"); } catch { return ""; } };
const OA_VOICES = [
  { id: "openai:onyx", name: "Onyx (tief, JARVIS)" },
  { id: "openai:cedar", name: "Cedar (warm, natürlich)" },
  { id: "openai:ash", name: "Ash (klar, ruhig)" },
  { id: "openai:ballad", name: "Ballad (sanft)" },
  { id: "openai:echo", name: "Echo (neutral)" }
];
const OA_STYLE = "Sprache: ausschließlich Deutsch, akzentfreies, sehr deutliches Hochdeutsch.\nCharakter: JARVIS – eine hochintelligente, loyale KI wie ein eleganter britischer Butler. Souverän, kultiviert, ruhig, mit feinem, trockenem Humor und einem leichten Lächeln in der Stimme.\nStimme: tief, warm, sonor, nah am Mikrofon, wie ein Sprecher in einem Hollywood-Film.\nBetonung: lebendig und menschlich, natürliche Satzmelodie, wichtige Wörter leicht betonen, keine monotone Vorlesestimme.\nTempo: zügig und flüssig, kurze natürliche Pausen nur an Satzenden.\nGefühl: respektvoll, motivierend, selbstbewusst – nie hektisch, nie roboterhaft.";
const groqKey = () => { try { return rd("groq.key"); } catch { return ""; } };
const elKey = () => { try { return rd("elevenlabs.key"); } catch { return ""; } };
function voiceId() {
  let v = null; try { v = load("voice", null); } catch {}
  if (oaKey()) { let t = 0; try { t = fs.statSync(path.join(KEYDIR, "openai.key")).mtimeMs; } catch {}
    if (!v || !v.id || ((v.at || 0) < t && !v.id.startsWith("openai:"))) return OA_VOICES[0].id; }
  if (v && v.id) return v.id;
  try { const v = rd("voice.id"); if (v) return v; } catch {}
  return EDGE_VOICES[0].id;
}
function edgeTts(text, voice) {
  return new Promise(ok => {
    if (!edgeOk()) return ok(null);
    const { spawn } = require("node:child_process");
    const out = path.join(require("node:os").tmpdir(), "tts-" + crypto.randomBytes(6).toString("hex") + ".mp3");
    const p = spawn(EDGE_BIN, ["--voice", voice, "--rate=+4%", "--pitch=-4Hz", "--text=" + text, "--write-media", out], { stdio: "ignore", env: { PATH: "/usr/bin:/bin", HOME: require("node:os").tmpdir() } });
    const t = setTimeout(() => p.kill("SIGKILL"), 25000);
    p.on("close", code => { clearTimeout(t); let b = null; try { if (code === 0) b = fs.readFileSync(out); } catch {} try { fs.unlinkSync(out); } catch {} ok(b && b.length > 500 ? b : null); });
    p.on("error", () => { clearTimeout(t); ok(null); });
  });
}
let elDeadUntil = 0, lastTtsErr = "";
// Erinnert max. 1x pro Tag per Push, wenn ein Guthaben leer ist
function lowCredit(what, where) {
  const b = berlin(), k = "credit:" + what + ":" + b.date, sent = load("sent", {});
  if (sent[k]) return; sent[k] = 1; save("sent", Object.fromEntries(Object.entries(sent).slice(-50)));
  pushAll({ title: "JARVIS – Guthaben leer", body: "Boss, dein " + what + "-Guthaben ist leer. Bitte aufladen: " + where + ". Ich nutze solange die Ersatzstimme.", tag: "jarvis-credit" }).catch(() => {});
}
async function ttsBuffer(text) {
  const v = voiceId();
  if (v.startsWith("openai:") && oaKey()) {
    try {
      const r = await fetch("https://api.openai.com/v1/audio/speech", { method: "POST", headers: { authorization: "Bearer " + oaKey(), "content-type": "application/json" },
        body: JSON.stringify({ model: "gpt-4o-mini-tts", voice: v.slice(7), input: text, instructions: OA_STYLE, response_format: "mp3" }) });
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      lastTtsErr = "OpenAI: " + (await r.text()).slice(0, 160);
      if (/insufficient_quota|billing|quota/i.test(lastTtsErr)) lowCredit("OpenAI (Stimme)", "platform.openai.com → Billing");
    } catch (e) { lastTtsErr = "OpenAI: " + (e.message || e); }
  }
  if (!v.startsWith("edge:") && !v.startsWith("openai:") && elKey() && Date.now() > elDeadUntil) {
    try {
      const r = await fetch("https://api.elevenlabs.io/v1/text-to-speech/" + encodeURIComponent(v) + "?output_format=mp3_44100_128", {
        method: "POST", headers: { "xi-api-key": elKey(), "content-type": "application/json", accept: "audio/mpeg" },
        body: JSON.stringify({ text, model_id: "eleven_multilingual_v2", apply_text_normalization: "on", voice_settings: { stability: 0.6, similarity_boost: 0.75, style: 0, use_speaker_boost: true } })
      });
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      lastTtsErr = (await r.text()).slice(0, 160);
      if (/quota|credit|limit|payment/i.test(lastTtsErr) || r.status === 401) elDeadUntil = Date.now() + 3600e3; // 1 Std. nicht mehr versuchen
    } catch (e) { lastTtsErr = String(e.message || e); }
  }
  const ev = v.startsWith("edge:") ? v.slice(5) : EDGE_VOICES[0].id.slice(5);
  return edgeTts(text, ev);
}
function memoryBlock() {
  const mem = load("memory", []); if (!mem.length) return "";
  const by = {}; for (const m of mem) (by[m.cat] = by[m.cat] || []).push("- " + m.t + " [" + m.id + "]");
  return "\n\nDEIN GEDÄCHTNIS (was du dir dauerhaft über ihn gemerkt hast – nutze es natürlich, ohne es aufzuzählen):\n" + Object.entries(by).map(([k, v]) => k.toUpperCase() + ":\n" + v.join("\n")).join("\n");
}
async function greetText() {
  const b = berlin(), h = +b.hm.slice(0, 2);
  const fallback = (h < 11 ? "Guten Morgen" : h < 18 ? "Willkommen zurück" : "Guten Abend") + ", Sir. Alle Systeme sind online.";
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "content-type": "application/json", "x-api-key": APIKEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODELS[0], max_tokens: 160, system: "Du bist JARVIS, der KI-Assistent von Luis. Er meldet sich gerade an seinem PC an. Begrüße ihn mit 'Sir': höflich, elegant, leicht trockener Humor. Maximal 3 kurze gesprochene Sätze: Begrüßung passend zur Tageszeit, dann das Wichtigste aus dem Lagebild (was heute noch offen ist). Uhrzeiten und Zahlen so, wie ein Mensch sie spricht. Kein Markdown, keine Emojis. Nur der gesprochene Text.",
        messages: [{ role: "user", content: "Lagebild: " + lagebild() }] })
    });
    if (r.ok) { const j = await r.json(); const t = (j.content || []).filter(c => c.type === "text").map(c => c.text).join("").trim(); if (t) return t.slice(0, 500); }
  } catch {}
  return fallback;
}
async function proactive(topic) {
  let body = topic;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "content-type": "application/json", "x-api-key": APIKEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODELS[0], max_tokens: 120, system: "Du bist JARVIS, persönlicher Assistent von Luis. Sprich ihn mit 'Boss' an, nie 'Kommandant'. Drill-Ton, motivierend, nie beleidigend. Schreib EINE Push-Nachricht: max. 2 kurze Sätze, max. 160 Zeichen, keine Emojis-Flut, konkret anhand der Daten (was noch offen ist). Nur der Nachrichtentext.",
        messages: [{ role: "user", content: "Anlass: " + topic + "\nLagebild: " + lagebild() }] })
    });
    if (r.ok) { const j = await r.json(); const t = (j.content || []).filter(c => c.type === "text").map(c => c.text).join("").trim(); if (t) body = t.slice(0, 240); }
  } catch {}
  return pushAll({ title: "JARVIS", body, tag: "jarvis-" + Date.now() });
}
setInterval(() => {
  const b = berlin(), sent = load("sent", {});
  for (const [hm, topic] of SCHEDULE) {
    const key = b.date + " " + hm;
    if (b.hm === hm && !sent[key]) { sent[key] = 1; save("sent", Object.fromEntries(Object.entries(sent).slice(-50))); proactive(topic).catch(() => {}); }
  }
}, 20e3).unref();

// ---------- Rate-Limits ----------
const hits = new Map();
function limited(key, max, winMs) {
  const now = Date.now(), a = (hits.get(key) || []).filter(t => now - t < winMs); a.push(now); hits.set(key, a);
  return a.length > max;
}
setInterval(() => { const now = Date.now(); for (const [k, a] of hits) if (!a.some(t => now - t < 3600e3)) hits.delete(k); }, 600e3).unref();

// ---------- App ausliefern (holt sich Updates selbst von GitHub) ----------
const APPSRC = process.env.JARVIS_APPSRC || "https://elmenchho.github.io/winterarc";
const REPO = process.env.JARVIS_REPO || "elmenchho/winterarc";
const ghToken = () => { try { return rd("github.token"); } catch { return ""; } };
const WWW = path.join(DATA, "www");
const APPFILES = { "index.html": "text/html; charset=utf-8", "sw.js": "text/javascript; charset=utf-8", "manifest.webmanifest": "application/manifest+json",
  "icon-192.png": "image/png", "icon-512.png": "image/png", "apple-touch-icon.png": "image/png", "world.json": "application/json",
  "vendor/globe.gl.min.js": "text/javascript; charset=utf-8", "vendor/topojson-client.min.js": "text/javascript; charset=utf-8", "vendor/countries-110m.json": "application/json" };
const PUBLIC = new Set(["manifest.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png"]);
async function appSync() {
  try { fs.mkdirSync(path.join(WWW, "vendor"), { recursive: true, mode: 0o755 }); } catch {}
  const tok = ghToken();
  for (const f of Object.keys(APPFILES)) {
    try {
      const r = tok
        ? await fetch(`https://api.github.com/repos/${REPO}/contents/${f}?ref=main`, { headers: { authorization: "Bearer " + tok, accept: "application/vnd.github.raw", "user-agent": "jarvis" } })
        : await fetch(APPSRC + "/" + f + "?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) continue;
      const b = Buffer.from(await r.arrayBuffer()); if (!b.length || b.length > 8 * 1024 * 1024) continue;
      if (f === "index.html" && !/<html/i.test(b.toString("utf8", 0, 4000))) continue;
      const t = path.join(WWW, f + ".tmp"); fs.writeFileSync(t, b); fs.renameSync(t, path.join(WWW, f));
    } catch {}
  }
}
appSync(); setInterval(appSync, 10 * 60e3).unref();
// ---------- Login (nur du kommst rein) ----------
const LOGIN_HTML = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="theme-color" content="#05080b">
<link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="apple-touch-icon.png"><title>JARVIS</title>
<style>*{box-sizing:border-box;margin:0}body{min-height:100vh;display:grid;place-items:center;background:radial-gradient(ellipse 90% 40% at 50% 0%,rgba(200,170,110,.12),transparent 70%),#05080b;color:#f2f6f8;font-family:-apple-system,system-ui,sans-serif;padding:24px}
form{width:100%;max-width:340px;text-align:center}img{width:88px;height:88px;border-radius:22px;margin-bottom:22px;box-shadow:0 10px 40px rgba(0,0,0,.6)}h1{font:600 22px -apple-system,system-ui;margin-bottom:6px}p{color:#7d8a94;font-size:14px;margin-bottom:22px}
input{width:100%;font:16px -apple-system,system-ui;color:#fff;background:#121a20;border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:14px;outline:none;text-align:center}input:focus{border-color:rgba(200,170,110,.6)}
button{width:100%;margin-top:10px;font:600 16px -apple-system,system-ui;color:#1a1407;background:linear-gradient(90deg,#c9a25a,#f0d9a0,#c9a25a);border:0;border-radius:14px;padding:14px}#e{color:#ff6b5f;font-size:13px;min-height:18px;margin-top:12px}</style></head>
<body><form id="f"><img src="apple-touch-icon.png" alt=""><h1>Willkommen zurück</h1><p>Privat. Nur mit deinem Passwort.</p><input id="p" type="password" autocomplete="current-password" placeholder="Passwort" autofocus><button>Entsperren</button><div id="e"></div></form>
<script>f.onsubmit=async e=>{e.preventDefault();const r=await fetch("api/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({pw:p.value,name:navigator.userAgent.includes("iPhone")?"iPhone":"Browser"})});if(r.ok){location.replace("./")}else{const j=await r.json().catch(()=>({}));document.getElementById("e").textContent=j.error||"Falsch.";p.value=""}}</script></body></html>`;
function cookieDev(req) {
  const m = /(?:^|;\s*)jv=([A-Za-z0-9_-]{40,})/.exec(req.headers.cookie || ""); if (!m) return null;
  const h = sha(m[1]); return load("devices", []).find(x => x.web && crypto.timingSafeEqual(Buffer.from(x.h), Buffer.from(h))) || null;
}
function serveApp(req, res, p) {
  const f = p === "/" ? "index.html" : p.slice(1);
  if (f === "login") { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" }); res.end(LOGIN_HTML); return true; }
  if (!APPFILES[f]) return false;
  if (!PUBLIC.has(f) && !cookieDev(req)) {
    if (f === "index.html") { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" }); res.end(LOGIN_HTML); return true; }
    send(res, 401, { error: "nicht angemeldet" }); return true;
  }
  let b; try { b = fs.readFileSync(path.join(WWW, f)); } catch { if (f !== "index.html") return false; b = Buffer.from("<!doctype html><meta charset=utf-8><title>JARVIS</title><p style='font-family:system-ui;padding:40px'>JARVIS startet … in 1 Minute neu laden.</p>"); }
  res.writeHead(200, { "content-type": APPFILES[f], "cache-control": "no-cache", "x-content-type-options": "nosniff", "x-frame-options": "DENY",
    "referrer-policy": "no-referrer", "permissions-policy": "microphone=(self), camera=(), geolocation=()" });
  res.end(req.method === "HEAD" ? undefined : b); return true;
}

// ---------- HTTP ----------
function cors(req, res) {
  const o = req.headers.origin;
  if (o && ORIGINS.includes(o)) {
    res.setHeader("Access-Control-Allow-Origin", o);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "authorization,content-type");
    res.setHeader("Access-Control-Allow-Methods", "GET,PUT,POST,OPTIONS");
    res.setHeader("Access-Control-Max-Age", "600");
  }
}
function send(res, code, obj) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(obj));
}
function body(req) {
  return new Promise((ok, bad) => {
    let n = 0; const c = [];
    req.on("data", d => { n += d.length; if (n > MAX_BODY) { bad(new Error("zu groß")); req.destroy(); } else c.push(d); });
    req.on("end", () => { try { ok(c.length ? JSON.parse(Buffer.concat(c).toString("utf8")) : {}); } catch { bad(new Error("kein JSON")); } });
    req.on("error", bad);
  });
}
function auth(req) {
  const m = /^Bearer ([A-Za-z0-9_-]{40,})$/.exec(req.headers.authorization || ""); if (!m) return null;
  const h = sha(m[1]), devs = load("devices", []), d = devs.find(x => crypto.timingSafeEqual(Buffer.from(x.h), Buffer.from(h)));
  if (d && (!d.last || Date.now() - d.last > 600e3)) { d.last = Date.now(); save("devices", devs); }
  return d || null;
}

const server = http.createServer(async (req, res) => {
  const ip = req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress;
  cors(req, res);
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, "http://x");
  try {
    if (url.pathname === "/api/health") return send(res, 200, { ok: true, name: "JARVIS" });
    if (!url.pathname.startsWith("/api/") && (req.method === "GET" || req.method === "HEAD")) { if (serveApp(req, res, url.pathname)) return; return send(res, 404, { error: "unbekannt" }); }

    if (url.pathname === "/api/login" && req.method === "POST") {
      if (limited("login:" + ip, 5, 900e3) || limited("login:all", 30, 3600e3)) return send(res, 429, { error: "Zu viele Versuche. In 15 Minuten nochmal." });
      const lg = load("login", null); if (!lg) return send(res, 403, { error: "Noch kein Passwort gesetzt." });
      let b = {}; try { b = await body(req); } catch { return send(res, 400, { error: "kein JSON" }); }
      const h = crypto.scryptSync(String(b.pw || ""), lg.salt, 64);
      if (!crypto.timingSafeEqual(h, Buffer.from(lg.h, "hex"))) return send(res, 403, { error: "Passwort falsch." });
      const token = crypto.randomBytes(32).toString("base64url"), id = crypto.randomBytes(4).toString("hex");
      const devs = load("devices", []); devs.push({ id, web: true, name: String(b.name || "Browser").slice(0, 40), h: sha(token), at: Date.now() }); save("devices", devs);
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "set-cookie": `jv=${token}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict` });
      return res.end(JSON.stringify({ ok: true }));
    }

    if (url.pathname === "/api/pair" && req.method === "POST") {
      if (limited("pair:" + ip, 5, 3600e3)) return send(res, 429, { error: "Zu viele Versuche. Später nochmal." });
      const b = await body(req), code = String(b.code || "").toUpperCase().trim();
      const p = load("pair", []), i = p.findIndex(x => x.exp > Date.now() && x.h === sha(code));
      if (i < 0) return send(res, 403, { error: "Code falsch oder abgelaufen." });
      p.splice(i, 1); save("pair", p);
      const token = crypto.randomBytes(32).toString("base64url"), id = crypto.randomBytes(4).toString("hex");
      const devs = load("devices", []); devs.push({ id, name: String(b.name || "Gerät").slice(0, 40), h: sha(token), at: Date.now() }); save("devices", devs);
      return send(res, 200, { token, id });
    }

    // Apple Health (iPhone-Kurzbefehl) – eigener Schlüssel, darf NUR Gesundheitsdaten schreiben
    if (url.pathname === "/api/health/in" && req.method === "POST") {
      const m = /^Bearer (hk_[A-Za-z0-9_-]{20,})$/.exec(req.headers.authorization || "") || /^(hk_[A-Za-z0-9_-]{20,})$/.exec(String(url.searchParams.get("k") || ""));
      const hk = load("healthkey", null);
      if (!m || !hk || !crypto.timingSafeEqual(Buffer.from(hk.h), Buffer.from(sha(m[1])))) { limited("bad:" + ip, 30, 600e3); return send(res, 401, { error: "Schlüssel falsch." }); }
      if (limited("hk:" + ip, 60, 3600e3)) return send(res, 429, { error: "Zu oft." });
      let b = {}; try { b = await body(req); } catch { return send(res, 400, { error: "kein JSON" }); }
      const n = v => { let t = String(v == null ? "" : v).replace(/[^0-9.,\-]/g, ""); if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, ""); t = t.replace(",", "."); const x = parseFloat(t); return isFinite(x) ? Math.round(x * 10) / 10 : null; };
      const hkData = { steps: n(b.steps), sleep: n(b.sleep), kcal: n(b.kcal), protein: n(b.protein), active: n(b.active), workout: n(b.workout), weight: n(b.weight), at: Date.now() };
      if (hkData.sleep != null && hkData.sleep > 24) hkData.sleep = Math.round(hkData.sleep / 6) / 10; // Minuten -> Stunden
      const bz = berlin(), day = Math.round((Date.UTC(bz.y, bz.m - 1, bz.d) - Date.UTC(2026, 9, 30)) / 864e5) + 1;
      const st = load("state", { ts: 0, data: null }); if (!st.data) return send(res, 409, { error: "Noch keine App-Daten." });
      const D = st.data; D.days = D.days || {}; const dd = D.days[day] = D.days[day] || { h: {} }; dd.h = dd.h || {};
      dd.hk = Object.assign(dd.hk || {}, Object.fromEntries(Object.entries(hkData).filter(([, v]) => v != null)));
      if (dd.hk.steps >= 8000) dd.h.steps = true;
      if (dd.hk.sleep >= 7) dd.h.sleep = true;
      if (dd.hk.protein >= ((D.settings && D.settings.protein) || 160)) dd.h.protein = true;
      if (dd.hk.workout >= 25) dd.h.train = true;
      if (dd.hk.weight && !dd.weight) dd.weight = dd.hk.weight;
      const ts = Date.now(); D._ts = ts; save("state", { ts, data: D, by: "health" });
      return send(res, 200, { ok: true, tag: day, gespeichert: dd.hk });
    }
    const dev = auth(req);
    if (!dev) { limited("bad:" + ip, 30, 600e3); return send(res, 401, { error: "Nicht gekoppelt." }); }
    if (limited("dev:" + dev.id, 240, 600e3)) return send(res, 429, { error: "Zu viele Anfragen." });

    if (url.pathname === "/api/state" && req.method === "GET") {
      const s = load("state", null); return send(res, 200, s || { ts: 0, data: null });
    }
    if (url.pathname === "/api/state" && req.method === "PUT") {
      const b = await body(req), cur = load("state", { ts: 0 });
      if (!b || typeof b.ts !== "number" || typeof b.data !== "object") return send(res, 400, { error: "ungültig" });
      if (b.ts < (cur.ts || 0)) return send(res, 409, cur);           // anderes Gerät war neuer
      if (cur && cur.data) { const h = new Date().toISOString().slice(0, 13); const bk = load("backups", []); if (!bk.length || bk[bk.length - 1].h !== h) { bk.push({ h, ts: cur.ts, data: cur.data }); save("backups", bk.slice(-48)); } }
      save("state", { ts: b.ts, data: b.data, by: dev.id }); return send(res, 200, { ok: true, ts: b.ts });
    }
    if (url.pathname === "/api/tts/status" && req.method === "GET") {
      return send(res, 200, { ok: edgeOk() || !!elKey() || !!oaKey(), openai: !!oaKey(), edge: edgeOk(), eleven: !!elKey() && Date.now() > elDeadUntil, hear: !!(groqKey() || oaKey() || elKey()) });
    }
    if (url.pathname === "/api/pair/new" && req.method === "POST") {
      if (limited("pairnew:" + dev.id, 6, 3600e3)) return send(res, 429, { error: "Zu viele Codes. Später nochmal." });
      return send(res, 200, { code: newPairCode(), exp: 15 });
    }
    if (url.pathname === "/api/voices" && req.method === "GET") {
      const cur = voiceId(); let voices = (oaKey() ? OA_VOICES.map(x => ({ ...x, cat: "openai" })) : []).concat(edgeOk() ? EDGE_VOICES.map(x => ({ ...x, name: x.name + " · gratis", cat: "gratis" })) : []);
      if (elKey()) { try { const r = await fetch("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": elKey() } });
        if (r.ok) { const j = await r.json(); voices = voices.concat((j.voices || []).map(v => ({ id: v.voice_id, name: v.name + " (ElevenLabs)", cat: v.category })).slice(0, 60)); } } catch {} }
      return send(res, 200, { current: cur, voices });
    }
    if (url.pathname === "/api/voice" && req.method === "PUT") {
      const b = await body(req), id = String((b && b.id) || "").trim();
      if (!/^[A-Za-z0-9]{10,40}$/.test(id) && !EDGE_VOICES.some(x => x.id === id) && !OA_VOICES.some(x => x.id === id)) return send(res, 400, { error: "Voice-ID ungültig." });
      save("voice", { id, by: dev.id, at: Date.now() }); return send(res, 200, { ok: true, id });
    }
    if (url.pathname === "/api/stt" && req.method === "POST") {
      if (limited("stt:" + dev.id, 60, 600e3)) return send(res, 429, { error: "Kurz Pause." });
      const audio = await new Promise((ok, bad) => { let n = 0; const c = []; req.on("data", d => { n += d.length; if (n > 8 * 1024 * 1024) { bad(new Error("zu groß")); req.destroy(); } else c.push(d); }); req.on("end", () => ok(Buffer.concat(c))); req.on("error", bad); });
      if (audio.length < 1000) return send(res, 200, { text: "" });
      const ct = String(req.headers["content-type"] || "audio/webm").split(";")[0];
      const fname = "rec." + (ct.includes("mp4") ? "mp4" : ct.includes("ogg") ? "ogg" : "webm");
      let err = "Kein Hör-Dienst eingerichtet.";
      if (groqKey()) {
        const fd = new FormData(); fd.append("model", "whisper-large-v3-turbo"); fd.append("language", "de"); fd.append("response_format", "json"); fd.append("temperature", "0");
        fd.append("file", new Blob([audio], { type: ct }), fname);
        try { const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", { method: "POST", headers: { authorization: "Bearer " + groqKey() }, body: fd });
          const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch {}
          if (r.ok) return send(res, 200, { text: String(j.text || "").trim() }); err = "Hören (Groq): " + t.slice(0, 140); } catch (e) { err = "Hören (Groq): " + e.message; }
      }
      if (oaKey()) {
        const fd = new FormData(); fd.append("model", "gpt-4o-mini-transcribe"); fd.append("language", "de"); fd.append("response_format", "json");
        fd.append("file", new Blob([audio], { type: ct }), fname);
        try { const r = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { authorization: "Bearer " + oaKey() }, body: fd });
          const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch {}
          if (r.ok) return send(res, 200, { text: String(j.text || "").trim() }); err = "Hören (OpenAI): " + t.slice(0, 140); } catch (e) { err = "Hören (OpenAI): " + e.message; }
      }
      if (elKey()) {
        const fd = new FormData(); fd.append("model_id", "scribe_v1"); fd.append("language_code", "deu"); fd.append("tag_audio_events", "false");
        fd.append("file", new Blob([audio], { type: ct }), fname);
        try { const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": elKey() }, body: fd });
          const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch {}
          if (r.ok) return send(res, 200, { text: String(j.text || "").trim() }); err = /quota|credit/i.test(t) ? "ElevenLabs-Guthaben leer – Groq-Schlüssel einrichten." : "Hören: " + t.slice(0, 140); } catch (e) { err = "Hören: " + e.message; }
      }
      return send(res, 502, { error: err });
    }
    if (url.pathname === "/api/greet" && req.method === "POST") {
      if (limited("greet:" + dev.id, 10, 600e3)) return send(res, 429, { error: "Kurz Pause." });
      const text = await greetText(), buf = await ttsBuffer(text);
      if (!buf) return send(res, 200, { text });
      res.writeHead(200, { "content-type": "audio/mpeg", "content-length": buf.length, "cache-control": "no-store", "x-jarvis-text": encodeURIComponent(text).slice(0, 2000) }); return res.end(buf);
    }
    if (url.pathname === "/api/tts" && req.method === "POST") {
      if (limited("tts:" + dev.id, 80, 600e3)) return send(res, 429, { error: "Kurz Pause." });
      const b = await body(req), text = String(b.text || "").replace(/\[[^\]]*\]/g, "").slice(0, 600).trim();
      if (!text) return send(res, 400, { error: "leer" });
      const buf = await ttsBuffer(text);
      if (!buf) return send(res, 502, { error: "Stimme: " + (lastTtsErr || "nicht verfügbar") });
      res.writeHead(200, { "content-type": "audio/mpeg", "content-length": buf.length, "cache-control": "no-store" }); return res.end(buf);
    }
    if (url.pathname === "/api/push/key" && req.method === "GET") {
      return send(res, 200, { key: VAPID && webpush ? VAPID.publicKey : null });
    }
    if (url.pathname === "/api/push/sub" && req.method === "POST") {
      const b = await body(req); if (!b || !b.sub || !b.sub.endpoint) return send(res, 400, { error: "ungültig" });
      const subs = load("subs", []).filter(x => x.sub.endpoint !== b.sub.endpoint && x.dev !== dev.id);
      subs.push({ dev: dev.id, sub: b.sub, at: Date.now() }); save("subs", subs);
      return send(res, 200, { ok: true });
    }
    if (url.pathname === "/api/push/test" && req.method === "POST") {
      const n = await proactive("Test: Begrüße den Boss kurz und sag, dass Push jetzt läuft."); return send(res, 200, { sent: n });
    }
    if (url.pathname === "/api/health/key" && req.method === "POST") {
      const key = "hk_" + crypto.randomBytes(24).toString("base64url"); save("healthkey", { h: sha(key), at: Date.now(), by: dev.id });
      return send(res, 200, { key, url: "/api/health/in" });
    }
    if (url.pathname === "/api/memory" && req.method === "GET") return send(res, 200, { items: load("memory", []) });
    if (url.pathname === "/api/memory" && req.method === "POST") {
      const b = await body(req), mem = load("memory", []);
      if (b.add) { const t = String(b.add).replace(/\s+/g, " ").trim().slice(0, 300); if (t && !mem.some(x => x.t.toLowerCase() === t.toLowerCase())) mem.push({ id: crypto.randomBytes(4).toString("hex"), t, cat: String(b.cat || "allgemein").slice(0, 30), at: Date.now() }); }
      if (b.forget) { const q = String(b.forget).toLowerCase(); for (let i = mem.length - 1; i >= 0; i--) if (mem[i].id === b.forget || mem[i].t.toLowerCase().includes(q)) mem.splice(i, 1); }
      save("memory", mem.slice(-400)); return send(res, 200, { ok: true, count: mem.length });
    }
    if (url.pathname === "/api/claude" && req.method === "POST") {
      if (limited("claude:" + dev.id, 60, 600e3)) return send(res, 429, { error: "Kurz Pause, Boss." });
      const b = await body(req);
      const payload = {
        model: MODELS.includes(b.model) ? b.model : MODELS[0],
        max_tokens: Math.min(+b.max_tokens || 700, MAX_TOKENS),
        system: (typeof b.system === "string" ? b.system.slice(0, 200000) : "") + memoryBlock(),
        messages: Array.isArray(b.messages) ? b.messages.slice(-40) : [],
        tools: Array.isArray(b.tools) ? b.tools.slice(0, 16) : undefined
      };
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", headers: { "content-type": "application/json", "x-api-key": APIKEY, "anthropic-version": "2023-06-01" },
        body: JSON.stringify(payload)
      });
      const t = await r.text();
      if (!r.ok && /credit balance|billing/i.test(t)) lowCredit("Claude (Gehirn)", "console.anthropic.com → Billing");
      res.writeHead(r.status, { "content-type": "application/json", "cache-control": "no-store" }); return res.end(t);
    }
    return send(res, 404, { error: "unbekannt" });
  } catch (e) { return send(res, 400, { error: String(e && e.message || e).slice(0, 200) }); }
});
server.listen(PORT, "127.0.0.1", () => console.log("JARVIS läuft auf 127.0.0.1:" + PORT));
