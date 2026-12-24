// Early-warning monitor. Node 18+, no dependencies.
// Env: BOT_TOKEN (bot API token), CHAT_ID (your chat id).
// Optional env: TELEGRAM_CHANNELS (comma-separated, overrides the default list),
//               HEARTBEAT_HOURS (send an "I'm alive" message every N hours; off if unset),
//               LOOP_MINUTES (how long --loop keeps checking), POLL_SECONDS (gap between checks).
// Usage: node monitor.mjs          one check
//        node monitor.mjs --loop   keep checking for LOOP_MINUTES (used by the workflow)
//        node monitor.mjs --test   send a test message
// State (already-seen posts, cooldowns, source health) is kept in state.json.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { newsMatch, tgMatch, normalize } from './rules.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;

// ---------- Tunable config ----------
export const CONFIG = {
  telegramChannels: (process.env.TELEGRAM_CHANNELS || 'VahidOnline')
    .split(',').map((s) => s.trim()).filter(Boolean),
  newsQueries: [
    // [query, hl, gl, ceid]. Google News has no Iran edition, so Persian queries return nothing.
    ['Iran (strike OR strikes OR airstrike OR attack OR explosion OR explosions OR blast) when:1h', 'en-US', 'US', 'US:en'],
  ],
  tgWindowMin: 90,         // ignore channel posts older than this (dedup is by post id)
  placeCooldownMin: 60,    // after a WATCH for a place, new eyewitness reports there wait this long
  reportCooldownHours: 24, // ...and follow-up news reports about it wait this long
  repostWindowHours: 24,   // a post whose text repeats an earlier alert is skipped
  newsWindowMin: 60,       // news items must be this fresh
  newsMinPublishers: 3,    // distinct outlets needed for a multi-source alert
  cooldownMin: 180,        // min gap between multi-source alerts...
  escalationFactor: 2,     // ...unless the outlet count has grown by this factor
  failAlertMin: 30,        // warn when a source has been failing this long
  fetchTimeoutMs: 15_000,
  seenMax: 2000,
  loopMinutes: Number(process.env.LOOP_MINUTES) || 330,
  pollSeconds: Number(process.env.POLL_SECONDS) || 180,
};

// ---------- Text helpers ----------
const ENTITIES = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&', nbsp: ' ' };

export const strip = (h) =>
  h.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ').trim();

// Short fingerprint of a post's opening, to catch the channel reposting the same text.
export const fingerprint = (s) => normalize(s).replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 80);

// ---------- Parsers ----------
// Public web preview of a channel (the bot API cannot read channels you do not admin).
export function parseChannel(html) {
  return html.split('tgme_widget_message_wrap').slice(1).map((blk) => {
    const id = blk.match(/data-post="([^"]+)"/)?.[1];
    const time = blk.match(/<time[^>]*datetime="([^"]+)"/)?.[1];
    const text = blk.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/)?.[1];
    return id && time && text
      ? { id, ts: Date.parse(time), text: strip(text), url: `https://t.me/${id}` }
      : null;
  }).filter(Boolean);
}

export function parseNews(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => {
    const pick = (tag) =>
      (it.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? '').replace(/<!\[CDATA\[|\]\]>/g, '');
    const publisher = strip(pick('source'));
    let title = strip(pick('title'));
    // Google News appends " - Publisher" to titles; drop it so it doesn't skew matching.
    if (publisher && title.endsWith(` - ${publisher}`)) title = title.slice(0, -(publisher.length + 3));
    return { title, link: pick('link').trim(), ts: Date.parse(pick('pubDate')), publisher };
  });
}

// ---------- Network ----------
async function getText(url) {
  const r = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (alert-monitor)' },
    signal: AbortSignal.timeout(CONFIG.fetchTimeoutMs),
  });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return r.text();
}

export function chunk(text, max = 4000) {
  const out = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  out.push(rest);
  return out;
}

