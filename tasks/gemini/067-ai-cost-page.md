# 067: One page for all AI costs and usage

The owner uses many AI sources: canopy-ai (his own server), 9Router (Kilo free, Cline…), OpenRouter, Hermes,
local ComfyUI and whisper, plus Zernio (paid per account). He wants one page that shows what everything uses and
costs.

Read first: `SUPERVISOR.md`, `packages/shared/src/pricing.ts` (`cost_usd`, `cost_unknown`), CLAUDE.md "Budgets",
"Switching models" (auto model, `activeModels`), "Local AI Images" (`settings.image_gen`), "Zernio", "Notulis"
(whisper), the `runs` table (tokens and cost per run).

## Data (no migration unless needed; say why if you add one)
- **Runs** already carry tokens in/out, `cost_usd` and `cost_unknown`. Make sure the model that actually answered
  (auto fallback) is stored or derivable. If it is not, add it to the run's end event and say how.
- **Owner price overrides** in `settings` `pricing.overrides`: `{provider_id: {model|"*": {input_per_mtok,
  output_per_mtok}}}`. Local/self-hosted providers default to 0. Overrides apply when the page is computed, never
  by rewriting old runs.
- **Non-token work:** count it from what exists: ComfyUI images (count and GPU seconds if logged), whisper and
  ffmpeg minutes (from direct job durations). Show these as usage, not money.
- **Fixed costs** in `settings` `costs.fixed`: rows `{name, monthly_myr}` the owner types (Zernio plan, Cloudflare,
  electricity…).
- **Real provider balance, where an official endpoint exists:** OpenRouter has a key/credits endpoint. Check its
  current docs, quote the URL and date in the report, call it at most once per hour, and cache the result. For
  9Router and the others, use tokens only unless you find a documented endpoint.

## Logic (pure, `packages/shared/src/costs.ts`, tested)
- `costSummary(rows, {from, to, groupBy: day|agent|provider|model|room|job_type}, overrides)` returns totals
  (USD + MYR via the owner's rate setting, default 4.70), tokens, runs, the unknown-cost token count, and the
  share of free vs paid.
- `budgetAlerts(summary, limits, sent)`: monthly limits per provider (`settings` `costs.limits`) alert once at 80 %
  and once at 100 % per month (Telegram). These limits are separate from the existing daily token budget, which
  stays untouched.

## Hub
- `GET /api/costs?from&to&group` (`ownerOnly`; room filter optional), `PUT /api/costs/settings`.
- The alert check runs on the existing hourly timer.

## Web: `/costs` (System menu, owner only)
- Range picker (7 d / 30 d / this month / custom).
- Totals row: USD, MYR, tokens, runs, % free.
- A stacked bar per day by provider (plain SVG/CSS, no chart package).
- Tables: top agents, models, job types and rooms.
- A "Model auto fell back N times" line.
- Fixed costs and an editor for limits/overrides.
- Unknown-cost rows shown as tokens with a "set a price" link.
- Works at 360 px.

## Tests
- `costSummary` grouping, overrides, unknown cost and MYR conversion.
- `budgetAlerts` once per threshold per month.
- The OpenRouter balance call against a fake server (cached for 1 h, key never in the response to the browser).
- 403 for members.

## Proof
Raw new tests, typecheck, full `bun test`, the web build, and screenshots with seeded fake runs. Anything not run
is NOT RUN. Do not commit.
