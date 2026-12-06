# 057-review-3 report

## Must fix (all 6 fixed)
1. **`/state` deadlock with two WA-capable runners + runner forward retry:**
   - `apps/hub/src/core.ts` (`isWaCapableRunner`, `isOpenWaRunner`): separated stored `whatsapp` capability check from last-reported `"open"` state check.
   - `apps/hub/src/http.ts` (`POST /api/runner/kutipan/state`, `POST /api/runner/kutipan/incoming`): `/state` now accepts any authenticated runner with `whatsapp` capability and records per runner; `/incoming` accepts only runners whose last reported state is `"open"`.
   - `apps/runner/src/client.ts` (`#attachWaBridge`): logs non-OK replies, retries 5xx/network errors up to 3 times with backoff (`500 ms / 1500 ms / 3000 ms`), never retries 4xx, and reports `{ state: "open" }` immediately if attaching to an already-open worker.
   - Test: `apps/hub/test/kutipan-rereview-3.test.ts` — `Must #1: two WA runners (A first, B open) -> B's /state is recorded, B's /incoming is 202, A's /incoming is 403`.
2. **N9 concurrent duplicate race:**
   - `apps/hub/src/kutipan.ts` (`handleIncoming`): atomically claims `message_id` first via `insert(...).onConflictDoNothing().returning(...)`; if not claimed, returns immediately; deletes the claim on throw so a retry succeeds.
   - Test: `apps/hub/test/kutipan-rereview-3.test.ts` — `Must #2: concurrent duplicate handleIncoming creates 1 payment & 1 reply; throw releases claim, retry succeeds, 3rd is ignored`.
3. **Background incoming serial queue:**
   - `apps/hub/src/kutipan.ts` (`enqueueIncoming`) & `apps/hub/src/http.ts` (`POST /api/runner/kutipan/incoming`): serializes incoming messages through a single promise chain (`#incomingQueue`), logging errors and continuing, while still returning HTTP 202 immediately.
   - Test: `apps/hub/test/kutipan-rereview-3.test.ts` — `Must #3: enqueueIncoming processes back-to-back messages strictly in order (2nd sees 1st's effect)`.
4. **N1 monthly summary backlog:**
   - `apps/hub/src/kutipan.ts` (`runMonthlySummaries`): sorts unsent past periods descending, sends **only the latest** period's summary, and marks older unsent periods as sent without sending.
   - Test: `apps/hub/test/kutipan-rereview-3.test.ts` — `Must #4: three old unsent periods -> runMonthlySummaries sends exactly 1 summary (latest) and marks all 3`.
5. **N12 deliberate unlink false Telegram alert:**
   - `packages/tools/whatsapp/workerLogic.mjs` (`createLogoutGuard`) & `packages/tools/whatsapp/worker.mjs` (`connect`, `connection.update`, `case "logout"`): tracks `deliberateLogout` before `sock.logout()`, removes `connection.update` listeners on logout, and ensures only `{ state: "logged_out", deliberate: true }` is emitted (reset on next `connect`).
   - Test: `apps/hub/test/kutipan-rereview-3.test.ts` — `Must #5: deliberate logout with fake socket emitting loggedOut close only emits deliberate: true`.
6. **N8 restored dirty flags scheduled on startup:**
   - `apps/hub/src/kutipan.ts` (`constructor`): calls `scheduleStatusList(id)` for every restored dirty collection id.
   - Test: `apps/hub/test/kutipan-rereview-3.test.ts` — `Must #6: restored dirty collection id schedules and flushes status list after batch delay`.

## Should fix (all 6 fixed)
- **React cap (30/hour) + shared `.mjs` limiter:** extracted `createWaRateLimiter` into `packages/tools/whatsapp/workerLogic.mjs` (used directly by both `worker.mjs` and `packages/tools/src/whatsapp.ts`), adding a dedicated `react` bucket (`30/hour`) that never blocks `global` or `self_send`.
- **N2 member room own provider:** tested in `Should-fixes` — receipt in `ws_member_own` calls member room's provider while HQ's provider gets 0 calls.
- **M9 real file deletion:** tested in `Should-fixes` — real `uploads/upl_real_old.jpg` (> 90 days) is deleted from disk while unsafe `../` paths stay skipped.
- **`"auto"` with no model candidates:** `apps/hub/src/kutipanAi.ts` now throws `"Set model untuk provider ini dalam Settings"` instead of falling back to a hard-coded model name (tested in `Should-fixes`).
- **Unsupported file reply:** `apps/hub/src/kutipan.ts` (`#handleGroupMessage`) replies `"Format fail tidak disokong — sila hantar screenshot resit (PNG/JPG/WebP) atau fail PDF sahaja 🙏"` to the sender (tested in `Should-fixes`).

