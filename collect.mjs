// Scans Claude Code + Codex logs (Windows and WSL), plus T3's usage cache for transcripts that
// Claude Code has already deleted, and merges everything into a durable ledger (ledger/records.jsonl).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { claudeActivity, codexActivity, codexLimits, opencodeActivity } from './activity.mjs';

const PARSER_V = 4; // bump to force a rescan of every log file

const HOME = os.homedir();
const WSL_HOMES = (() => {
  const out = [];
  for (const distro of ['Ubuntu']) {
    const base = `\\\\wsl.localhost\\${distro}\\home`;
    try { for (const u of fs.readdirSync(base)) out.push(path.join(base, u)); } catch {}
  }
  return out;
})();

export const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const LEDGER_DIR = path.join(ROOT, 'ledger');
const LEDGER = path.join(LEDGER_DIR, 'records.jsonl');
const FILE_INDEX = path.join(LEDGER_DIR, 'files.json');
const ACTIVITY = path.join(LEDGER_DIR, 'activity.jsonl');
const T3_CACHE = (() => { // newest usage-scan-cache-v*.json (the version number changes with T3 updates)
  const dir = path.join(HOME, '.t3', 'userdata');
  try {
    const f = fs.readdirSync(dir).filter(f => /^usage-scan-cache-v\d+\.json$/.test(f))
      .sort((a, b) => +b.match(/\d+/)[0] - +a.match(/\d+/)[0])[0];
    return f ? path.join(dir, f) : '';
  } catch { return ''; }
})();

function sources() {
  const s = [];
  for (const h of [HOME, ...WSL_HOMES]) {
    const where = h === HOME ? 'windows' : 'wsl';
    s.push({ provider: 'claude', where, dir: path.join(h, '.claude', 'projects') });
    s.push({ provider: 'codex', where, dir: path.join(h, '.codex', 'sessions') });
    s.push({ provider: 'codex', where, dir: path.join(h, '.codex', 'archived_sessions') });
  }
  return s.filter(x => fs.existsSync(x.dir));
}

function walk(dir, out = []) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.jsonl(\.zst)?$/.test(e.name)) out.push(p);
  }
  return out;
}

