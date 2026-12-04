// API list-price estimate using the same LiteLLM price table T3 downloads (~/.t3/userdata/usage-model-rates.json).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const RATES = path.join(os.homedir(), '.t3', 'userdata', 'usage-model-rates.json');
// Models with no list price of their own are priced as a close sibling.
const ALIASES = { 'codex-auto-review': 'gpt-5.5', 'gpt-5.3-codex-spark': 'gpt-5.3-codex' };

let doc = {};
try { doc = JSON.parse(fs.readFileSync(RATES, 'utf8')).document || {}; } catch {}

const cache = new Map();
export function entryFor(model) {
  if (cache.has(model)) return cache.get(model);
  const m = ALIASES[model] || model;
  const tries = [m, `anthropic/${m}`, `openai/${m}`, `azure/${m}`, m.replace(/-\d{8}$/, '')];
  let e = null;
  for (const k of tries) if (doc[k]?.input_cost_per_token != null) { e = doc[k]; break; }
  if (!e) {
    const k = Object.keys(doc).find(k => k.endsWith('/' + m) && doc[k].input_cost_per_token != null);
    if (k) e = doc[k];
  }
  cache.set(model, e);
  return e;
}

function rate(e, field, prompt, tier) {
  if (!e) return 0;
  let key = field, best = 0;
  const re = new RegExp('^' + field + '_above_(\\d+)k_tokens$');
  for (const k of Object.keys(e)) {
    const mm = k.match(re);
    if (mm && prompt > +mm[1] * 1000 && +mm[1] > best) { best = +mm[1]; key = k; }
  }
  if (tier && e[key + '_' + tier] != null) return e[key + '_' + tier];
  return e[key] ?? null;
}

export function cost(r) {
  const e = entryFor(r.m);
  if (!e) return null;
  const prompt = r.i + r.cr + r.cw;
  const tier = r.tier === 'fast' ? 'priority' : r.tier; // Codex "fast" = priority processing
  const inp = rate(e, 'input_cost_per_token', prompt, tier) ?? 0;
  const out = rate(e, 'output_cost_per_token', prompt, tier) ?? 0;
  const read = rate(e, 'cache_read_input_token_cost', prompt, tier) ?? inp;
  const w5 = rate(e, 'cache_creation_input_token_cost', prompt, tier) ?? inp;
  const w1h = rate(e, 'cache_creation_input_token_cost_above_1hr', prompt, tier) ?? w5;
  const cw1h = r.cw1h || 0;
  return r.i * inp + r.cr * read + (r.cw - cw1h) * w5 + cw1h * w1h + r.o * out;
}

// What the cached tokens would have cost at the plain input rate.
export function costWithoutCache(r) {
  const e = entryFor(r.m);
  if (!e) return null;
  const prompt = r.i + r.cr + r.cw;
  const tier = r.tier === 'fast' ? 'priority' : r.tier;
  const inp = rate(e, 'input_cost_per_token', prompt, tier) ?? 0;
  const out = rate(e, 'output_cost_per_token', prompt, tier) ?? 0;
  return (r.i + r.cr + r.cw) * inp + r.o * out;
}