## What was NOT run
- No real WhatsApp worker or Baileys session was started (`wa-worker-guard.test.ts` intact).
- No real Telegram or LLM API calls were made (fake servers/transports only).
- No git commit was made.

## Verify
Full test run (`bun run verify --task 057`, 2026-12-05 14:42 KL, git `1cf0f72`):
| check | exit | time | result |
| --- | --- | --- | --- |
| test | 0 | 519 s | 718 pass / 1 skip / 0 fail (Ran 719 tests across 131 files) |
| build | 0 | 6 s | ok |

After adding `packages/tools/whatsapp/workerLogic.d.mts` and fixing the 2-line `RunnerConn` test mock in `apps/hub/test/kutipan-rereview-3.test.ts` (`bun run verify --task 057 --only typecheck,build`, 2026-12-05 14:44 KL, git `1cf0f72`):
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 37 s | ok |
| build | 0 | 3 s | ok |

- Targeted re-run `bun test apps/hub/test/kutipan-rereview-3.test.ts`: **7 pass / 0 fail** (68 expect() calls, 3.40 s).
- **`[wa-worker]` grep count** across the full 719-test output: **0**.

## Fixes after review 4

- **H1 (Runner reconnect re-reports live WA worker state after hub-only restart):**
  - `apps/runner/src/client.ts`: extracted `#postWaHub` and updated `case "welcome"` so on every WebSocket reconnect, if an active WA worker exists (`this.#waWorkerRef ?? currentWaWorker()`), the runner ensures `#attachWaBridge` is wired and immediately POSTs its current state (`{ state: "open" }` or `{ state: "logged_out", deliberate: false }`) to `/api/runner/kutipan/state` — repopulating the restarted hub's in-memory `#waRunnerStates` so `/api/runner/kutipan/incoming` never returns 403.
  - Test: `apps/hub/test/kutipan-rereview-3.test.ts` — `Review 4 H1: hub-only restart with runner and open WA worker still alive re-reports open state on welcome and accepts /incoming` (stops Hub #1, starts Hub #2 on same port & DB while `RunnerClient` + fake open `WaWorker` stay alive, verifies `isOpenWaRunner` transitions `false -> true` on reconnect and `/incoming` returns HTTP 202).
- **L1 (Exercise `worker.mjs` real `handle("logout")` wiring):**
  - `packages/tools/whatsapp/worker.mjs`: exported `handle`, `logoutGuard`, and test seam `__testBindWorker` (guarded `readline` main loop behind `WA_WORKER_NO_MAIN !== "1"`).
  - Test: `apps/hub/test/kutipan-rereview-3.test.ts` — `Review 4 L1: worker.mjs handle('logout') wiring removes listeners, ends socket, and emits only deliberate: true` (injects fake socket with real `EventEmitter`, triggers `connection.update` `loggedOut` during `sock.logout()` and after `removeAllListeners("connection.update")`, verifies `sock.logout()`, `ev.removeAllListeners("connection.update")`, `sock.end()`, single `{ event: "state", state: "logged_out", deliberate: true }` event, creds wiped, `rate-limit.json` preserved).
- **L2 (Unsupported media reply respects `test_mode`, STOP/`dm_opt_out`, and daily DM cap):**
  - `apps/hub/src/kutipan.ts` (`#handleGroupMessage`): checks matched member's `dm_opt_out` (returns silently if opted out), routes sender reply through `#sendMemberDm` (honouring `test_mode`, owner WA routing with `[UJIAN → name]`, and first-week 20/day DM cap), falling back to group `[UJIAN]` message only in `test_mode` when no owner phone is configured or when `sender_phone` is absent.
  - Test: `apps/hub/test/kutipan-rereview-3.test.ts` — `Review 4 L2: unsupported media reply respects test_mode (routes to owner, not real sender) and STOP (opt_out)`.

### Verification (review 4)
- `bun test apps/hub/test/kutipan.test.ts apps/hub/test/kutipan-accounts.test.ts apps/hub/test/kutipan-go-live.test.ts apps/hub/test/kutipan-lid.test.ts apps/hub/test/kutipan-rereview.test.ts apps/hub/test/kutipan-rereview-3.test.ts apps/hub/test/kutipan-review-fixes.test.ts packages/tools/test/wa-worker-guard.test.ts`: **34 pass / 0 fail** (356 expect() calls, 16.17 s).
- `bun run verify --only typecheck` (2026-12-05 18:42 KL): **exit 0** (`37 s`).
- Not run: full repo test suite / build (unchanged web/unrelated packages), no real WhatsApp session, no `git commit`.
