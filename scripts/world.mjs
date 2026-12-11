// Holt Weltlage, Viral, Tech, Wetten und Finanzen und schreibt sie nach world.json.
// Läuft per GitHub Actions alle 30 Minuten. Jede Quelle ist einzeln abgesichert:
// fällt eine aus, bleibt der letzte Stand dieser Quelle erhalten.
import { readFile, writeFile } from "node:fs/promises";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url, type = "json") {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept": type === "json" ? "application/json" : "*/*" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return type === "json" ? r.json() : r.text();
}

// ---------- Übersetzung (EN -> DE), best effort ----------
async function translate(texts) {
  const out = [];
  for (const t of texts) {
    try {
      const j = await get(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=de&dt=t&q=${encodeURIComponent(t)}`);
      out.push(j[0].map(x => x[0]).join("") || t);
    } catch { out.push(t); }
    await sleep(150);
  }
  return out;
}

// ---------- Orte für den Globus ----------
const PLACES = {
  "Deutschland|Germany|German|Berlin|Bundestag|Merz": [51.2, 10.4], "Österreich|Austria": [47.6, 14.1], "Schweiz|Switzerland|Swiss": [46.8, 8.2],
  "Frankreich|France|French|Paris|Macron": [46.6, 2.4], "Italien|Italy|Italian|Rom|Rome": [42.8, 12.6], "Spanien|Spain|Spanish|Madrid": [40.2, -3.6],
  "Portugal": [39.6, -8], "Großbritannien|Britain|British|UK|London|England": [53, -1.5], "Irland|Ireland": [53.2, -8],
  "Niederlande|Netherlands|Dutch": [52.2, 5.5], "Belgien|Belgium|Brüssel|Brussels|EU": [50.8, 4.4], "Polen|Poland|Polish": [52, 19.4],
  "Tschechien|Czech": [49.8, 15.5], "Ungarn|Hungary|Orban": [47.2, 19.4], "Rumänien|Romania": [45.9, 24.9], "Griechenland|Greece|Greek": [39.1, 22],
  "Schweden|Sweden": [62, 15], "Norwegen|Norway": [61, 9], "Finnland|Finland": [64, 26], "Dänemark|Denmark|Grönland|Greenland": [56, 10],
  "Ukraine|Ukrainian|Kiew|Kyiv|Selenskyj|Zelensky": [49, 31.4], "Russland|Russia|Russian|Moskau|Moscow|Kreml|Kremlin|Putin": [55.7, 37.6],
  "Belarus": [53.7, 28], "Türkei|Turkey|Turkish|Erdogan": [39, 35], "Israel|Israeli|Netanjahu|Netanyahu": [31.4, 35],
  "Gaza|Hamas|Palästin|Palestin": [31.4, 34.4], "Libanon|Lebanon|Hisbollah|Hezbollah": [33.9, 35.8], "Syrien|Syria": [35, 38.5],
  "Iran|Iranian|Teheran|Tehran": [32.4, 53.7], "Irak|Iraq": [33.2, 43.7], "Saudi": [23.9, 45], "Jemen|Yemen|Huthi|Houthi": [15.6, 48],
  "Ägypten|Egypt": [26.8, 30.8], "Libyen|Libya": [27, 17], "Sudan": [15.5, 30], "Äthiopien|Ethiopia": [9, 40], "Kenia|Kenya": [0.2, 37.9],
  "Nigeria": [9.1, 8.7], "Südafrika|South Africa": [-30.6, 22.9], "Kongo|Congo": [-2.9, 23.6], "Marokko|Morocco": [31.8, -7.1],
  "Indien|India|Indian|Modi": [21, 78], "Pakistan": [30.4, 69.3], "Afghanistan|Taliban": [33.9, 67.7],
  "China|Chinese|Peking|Beijing|Xi Jinping": [35.9, 104.2], "Taiwan": [23.7, 121], "Japan|Japanese|Tokio|Tokyo": [36.2, 138.3],
  "Südkorea|South Korea|Seoul": [36.5, 127.9], "Nordkorea|North Korea|Kim Jong": [40.3, 127.5], "Vietnam": [14.1, 108.3],
  "Thailand": [15.9, 100.9], "Indonesien|Indonesia": [-2.5, 118], "Philippinen|Philippines": [12.9, 121.8],
  "Australien|Australia": [-25.3, 133.8], "Neuseeland|New Zealand": [-41, 174.9],
  "USA|US |U.S.|America|Washington|Trump|White House|Weißes Haus|Kongress|Congress": [38.9, -77], "Kanada|Canada": [56.1, -106.3],
  "Mexiko|Mexico": [23.6, -102.6], "Brasilien|Brazil": [-14.2, -51.9], "Argentinien|Argentina|Milei": [-38.4, -63.6],
  "Venezuela|Maduro": [6.4, -66.6], "Kolumbien|Colombia": [4.6, -74.3], "Chile": [-35.7, -71.5], "Kuba|Cuba": [21.5, -77.8],
  "Bayern|Bavaria|München|Munich": [48.14, 11.58], "Augsburg": [48.37, 10.9]
};
const RX = Object.entries(PLACES).map(([k, ll]) => [new RegExp(`(^|[^A-Za-zÄÖÜäöüß])(${k.split("|").map(t => t.replace(/\./g, "\\.") + (t.trim().length <= 3 ? "(?![A-Za-z])" : "")).join("|")})`), k.split("|")[0], ll]);
function place(title) {
  let best = null, bi = 1e9;
  for (const [rx, name, ll] of RX) { const m = rx.exec(title); if (m && m.index < bi) { bi = m.index; best = { name, ll } } }
  return best;
}
const jitter = () => (Math.random() - .5) * 1.6;
function gdeltTime(s) { const m = s && s.match(/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)/); return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z` : null }
function dedupe(list, key = a => a.title.toLowerCase().replace(/[^a-zäöüß0-9]/g, "").slice(0, 40)) {
  const seen = new Set(); return list.filter(a => { const k = key(a); if (seen.has(k)) return false; seen.add(k); return true });
}

// ---------- RSS ----------
const unent = t => t.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<[^>]+>/g, "").trim();
const tag = (x, t) => { const m = x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)); return m ? unent(m[1]) : "" };
async function rss(url) {
  const x = await get(url, "text");
  return [...x.matchAll(/<item[\s>][\s\S]*?<\/item>/g)].map(m => m[0]).map(it => ({ title: tag(it, "title"), url: tag(it, "link"), src: tag(it, "source") || new URL(url).hostname.replace(/^www\./, ""), at: (() => { const d = new Date(tag(it, "pubDate")); return isNaN(d) ? null : d.toISOString() })(), traffic: tag(it, "ht:approx_traffic"), news: tag(it, "ht:news_item_title") }));
}
// Google-News-Titel enden auf " - Quelle"
const gn = a => { const m = a.title.match(/^(.*) - ([^-]+)$/); return m ? { ...a, title: m[1].trim(), src: m[2].trim() } : a };

// ---------- Quellen ----------
async function gdelt(query, n) {
  const u = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}&mode=artlist&maxrecords=${n}&format=json&timespan=24h&sort=hybridrel`;
  const j = await get(u);
  return dedupe((j.articles || []).filter(a => a.title && a.url));
}
const asNews = a => { const p = place(a.title); return { title: a.title, url: a.url, src: a.domain, at: gdeltTime(a.seendate), place: p ? p.name : null, lat: p ? p.ll[0] + jitter() : null, lng: p ? p.ll[1] + jitter() : null } };

const S = {};
const asItem = a => { const p = place(a.title); return { ...a, place: p ? p.name : null, lat: p ? p.ll[0] + jitter() : null, lng: p ? p.ll[1] + jitter() : null } };
S.news = async () => {
  const a = (await rss("https://news.google.com/rss?hl=de&gl=DE&ceid=DE:de")).map(gn);
  return dedupe(a).slice(0, 25).map(asItem);
};
S.intl = async () => {
  const a = (await rss("https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-US&gl=US&ceid=US:en")).map(gn);
  const top = dedupe(a).slice(0, 20).map(asItem);
  const de = await translate(top.map(x => x.title));
  top.forEach((x, i) => { x.orig = x.title; x.title = de[i] });
  return top;
};
S.viral = async () => {
  const subs = ["interestingasfuck", "nextfuckinglevel", "Damnthatsinteresting", "worldnews"];
  const out = [];
  for (const s of subs) {
    try {
      const j = await get(`https://www.reddit.com/r/${s}/top.json?t=day&limit=4&raw_json=1`);
      for (const c of j.data.children) { const d = c.data; if (d.over_18 || d.stickied) continue; out.push({ title: d.title, url: "https://www.reddit.com" + d.permalink, src: "r/" + s, score: d.score, at: new Date(d.created_utc * 1000).toISOString() }) }
    } catch {}
    await sleep(800);
  }
  if (!out.length) {
    // Fallback: was Deutschland und die USA heute googeln
    const de = await rss("https://trends.google.com/trending/rss?geo=DE"), us = await rss("https://trends.google.com/trending/rss?geo=US");
    const mix = [...de.slice(0, 6).map(x => ({ ...x, src: "Google Trends DE" })), ...us.slice(0, 4).map(x => ({ ...x, src: "Google Trends USA" }))];
    const tr = await translate(mix.map(x => x.news || ""));
    return mix.map((x, i) => ({ title: x.news ? `${x.title}: ${tr[i]}` : x.title, url: `https://www.google.com/search?q=${encodeURIComponent(x.title)}`, src: x.src + (x.traffic ? ` · ${x.traffic} Suchen` : ""), at: x.at }));
  }
  out.sort((a, b) => b.score - a.score);
  const top = out.slice(0, 10), de = await translate(top.map(x => x.title));
  top.forEach((x, i) => { x.orig = x.title; x.title = de[i] });
  return top;
};
S.tech = async () => {
  const j = await get("https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=12");
  const top = j.hits.filter(h => h.title).map(h => ({ title: h.title, url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`, src: h.url ? new URL(h.url).hostname.replace(/^www\./, "") : "news.ycombinator.com", score: h.points, at: h.created_at }));
  const de = await translate(top.map(x => x.title));
  top.forEach((x, i) => { x.orig = x.title; x.title = de[i] });
  return top.slice(0, 10);
};
S.bets = async () => {
  const j = await get("https://gamma-api.polymarket.com/events?active=true&closed=false&order=volume24hr&ascending=false&limit=20");
  const out = [];
  for (const e of j) {
    const mk = (e.markets || []).filter(m => m.outcomePrices && !m.closed);
    if (!mk.length) continue;
    let q, p;
    if (mk.length === 1) { const pr = JSON.parse(mk[0].outcomePrices); q = e.title; p = { label: "Ja", pct: Math.round(+pr[0] * 100) } }
    else { const best = mk.map(m => ({ m, y: +JSON.parse(m.outcomePrices)[0] })).sort((a, b) => b.y - a.y)[0]; q = e.title; p = { label: best.m.groupItemTitle || best.m.question, pct: Math.round(best.y * 100) } }
    out.push({ title: q, lead: p.label, pct: p.pct, vol: Math.round(+e.volume24hr || 0), url: `https://polymarket.com/event/${e.slug}` });
    if (out.length >= 8) break;
  }
  const de = await translate(out.map(x => x.title)), dl = await translate(out.map(x => x.lead));
  out.forEach((x, i) => { x.title = de[i]; x.lead = dl[i] });
  return out;
};
S.quakes = async () => {
  const j = await get("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson");
  return j.features.slice(0, 20).map(f => ({ title: `Erdbeben M${f.properties.mag.toFixed(1)} · ${f.properties.place}`, url: f.properties.url, src: "USGS", at: new Date(f.properties.time).toISOString(), place: "Erdbeben", lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] }));
};
S.indices = async () => {
  const L = [["^GDAXI", "DAX"], ["^GSPC", "S&P 500"], ["^IXIC", "Nasdaq"], ["GC=F", "Gold"], ["BZ=F", "Öl (Brent)"], ["EURUSD=X", "EUR/USD"]];
  const out = [];
  for (const [s, n] of L) {
    try {
      let j; try { j = await get(`https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=1mo&interval=1d`) } catch { j = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=1mo&interval=1d`) }
      const r = j.chart.result[0], c = r.indicators.quote[0].close.filter(v => v != null), m = r.meta;
      const last = m.regularMarketPrice ?? c[c.length - 1], prev = m.chartPreviousClose && c.length < 2 ? m.chartPreviousClose : c[c.length - 2];
      out.push({ name: n, sym: s.replace(/[\^=]|F$|X$/g, ""), price: last, chg: prev ? (last / prev - 1) * 100 : null, cur: m.currency, spark: c.slice(-22) });
    } catch {}
    await sleep(300);
  }
  if (!out.length) {
    const ST = [["^dax", "DAX", "EUR"], ["^spx", "S&P 500", "USD"], ["^ndq", "Nasdaq", "USD"], ["xauusd", "Gold", "USD"], ["eurusd", "EUR/USD", "USD"]];
    for (const [s, n, cur] of ST) {
      try {
        const csv = await get(`https://stooq.com/q/d/l/?s=${s}&i=d`, "text");
        const c = csv.trim().split("\n").slice(1).map(l => +l.split(",")[4]).filter(v => v > 0).slice(-22);
        if (c.length > 1) out.push({ name: n, price: c[c.length - 1], chg: (c[c.length - 1] / c[c.length - 2] - 1) * 100, cur, spark: c });
      } catch {}
    }
  }
  if (!out.length) throw new Error("indizes leer");
  return out;
};
const cg = path => get(`https://api.coingecko.com/api/v3/${path}`);
S.crypto = async () => cg("coins/markets?vs_currency=eur&ids=bitcoin,ethereum,solana,ripple&sparkline=true&price_change_percentage=24h").then(j => j.map(c => ({ name: c.name, sym: c.symbol, price: c.current_price, chg: c.price_change_percentage_24h, spark: (c.sparkline_in_7d?.price || []).filter((_, i) => i % 6 === 0) })));
S.meme = async () => { await sleep(2500); return cg("coins/markets?vs_currency=eur&category=meme-token&order=market_cap_desc&per_page=6&sparkline=true&price_change_percentage=24h").then(j => j.map(c => ({ name: c.name, sym: c.symbol, price: c.current_price, chg: c.price_change_percentage_24h, spark: (c.sparkline_in_7d?.price || []).filter((_, i) => i % 6 === 0) }))) };
S.trend = async () => { await sleep(2500); return cg("search/trending").then(j => (j.coins || []).slice(0, 8).map(c => ({ sym: c.item.symbol, name: c.item.name, chg: c.item.data?.price_change_percentage_24h?.eur ?? null }))) };
S.fg = async () => get("https://api.alternative.me/fng/?limit=1").then(j => ({ value: +j.data[0].value, label: j.data[0].value_classification }));

// ---------- Lauf ----------
let old = {};
try { old = JSON.parse(await readFile("world.json", "utf8")) } catch {}
const out = { at: new Date().toISOString(), ok: {} };
for (const [k, fn] of Object.entries(S)) {
  try { out[k] = await fn(); out.ok[k] = true; console.log("ok", k, Array.isArray(out[k]) ? out[k].length : "") }
  catch (e) { out[k] = old[k] ?? null; out.ok[k] = false; (out.err ||= {})[k] = String(e.message).slice(0, 160); console.log("FEHLER", k, e.message) }
}
await writeFile("world.json", JSON.stringify(out));
console.log("world.json geschrieben");