async function send(text) {
  const { BOT_TOKEN, CHAT_ID } = process.env;
  for (const part of chunk(text)) {
    for (let attempt = 1; ; attempt++) {
      const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: CHAT_ID, text: part, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(CONFIG.fetchTimeoutMs),
      });
      if (r.ok) break;
      const body = await r.json().catch(() => ({}));
      const retryable = r.status === 429 || r.status >= 500;
      if (!retryable || attempt >= 3) {
        throw new Error(`sendMessage failed: HTTP ${r.status} ${body.description ?? ''}`.trim());
      }
      const wait = (body.parameters?.retry_after ?? 2 ** attempt) * 1000;
      await new Promise((res) => setTimeout(res, Math.min(wait, 30_000)));
    }
  }
}

// ---------- State ----------
export function loadState(file) {
  const base = {
    seen: [], lastNewsAlert: 0, lastNewsCount: 0, failures: {}, lastHeartbeat: 0,
    placeAlerts: {}, recentPosts: {},
  };
  if (!fs.existsSync(file)) return { ...base, fresh: true };
  try {
    const s = { ...base, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    // Older state files counted failures as a number of runs; start those over.
    for (const k of Object.keys(s.failures)) if (typeof s.failures[k] !== 'object') delete s.failures[k];
    return s;
  } catch (e) {
    console.error(`state.json unreadable, starting over: ${e.message}`);
    return { ...base, fresh: true };
  }
}

// Track how long each source has been failing; returns messages when one has been down
// for failAlertMin, and when it recovers after that.
function trackHealth(state, source, ok, err, now) {
  const f = state.failures[source];
  if (ok) {
    delete state.failures[source];
    return f?.alerted ? [`RECOVERED: ${source} is reachable again.`] : [];
  }
  const cur = state.failures[source] = f ?? { since: now, alerted: false };
  if (!cur.alerted && now - cur.since >= CONFIG.failAlertMin * MIN) {
    cur.alerted = true;
    return [`MONITOR PROBLEM: ${source} has been failing for ${Math.round((now - cur.since) / MIN)} min.\n` +
      `Last error: ${err}\nAlerts from this source are not working.`];
  }
  return [];
}

const ago = (now, ts) => `${Math.max(0, Math.round((now - ts) / MIN))} min ago`;

// ---------- One check ----------
export async function check(state, now = Date.now()) {
  const seen = new Set(state.seen);
  const alerts = [];
  const health = [];

  const [tgResults, newsResults] = await Promise.all([
    Promise.allSettled(CONFIG.telegramChannels.map((ch) => getText(`https://t.me/s/${ch}`))),
    Promise.allSettled(CONFIG.newsQueries.map(([q, hl, gl, ceid]) =>
      getText(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=${hl}&gl=${gl}&ceid=${ceid}`))),
  ]);

  // Forget old cooldown / repost entries.
  for (const [k, ts] of Object.entries(state.placeAlerts)) if (now - ts > CONFIG.reportCooldownHours * HOUR) delete state.placeAlerts[k];
  for (const [k, ts] of Object.entries(state.recentPosts)) {
    if (now - ts > CONFIG.repostWindowHours * HOUR) delete state.recentPosts[k];
  }

  // 1) Telegram channels: fast, single source, unverified
  CONFIG.telegramChannels.forEach((ch, i) => {
    const res = tgResults[i];
    const posts = res.status === 'fulfilled' ? parseChannel(res.value) : [];
    const ok = posts.length > 0; // empty = layout changed or blocked
    const err = res.status === 'rejected' ? res.reason?.message : 'no posts parsed (page layout changed?)';
    if (!ok) console.error(`telegram:${ch}: ${err}`);
    health.push(...trackHealth(state, `Telegram channel ${ch}`, ok, err, now));

    for (const p of posts.sort((a, b) => a.ts - b.ts)) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      // On the very first run just record what's there, don't replay old posts.
      if (state.fresh || now - p.ts > CONFIG.tgWindowMin * MIN) continue;
      const m = tgMatch(p.text);
      if (!m) continue;
      const fp = fingerprint(p.text);
      if (state.recentPosts[fp]) { console.log(`skip repost ${p.id}`); continue; }
      state.recentPosts[fp] = now;
      const last = state.placeAlerts[m.place];
      const quiet = m.kind === 'eyewitness' ? CONFIG.placeCooldownMin * MIN : CONFIG.reportCooldownHours * HOUR;
      if (last && now - last < quiet) { console.log(`skip ${p.id}: ${m.place} cooling down`); continue; }
      state.placeAlerts[m.place] = now;
      const label = m.kind === 'eyewitness' ? 'eyewitness reports' : 'report';
      alerts.push(`WATCH: ${m.place} (${label}, ${ch}, unverified, ${ago(now, p.ts)})\n${p.text.slice(0, 600)}\n${p.url}`);
    }
  });

  // 2) News: needs several independent outlets reporting a current attack
  const hits = new Map();
  CONFIG.newsQueries.forEach(([q], i) => {
    const res = newsResults[i];
    const ok = res.status === 'fulfilled';
    if (!ok) console.error(`news "${q}": ${res.reason?.message}`);
    health.push(...trackHealth(state, 'Google News', ok, res.reason?.message, now));
    if (!ok) return;
    for (const it of parseNews(res.value)) {
      if (!(now - it.ts < CONFIG.newsWindowMin * MIN)) continue;
      const m = newsMatch(it.title);
      if (!m) continue;
      const key = (it.publisher || it.link).toLowerCase();
      const prev = hits.get(key);
      if (!prev || it.ts > prev.ts) hits.set(key, it);
    }
  });

  if (hits.size >= CONFIG.newsMinPublishers) {
    const cooledDown = now - state.lastNewsAlert > CONFIG.cooldownMin * MIN;
    const escalated = !cooledDown && state.lastNewsCount > 0 &&
      hits.size >= state.lastNewsCount * CONFIG.escalationFactor;
    if (cooledDown || escalated) {
      const list = [...hits.values()].sort((a, b) => b.ts - a.ts).slice(0, 6)
        .map((i) => `- ${i.publisher || 'unknown'} (${ago(now, i.ts)}): ${i.title}\n  ${i.link}`)
        .join('\n');
      const head = escalated
        ? `ALERT UPDATE: now ${hits.size} outlets (was ${state.lastNewsCount})`
        : `ALERT: ${hits.size} outlets report an attack in the last ${CONFIG.newsWindowMin} min`;
      alerts.push(`${head}\n${list}`);
      state.lastNewsAlert = now;
      state.lastNewsCount = hits.size;
    }
  }

  // 3) Optional heartbeat so you know the monitor is still running.
  const hb = Number(process.env.HEARTBEAT_HOURS);
  if (hb > 0 && now - state.lastHeartbeat > hb * HOUR) {
    const broken = Object.keys(state.failures).filter((s) => state.failures[s].alerted);
    health.push(`Heartbeat: monitor is running. ${broken.length ? `Failing: ${broken.join(', ')}` : 'All sources OK.'}`);
    state.lastHeartbeat = now;
  }

  delete state.fresh;
  state.seen = [...seen].slice(-CONFIG.seenMax);
  return { alerts, health, newsHits: hits.size };
}

// Run one check, send what it found, save state. One failed send must not stop the others.
async function runOnce(state, stateFile) {
  const { alerts, health, newsHits } = await check(state);
  fs.writeFileSync(stateFile, JSON.stringify(state)); // save before sending: never re-send on a crash
  let sendErrors = 0;
  for (const a of [...alerts, ...health]) {
    try { await send(a); } catch (e) { sendErrors++; console.error(e.message); }
  }
  console.log(`${new Date().toISOString()} ${alerts.length} alert(s), ${health.length} status, ${newsHits} news hit(s)`);
  return sendErrors;
}

async function main() {
  if (!process.env.BOT_TOKEN || !process.env.CHAT_ID) throw new Error('Set BOT_TOKEN and CHAT_ID');
  if (process.argv.includes('--test')) {
    await send('Test OK: the monitor can reach you.');
    return;
  }
  const stateFile = 'state.json';
  const state = loadState(stateFile);
  if (!process.argv.includes('--loop')) {
    if (await runOnce(state, stateFile)) process.exitCode = 1;
    return;
  }
  const end = Date.now() + CONFIG.loopMinutes * MIN;
  while (true) {
    const started = Date.now();
    try { await runOnce(state, stateFile); } catch (e) { console.error('check failed:', e); }
    const next = started + CONFIG.pollSeconds * 1000;
    if (next >= end) break;
    await new Promise((res) => setTimeout(res, Math.max(0, next - Date.now())));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
