# 057 re-review (Claude, 2026-12-05): PASS WITH FIXES

12 of the 15 review items are fixed (H2, M3–M7, L10–L15). H1, M8 and M9 are partly done. Targeted tests pass and
typecheck is clean. Fix the items below. Append notes to `tasks/gemini/057-report.md` under
"## Fixes after re-review". Do not commit. Use temp DBs and fake workers only.

**Already done by Claude. Keep these and do not undo them:**
- **Tests started the real bot session.** A hub test connected a runner, the hub synced the allow-list, and the runner
  started the real WhatsApp worker on `%LOCALAPPDATA%\MyOfis\whatsapp\bot` while the live runner was using it
  ("stream errored out").
  - `packages/tools/src/whatsapp.ts`: the real worker refuses to start under `bun test` (`NODE_ENV=test`).
  - The runner's `set_allowlist` only remembers the list (`rememberWaAllowlist`) when no worker runs, and the list is
    replayed into every new worker.
  - `syncAllowlist` with no enabled collection clears the list without asking for groups.
  - Test: `packages/tools/test/wa-worker-guard.test.ts`.
- **N3:** `isOwnerWs` used `"default"`. It now uses `OWNER_WORKSPACE` (`"owner"`).
- **N4:** a worker that dies while keep-alive is on is started again after 30 s, with the allow-list replayed. The
  runner attaches its bridge to every new worker (`onWaWorkerStart`).
- **Migration:** the raw `CREATE TABLE` in `db/client.ts` was moved to `drizzle/0019_kutipan_processed.sql`.
  - Never add tables in `client.ts`.
  - `bun run db:generate` is broken here: the snapshots stop at 0013, so it regenerates every table. Hand-write
    migrations like 0014–0019 and add the journal entry.

## High
1. **N1 — the monthly summary never sends** (`server.ts` cron `5 0 1 * *` + `runMonthlySummaries`). On the 1st the
   current period is the new month and is skipped as "not due yet". Summarise the **previous** period on the 1st, or
   run the check daily after `due_day`. Test it with the clock set to 00:05 on the 1st.
2. **N2 — the receipt reader ignores the room** (`kutipanAi.ts` around 69–79).
   - Pick only providers from `aiWorkspace(collection.workspace_id)`. Never fall back to `provRows[0]` from another
     room.
   - Resolve the model `"auto"` with `modelCandidates` (today every receipt fails and goes to review).
   - Count the tokens against that room's budget.
   - Test: a member room's receipt never uses the HQ provider, and HQ never uses a member's base_url.
3. **Forged incoming from another runner** (`http.ts` `/api/runner/kutipan/incoming` and `/state`). Accept these only
   from the runner that holds the WhatsApp session: the one `sendKutipanCmd` picks (`whatsapp` in programs). Any
   other runner → 403. Test with two runners.

## Medium
4. **N5 — 071 send-to-self shares the 20/hour budget with Kutipan reacts.** Give the 071 `send` (to the owner's own
   number) its own budget, or do not count reacts in the global budget. Test: 20 reacts do not block one 071 send.
5. **N6 — wrong runner can be picked** (`core.ts` `sendKutipanCmd`). Never fall back to a runner without `whatsapp`:
   return `{ ok: false, error: "no runner with WhatsApp" }` instead. With two `whatsapp` runners, prefer the one whose
   last reported state is `open`.
6. **M9 — purge path check.** Before deleting, resolve the path and check that it is inside the uploads dir (same
   check style as other file deletes). Skip and log anything outside.

## Low
7. **N7:** reuse an existing inactive placeholder for the same sender (match by JID/LID) instead of making a new one.
   Approving a placeholder re-runs `syncAllowlist`.
8. **N8:** persist the status-list dirty flags (a column, or a small table) so a restart inside the batch window still
   sends the list.
9. **N9:** write the duplicate-guard row only after the message is handled, or delete it when handling throws. Test:
   an unsupported file type does not lose the next valid retry.
10. **N10:** CSV export escapes cells starting with `=`, `+`, `-` or `@` (prefix `'`). Test it.
11. **N11:** the runner's forward timeout must be ≥ 90 s. Alternatively, the hub answers 202 at once and processes in
    the background.
12. **N12:** a deliberate unlink (owner pressed "unlink") sends no "logged out" alert and keeps `rate-limit.json`.

## Proof
- Full `bun run verify` passes. Paste the summary.
- No test may print `[wa-worker]` lines. Grep the test output and say so.