// ---------- project naming ----------
export function projectFromCwd(cwd) {
  if (!cwd) return null;
  const norm = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  if (/\/Documents\/Codex\/\d{4}-\d{2}-\d{2}\//i.test(norm)) return 'Codex app chats';
  if (/\/\.t3\/scratch\//i.test(norm) || /\/scratch\//i.test(norm)) return 'T3 scratch chats';
  if (/\/worktrees?\//i.test(norm)) {
    const m = norm.match(/\/worktrees?\/[^/]*?([^/]+)$/);
    // worktree folder names usually start with the repo name
    if (m) return m[1].replace(/[-_](wt|worktree|[0-9a-f]{6,}).*$/i, '');
  }
  const parts = norm.split('/');
  const last = parts[parts.length - 1];
  if (/^(users|home)$/i.test(parts[parts.length - 2] || '')) return '(home folder)';
  return last || null;
}

function projectFromClaudeDir(dirName) {
  if (/scratch/i.test(dirName)) return 'T3 scratch chats';
  const m = dirName.match(/-code-(?:python-)?(.+)$/);
  if (m) return m[1];
  return dirName.replace(/^[A-Za-z]--/, '');
}

// ---------- parsers ----------
async function* lines(file) {
  let input = fs.createReadStream(file);
  if (file.endsWith('.zst')) input = input.pipe(zlib.createZstdDecompress());
  input.setEncoding('utf8');
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  for await (const l of rl) yield l;
}

async function parseClaude(file, where, acts) {
  const recs = new Map();
  for await (const l of lines(file)) {
    const isTool = l.includes('"tool_use"') || l.includes('isApiErrorMessage');
    if (!isTool && (!l.includes('"usage"') || !l.includes('"assistant"'))) continue;
    let o; try { o = JSON.parse(l); } catch { continue; }
    if (isTool) acts.push(...claudeActivity(o, where));
    const m = o.message; if (!m || !m.usage || o.type !== 'assistant') continue;
    if (!m.model || m.model === '<synthetic>') continue;
    const u = m.usage;
    const key = `${m.id}:${o.requestId ?? ''}`;
    const cc = u.cache_creation || {};
    const cw = u.cache_creation_input_tokens || 0;
    const cw1h = cc.ephemeral_1h_input_tokens || 0;
    const rec = {
      k: 'c:' + key, t: Date.parse(o.timestamp), p: 'claude', w: where, m: m.model,
      s: o.sessionId || path.basename(file, '.jsonl'), j: projectFromCwd(o.cwd) || projectFromClaudeDir(path.basename(path.dirname(file))),
      i: u.input_tokens || 0, cr: u.cache_read_input_tokens || 0, cw, cw1h: Math.min(cw1h, cw),
      o: u.output_tokens || 0, r: (u.output_tokens_details && u.output_tokens_details.thinking_tokens) || 0,
      sub: o.isSidechain ? 1 : 0,
    };
    const prev = recs.get(rec.k);
    if (!prev || rec.o >= prev.o) recs.set(rec.k, rec); // streamed chunks repeat; keep the most complete
  }
  return [...recs.values()];
}

async function parseCodex(file, where, acts) {
  const out = [];
  let session = null, cwd = null, model = null, tier = null, lastTotal = null;
  for await (const l of lines(file)) {
    if (!l) continue;
    const isTC = l.includes('"token_count"');
    const isCall = l.includes('"response_item"') && l.includes('_call"');
    if (!isTC && !isCall && !l.includes('"session_meta"') && !l.includes('"turn_context"') && !l.includes('thread_settings_applied')) continue;
    let o; try { o = JSON.parse(l); } catch { continue; }
    const p = o.payload || {};
    if (isCall && o.type === 'response_item' && /_call$/.test(p.type || '')) { acts.push(...codexActivity(p, Date.parse(o.timestamp), where)); continue; }
    if (isTC && p.rate_limits) acts.push(...codexLimits(p.rate_limits, Date.parse(o.timestamp), where));
    if (o.type === 'session_meta') { session = p.session_id || p.id || session; cwd = p.cwd || cwd; continue; }
    if (o.type === 'turn_context') { model = p.model || model; cwd = p.cwd || cwd; continue; }
    if (p.type === 'thread_settings_applied') {
      const ts = p.thread_settings || {};
      model = ts.model || model; cwd = ts.cwd || cwd; tier = ts.service_tier || tier; continue;
    }
    if (p.type !== 'token_count' || !p.info) continue;
    const last = p.info.last_token_usage, total = p.info.total_token_usage;
    if (!last) continue;
    const totalSig = JSON.stringify(total);
    if (totalSig === lastTotal) continue; // repeated event, nothing new
    lastTotal = totalSig;
    const t = Date.parse(o.timestamp);
    const cached = last.cached_input_tokens || 0;
    out.push({
      k: 'x:' + t + ':' + JSON.stringify(last), t, p: 'codex', w: where, m: model || 'unknown',
      s: session || path.basename(file), j: projectFromCwd(cwd) || '(unknown)',
      i: Math.max(0, (last.input_tokens || 0) - cached), cr: cached, cw: last.cache_write_input_tokens || 0, cw1h: 0,
      o: last.output_tokens || 0, r: last.reasoning_output_tokens || 0,
      tier: tier && tier !== 'default' ? tier : undefined,
    });
  }
  return out;
}

// ---------- OpenCode (Crowbot.sh, local models, ...) ----------
// Model ids differ per router; fold router-specific variants into one model.
export function canonicalModel(m) {
  return String(m || 'unknown').split('/').pop().replace(/-\d{4}-crow$|-crow$/i, '').replace(/-\d{8}$/, '');
}

function opencodeRecord(o, where) {
  if (!o || o.role !== 'assistant' || !o.tokens) return null;
  const tk = o.tokens, c = tk.cache || {};
  const rec = {
    k: 'o:' + o.id, t: o.time?.created, p: 'opencode', v: o.providerID, w: where, m: canonicalModel(o.modelID),
    s: o.sessionID, j: projectFromCwd(o.path?.cwd) || '(unknown)',
    i: tk.input || 0, cr: c.read || 0, cw: c.write || 0, cw1h: 0, o: (tk.output || 0) + (tk.reasoning || 0), r: tk.reasoning || 0,
    usd: o.cost || 0, // OpenCode's own cost: actual router price (e.g. Crowbot), 0 for local models
  };
  return rec.t && rec.i + rec.cr + rec.cw + rec.o > 0 ? rec : null;
}

async function parseOpenCode(home, where, log, acts) {
  const out = [];
  const base = path.join(home, '.local', 'share', 'opencode');
  let dbPath = path.join(base, 'opencode.db');
  if (fs.existsSync(dbPath)) {
    let tmp = null;
    try {
      const { DatabaseSync } = await import('node:sqlite');
      if (where === 'wsl') { // SQLite can't lock across the WSL share; read a copy
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'llmwrapped-'));
        for (const f of fs.readdirSync(base)) if (f.startsWith('opencode.db')) fs.copyFileSync(path.join(base, f), path.join(tmp, f));
        dbPath = path.join(tmp, 'opencode.db');
      }
      const db = new DatabaseSync(dbPath, { readOnly: true });
      const rows = db.prepare(`select id, session_id, data from message where data like '%"role":"assistant"%'`).all();
      for (const r of rows) {
        let o; try { o = JSON.parse(r.data); } catch { continue; }
        const rec = opencodeRecord({ ...o, id: o.id || r.id, sessionID: o.sessionID || r.session_id }, where);
        if (rec) out.push(rec);
      }
      // Pull only the small fields: tool parts also hold full tool output, which is huge.
      const parts = db.prepare(`select id, time_created t, json_extract(data,'$.tool') tool,
          json_extract(data,'$.state.input.filePath') fp, json_extract(data,'$.state.input.command') cmd
        from part where json_extract(data,'$.type') = 'tool'`).all();
      for (const r of parts) {
        acts.push(...opencodeActivity({ type: 'tool', id: r.id, tool: r.tool, time: { start: r.t }, state: { input: { filePath: r.fp, command: r.cmd } } }, where));
      }
      db.close();
    } catch (e) { log(`    ! ${dbPath}: ${e.message}`); }
    finally { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  // Older OpenCode versions kept one JSON file per message.
  for (const f of walkJson(path.join(base, 'storage', 'message'))) {
    try { const rec = opencodeRecord(JSON.parse(fs.readFileSync(f, 'utf8')), where); if (rec) out.push(rec); } catch {}
  }
  return out;
}

function walkJson(dir, out = []) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkJson(p, out); else if (e.name.endsWith('.json')) out.push(p);
  }
  return out;
}

