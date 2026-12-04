// Compares this tool's numbers with T3's own 90-day scan cache.
import { collect, t3CacheTotals } from './collect.mjs';
import { cost, entryFor } from './pricing.mjs';

const recs = await collect();
const t3 = t3CacheTotals();
const mine = {};
for (const r of recs) {
  if (r.t < t3.since || r.w === 'wsl') continue; // T3 doesn't scan WSL
  const k = `${r.p} ${new Date(r.t).toISOString().slice(0, 7)}`;
  mine[k] = (mine[k] || 0) + r.i + r.cr + r.cw + r.o;
}
console.log('\nprovider month     T3 cache        ours            diff');
for (const k of [...new Set([...Object.keys(t3.tot), ...Object.keys(mine)])].sort()) {
  const a = t3.tot[k] || 0, b = mine[k] || 0;
  console.log(k.padEnd(16), String(a).padStart(14), String(b).padStart(14), ((b - a) / (a || 1) * 100).toFixed(2) + '%');
}
const unpriced = {};
let total = 0, since = 0;
for (const r of recs) {
  const c = cost(r);
  if (c == null) unpriced[r.m] = (unpriced[r.m] || 0) + 1; else { total += c; if (r.t >= t3.since) since += c; }
}
console.log('\nunpriced models:', unpriced);
console.log('cost since T3 window start $' + since.toFixed(2), ' all-time $' + total.toFixed(2));
const byModel = {};
for (const r of recs) byModel[r.m] = (byModel[r.m] || 0) + 1;
console.log(Object.entries(byModel).map(([m, n]) => `${m}:${n}${entryFor(m) ? '' : '(no price)'}`).join('  '));
