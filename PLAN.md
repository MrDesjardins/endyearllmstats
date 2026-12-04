# LLM Wrapped 2026 — plan (3 iterations)

## v1 — the prompt taken literally
Parse logs → yearly token total, busiest day, favourite model by tokens and by $, monthly bar chart,
phone-portrait panels.

**Critique of v1**
- T3 only shows 90 days because its scan cache (`~/.t3/userdata/usage-scan-cache-v17.json`) starts at
  `coveredSince` = 2026-09-05. Older data lives only in the raw logs.
- Raw logs are spread over 4 places: Windows + WSL × Claude Code + Codex.
- **Claude Code deletes transcripts after ~30 days** (Windows Claude logs start 2026-10-01). A run on Dec 31
  would have lost Oct–Nov. → each run must *archive* what it parsed.
- "Tokens" is ambiguous: cache reads are most of the volume. Need fresh vs cached split.
- "Money" is API list-price equivalent (subscriptions hide the real bill) — must be labelled.

## v2 — correct and durable
- Zero-dependency Node script (Node 22 has built-in zstd for Codex `.jsonl.zst`).
- Sources: `~/.claude/projects`, `~/.codex/sessions` (+ archived), and the same under `\\wsl.localhost\Ubuntu\home\<user>`.
- Normalise every request into one record: ts, provider, model, input, cache_write, cache_read, output,
  reasoning, session, project (from cwd).
  - Claude: dedup by `message.id:requestId` (streamed chunks repeat); input excludes cache.
  - Codex: per-turn `last_token_usage` from `token_count` events; `input` *includes* cached → fresh = input − cached;
    skip repeated events (unchanged totals) and fork/resume copies (dedup by session+ts+usage signature).
- **Ledger**: append new records to `ledger/2026.jsonl` keyed by dedup key; merge with old ledger each run,
  so deleted transcripts still count in December.
- Cost from T3's own price table (`usage-model-rates.json`, LiteLLM format) with per-token input/output/cache
  rates; unknown models reported, not silently priced at 0.
- Times in local timezone.
- Validation: for the overlapping 90 days, compare totals with T3's scan cache.

## v3 — make it a real "year in review"
Output: one self-contained `wrapped-2026.html` (inline SVG, no CDN), a stack of 9:16 phone cards
(~400×710), scroll-snap, dark gradient themes per card. Cards:
1. **Cover** — total tokens, API-equivalent $, sessions, active days.
2. **For scale** — tokens as books / Wikipedia fractions, $ as coffees.
3. **Month by month** — stacked bars Claude vs Codex + cost line; biggest month called out.
4. **Your year in squares** — calendar heatmap (vertical weeks for portrait).
5. **Your biggest day** — date, tokens, $, sessions, top project & model that day.
6. **Favourite model** — podium by tokens vs podium by $ (when they differ, say so).
7. **Model eras** — 100% stacked share per month: which model ruled each month.
8. **When you work** — hour × weekday heatmap, night-owl %, weekend %.
9. **Streaks** — longest streak of active days, longest break.
10. **Top projects** — top 5 repos by tokens.
11. **Claude vs Codex** — face-off: tokens, $, sessions, avg session size.
12. **Marathon session** — largest single session.
13. **Cache magic** — % input served from cache and $ saved by it.
14. **Your persona** — a rule-based title (e.g. "Night-shift architect") + closing stats.
Footer: data coverage per source (earliest record) so gaps are honest; "year to date" + projection
to Dec 31 when run before year end.

## Added while building
- Rescue: T3's cache still holds parsed records for ~86 Claude transcripts that Claude Code already deleted; they're
  copied into the ledger.
- OpenCode (Crowbot.sh, omniroute, local vLLM/Ollama) from `~/.local/share/opencode/opencode.db` (Windows + WSL).
  Cost = OpenCode's own recorded cost (what the router charged). Router-specific model ids are folded together.
- Validation: per-month totals match T3's cache within ~1% over its window (`node validate.mjs`).

Run: `node wrapped.mjs [--year 2026] [--png] [--no-scan]` → updates ledger, writes `wrapped-2026.html`.
December: rerun the same command; ledger keeps today's data.
