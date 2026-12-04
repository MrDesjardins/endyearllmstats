// LLM Wrapped: year-in-review of your Claude Code + Codex token usage.
// Usage: node wrapped.mjs [--year 2026] [--png] [--no-scan]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { collect, ROOT, canonicalModel } from './collect.mjs';
import { cost, costWithoutCache } from './pricing.mjs';
import { render } from './render.mjs';

const args = process.argv.slice(2);
const YEAR = +(args[args.indexOf('--year') + 1] || 0) || new Date().getFullYear();

console.log(`LLM Wrapped ${YEAR}`);
let recs;
if (args.includes('--no-scan')) {
  recs = fs.readFileSync(path.join(ROOT, 'ledger', 'records.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
} else {
  recs = await collect();
}

// ---------- helpers ----------
const pad = n => String(n).padStart(2, '0');
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const tok = r => r.i + r.cr + r.cw + r.o;
const add = (obj, k, v) => { obj[k] = (obj[k] || 0) + v; };

export function modelName(m) {
  const names = {
    'codex-auto-review': 'Codex Auto-review*', // no list price of its own; priced as GPT-5.5
  };
  if (names[m]) return names[m];
  let mm = m.match(/^claude-([a-z]+)-(\d+)-(\d+)(?:-\d{8})?$/);
  if (mm) return `Claude ${mm[1][0].toUpperCase() + mm[1].slice(1)} ${mm[2]}.${mm[3]}`;
  mm = m.match(/^gpt-([\d.]+)(?:-(.+))?$/);
  if (mm) return `GPT-${mm[1]}` + (mm[2] ? ' ' + mm[2].split('-').map(s => s[0].toUpperCase() + s.slice(1)).join(' ') : '');
  const special = { deepseek: 'DeepSeek', glm: 'GLM', awq: 'AWQ', gpt: 'GPT', qwen: 'Qwen' };
  return m.split(/[-_:]/).filter(Boolean).map(w => special[w.toLowerCase()] || (/^[a-z]\d/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(' ');
}

// ---------- aggregate ----------
const now = new Date();
const yearStart = new Date(YEAR, 0, 1), yearEnd = new Date(YEAR + 1, 0, 1);
const R = recs.filter(r => r.t >= +yearStart && r.t < +yearEnd);
for (const r of R) {
  r.m = canonicalModel(r.m);
  // OpenCode records carry the router's actual charge (Crowbot) or 0 (local models); others get list-price estimates
  if (r.p === 'opencode') { r.$ = r.usd || 0; r.$nc = r.$; } else { r.$ = cost(r) ?? 0; r.$nc = costWithoutCache(r) ?? r.$; }
  if (r.j) r.j = r.j.replace(/-[0-9a-f]{12,}$/i, '');
  r.d = new Date(r.t);
}

const T = { tokens: 0, cost: 0, i: 0, cr: 0, cw: 0, o: 0, r: 0, requests: R.filter(r => !r.est).length, nocache: 0, estTokens: 0 };
// Estimated day/model records (from Claude Code's /stats cache) stand for ns sessions and have no exact hour.
const sessIds = r => r.est ? Array.from({ length: r.ns || 0 }, (_, k) => `${r.s}#${k}`) : [r.s];
const hourShares = r => { if (!r.est) return [[r.d.getHours(), 1]]; const w = r.hw || [], s = w.reduce((a, b) => a + b, 0); return s ? w.map((v, h) => [h, v / s]) : [[12, 1]]; };
const months = Array.from({ length: 12 }, () => ({ claude: 0, codex: 0, opencode: 0, cost: 0, models: {} }));
const days = {}, dayCost = {}, daySessions = {}, dayModels = {}, dayProjects = {};
const models = {}, providers = {}, projects = {}, sessions = {};
const hourDow = Array.from({ length: 7 }, () => Array(24).fill(0));
for (const r of R) {
  const t = tok(r);
  if (r.est) { T.estTokens += t; T.headless = (T.headless || 0) + (r.nh || 0); }
  T.tokens += t; T.cost += r.$; T.i += r.i; T.cr += r.cr; T.cw += r.cw; T.o += r.o; T.r += r.r; T.nocache += r.$nc;
  const mo = months[r.d.getMonth()];
  mo[r.p] += t; mo.cost += r.$; add(mo.models, r.m, t);
  const dk = dayKey(r.d);
  add(days, dk, t); add(dayCost, dk, r.$);
  for (const id of sessIds(r)) (daySessions[dk] ||= new Set()).add(id);
  add((dayModels[dk] ||= {}), r.m, t); dayProjects[dk] ||= {}; if (!r.est) add(dayProjects[dk], r.j || '(unknown)', t);
  const md = (models[r.m] ||= { tokens: 0, cost: 0, requests: 0, p: r.p });
  md.tokens += t; md.cost += r.$; if (!r.est) md.requests++;
  const pv = (providers[r.p] ||= { tokens: 0, cost: 0, requests: 0, sessions: new Set(), o: 0, via: {} });
  if (r.v) add(pv.via, r.v, tok(r));
  pv.tokens += t; pv.cost += r.$; if (!r.est) pv.requests++; for (const id of sessIds(r)) pv.sessions.add(id); pv.o += r.o;
  for (const [h, f] of hourShares(r)) hourDow[(r.d.getDay() + 6) % 7][h] += t * f;
  if (r.est) continue; // no project or real session for estimates
  const pj = (projects[r.j || '(unknown)'] ||= { tokens: 0, cost: 0, sessions: new Set() });
  pj.tokens += t; pj.cost += r.$; pj.sessions.add(r.s);
  const ss = (sessions[r.p + r.s] ||= { tokens: 0, cost: 0, start: r.t, end: r.t, models: {}, j: r.j, p: r.p, requests: 0 });
  ss.tokens += t; ss.cost += r.$; ss.start = Math.min(ss.start, r.t); ss.end = Math.max(ss.end, r.t); add(ss.models, r.m, t); ss.requests++;
}
const top = o => Object.entries(o).sort((a, b) => b[1] - a[1]);
const dayList = Object.keys(days).sort();
const busiest = top(days)[0];
const busiestCost = top(dayCost)[0];
const bDay = busiest && {
  date: busiest[0], tokens: busiest[1], cost: dayCost[busiest[0]], sessions: daySessions[busiest[0]].size,
  model: top(dayModels[busiest[0]])[0][0], project: top(dayProjects[busiest[0]])[0]?.[0] || 'not recorded',
  hours: (() => { const h = Array(24).fill(0); for (const r of R) if (dayKey(r.d) === busiest[0]) for (const [hh, f] of hourShares(r)) h[hh] += tok(r) * f; return h; })(),
};

// streaks
let longest = { len: 0 }, cur = null, longestBreak = { len: 0 };
for (let i = 0; i < dayList.length; i++) {
  const d = new Date(dayList[i] + 'T12:00');
  if (cur && (d - cur.endD) / 864e5 <= 1.01) { cur.len++; cur.endD = d; cur.end = dayList[i]; }
  else {
    if (cur) {
      const gap = Math.round((d - cur.endD) / 864e5) - 1;
      if (gap > longestBreak.len) longestBreak = { len: gap, from: cur.end, to: dayList[i] };
    }
    cur = { len: 1, start: dayList[i], end: dayList[i], endD: d };
  }
  if (cur.len > longest.len) longest = { ...cur };
}

// time-of-day personality
const hourTot = Array(24).fill(0), dowTot = Array(7).fill(0);
hourDow.forEach((row, d) => row.forEach((v, h) => { hourTot[h] += v; dowTot[d] += v; }));
const night = [22, 23, 0, 1, 2, 3, 4].reduce((s, h) => s + hourTot[h], 0) / (T.tokens || 1);
const early = [5, 6, 7, 8].reduce((s, h) => s + hourTot[h], 0) / (T.tokens || 1);
const weekend = (dowTot[5] + dowTot[6]) / (T.tokens || 1);
const peakHour = hourTot.indexOf(Math.max(...hourTot));
const peakDow = dowTot.indexOf(Math.max(...dowTot));

const modelList = top(Object.fromEntries(Object.entries(models).map(([k, v]) => [k, v.tokens])))
  .map(([m]) => ({ id: m, name: modelName(m), ...models[m] }));
const byCost = [...modelList].sort((a, b) => b.cost - a.cost);
const sessList = Object.values(sessions).sort((a, b) => b.tokens - a.tokens);
const marathon = sessList[0] && { ...sessList[0], model: modelName(top(sessList[0].models)[0][0]) };

// pace & projection (last 30 days)
const last30 = R.filter(r => r.t > +now - 30 * 864e5);
const pace = { tokens: last30.reduce((s, r) => s + tok(r), 0) / 30, cost: last30.reduce((s, r) => s + r.$, 0) / 30 };
const daysLeft = Math.max(0, Math.round((+yearEnd - +now) / 864e5));
const isPartial = now < yearEnd;

// persona
const timeWord = night > 0.25 ? 'Night-Shift' : early > 0.18 ? 'Early-Bird' : weekend > 0.35 ? 'Weekend' : 'Steady';
const topShare = modelList[0] ? modelList[0].tokens / T.tokens : 0;
const cacheShare = T.cr / ((T.i + T.cr + T.cw) || 1);
const totalSessions = Object.values(providers).reduce((s, p) => s + p.sessions.size, 0);
const avgSession = T.tokens / (totalSessions || 1);
const noun = topShare < 0.3 ? 'Model Polyglot' : cacheShare > 0.92 ? 'Context Hoarder'
  : avgSession > 20e6 ? 'Marathoner' : totalSessions > 600 ? 'Sprinter' : 'Builder';

const coverage = {};
for (const r of recs) {
  const k = `${{ claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' }[r.p]}${r.v ? ' (' + r.v + ')' : ''} · ${r.w === 'wsl' ? 'WSL' : r.w === 't3-cache' ? 'rescued from T3 cache' : 'Windows'}${r.est ? ' · daily estimates from /stats cache' : ''}`;
  const c = (coverage[k] ||= { first: r.t, last: r.t, n: 0 });
  c.first = Math.min(c.first, r.t); c.last = Math.max(c.last, r.t); c.n++;
}

const data = {
  year: YEAR, generated: now.toISOString(), isPartial, daysLeft,
  totals: { ...T, sessions: totalSessions, activeDays: dayList.length, projects: Object.keys(projects).length },
  months: months.map((m, i) => ({ i, claude: m.claude, codex: m.codex, opencode: m.opencode, cost: m.cost, top: top(m.models).slice(0, 8) })),
  days, dayCost, busiest: bDay, busiestCost: busiestCost && { date: busiestCost[0], cost: busiestCost[1], tokens: days[busiestCost[0]] },
  firstDay: dayList[0], lastDay: dayList[dayList.length - 1],
  streak: longest.len ? { len: longest.len, start: longest.start, end: longest.end } : null, longestBreak,
  hourDow, hourTot, dowTot, night, early, weekend, peakHour, peakDow,
  models: modelList.map(m => ({ id: m.id, name: m.name, tokens: m.tokens, cost: m.cost, requests: m.requests, p: m.p })),
  byCost: byCost.map(m => m.id),
  providers: Object.fromEntries(Object.entries(providers).map(([k, v]) => [k, { tokens: v.tokens, cost: v.cost, requests: v.requests, sessions: v.sessions.size, o: v.o, via: v.via }])),
  projects: top(Object.fromEntries(Object.entries(projects).map(([k, v]) => [k, v.tokens]))).slice(0, 6)
    .map(([k]) => ({ name: k, tokens: projects[k].tokens, cost: projects[k].cost, sessions: projects[k].sessions.size })),
  marathon: marathon && { tokens: marathon.tokens, cost: marathon.cost, start: marathon.start, end: marathon.end, model: marathon.model, project: marathon.j, requests: marathon.requests, p: marathon.p },
  pace, projection: isPartial ? { tokens: T.tokens + pace.tokens * daysLeft, cost: T.cost + pace.cost * daysLeft } : null,
  cache: { share: cacheShare, saved: T.nocache - T.cost },
  persona: { title: `The ${timeWord} ${noun}`, timeWord, noun, topShare, avgSession },
  coverage,
};

const outFile = path.join(ROOT, `wrapped-${YEAR}.html`);
fs.writeFileSync(path.join(ROOT, `wrapped-${YEAR}.json`), JSON.stringify(data, null, 1));
fs.writeFileSync(outFile, render(data, modelName));
console.log(`  ${(T.tokens / 1e9).toFixed(2)}B tokens · $${T.cost.toFixed(0)} estimated cost · ${dayList.length} active days`);
console.log(`  wrote ${outFile}`);

if (args.includes('--png')) {
  const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(p => fs.existsSync(p));
  if (!edge) console.log('  --png: Microsoft Edge not found'); else {
    const dir = path.join(ROOT, `wrapped-${YEAR}-png`); fs.mkdirSync(dir, { recursive: true });
    const n = (fs.readFileSync(outFile, 'utf8').match(/class="card /g) || []).length;
    for (let i = 1; i <= n; i++) {
      const out = path.join(dir, `${pad(i)}.png`);
      execFileSync(edge, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=3',
        `--screenshot=${out}`, '--window-size=405,720', '--virtual-time-budget=1500', `file:///${outFile.replace(/\\/g, '/')}?card=${i}`], { stdio: 'ignore' });
    }
    console.log(`  wrote ${n} PNGs to ${dir}`);
  }
}
