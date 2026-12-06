# Review 085: honest run outcomes, /health/flows, canary (Claude, 2026-12-05) — PASS with fixes

Migration 0021 is journaled and matches `schema.ts`; `runs.status` unchanged; routes use `ownerOnly`; canary room
hidden, drafts auto-rejected, mock provider in tests, budget guards present. No conflict with
`apps/runner/src/runtimes/toolRepair.ts` (Claude's change — do not touch it).

## Medium
- **M1. A stuck stop is saved as "completed" when the model wrote text earlier.** `apps/runner/src/runtimes/aiSdk.ts`
  ~361-403 sets `stuck` only on the throw path (`!full`) or `repeating()`. Model writes text in step 1, then 3 failing
  tool calls → `stuckStop` → "Siap". Fix: `else if (stuckRun >= STUCK_STEPS) outcome = "stuck"`; test it.
- **M2. Job board and draft cards still say plain "done".** `apps/web/src/views/DashboardView.vue:354` and
  `JobView.vue:34` pass only `j.status` to `StatusBadge`; `DraftCard.vue` has no outcome wording. Pass the last run's
  outcome everywhere a job status is shown.

## Low
- **L1.** Canary C2 falls back to any owner agent with `save_draft` (could be Publisher) and keeps the agent's full
  tool set (`memory`, `skill_manage`, `consult_agent`). For `ws_canary` jobs allow only `save_draft`,
  `save_script_draft`, `read_brief`, `skills_list`, `skill_view`; no fallback agent: fail C2 instead.
- **L2.** C3 calls `readReceipt` with `OWNER_WORKSPACE` and records `tokens: 0`. Use `CANARY_WORKSPACE`, record tokens.
- **L3.** `evaluateC1` passes with an empty `fact_sheet`. Require ≥ 1 fact with a `source_url` from the fixture.
- **L4.** The canary job paths (`#runC1`/`#runC2`) are never exercised. Add a test running
  `runAll({ids:["c2_marketing_draft"]})` with the mock-script agent.
- **L5.** The assistant token can `POST .../canary/run` and `PUT .../canary/settings`. Add
  `/^\/health\/flows\/canary(\/|$)/` (POST, PUT) to `ASSISTANT_DENY_RULES` (`apps/hub/src/auth.ts`).

Append "## Fixes after review" to `085-report.md`.