// ---------- Cursor usage CSV (cursor.com dashboard → Usage → Export CSV) ----------
// Cursor keeps token usage server-side only; drop exported CSVs into ./imports/.
function parseCsvLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur); return out;
}
function cursorCsvRecords(log) {
  const dir = path.join(ROOT, 'imports'); const out = [];
  let files = []; try { files = fs.readdirSync(dir).filter(f => /\.csv$/i.test(f)); } catch { return out; }
  for (const f of files) {
    const rows = fs.readFileSync(path.join(dir, f), 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean).map(parseCsvLine);
    if (rows.length < 2) continue;
    const h = rows[0].map(x => x.trim().toLowerCase());
    const col = (...res) => h.findIndex(x => res.some(re => re.test(x)));
    const cDate = col(/^date/), cModel = col(/^model/), cKind = col(/^kind/),
      cInW = col(/input.*w\/ cache write/, /input.*with cache write/), cInWo = col(/input.*w\/o cache write/, /input.*without cache write/), cIn = col(/^input/),
      cRead = col(/cache read/), cOut = col(/^output/), cTot = col(/^total/), cCost = col(/^cost/, /^amount/);
    if (cDate < 0 || cModel < 0) { log(`    ! ${f}: not a Cursor usage export (no Date/Model columns)`); continue; }
    const seen = {};
    for (const r of rows.slice(1)) {
      const num = i => (i >= 0 ? +String(r[i] || '').replace(/[$,\s]/g, '') || 0 : 0);
      const t = Date.parse(r[cDate]); if (!t) continue;
      const read = num(cRead), outT = num(cOut);
      let inWo = cInWo >= 0 ? num(cInWo) : num(cIn), inW = cInW >= 0 ? num(cInW) : inWo;
      if (!inWo && !inW && !read && !outT && cTot >= 0) inWo = num(cTot); // only a total column
      const cw = Math.max(0, inW - inWo);
      const sig = `${t}|${r[cModel]}|${inW}|${inWo}|${read}|${outT}`;
      const n = (seen[sig] = (seen[sig] || 0) + 1);
      const costTxt = cCost >= 0 ? String(r[cCost] || '') : '';
      out.push({
        k: `u:${sig}#${n}`, t, p: 'cursor', w: 'cursor.com', m: String(r[cModel] || 'unknown').trim(), s: 'cursor:' + new Date(t).toDateString(),
        j: '(Cursor)', i: inWo, cw, cr: read, cw1h: 0, o: outT, r: 0,
        usd: /\d/.test(costTxt) ? +costTxt.replace(/[^0-9.]/g, '') : null, kind: cKind >= 0 ? r[cKind] : undefined,
      });
    }
    log(`  cursor  csv     ${f}: ${rows.length - 1} rows`);
  }
  return out;
}

