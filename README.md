# endyearllmstats

A "year in review" of your coding-agent LLM usage: 14 phone-portrait (9:16) cards covering total tokens, busiest day,
favourite model by tokens and by money, monthly charts, model eras, work-hours heatmap, streaks, top projects,
tool face-off, biggest session, cache savings and a persona.

T3 Code's usage view only covers 90 days. This tool reads the raw local logs for the whole year.

## Sources

| Tool | Where |
|---|---|
| Claude Code | `~/.claude/projects/**/*.jsonl` |
| Codex | `~/.codex/sessions/**/*.jsonl(.zst)` and `archived_sessions` |
| OpenCode (Crowbot.sh, local models, ...) | `~/.local/share/opencode/opencode.db` and the older `storage/message/*.json` |
| T3 Code usage cache | `~/.t3/userdata/usage-scan-cache-v*.json`: records for Claude transcripts that were already deleted |
| Claude Code `/stats` cache | `~/.claude/stats-cache.json`: daily input+output per model, and per-model cache totals, kept after transcripts are deleted. Used to estimate only the days and models the real logs don't cover. Days with hundreds of 1–2 message sessions count as scripted `claude -p` runs (at most 8 interactive sessions a day). |

Each source is read from Windows and from WSL (`\\wsl.localhost\Ubuntu\home\*`).

## Usage

Requires Node 22.15+ (built-in zstd and `node:sqlite`). No dependencies.

```sh
node wrapped.mjs            # scan, update the ledger, write wrapped-<year>.html
node wrapped.mjs --png      # also write one PNG per card (uses headless Microsoft Edge)
node wrapped.mjs --year 2026  # needed when you run it after the year has ended
node wrapped.mjs --no-scan  # re-render from the ledger only
node validate.mjs           # compare token totals with T3's own 90-day cache
```

## The ledger

Claude Code deletes transcripts after about 30 days, so every run merges what it parses into `ledger/records.jsonl`,
deduplicated per request. Keep that folder: it is the only copy of data whose logs are gone. It is git-ignored because
it is personal.

## Numbers

- Tokens = fresh input + cache writes + cache reads + output, deduplicated per request.
  - Claude: per message and request id.
  - Codex: per `token_count` event, so forked sessions aren't counted twice.
  - OpenCode: per message id.
- Claude Code and Codex costs are API list-price estimates from T3's LiteLLM price table, with tiered and priority rates.
  Subscriptions hide the real bill, so they estimate value, not spend.
- OpenCode costs are what OpenCode recorded, i.e. what the router actually charged; local models cost 0.
- Models with no list price are aliased in `pricing.mjs`.

See [PLAN.md](PLAN.md) for the design iterations.
