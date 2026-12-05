# Task 057 re-review 3 (Claude, 2026-12-05): the 057-review-2 fixes

Tests pass (15/15 in the kutipan + wa-worker-guard files, no `[wa-worker]` lines, no test loosened). N2, N6, N10,
N11 and M9 are fixed. The items below are still broken or were made worse. Fix all six, add the tests listed, keep
every earlier guard (`wa-worker-guard.test.ts`, `OWNER_WORKSPACE`, `onWaWorkerStart`, migration 0019). Gemini never
commits; the real WhatsApp worker must never start in tests. `bun run verify` green at the end.

## Must fix
1. **`/state` can deadlock with two WhatsApp-capable runners** (`core.ts:883-904`, `http.ts:2240`).
   `/api/runner/kutipan/state` is gated by `isKutipanRunner`, but `pickKutipanRunner` uses those very states to choose.
   With runner A (no session) first in `conns` and runner B holding the session, B's `{state:"open"}` gets 403, so it
   is never recorded and B's incoming messages are 403 forever (the runner ignores non-OK replies). `conns` order
   also changes on reconnect.
   - `/state`: accept from any authenticated runner whose stored capabilities include `whatsapp`; record per runner.
   - `/incoming`: accept only from a runner whose last reported state is `open` (not "the one picked").
   - Runner (`client.ts` forward): log non-OK replies and retry 5xx/network errors up to 3 times with back-off; do
     not retry 4xx.
   - Test: two WA runners, A first, B reports open → B's state is recorded, B's incoming is accepted, A's incoming
     is 403.
2. **N9 duplicate race** (`kutipan.ts:907-931`). The check and the insert are split by long awaits, and messages are
   now handled in the background, so a redelivered `message_id` can create two payments and two thank-you messages.
   - Claim first: `insert … on conflict do nothing returning`; if nothing returned, stop. If handling throws, delete
     the claim so a retry can work.
   - Test: call `handleIncoming` twice concurrently (`Promise.all`) with the same receipt → one payment, one reply.
     Also strengthen the existing retry test: assert the retry created the payment and a third delivery is ignored.
3. **Background handling has no order or limit** (`http.ts:2228`). Each incoming message starts its own
   `handleIncoming` at once: order is lost (an admin command and a receipt can swap), parallel AI calls overshoot the
   room budget, and the duplicate-receipt and placeholder (N7) checks race.
   - Put incoming messages through one serial queue in `KutipanService` (a promise chain; errors logged, the chain
     continues). Still return 202 at once.
   - Test: two messages posted back to back are handled in order (the second sees the first's effect).
4. **N1 sends a backlog of summaries** (`kutipan.ts:1884-1889`). No period has ever had `summary_sent_at` set, so
   the first 1st after deploy sends one DM per old period to every admin, plus Telegram copies.
   - Summarize only the **latest** period whose `due_date < klToday`; mark older unsent periods as sent without
     sending.
   - Test: three old unsent periods → exactly one summary sent, all three marked.
5. **N12: a deliberate unlink still sends the Telegram alert** (`worker.mjs:388-393`, `:549-562`).
   `sock.logout()` makes Baileys emit a later `connection.update` close with `loggedOut`. By then `stopping` is
   false again, so the close handler emits `logged_out` with `deliberate:false`, and the hub alerts.
   - Keep a `deliberateLogout` flag that is set before `sock.logout()`, checked in the close handler (emit
     `deliberate: true` and clear it there), and reset only after that close or on the next `start`. Or remove the
     socket's listeners before calling logout.
   - The test must exercise this: a fake socket in the worker test harness (no real Baileys session) that emits the
     loggedOut close after `logout()` → only `deliberate: true` is sent.
6. **N8 restored dirty flags are never flushed** (`kutipan.ts:171-187`). After a restart nothing schedules the
   flush, so the status list waits for the next payment.
   - In the constructor (or `start()`), call `scheduleStatusList` for each restored collection id.
   - Test: restore with a dirty id → the status list is sent after the batch delay (fake timers).

## Should fix (small)
- Reacts now have no cap at all in `worker.mjs`. Give them their own small bucket (e.g. 30/hour) so a loop cannot
  spam reacts.
- The N5 test runs against the TS copy `createPersistentWaRateLimiter`, not `worker.mjs`. Either make the worker
  import the same limiter (a shared `.mjs` module) or test the worker's limiter directly.
- N2 test: run a receipt in `ws_member_own` and assert the member room's own provider gets the call and HQ's does not.
- M9 test: also assert a real `uploads/<id>.<ext>` file is still deleted.
- `"auto"` with no model candidates falls back to a hard-coded model name. Return a clear error instead ("Set model
  untuk provider ini dalam Settings").
- An unsupported file now only logs on the hub. Reply to the sender with the existing "format tak disokong" text.

## Proof (append to `057-report.md`, new section "Fixes after re-review 3")
Per item: the change (file:line) and the test name. `bun run verify` table. Grep of the full test output for
`[wa-worker]`: must be 0.
