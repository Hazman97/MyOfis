# Task 085: honest run outcomes and a daily real-model canary

Owner goal (2026-12-05): "every function works, no bugs when I test". Claude read the real DB (21 Nov–5 Dec):
- 71 runs: 66 "done", 5 failed;
- at least 2 of the "done" runs were stops at the token or step limit;
- Cikgu Tech: 0 successful scripts in 4 runs;
- no `video_script` or video draft ever.

Unit tests use fake models, so they cannot catch this. Two parts. Do this after 084.

Read first: `CLAUDE.md`, `docs/decisions/learning-and-agents.md` (run limits, context budget),
`docs/decisions/platform.md` (watchdog, Telegram), `apps/runner/src/runtimes/aiSdk.ts` (`stopWhen`, the "Stopped at the
step limit" note near line 380), `packages/shared/src/entities.ts` (`RunStatus`), `packages/shared/src/reducer.ts`.

## Part A: say why a run ended
1. Add `outcome` to runs:
   `"completed" | "step_limit" | "token_limit" | "time_limit" | "stuck" | "failed" | "cancelled"`.
   - Keep `status` as it is (UI and tests depend on it).
   - Store `outcome` in a new nullable column: hand-written migration with `ALTER TABLE` + journal entry. Read
     `docs/decisions/core.md`; never use `db:generate`.
   - The runner sends it in the final run event:
     - extend the protocol's `run.finished` payload with an optional `outcome`;
     - `aiSdk.ts` sets it from which `stopWhen` fired (step count, `budgetStop`, `stuckStop`/`repeatStop`) or from
       the finish reason (`length` → `token_limit`);
     - other runtimes send `completed`, or nothing (`null` = old run).
2. UI:
   - the run list and the run page show a chip: "Siap" (green), "Berhenti: had langkah / had token / tersangkut"
     (amber), or "Gagal" (red);
   - the job card in Drafts/Explainer uses the same wording;
   - the explainer `stopped` step (081) reads `outcome` instead of regex-matching the error text.
3. **Flow health page** `/health/flows` (owner room only):
   - per agent, for the last 14 days: runs, completed, stopped (by reason), failed, and drafts produced;
   - the last 5 problem runs, with links;
   - a red dot on agents with 0 completed runs out of ≥ 3.
   Pure aggregation function in hub with tests.
4. Tests:
   - each `stopWhen` reason gives the right outcome (fake model that never stops; tiny `max_steps`; tiny token
     budget);
   - old runs without an outcome still render;
   - health aggregation over seeded runs.

## Part B: daily canary with the real model
A small set of fixed jobs that run every day at **04:30 KL** on the real runner and model, and tell the owner on
Telegram only when something breaks.

1. **Canary definitions** in `apps/hub/src/canary.ts` (pure list + runner):
   - **C1 explainer script:** a job for the agent with `save_script_draft` (prefer `cikgu-tech`). Input =
     `explainerFromResearch()` built from a **fixed fixture** (3 verified facts with fake `example.gov.my` URLs, in
     the repo). Pass = a `video_script` draft saved within 10 minutes, only fixture facts used (every `source_url`
     in its fact_sheet is from the fixture), and outcome `completed`.
   - **C2 marketing draft:** the Marketing agent writes one post for a fixture brief. Pass = a draft saved, outcome
     `completed`.
   - **C3 Kutipan receipt reader:** `readReceipt` on a fixture receipt image in the repo (fake bank screenshot made
     for the test, **not** the owner's). Pass = amount and ref no. extracted correctly.
2. Canary output must never be published or sent:
   - canary jobs run in their own `canary` room / workspace (create it if missing, hidden from the room list);
   - their drafts are auto-archived as `rejected` with note "canary";
   - no posting, no WhatsApp, no TikTok.
3. Schedule with the existing cron mechanism; `CANARY_ENABLED` setting (default on); a **Jalankan sekarang**
   button on `/health/flows`.
4. Report:
   - store each result (canary id, pass/fail, reason, run id, duration, tokens);
   - show the last 14 days as a grid on `/health/flows`;
   - Telegram message only on a fail, or on the first pass after a fail ("C1 pulih").
5. Budget:
   - each canary has a token cap (e.g. 40k);
   - canaries skip, with a "skipped: budget" result, when the room budget is out;
   - total under 150k tokens a day.
6. Tests (fake runtime, no network):
   - pass and fail detection for each canary;
   - drafts archived;
   - nothing published;
   - Telegram only on change;
   - the schedule is registered.

## Rules
- Do not change any existing test's expectation. Gemini never commits. Temp DBs in tests.
- Record in `docs/decisions/learning-and-agents.md` (outcome) and `docs/decisions/platform.md` (canary).

## Proof (`085-report.md`)
- `bun run verify` table.
- Screenshots of `/health/flows` with seeded data (1440 light, 390 dark).
- One real **Jalankan sekarang** run is the **owner's** step; do not run it on the real hub yourself. Say so.
