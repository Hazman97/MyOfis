# Task 075 Report: Watchdog Low-Memory Early Warning

## Summary of Changes

1. **Pure memory helpers (`packages/shared/src/watchdogMemory.ts`, exported from `packages/shared/src/index.ts`)**:
   - `parseWinMemory(json)` — parses Windows `Win32_OperatingSystem` KB values (`TotalVirtualMemorySize`, `FreeVirtualMemorySize`, `TotalVisibleMemorySize`, `FreePhysicalMemory`) and top 3 processes by private memory into `MemorySample` (`commit_total_mb`, `commit_free_mb`, `ram_total_mb`, `ram_free_mb`, `top`). Handles PowerShell's single-object `ConvertTo-Json` quirk, returns `null` on bad JSON or missing/invalid fields, and strips filesystem paths and command-line arguments via `sanitizeProcessName()`.
   - `memoryLevel(sample, prevLevel)` — marks `low` when `commit_free_mb < 3072` (3 GB) or `< 10%` of `commit_total_mb`; returns to `ok` when `commit_free_mb > 5120` (5 GB, hysteresis); otherwise keeps `prevLevel`.
   - `memoryAlertDue(state, sample, now)` — alerts only after 2 consecutive `low` readings, at most one 🟠 alert per 30 minutes while `low`, and one 🟢 recovery message when back to `ok`.
   - `formatMemoryAlert(sample)` / `formatMemoryRecovery(sample)` — formats the BM Telegram alert naming the top 3 processes (always sanitized), adding `(WSA: WsaClient.exe /shutdown)` only when the top process starts with `Wsa` or `vmmemWSA`. Advisory only; the watchdog never kills any process.

2. **Watchdog memory probe & alerts (`apps/watchdog/src/watchdog.ts`, `apps/watchdog/src/index.ts`)**:
   - Added `defaultReadMemory()`:
     - On Windows: one hidden PowerShell call (`Bun.spawn` with `windowsHide: true`, argv, no shell, 15 s timeout + `killProcessTree`, `scrubbedPm2Env()`) printing JSON from `Win32_OperatingSystem` + top 3 `Get-Process` by `PrivateMemorySize64` (name + MB only).
     - On Linux/macOS: `os.totalmem()` / `os.freemem()` only, `top: []`.
     - Any failure returns `null` (no alert, no crash).
   - Added `deps.readMemory` and `deps.memoryCheckEvery` (default `5` = every 5 minutes at 1-min cadence) to `WatchdogDeps` and wired `defaultReadMemory` in `apps/watchdog/src/index.ts`.
   - Sends low/recovery messages through `#sendTelegram` (so `redactString` still runs) and writes optional `memory: { ...sample, level, checked_at }` into `WatchdogHeartbeat` (`data/watchdog.json`). When `readMemory` returns `null`, no alert is sent and `heartbeat.memory` is omitted.

3. **Heartbeat + `/health` (`packages/shared/src/watchdog.ts`, `apps/hub/src/health.ts`, `apps/web/src/views/HealthView.vue`)**:
   - Extended `WatchdogHeartbeat` with optional `memory?: WatchdogMemoryHeartbeat` so older heartbeats still parse cleanly.
   - Defensively validated `raw.memory` in `apps/hub/src/health.ts`'s `readWatchdogHeartbeat()`.
   - Added the **Memory** item (`key: "memory"`) in `healthItems()` showing commit free / total and top 3 processes, with `state: "warn"` when `level === "low"` and `"ok"` otherwise.
   - Updated `apps/web/src/views/HealthView.vue` card highlight so `warn` cards turn visibly amber (`border-signal/40 bg-signal-soft/15`) using the page's existing tokens.

4. **Docs (`docs/watchdog.md`)**:
   - Added a **Low-memory early warning (Task 075)** section documenting the 5-minute probe, thresholds/hysteresis, 2-reading trigger, 30-minute cooldown, WSA hint, advisory-only behavior, and `/health` card.

5. **Tests**:
   - `packages/shared/test/watchdogMemory.test.ts` (13 tests): real-shaped JSON parsing, single-object `top`, bad JSON / missing fields, path + command-line stripping, `< 3 GB` / `< 10%` thresholds, 4 GB hysteresis, 2-low trigger / 30-min cooldown / single recovery, WSA hint conditional, and `healthItems()` Memory row + backwards compatibility.
   - `apps/watchdog/test/watchdog.test.ts` (+2 tests, 6 total): 5th-check cadence, 1 low → none, 2 low → 🟠 (with `C:\... --secret=...` stripped), 3rd within 30 min → none, 4 GB hysteresis, recovery → 🟢 once, and `readMemory` returning `null` → no message and no `memory` in heartbeat.

## Verification

1. `bun run typecheck` — **exit 0**
   ```
   $ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
   $ vue-tsc --noEmit -p tsconfig.json
   ```

2. `bun run --cwd apps/web build` — **exit 0**
   ```
   ✓ 4146 modules transformed.
   ✓ built in 2.87s
   ```

3. `bun test` — **exit 0**
   ```
   638 pass
   1 skip
   0 fail
   7206 expect() calls
   Ran 639 tests across 115 files. [477.79s]
   ```

## Not Verified / Notes
- Did **not** start `myofis-watchdog` under PM2 (per instructions: owner's PM2 runs elevated).
- Did **not** visually inspect `/health` in a live browser; verified via `healthItems()` unit tests, `vue-tsc`, and `vite build`.
- Did **not** commit.
