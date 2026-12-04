// Renders the year-in-review as a stack of 9:16 phone cards (self-contained HTML, inline SVG).
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtTok = n => n >= 1e9 ? (n / 1e9).toFixed(n >= 1e10 ? 1 : 2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(0) + 'K' : String(Math.round(n));
const fmtUSD = n => '$' + (n >= 100 ? Math.round(n).toLocaleString('en-US') : n.toFixed(2));
const fmtInt = n => Math.round(n).toLocaleString('en-US');
const pct = (n, d = 0) => (n * 100).toFixed(d) + '%';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const parseDay = s => new Date(s + 'T12:00');
const fmtDay = (s, o = { weekday: 'long', month: 'long', day: 'numeric' }) => parseDay(s).toLocaleDateString('en-US', o);
const fmtHour = h => `${(h % 12) || 12} ${h < 12 ? 'AM' : 'PM'}`;

// dark-mode categorical slots (fixed order; colour follows the entity)
const SERIES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
const OTHER = '#5c6370';
const PROV = { codex: SERIES[0], claude: SERIES[1], opencode: SERIES[2], cursor: SERIES[3] };
const PROV_NAME = { codex: 'Codex', claude: 'Claude Code', opencode: 'OpenCode', cursor: 'Cursor' };
const PROV_ORDER = ['codex', 'claude', 'opencode', 'cursor'];
const LANG = { ts: 'TypeScript', tsx: 'TypeScript (TSX)', js: 'JavaScript', mjs: 'JavaScript', jsx: 'JSX', py: 'Python', rs: 'Rust', md: 'Markdown', cs: 'C#', json: 'JSON', html: 'HTML', css: 'CSS', go: 'Go', java: 'Java', kt: 'Kotlin', yml: 'YAML', yaml: 'YAML', toml: 'TOML', ps1: 'PowerShell', sh: 'Shell', sql: 'SQL', svelte: 'Svelte', vue: 'Vue', cpp: 'C++', c: 'C', h: 'C header', swift: 'Swift', rb: 'Ruby', php: 'PHP', txt: 'Text', xml: 'XML', csproj: 'MSBuild' };
const bars = (rows, color, fmt = fmtInt) => { const mx = rows[0]?.[1] || 1; return rows.map(([k, v], i) => `<div class="rk" data-tip="${esc(k)}: ${fmt(v)}"><span class="no">${i + 1}</span><span class="nm">${esc(k)}</span><span class="vl">${fmt(v)}</span><span class="br"><i style="width:${(v / mx * 100).toFixed(1)}%;background:${typeof color === 'function' ? color(k, i) : color}"></i></span></div>`).join(''); };
const mTot = m => PROV_ORDER.reduce((s, p) => s + (m[p] || 0), 0);

function ramp(stops) {
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const cs = stops.map(rgb);
  return t => {
    t = Math.max(0, Math.min(1, t)) * (cs.length - 1);
    const i = Math.min(Math.floor(t), cs.length - 2), f = t - i;
    return '#' + cs[i].map((c, k) => Math.round(c + (cs[i + 1][k] - c) * f).toString(16).padStart(2, '0')).join('');
  };
}
const blueRamp = ramp(['#1d2a3d', '#1757ac', '#338ced', '#84b9f3', '#cce3fd']);
const orangeRamp = ramp(['#2e2219', '#8a3a12', '#e76624', '#f7a06f', '#fde0cc']);

function card(n, theme, kicker, body, foot = '') {
  return `<section class="card ${theme}" id="card-${n}" data-n="${n}"><div class="in">
  <div class="kicker"><span>${esc(kicker)}</span><span class="pg">${n}</span></div>
  ${body}
  ${foot ? `<div class="foot">${foot}</div>` : ''}
</div></section>`;
}

export function render(d, modelName) {
  const T = d.totals, cards = [];
  const Y = d.year;
  const asOf = new Date(d.generated).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const span = d.isPartial ? `Year to date · through ${asOf}` : `January – December ${Y}`;
  const modelColor = {};
  d.models.forEach((m, i) => { modelColor[m.id] = i < 7 ? SERIES[i] : OTHER; });
  let n = 0;

  // 1 — cover
  cards.push(card(++n, 'th-cover', `${Y} · LLM Wrapped`, `
  <div class="grow center">
    <div class="eyebrow">This year you and your models went through</div>
    <div class="hero">${fmtTok(T.tokens)}</div>
    <div class="hero-unit">tokens</div>
    <div class="sub">worth about <b>${fmtUSD(T.cost)}</b></div>
  </div>
  <div class="grid4">
    <div><b>${fmtInt(T.sessions)}</b><span>sessions</span></div>
    <div><b>${T.activeDays}</b><span>active days</span></div>
    <div><b>${fmtInt(T.requests)}</b><span>model calls</span></div>
    <div><b>${T.projects}</b><span>projects</span></div>
  </div>`, esc(span) + ' · Claude Code, Codex & OpenCode · Windows + WSL' +
    (T.estTokens ? ` · ${fmtTok(T.estTokens)} rebuilt from Claude Code’s daily /stats cache where transcripts were deleted` : '')));

  // 2 — anatomy & scale
  const parts = [
    ['Cache reads', T.cr, '#338ced'], ['Cache writes', T.cw, '#00a888'], ['Fresh input', T.i, '#d28e05'], ['Output', T.o, '#e24d8b'],
  ];
  const WIKI = 6e9, NOVEL = 120e3, COFFEE = 5;
  let x = 0;
  const bar = parts.map(([l, v, c]) => {
    const w = v / T.tokens * 340; const s = `<rect x="${x.toFixed(1)}" y="0" width="${Math.max(0, w - 2).toFixed(1)}" height="26" rx="4" fill="${c}" data-tip="${l}: ${fmtTok(v)} (${pct(v / T.tokens, 1)})"/>`;
    x += w; return s;
  }).join('');
  cards.push(card(++n, 'th-blue', 'For scale', `
  <div class="big-stat"><div class="num">${(T.tokens / WIKI).toFixed(1)}×</div><div class="lbl">all of English Wikipedia<small>(≈ 6B tokens)</small></div></div>
  <div class="big-stat"><div class="num">${fmtInt(T.o / NOVEL)}</div><div class="lbl">novels' worth of text written <i>for</i> you<small>${fmtTok(T.o)} output tokens · ≈120K per novel</small></div></div>
  <div class="big-stat"><div class="num">${fmtInt(T.cost / COFFEE)}</div><div class="lbl">$5 coffees, at API list price<small>${fmtUSD(T.cost / Math.max(1, T.activeDays))} per active day</small></div></div>
  <div class="spacer"></div>
  <div class="label">What those tokens were</div>
  <svg viewBox="0 0 340 26" class="chart">${bar}</svg>
  <div class="legend">${parts.map(([l, v, c]) => `<span><i style="background:${c}"></i>${l} <b>${pct(v / T.tokens, v / T.tokens < 0.01 ? 1 : 0)}</b></span>`).join('')}</div>`,
    'Most of the volume is the model re-reading cached context on every turn.'));

  // value for money
  if (d.value?.length) {
    const paid = d.value.reduce((s, v) => s + v.paid, 0), got = d.value.reduce((s, v) => s + v.value, 0);
    const mx = Math.max(...d.value.map(v => v.value / (v.paid || 1)), 1);
    cards.push(card(++n, 'th-green', 'Value for money', `
  <div class="eyebrow">You paid</div>
  <div class="hero sm">${fmtUSD(paid)}</div>
  <div class="sub">and got <b>${fmtUSD(got)}</b> of API-priced work: a <b>${(got / (paid || 1)).toFixed(0)}×</b> return</div>
  <div class="spacer"></div>
  <div class="ranks tall">${d.value.map(v => `<div class="rk" data-tip="${esc(v.name)}: ${v.months} months × ${fmtUSD(v.monthly)} = ${fmtUSD(v.paid)} paid · ${fmtUSD(v.value)} of API value · ${fmtTok(v.tokens)} tokens">
    <span class="no" style="color:${PROV[v.provider]}">●</span><span class="nm">${esc(v.name)}</span><span class="vl">${(v.value / (v.paid || 1)).toFixed(1)}×</span>
    <span class="br"><i style="width:${(v.value / (v.paid || 1) / mx * 100).toFixed(1)}%;background:${PROV[v.provider]}"></i></span>
    <span class="meta">${v.months} mo × ${fmtUSD(v.monthly)} = ${fmtUSD(v.paid)} → ${fmtUSD(v.value)} of API value</span></div>`).join('')}</div>
  <div class="grid2">
    <div><b>${fmtUSD(paid / Math.max(1, T.activeDays))}</b><span>paid per active day</span></div>
    <div><b>${fmtUSD(paid / (T.tokens / 1e9))}</b><span>per billion tokens</span></div>
  </div>`, 'API value = list price of the same tokens (Crowbot priced at list rates too). Plans priced from subscriptions.json.'));
  }

  // 3 — months
  const maxM = Math.max(...d.months.map(mTot), 1), maxC = Math.max(...d.months.map(m => m.cost), 1);
  const bigM = d.months.reduce((a, b) => (mTot(b) > mTot(a) ? b : a));
  const bw = 340 / 12;
  const usedProv = PROV_ORDER.filter(p => d.months.some(m => m[p]));
  const mBars = d.months.map((m, i) => {
    const bx = i * bw + 3, w = bw - 6;
    const tip = `${MON[i]}: ${fmtTok(mTot(m))} tokens · ` + usedProv.map(p => `${PROV_NAME[p]} ${fmtTok(m[p] || 0)}`).join(' · ');
    let y = 180; const segs = [];
    for (const p of usedProv) {
      const h = (m[p] || 0) / maxM * 170; if (h <= 0) continue;
      const gap = y < 180 ? 2 : 0;
      segs.push(`<rect x="${bx}" y="${(y - h).toFixed(1)}" width="${w}" height="${Math.max(h - gap, 1).toFixed(1)}" rx="3" fill="${PROV[p]}"/>`);
      y -= h;
    }
    return `<g data-tip="${tip}"><rect x="${i * bw}" y="0" width="${bw}" height="190" fill="transparent"/>${segs.join('')}
      <text x="${i * bw + bw / 2}" y="196" class="ax" text-anchor="middle">${MON[i][0]}</text></g>`;
  }).join('');
  const cBars = d.months.map((m, i) => {
    const h = m.cost / maxC * 70;
    return `<g data-tip="${MON[i]}: ${fmtUSD(m.cost)}"><rect x="${i * bw}" y="0" width="${bw}" height="92" fill="transparent"/>
      ${h > 0 ? `<rect x="${i * bw + 3}" y="${80 - h}" width="${bw - 6}" height="${Math.max(h, 1)}" rx="3" fill="#9887ef"/>` : ''}
      <text x="${i * bw + bw / 2}" y="92" class="ax" text-anchor="middle">${MON[i][0]}</text></g>`;
  }).join('');
  cards.push(card(++n, 'th-violet', 'Month by month', `
  <h2>${MON[bigM.i]} was your<br>biggest month</h2>
  <p class="lead">${fmtTok(mTot(bigM))} tokens · ${fmtUSD(bigM.cost)}</p>
  <div class="legend">${usedProv.map(p => `<span><i style="background:${PROV[p]}"></i>${PROV_NAME[p]}</span>`).join('')}</div>
  <svg viewBox="0 0 340 200" class="chart">
    <line x1="0" x2="340" y1="180.5" y2="180.5" class="base"/>${mBars}
    <text x="0" y="10" class="ax">${fmtTok(maxM)}</text></svg>
  <div class="label">Cost</div>
  <svg viewBox="0 0 340 96" class="chart"><line x1="0" x2="340" y1="80.5" y2="80.5" class="base"/>${cBars}
    <text x="0" y="10" class="ax">${fmtUSD(maxC)}</text></svg>`));

  // 4 — calendar
  const maxD = Math.max(...Object.values(d.days), 1);
  const cal = MON.map((mn, mi) => {
    const first = new Date(Y, mi, 1), dim = new Date(Y, mi + 1, 0).getDate(), off = (first.getDay() + 6) % 7;
    let cells = '';
    for (let day = 1; day <= dim; day++) {
      const k = `${Y}-${String(mi + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const v = d.days[k] || 0, pos = off + day - 1, cx = (pos % 7) * 13, cy = Math.floor(pos / 7) * 13 + 14;
      const fill = v ? blueRamp(0.15 + 0.85 * Math.sqrt(v / maxD)) : '#20242c';
      cells += `<rect x="${cx}" y="${cy}" width="11" height="11" rx="2.5" fill="${fill}" data-tip="${fmtDay(k, { weekday: 'short', month: 'short', day: 'numeric' })}: ${v ? fmtTok(v) + ' tokens' : 'no activity'}"/>`;
    }
    return `<g transform="translate(${(mi % 4) * 87},${Math.floor(mi / 4) * 100})"><text x="0" y="9" class="ax">${mn}</text>${cells}</g>`;
  }).join('');
  const elapsed = d.isPartial ? Math.round((new Date(d.generated) - new Date(Y, 0, 1)) / 864e5) : 365;
  cards.push(card(++n, 'th-blue', 'Your year in squares', `
  <h2>${T.activeDays} active days</h2>
  <p class="lead">out of ${elapsed} so far · first on ${fmtDay(d.firstDay, { month: 'short', day: 'numeric' })}</p>
  <svg viewBox="0 0 342 298" class="chart cal">${cal}</svg>
  <div class="scale"><span>less</span>${[0.15, 0.4, 0.6, 0.8, 1].map(t => `<i style="background:${blueRamp(t)}"></i>`).join('')}<span>more</span></div>`,
    'Each square is a day, coloured by tokens.'));

  // 5 — busiest day
  const b = d.busiest;
  const maxH = Math.max(...b.hours, 1);
  const hb = b.hours.map((v, h) => `<g data-tip="${fmtHour(h)}: ${fmtTok(v)}"><rect x="${h * 340 / 24}" y="0" width="${340 / 24}" height="84" fill="transparent"/>${v ? `<rect x="${h * 340 / 24 + 1.5}" y="${74 - v / maxH * 70}" width="${340 / 24 - 3}" height="${Math.max(1, v / maxH * 70)}" rx="2" fill="#f7a06f"/>` : ''}</g>`).join('');
  const costDayNote = d.busiestCost && d.busiestCost.date !== b.date
    ? `Your priciest day was ${fmtDay(d.busiestCost.date, { month: 'short', day: 'numeric' })}: ${fmtUSD(d.busiestCost.cost)}.` : 'It was also your most expensive day.';
  cards.push(card(++n, 'th-orange', 'Your biggest day', `
  <div class="grow center">
    <div class="eyebrow">${parseDay(b.date).toLocaleDateString('en-US', { weekday: 'long' })}</div>
    <div class="hero sm">${parseDay(b.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</div>
    <div class="sub"><b>${fmtTok(b.tokens)}</b> tokens · <b>${fmtUSD(b.cost)}</b> · <b>${b.sessions}</b> session${b.sessions === 1 ? "" : "s"}</div>
    <div class="sub small">${(b.tokens / (T.tokens / T.activeDays)).toFixed(1)}× your average active day</div>
  </div>
  <div class="label">Hour by hour</div>
  <svg viewBox="0 0 340 90" class="chart"><line x1="0" x2="340" y1="74.5" y2="74.5" class="base"/>${hb}
    ${[0, 6, 12, 18].map(h => `<text x="${h * 340 / 24}" y="88" class="ax">${fmtHour(h)}</text>`).join('')}</svg>
  <div class="pills"><span>Model <b>${esc(modelName(b.model))}</b></span><span>Project <b>${esc(b.project)}</b></span></div>`, esc(costDayNote)));

  // 6 — favourite model
  const rank = (list, key, fmt) => {
    const top5 = list.slice(0, 5), mx = top5[0]?.[key] || 1;
    return top5.map((m, i) => `<div class="rk" data-tip="${esc(m.name)}: ${fmtTok(m.tokens)} tokens · ${fmtUSD(m.cost)} · ${fmtInt(m.requests)} calls">
      <span class="no">${i + 1}</span><span class="nm">${esc(m.name)}</span><span class="vl">${fmt(m[key])}</span>
      <span class="br"><i style="width:${(m[key] / mx * 100).toFixed(1)}%;background:${modelColor[m.id]}"></i></span></div>`).join('');
  };
  const favT = d.models[0], favC = d.models.find(m => m.id === d.byCost[0]);
  const costList = d.byCost.map(id => d.models.find(m => m.id === id));
  cards.push(card(++n, 'th-aqua', 'Your favourite model', `
  <h2>${esc(favT.name)}</h2>
  <p class="lead">${pct(favT.tokens / T.tokens)} of all tokens${favC.id !== favT.id ? ` — but <b>${esc(favC.name)}</b> took the most money` : ' and the biggest share of the bill'}</p>
  <div class="label">By tokens</div><div class="ranks">${rank(d.models, 'tokens', fmtTok)}</div>
  <div class="label">By money</div><div class="ranks">${rank(costList, 'cost', fmtUSD)}</div>`,
    `${d.models.length} different models used this year.` + (d.models.some(m => m.id === 'codex-auto-review') ? ' *Codex Auto-review has no list price; priced as GPT-5.5.' : '')));

  // 7 — model eras
  const eraRows = d.months.map((m, i) => {
    const tot = mTot(m);
    if (!tot) return `<g transform="translate(0,${i * 22})"><text x="0" y="13" class="ax">${MON[i]}</text><rect x="36" y="3" width="304" height="14" rx="3" fill="#20242c"/></g>`;
    let xx = 36; const segs = [];
    const all = Object.fromEntries(m.top);
    const other = tot - Object.values(all).reduce((s, v) => s + v, 0);
    for (const [id, v] of [...m.top.filter(([id]) => modelColor[id] !== OTHER), ['__other', other + m.top.filter(([id]) => modelColor[id] === OTHER).reduce((s, [, v]) => s + v, 0)]]) {
      const w = v / tot * 304; if (w < 0.5) { continue; }
      segs.push(`<rect x="${xx.toFixed(1)}" y="3" width="${Math.max(0.5, w - 2).toFixed(1)}" height="14" rx="3" fill="${id === '__other' ? OTHER : modelColor[id]}" data-tip="${MON[i]} · ${id === '__other' ? 'Other models' : esc(modelName(id))}: ${pct(v / tot)}"/>`);
      xx += w;
    }
    return `<g transform="translate(0,${i * 22})"><text x="0" y="13" class="ax">${MON[i]}</text>${segs.join('')}</g>`;
  }).join('');
  const eraLeaders = [];
  d.months.forEach((m, i) => { if (m.top[0] && (!eraLeaders.length || eraLeaders.at(-1).id !== m.top[0][0])) eraLeaders.push({ id: m.top[0][0], from: i, to: i }); else if (m.top[0]) eraLeaders.at(-1).to = i; });
  cards.push(card(++n, 'th-violet', 'Model eras', `
  <h2>${eraLeaders.length} eras</h2>
  <p class="lead">${eraLeaders.slice(-3).map(e => `${MON[e.from]}${e.to > e.from ? '–' + MON[e.to] : ''}: <b>${esc(modelName(e.id))}</b>`).join('<br>')}</p>
  <svg viewBox="0 0 340 264" class="chart">${eraRows}</svg>
  <div class="legend">${d.models.slice(0, 7).map(m => `<span><i style="background:${modelColor[m.id]}"></i>${esc(m.name)}</span>`).join('')}<span><i style="background:${OTHER}"></i>Other</span></div>`,
    'Share of each month’s tokens, by model.'));

  // 8 — when you work
  const maxHD = Math.max(...d.hourDow.flat(), 1);
  const hm = d.hourDow.map((row, di) => row.map((v, h) => `<rect x="${30 + h * 12.8}" y="${di * 17}" width="11" height="14" rx="2" fill="${v ? orangeRamp(0.12 + 0.88 * Math.sqrt(v / maxHD)) : '#20242c'}" data-tip="${DOW[di]} ${fmtHour(h)}: ${fmtTok(v)}"/>`).join('') + `<text x="0" y="${di * 17 + 11}" class="ax">${DOW[di]}</text>`).join('');
  const nightLabel = d.night > 0.25 ? 'night owl' : d.early > 0.18 ? 'early bird' : 'daytime worker';
  cards.push(card(++n, 'th-orange', 'When you work', `
  <h2>You're a<br>${nightLabel}</h2>
  <p class="lead">Peak hour <b>${fmtHour(d.peakHour)}</b> · busiest weekday <b>${DOW[d.peakDow]}</b></p>
  <svg viewBox="0 0 340 140" class="chart">${hm}
    ${[0, 6, 12, 18].map(h => `<text x="${30 + h * 12.8}" y="134" class="ax">${fmtHour(h)}</text>`).join('')}</svg>
  <div class="grid3">
    <div><b>${pct(d.night)}</b><span>after 10 PM</span></div>
    <div><b>${pct(d.early)}</b><span>5–9 AM</span></div>
    <div><b>${pct(d.weekend)}</b><span>on weekends</span></div>
  </div>`, 'Tokens by hour and weekday, local time.'));

  // 9 — streaks
  cards.push(card(++n, 'th-green', 'Streaks', `
  <div class="grow center">
    <div class="eyebrow">Longest run of active days</div>
    <div class="hero">${d.streak.len}</div>
    <div class="hero-unit">days in a row</div>
    <div class="sub">${fmtDay(d.streak.start, { month: 'short', day: 'numeric' })} → ${fmtDay(d.streak.end, { month: 'short', day: 'numeric' })}</div>
  </div>
  <div class="grid2">
    <div><b>${d.longestBreak.len || 0} days</b><span>longest break${d.longestBreak.from ? ` (${fmtDay(d.longestBreak.from, { month: 'short', day: 'numeric' })} → ${fmtDay(d.longestBreak.to, { month: 'short', day: 'numeric' })})` : ''}</span></div>
    <div><b>${fmtTok(T.tokens / T.activeDays)}</b><span>tokens on an average active day</span></div>
  </div>`));

  // rate limits
  const L = d.activity?.limits;
  if (L && (L.windows5h || Object.keys(L.claude).length)) {
    const mxH = Math.max(...L.hist5, 1);
    const hb = L.hist5.map((v, i) => `<g data-tip="${i * 10}–${i === 9 ? '100+' : i * 10 + 10}% used: ${v} windows"><rect x="${i * 34}" y="0" width="34" height="96" fill="transparent"/>
      ${v ? `<rect x="${i * 34 + 3}" y="${84 - v / mxH * 80}" width="28" height="${Math.max(1, v / mxH * 80)}" rx="3" fill="${i >= 9 ? '#eb6263' : i >= 7 ? '#d28e05' : '#338ced'}"/>` : ''}
      <text x="${i * 34 + 17}" y="96" class="ax" text-anchor="middle">${i * 10}</text></g>`).join('');
    const hits = (L.codex['5h'] || 0) + (L.codex.week || 0) + Object.values(L.claude).reduce((a, b) => a + b, 0);
    cards.push(card(++n, 'th-orange', 'Limit watch', `
  <h2>${hits ? `You hit the wall<br>${hits} times` : 'You never hit<br>a limit'}</h2>
  <p class="lead">${L.closestWeek ? `Closest weekly call: <b>${L.closestWeek.pct}%</b> on ${new Date(L.closestWeek.t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}</p>
  <div class="label">How full each Codex 5-hour window got${L.plan ? ` (ChatGPT ${esc(L.plan)})` : ''}</div>
  <svg viewBox="0 0 340 100" class="chart"><line x1="0" x2="340" y1="84.5" y2="84.5" class="base"/>${hb}</svg>
  <div class="scale" style="justify-content:space-between"><span>% of window used →</span><span>${fmtInt(L.windows5h)} windows</span></div>
  <div class="grid3">
    <div><b>${L.codex['5h'] || 0}</b><span>Codex 5-hour limits hit</span></div>
    <div><b>${L.codex.week || 0}</b><span>Codex weekly limits hit</span></div>
    <div><b>${Object.values(L.claude).reduce((a, b) => a + b, 0)}</b><span>Claude limit messages</span></div>
  </div>`, 'Claude Code counts only from transcripts that still exist.'));
  }

  // 10 — Claude vs Codex
  const P = d.providers, provs = PROV_ORDER.filter(p => P[p]);
  const row = (l, f, val) => {
    const vals = provs.map(p => val(P[p])), sum = vals.reduce((s, v) => s + v, 0) || 1;
    return `<div class="vs-row"><div class="vs-l">${l}</div>
    <div class="vs-v" style="grid-template-columns:repeat(${provs.length},1fr)">${vals.map((v, i) => `<span style="text-align:${i === 0 ? 'left' : i === provs.length - 1 ? 'right' : 'center'}">${f(v)}</span>`).join('')}</div>
    <div class="vs-bar">${vals.map((v, i) => v > 0 ? `<i style="width:${(v / sum * 100).toFixed(1)}%;background:${PROV[provs[i]]}" data-tip="${PROV_NAME[provs[i]]}: ${f(v)} (${pct(v / sum)})"></i>` : '').join('')}</div></div>`;
  };
  const winner = provs.reduce((a, b) => (P[b].tokens > P[a].tokens ? b : a));
  const via = P.opencode?.via ? Object.entries(P.opencode.via).sort((a, b) => b[1] - a[1]).map(([k]) => k === 'crowbot' ? 'Crowbot.sh' : k).slice(0, 3).join(', ') : '';
  cards.push(card(++n, 'th-cover', 'Face-off', `
  <h2>${provs.map(p => PROV_NAME[p]).join(' <span class="dim">vs</span> ')}</h2>
  <p class="lead"><b>${PROV_NAME[winner]}</b> did the heaviest lifting this year</p>
  <div class="vs-head" style="grid-template-columns:repeat(${provs.length},1fr)">${provs.map((p, i) => `<span style="color:${PROV[p]};text-align:${i === 0 ? 'left' : i === provs.length - 1 ? 'right' : 'center'}">${PROV_NAME[p]}</span>`).join('')}</div>
  ${row('Tokens', fmtTok, p => p.tokens)}
  ${row('Cost', fmtUSD, p => p.cost)}
  ${row('Sessions', fmtInt, p => p.sessions)}
  ${row('Model calls', fmtInt, p => p.requests)}
  ${row('Tokens written (output)', fmtTok, p => p.o)}
  ${row('Avg tokens per session', fmtTok, p => p.tokens / (p.sessions || 1))}`,
    [via ? `OpenCode ran through ${esc(via)}; its cost is what the router actually charged.` : '',
     T.headless ? `Claude Code also ran ~${fmtInt(T.headless)} scripted <code>claude -p</code> calls (WSL), not counted as sessions.` : ''].filter(Boolean).join(' ')));

  // 11 — projects
  const maxP = d.projects[0]?.tokens || 1;
  cards.push(card(++n, 'th-aqua', 'Where the tokens went', `
  <h2>${esc(d.projects[0]?.name)}</h2>
  <p class="lead">was your top project: ${pct((d.projects[0]?.tokens || 0) / T.tokens)} of everything</p>
  <div class="ranks tall">${d.projects.map((p, i) => `<div class="rk" data-tip="${esc(p.name)}: ${fmtTok(p.tokens)} · ${fmtUSD(p.cost)} · ${p.sessions} sessions">
    <span class="no">${i + 1}</span><span class="nm">${esc(p.name)}</span><span class="vl">${fmtTok(p.tokens)}</span>
    <span class="br"><i style="width:${(p.tokens / maxP * 100).toFixed(1)}%;background:#00a888"></i></span>
    <span class="meta">${p.sessions} sessions · ${fmtUSD(p.cost)}</span></div>`).join('')}</div>`,
    `${T.projects} projects in total.`));

  // what the agents did
  const AC = d.activity;
  if (AC?.toolCalls) {
    const cats = Object.entries(AC.toolCats).sort((a, b) => b[1] - a[1]).slice(0, 7);
    cards.push(card(++n, 'th-violet', 'What your agents did', `
  <h2>${fmtInt(AC.toolCalls)} tool calls</h2>
  <p class="lead">${fmtInt(AC.toolCalls / Math.max(1, T.activeDays))} a day on average · <b>${fmtInt(AC.editedFiles)}</b> files edited</p>
  <div class="ranks">${bars(cats, (k, i) => SERIES[i % SERIES.length])}</div>
  <div class="spacer"></div>
  <div class="grid2">
    ${PROV_ORDER.filter(p => AC.toolCatsByProv[p]).slice(0, 4).map(p => { const t = Object.values(AC.toolCatsByProv[p]).reduce((a, b) => a + b, 0); return `<div><b style="color:${PROV[p]}">${fmtInt(t)}</b><span>${PROV_NAME[p]} calls</span></div>`; }).join('')}
  </div>`, `From transcripts that still exist (since ${new Date(AC.since).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}).`));

    const langs = AC.exts.map(([x, v]) => [LANG[x] || '.' + x, v]);
    const merged = Object.entries(langs.reduce((o, [k, v]) => (o[k] = (o[k] || 0) + v, o), {})).sort((a, b) => b[1] - a[1]).slice(0, 5);
    cards.push(card(++n, 'th-aqua', 'Commands & languages', `
  <h2><code class="cmd">${esc(AC.cmds[0]?.[0] || '—')}</code></h2>
  <p class="lead">was the command your agents ran most: <b>${fmtInt(AC.cmds[0]?.[1] || 0)}</b> times</p>
  <div class="label">Top commands</div>
  <div class="ranks">${bars(AC.cmds.slice(0, 6), '#00a888')}</div>
  <div class="label">Languages edited</div>
  <div class="ranks">${bars(merged, '#9887ef')}</div>`, 'Counted per command in each shell call, and per file in each edit.'));
  }

  // 12 — marathon
  const mr = d.marathon, dur = (mr.end - mr.start) / 36e5;
  cards.push(card(++n, 'th-orange', 'The marathon', `
  <div class="grow center">
    <div class="eyebrow">Your single biggest session</div>
    <div class="hero">${fmtTok(mr.tokens)}</div>
    <div class="hero-unit">tokens</div>
    <div class="sub"><b>${fmtUSD(mr.cost)}</b> · <b>${fmtInt(mr.requests)}</b> model calls</div>
    <div class="sub small">${new Date(mr.start).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} · ${dur >= 48 ? (dur / 24).toFixed(0) + ' days' : dur.toFixed(1) + ' hours'} from first to last call</div>
  </div>
  <div class="pills"><span>${PROV_NAME[mr.p]}</span><span>Model <b>${esc(mr.model)}</b></span><span>Project <b>${esc(mr.project)}</b></span></div>`));

  // 13 — cache
  cards.push(card(++n, 'th-blue', 'Cache magic', `
  <div class="grow center">
    <div class="eyebrow">Of every input token the models read,</div>
    <div class="hero">${pct(d.cache.share)}</div>
    <div class="hero-unit">came from cache</div>
    <div class="sub">That discount saved about <b>${fmtUSD(d.cache.saved)}</b> versus paying full input price.</div>
  </div>
  <div class="grid2">
    <div><b>${fmtTok(T.cr)}</b><span>tokens re-read from cache</span></div>
    <div><b>${fmtTok(T.i + T.cw)}</b><span>new tokens sent in</span></div>
  </div>`, 'Agents re-read the whole conversation on every step; caching makes that cheap.'));

  // 14 — persona & close
  cards.push(card(++n, 'th-final', `${Y} wrapped`, `
  <div class="grow center">
    <div class="eyebrow">Your ${Y} persona</div>
    <div class="persona">${esc(d.persona.title)}</div>
    <div class="sub small">${esc(personaWhy(d))}</div>
  </div>
  ${d.projection ? `<div class="proj">At your last-30-day pace you'll close ${Y} at about <b>${fmtTok(d.projection.tokens)}</b> tokens and <b>${fmtUSD(d.projection.cost)}</b>.</div>` : ''}
  <div class="grid2">
    <div><b>${fmtTok(T.tokens)}</b><span>tokens</span></div>
    <div><b>${fmtUSD(T.cost)}</b><span>estimated cost</span></div>
    <div><b>${esc(favT.name)}</b><span>top model</span></div>
    <div><b>${fmtDay(b.date, { month: 'short', day: 'numeric' })}</b><span>biggest day</span></div>
  </div>`, 'Claude Code & Codex costs are API list-price estimates (subscriptions hide the real bill); OpenCode costs are what the router charged.'));

  const coverage = Object.entries(d.coverage).sort().map(([k, c]) =>
    `<tr><td>${esc(k)}</td><td>${new Date(c.first).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</td><td>${new Date(c.last).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</td><td>${fmtInt(c.n)}</td></tr>`).join('');
  const table = d.months.map((m, i) => `<tr><td>${MON[i]}</td><td>${fmtTok(m.codex)}</td><td>${fmtTok(m.claude)}</td><td>${fmtTok(m.opencode || 0)}</td><td>${fmtUSD(m.cost)}</td></tr>`).join('');

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>LLM Wrapped ${Y}</title>
<style>${CSS}</style></head><body>
<header class="top"><h1>LLM Wrapped ${Y}</h1><p>${esc(span)} · generated ${new Date(d.generated).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</p></header>
<main class="deck">${cards.join('\n')}</main>
<details class="data"><summary>Data tables & coverage</summary>
<table><thead><tr><th>Month</th><th>Codex</th><th>Claude Code</th><th>OpenCode</th><th>Cost</th></tr></thead><tbody>${table}</tbody></table>
<table><thead><tr><th>Source</th><th>Earliest</th><th>Latest</th><th>Records</th></tr></thead><tbody>${coverage}</tbody></table>
<p>Tokens = fresh input + cache writes + cache reads + output, deduplicated per request. Costs use list prices from T3's
LiteLLM price table (tiered and priority rates applied); they estimate API value, not what you paid.
Logs that Claude Code had already deleted were recovered from T3's usage cache where possible; anything older is gone.</p>
</details>
<div id="tip" role="tooltip"></div>
<script>${JS}</script></body></html>`;
}

function personaWhy(d) {
  const bits = [];
  if (d.persona.timeWord === 'Night-Shift') bits.push(`${pct(d.night)} of your tokens flowed after 10 PM`);
  else if (d.persona.timeWord === 'Early-Bird') bits.push(`${pct(d.early)} of your tokens flowed before 9 AM`);
  else if (d.persona.timeWord === 'Weekend') bits.push(`${pct(d.weekend)} of your tokens flowed on weekends`);
  else bits.push(`you kept mostly to regular hours, peaking at ${fmtHour(d.peakHour)}`);
  if (d.persona.noun === 'Model Polyglot') bits.push(`no model got more than ${pct(d.persona.topShare)} of your work`);
  else if (d.persona.noun === 'Context Hoarder') bits.push(`${pct(d.cache.share)} of input came straight from cache`);
  else if (d.persona.noun === 'Marathoner') bits.push(`your average session ran ${fmtTok(d.persona.avgSession)} tokens`);
  else if (d.persona.noun === 'Sprinter') bits.push(`you opened ${fmtInt(d.totals.sessions)} sessions`);
  return bits.join(', and ') + '.';
}

const CSS = `
:root{color-scheme:dark;--bg:#0b0c10;--surface:#14161c;--text:#efefef;--muted:#9c9c9c;--line:#2a2e37;--chip:#20242c}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font-family:"Segoe UI Variable Display","Segoe UI",Inter,system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased}
.top{text-align:center;padding:28px 16px 8px}.top h1{margin:0;font-size:22px;letter-spacing:.02em}.top p{margin:6px 0 0;color:var(--muted);font-size:13px}
.deck{display:flex;flex-wrap:wrap;justify-content:center;gap:24px;padding:20px 16px 32px}
.card{width:min(405px,calc(100vw - 32px));aspect-ratio:9/16;border-radius:28px;overflow:hidden;position:relative;container-type:inline-size;background:var(--surface);box-shadow:0 20px 50px rgba(0,0,0,.45)}
.card::before{content:"";position:absolute;inset:0;pointer-events:none;opacity:.55;background:radial-gradient(120% 60% at 0% 0%,var(--g1),transparent 60%),radial-gradient(90% 50% at 100% 100%,var(--g2),transparent 65%)}
.th-cover{--g1:#e7662455;--g2:#338ced55}.th-blue{--g1:#338ced55;--g2:#1757ac40}.th-violet{--g1:#9887ef55;--g2:#e24d8b33}
.th-orange{--g1:#e7662455;--g2:#d28e0540}.th-aqua{--g1:#00a88850;--g2:#338ced35}.th-green{--g1:#0aac2345;--g2:#00a88840}
.th-final{--g1:#e24d8b55;--g2:#9887ef55}
.in{position:absolute;inset:0;padding:6.4cqw 6cqw 5.4cqw;display:flex;flex-direction:column;font-size:3.95cqw;line-height:1.35}
.kicker{display:flex;justify-content:space-between;text-transform:uppercase;letter-spacing:.14em;font-size:.72em;font-weight:700;color:var(--muted);margin-bottom:1.1em}
.pg{opacity:.6}
h2{font-size:1.85em;line-height:1.08;margin:0 0 .35em;font-weight:750;letter-spacing:-.01em}
.dim{color:var(--muted);font-weight:500}
.lead{margin:0 0 1em;color:#d6d6d6}.lead b,.sub b{color:var(--text)}
.grow{flex:1;display:flex;flex-direction:column}.center{justify-content:center;text-align:center}
.eyebrow{color:var(--muted);font-size:.95em;margin-bottom:.4em}
.hero{font-size:5.3em;font-weight:800;line-height:.95;letter-spacing:-.03em;background:linear-gradient(180deg,#fff,#c9d2e3);-webkit-background-clip:text;background-clip:text;color:transparent}
.hero.sm{font-size:4.6em}
.hero-unit{font-size:1.35em;font-weight:650;margin-top:.15em}
.sub{margin-top:.9em;color:#d6d6d6}.sub.small{font-size:.85em;color:var(--muted);margin-top:.5em}
.grid4,.grid2,.grid3{display:grid;gap:.55em}.grid4,.grid2{grid-template-columns:1fr 1fr}.grid3{grid-template-columns:1fr 1fr 1fr;margin-top:.6em}
.grid4>div,.grid2>div,.grid3>div{background:#ffffff0d;border:1px solid #ffffff12;border-radius:.9em;padding:.65em .8em}
.grid4 b,.grid2 b,.grid3 b{display:block;font-size:1.3em;font-weight:750;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.grid4 span,.grid2 span,.grid3 span{font-size:.78em;color:var(--muted)}
.big-stat{display:flex;align-items:baseline;gap:.6em;margin-bottom:.95em}
.big-stat .num{font-size:2.5em;font-weight:800;min-width:2.7em;letter-spacing:-.02em}
.big-stat .lbl{font-size:.95em}.big-stat small{display:block;color:var(--muted);font-size:.8em;margin-top:.15em}
.spacer{flex:1}
.label{font-size:.72em;text-transform:uppercase;letter-spacing:.12em;color:var(--muted);font-weight:700;margin:.6em 0 .45em}
.chart{width:100%;height:auto;display:block;overflow:visible}
.chart .ax{fill:var(--muted);font-size:9px}.chart .base{stroke:var(--line);stroke-width:1}
.chart [data-tip]{cursor:default}
.legend{display:flex;flex-wrap:wrap;gap:.35em .9em;font-size:.74em;color:#cfcfcf;margin:.5em 0}
.legend i,.scale i{display:inline-block;width:.8em;height:.8em;border-radius:.2em;margin-right:.35em;vertical-align:-.05em}
.scale{display:flex;align-items:center;gap:.25em;font-size:.72em;color:var(--muted);margin-top:.6em}.scale i{margin:0}
.ranks{display:flex;flex-direction:column;gap:.45em;margin-bottom:.4em}.ranks.tall{gap:.8em}
.rk{display:grid;grid-template-columns:1.3em 1fr auto;column-gap:.45em;align-items:center;font-size:.9em}
.rk .no{color:var(--muted);font-weight:700}.rk .nm{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rk .vl{font-variant-numeric:tabular-nums;color:#d6d6d6}
.rk .br{grid-column:2/4;height:.42em;background:#ffffff0d;border-radius:1em;overflow:hidden;margin-top:.2em}.rk .br i{display:block;height:100%;border-radius:1em}
.rk .meta{grid-column:2/4;font-size:.78em;color:var(--muted);margin-top:.15em}
.pills{display:flex;flex-wrap:wrap;gap:.4em;margin-top:.9em}.pills span{background:#ffffff10;border:1px solid #ffffff14;border-radius:2em;padding:.3em .75em;font-size:.8em;color:#cfcfcf}
.vs-head{display:grid;font-weight:750;margin:.3em 0 .5em}
.vs-row{margin-bottom:.75em}.vs-l{font-size:.72em;text-transform:uppercase;letter-spacing:.1em;color:var(--muted);text-align:center}
.vs-v{display:grid;font-weight:700;font-variant-numeric:tabular-nums}
.vs-bar{display:flex;gap:2px;height:.5em;margin-top:.25em}.vs-bar i{display:block;height:100%;border-radius:1em}
code.cmd{font-family:ui-monospace,'Cascadia Code',Consolas,monospace;font-size:.85em;background:#ffffff12;padding:.05em .3em;border-radius:.25em}
.persona{font-size:2.6em;font-weight:800;line-height:1.05;letter-spacing:-.02em;background:linear-gradient(120deg,#f7a06f,#e24d8b 45%,#9887ef);-webkit-background-clip:text;background-clip:text;color:transparent;padding:.1em 0}
.proj{background:#ffffff0d;border:1px solid #ffffff12;border-radius:.9em;padding:.7em .85em;font-size:.88em;margin-bottom:.55em}
.foot{margin-top:auto;padding-top:.8em;font-size:.7em;color:#8a8f99}
.data{max-width:860px;margin:0 auto 48px;padding:0 16px;color:var(--muted);font-size:13px}
.data summary{cursor:pointer;color:var(--text);margin-bottom:8px}
.data table{border-collapse:collapse;margin:10px 0 16px;width:100%}.data td,.data th{border-bottom:1px solid var(--line);padding:4px 8px;text-align:left}
#tip{position:fixed;pointer-events:none;background:#000d;color:#fff;font-size:12px;padding:5px 8px;border-radius:6px;opacity:0;transition:opacity .08s;z-index:9;max-width:240px}
body.solo{background:var(--surface)}body.solo .top,body.solo .data{display:none}body.solo .deck{padding:0;gap:0;justify-content:flex-start}
body.solo .card{width:405px;border-radius:0;box-shadow:none}
`;

const JS = `
const q=new URLSearchParams(location.search).get('card');
if(q){document.body.classList.add('solo');document.querySelectorAll('.card').forEach(c=>{if(c.dataset.n!==q)c.remove()});}
const tip=document.getElementById('tip');
document.addEventListener('mousemove',e=>{const t=e.target.closest('[data-tip]');if(!t){tip.style.opacity=0;return}
tip.textContent=t.dataset.tip;tip.style.opacity=1;const x=Math.min(e.clientX+12,innerWidth-tip.offsetWidth-8);tip.style.left=x+'px';tip.style.top=(e.clientY+14)+'px'});
`;
