// Holt den Apple/iCloud-Kalender (öffentlicher Link in der Cloudflare-Variable CAL_URL) und gibt Termine als JSON zurück.
const TZ = "Europe/Berlin";
const fmt = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
function conv(line) {
  const v = line.slice(line.indexOf(":") + 1).trim();
  if (/VALUE=DATE[:;]/.test(line) || /^\d{8}$/.test(v)) return { d: `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`, time: "" };
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/);
  if (!m) return null;
  if (v.endsWith("Z")) {
    const s = fmt.format(new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5])));
    return { d: s.slice(0, 10), time: s.slice(11, 16) };
  }
  return { d: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
}
export async function onRequestGet({ env }) {
  if (!env.CAL_URL) return Response.json({ ok: false, err: "CAL_URL fehlt" });
  const url = env.CAL_URL.replace(/^webcal:/, "https:");
  const r = await fetch(url, { cf: { cacheTtl: 300 } });
  if (!r.ok) return Response.json({ ok: false, err: "Kalender nicht erreichbar" });
  const txt = (await r.text()).replace(/\r?\n[ \t]/g, "");
  const now = fmt.format(new Date()).slice(0, 10);
  const lim = fmt.format(new Date(Date.now() + 21 * 864e5)).slice(0, 10);
  const ev = [];
  for (const b of txt.split("BEGIN:VEVENT").slice(1)) {
    const L = b.split(/\r?\n/);
    const st = L.find(l => l.startsWith("DTSTART"));
    const su = L.find(l => l.startsWith("SUMMARY"));
    const c = st && conv(st);
    if (!c || c.d < now || c.d > lim) continue;
    ev.push({ ...c, t: su ? su.slice(su.indexOf(":") + 1).replace(/\\([,;n\\])/g, "$1").trim() : "Termin" });
  }
  ev.sort((a, b) => (a.d + a.time).localeCompare(b.d + b.time));
  return Response.json({ ok: true, ev }, { headers: { "cache-control": "no-store" } });
}
