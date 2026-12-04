// Downloads your Cursor usage events (one row per request: model + tokens) into imports/cursor-usage-<year>.csv,
// which collect.mjs then picks up. Cursor keeps token usage server-side only, and the dashboard's export
// button isn't always available, so this calls the same endpoint the dashboard uses, signed in as you via the
// login Cursor already stores on this machine. The token is only ever sent to cursor.com and is never printed.
// Usage: node cursor-fetch.mjs [--year 2026]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const args = process.argv.slice(2);
const YEAR = +(args[args.indexOf('--year') + 1] || 0) || new Date().getFullYear();
const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');

async function readToken() {
  if (process.env.CURSOR_SESSION_TOKEN) return process.env.CURSOR_SESSION_TOKEN;
  try { const t = JSON.parse(fs.readFileSync(path.join(APPDATA, 'cursor', 'auth.json'), 'utf8')).accessToken; if (t) return t; } catch {}
  const { DatabaseSync } = await import('node:sqlite');
  for (const app of ['Cursor', 'Cursor Nightly']) {
    const db = path.join(APPDATA, app, 'User', 'globalStorage', 'state.vscdb');
    if (!fs.existsSync(db)) continue;
    try {
      const d = new DatabaseSync(db, { readOnly: true });
      const row = d.prepare(`select value from ItemTable where key = 'cursorAuth/accessToken'`).get();
      d.close();
      if (row?.value) return String(row.value).replace(/^"|"$/g, '');
    } catch {}
  }
  return null;
}

function cookieFor(token) {
  if (token.includes('::') || token.includes('%3A%3A')) return token.replace('::', '%3A%3A');
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  const sub = String(payload.sub || '').split('|').pop();
  if (payload.exp && payload.exp * 1000 < Date.now() + 60e3) throw new Error('Cursor login has expired: open Cursor once to refresh it, then rerun.');
  return `${sub}%3A%3A${token}`;
}

const token = await readToken();
if (!token) { console.error('No Cursor login found on this machine (is Cursor installed and signed in?).'); process.exit(1); }
const headers = {
  Cookie: `WorkosCursorSessionToken=${cookieFor(token)}`, Accept: 'application/json',
  'Content-Type': 'application/json', Origin: 'https://cursor.com', 'User-Agent': 'endyearllmstats',
};
const call = async (p, body) => {
  const res = await fetch('https://cursor.com' + p, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body), redirect: 'manual' });
  if (!res.ok) throw new Error(`${p}: HTTP ${res.status}`);
  return res.json();
};

const me = await call('/api/auth/me');
const start = new Date(YEAR, 0, 1), end = new Date(Math.min(Date.now(), +new Date(YEAR + 1, 0, 1)));
const events = [];
for (let page = 1; page <= 1000; page++) {
  const r = await call('/api/dashboard/get-filtered-usage-events', {
    teamId: 0, startDate: String(+start), endDate: String(+end), userId: me.id, page, pageSize: 1000,
  });
  const rows = r.usageEventsDisplay || [];
  events.push(...rows);
  process.stdout.write(`\r  page ${page}: ${events.length} / ${r.totalUsageEventsCount ?? '?'} events`);
  if (!rows.length || events.length >= (r.totalUsageEventsCount ?? Infinity)) break;
}
console.log();

const esc = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
const lines = ['Date,Kind,Model,Input (w/ Cache Write),Input (w/o Cache Write),Cache Read,Output Tokens,Total Tokens,Cost'];
for (const e of events) {
  const u = e.tokenUsage || {};
  const inp = +u.inputTokens || 0, cw = +u.cacheWriteTokens || 0, cr = +u.cacheReadTokens || 0, out = +u.outputTokens || 0;
  const cents = u.totalCents != null ? +u.totalCents : null; // Cursor's own price for the request (may be "included")
  lines.push([new Date(+e.timestamp).toISOString(), e.kind || '', e.model || 'unknown', inp + cw, inp, cr, out, inp + cw + cr + out,
    cents != null ? (cents / 100).toFixed(4) : ''].map(esc).join(','));
}
fs.mkdirSync(path.join(ROOT, 'imports'), { recursive: true });
const file = path.join(ROOT, 'imports', `cursor-usage-${YEAR}.csv`);
fs.writeFileSync(file, lines.join('\n') + '\n');
const tokens = events.reduce((s, e) => s + Object.entries(e.tokenUsage || {}).filter(([k]) => /Tokens$/.test(k)).reduce((a, [, v]) => a + (+v || 0), 0), 0);
console.log(`  wrote ${events.length} events (${(tokens / 1e9).toFixed(2)}B tokens) to ${file}`);