// ---------- Claude Code /stats cache ----------
// ~/.claude/stats-cache.json keeps per-day input+output tokens per model (dailyModelTokens) and per-model totals
// including cache (modelUsage), even after transcripts are deleted. For each day/model we add an estimated record
// for whatever the real records don't already cover. Cache tokens use that model's cache/io ratio over the window.
function statsCacheRecords(home, where, ledger) {
  const file = path.join(home, '.claude', 'stats-cache.json');
  let d; try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  const sameSource = r => r.p === 'claude' && !r.est && (where === 'wsl' ? r.w === 'wsl' : r.w !== 'wsl');
  const pad = n => String(n).padStart(2, '0');
  const realIO = new Map(); // "date model" -> input+output from real records
  for (const r of ledger.values()) {
    if (!sameSource(r)) continue;
    const t = new Date(r.t), k = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${r.m}`;
    realIO.set(k, (realIO.get(k) || 0) + r.i + r.o);
  }
  const hours = Array.from({ length: 24 }, (_, h) => d.hourCounts?.[h] || 0);
  const sessionsByDay = Object.fromEntries((d.dailyActivity || []).map(a => [a.date, a.sessionCount || 0]));
  const out = [];
  for (const day of d.dailyModelTokens || []) {
    const models = Object.entries(day.tokensByModel || {});
    let firstOfDay = true;
    for (const [m, io] of models) {
      const u = d.modelUsage?.[m]; if (!u || io <= 0) continue;
      const uio = (u.inputTokens || 0) + (u.outputTokens || 0); if (!uio) continue;
      const missing = io - (realIO.get(`${day.date} ${m}`) || 0);
      if (missing <= io * 0.02) continue; // real logs already cover this day
      const f = missing / uio;
      out.push({
        k: `e:${where}:${day.date}:${m}`, t: +new Date(day.date + 'T12:00'), p: 'claude', w: where, m,
        s: `est:${where}:${day.date}`, j: '(from /stats cache)', est: 1,
        i: Math.round((u.inputTokens || 0) * f), o: Math.round((u.outputTokens || 0) * f), r: 0,
        cr: Math.round((u.cacheReadInputTokens || 0) * f), cw: Math.round((u.cacheCreationInputTokens || 0) * f), cw1h: 0,
        // Days with hundreds of 1–2 message sessions are scripted `claude -p` runs: count at most
        // 8 interactive sessions per day and keep the rest as headless runs.
        ns: firstOfDay ? Math.min(sessionsByDay[day.date] || 1, 8) : 0,
        nh: firstOfDay ? Math.max(0, (sessionsByDay[day.date] || 0) - 8) : 0, hw: hours,
      });
      firstOfDay = false;
    }
  }
  return out;
}

// Records from T3's scan cache for transcripts that no longer exist on disk.
function rescueFromT3(knownProjectByDir) {
  let d;
  try { d = JSON.parse(fs.readFileSync(T3_CACHE, 'utf8')); } catch { return []; }
  const out = [];
  for (const [file, v] of Object.entries(d.files || {})) {
    if (v.p !== 'claude' || fs.existsSync(file)) continue;
    // project folder = first dir under ".claude/projects"
    const rel = file.split(/[\\/]\.claude[\\/]projects[\\/]/)[1] || '';
    const dirName = rel.split(/[\\/]/)[0];
    const proj = knownProjectByDir.get(dirName) || projectFromClaudeDir(dirName);
    const sessionFromPath = (rel.split(/[\\/]/)[1] || '').replace(/\.jsonl$/, '');
    for (const r of v.r || []) {
      if (!r[8]) continue;
      out.push({
        k: 'c:' + r[8], t: r[0], p: 'claude', w: 't3-cache', m: d.models[r[1]] || 'unknown',
        s: d.sessions?.[r[2]] || sessionFromPath, j: proj,
        i: r[3] || 0, cr: r[4] || 0, cw: r[5] || 0, cw1h: Math.min(r[13] || 0, r[5] || 0), o: r[6] || 0, r: 0,
        sub: /[\\/]subagents[\\/]/.test(file) ? 1 : 0,
      });
    }
  }
  return out;
}

export async function collect({ log = console.log } = {}) {
  fs.mkdirSync(LEDGER_DIR, { recursive: true });
  const ledger = new Map();
  if (fs.existsSync(LEDGER)) {
    for (const l of fs.readFileSync(LEDGER, 'utf8').split('\n')) {
      if (!l) continue;
      try { const r = JSON.parse(l); ledger.set(r.k, r); } catch {}
    }
  }
  const before = ledger.size;
  let index = {};
  try { index = JSON.parse(fs.readFileSync(FILE_INDEX, 'utf8')); } catch {}
  const activity = new Map();
  if (fs.existsSync(ACTIVITY)) for (const l of fs.readFileSync(ACTIVITY, 'utf8').split('\n')) { if (l) try { const e = JSON.parse(l); activity.set(e.k, e); } catch {} }
  const addActs = list => { for (const e of list) { const prev = activity.get(e.k); if (e.a === 'rl' && prev && prev.pct > e.pct) continue; activity.set(e.k, e); } };

  const knownProjectByDir = new Map();
  const coverage = {};
  let scanned = 0, skipped = 0;
  for (const src of sources()) {
    const files = walk(src.dir);
    log(`  ${src.provider.padEnd(6)} ${src.where.padEnd(7)} ${files.length} files  ${src.dir}`);
    for (const f of files) {
      let st; try { st = fs.statSync(f); } catch { continue; }
      const sig = `${PARSER_V}:${st.size}:${st.mtimeMs}`;
      if (src.provider === 'claude' && index[f]?.proj) knownProjectByDir.set(f.split(/[\\/]\.claude[\\/]projects[\\/]/)[1]?.split(/[\\/]/)[0], index[f].proj);
      if (index[f]?.sig === sig) { skipped++; continue; }
      let recs = []; const acts = [];
      try { recs = src.provider === 'claude' ? await parseClaude(f, src.where, acts) : await parseCodex(f, src.where, acts); addActs(acts); }
      catch (e) { log(`    ! ${f}: ${e.message}`); continue; }
      for (const r of recs) ledger.set(r.k, r);
      const proj = recs.find(r => r.j)?.j;
      if (src.provider === 'claude' && proj) knownProjectByDir.set(f.split(/[\\/]\.claude[\\/]projects[\\/]/)[1]?.split(/[\\/]/)[0], proj);
      index[f] = { sig, proj };
      scanned++;
    }
  }
  for (const h of [HOME, ...WSL_HOMES]) {
    const where = h === HOME ? 'windows' : 'wsl';
    const acts = [];
    const recs = await parseOpenCode(h, where, log, acts);
    addActs(acts);
    if (recs.length) log(`  opencode ${where.padEnd(7)} ${recs.length} assistant messages`);
    for (const r of recs) ledger.set(r.k, r);
  }
  for (const r of cursorCsvRecords(log)) ledger.set(r.k, r);
  let rescued = 0;
  for (const r of rescueFromT3(knownProjectByDir)) {
    if (!ledger.has(r.k)) { ledger.set(r.k, r); rescued++; }
  }
  let estimated = 0;
  for (const h of [HOME, ...WSL_HOMES]) {
    const where = h === HOME ? 'windows' : 'wsl';
    const recs = statsCacheRecords(h, where, ledger);
    if (!recs) continue; // no stats cache: keep estimates saved by earlier runs
    for (const [k, r] of ledger) if (r.est && r.w === where) ledger.delete(k);
    for (const r of recs) ledger.set(r.k, r);
    estimated += recs.length;
  }
  if (estimated) log(`  added ${estimated} day/model estimates from Claude Code's /stats cache`);
  const tmp = LEDGER + '.tmp';
  fs.writeFileSync(tmp, [...ledger.values()].sort((a, b) => a.t - b.t).map(r => JSON.stringify(r)).join('\n') + '\n');
  fs.renameSync(tmp, LEDGER);
  fs.writeFileSync(FILE_INDEX, JSON.stringify(index));
  fs.writeFileSync(ACTIVITY + '.tmp', [...activity.values()].map(e => JSON.stringify(e)).join('\n') + '\n');
  fs.renameSync(ACTIVITY + '.tmp', ACTIVITY);
  log(`  activity: ${activity.size} tool calls / limit events`);
  log(`  scanned ${scanned} files (${skipped} unchanged), rescued ${rescued} records from T3 cache, ledger ${before} -> ${ledger.size} records`);
  return [...ledger.values()];
}

export function t3CacheTotals() {
  // per provider/month token totals from T3's own cache, for validation
  let d; try { d = JSON.parse(fs.readFileSync(T3_CACHE, 'utf8')); } catch { return null; }
  const since = Math.max(...Object.values(d.coveredSince || { a: 0 }));
  const seen = new Set(); const tot = {};
  for (const v of Object.values(d.files)) for (const r of v.r) {
    if (r[0] < since) continue;
    const key = v.p + (r[8] || r[12] || r[0]);
    if (seen.has(key)) continue; seen.add(key);
    const mon = new Date(r[0]).toISOString().slice(0, 7);
    const k = `${v.p} ${mon}`;
    tot[k] = (tot[k] || 0) + (r[3] || 0) + (r[4] || 0) + (r[5] || 0) + (r[6] || 0);
  }
  return { since, tot };
}

export function loadActivity() {
  if (!fs.existsSync(ACTIVITY)) return [];
  return fs.readFileSync(ACTIVITY, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
}
