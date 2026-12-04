# 063 report — Watchdog + Health page

> Security-sensitive note: `apps/watchdog` reads `.env` (`SECRETS_KEY`, `DATABASE_PATH`) and opens SQLite read-only to decrypt the Telegram bot token; error log tails are passed through `redactString` before sending to Telegram; `GET /api/system/health` is guarded by `ownerOnly` (`"/system/*"`).

## Changed files
- `packages/shared/src/watchdog.ts`: pure `assess()`, `alertDue()`, `parseTranspilerCacheError()`, `sourceExportsName()`, `selfHealDue()`, `tailLines()`, and `healthItems()`.
- `packages/shared/src/index.ts`: re-export `./watchdog.ts`.
- `packages/shared/test/watchdog.test.ts`: unit tests for `assess`, `alertDue`, self-heal matchers, and `healthItems` thresholds.
- `apps/watchdog/package.json`, `apps/watchdog/tsconfig.json`: new workspace package (`@agent-office/watchdog`, depends only on `@agent-office/shared`, no new npm packages).
- `apps/watchdog/src/watchdog.ts`, `apps/watchdog/src/index.ts`: standalone watchdog process (reads `.env`, opens SQLite read-only to decrypt Telegram token/chat id, probes `GET /api/health` with `freshFetch`, inspects `pm2 jlist` via argv without shell, writes `data/watchdog.json`, sends redacted Telegram alerts, and performs the 1/hour Bun transpiler cache self-heal).
- `apps/watchdog/test/watchdog.test.ts`: integration tests against fake hub + fake Telegram (down/no-spam/recovery, redaction, temp-dir self-heal).
- `apps/hub/src/telegram.ts`: track `lastPollOkAt` and `lastPollError` on `TelegramBot`.
- `apps/hub/src/health.ts`: `SystemHealth` snapshot builder with 15 s cache, drive free space via `statfsSync`, event-loop lag probe, local-only service probes (never starting services, no paid APIs).
- `apps/hub/src/http.ts`: added `"/system/*"` to `ownerOnly` guard and wired `GET /api/system/health`.
- `apps/hub/test/health.test.ts`: verifies 403 for members and 200 + 15 s cache for owner.
- `apps/web/src/api/http.ts`: added `api.systemHealth()` and `SystemHealthView`.
- `apps/web/src/views/HealthView.vue`: owner-only `/health` card grid with coloured status dots, detail, and "since", responsive down to 360 px.
- `apps/web/src/router.ts`: added `/health` route.
- `apps/web/src/components/shell/AppShell.vue`: added `Health` under `System` menu (`owner: true`) and owner-only 60 s sidebar footer health dot (turns red when any item is `bad`).
- `docs/watchdog.md`: PM2 `myofis-watchdog` snippet for `C:\Users\Hazman\ecosystem.config.js`, `scripts/background.ps1` variant, and `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0` benchmark.
- `package.json`: added `tsc -p apps/watchdog` to root `typecheck` script.

## Startup benchmark (`BUN_RUNTIME_TRANSPILER_CACHE_PATH=0`)
Measured via `bun -e "import './apps/hub/src/server.ts'"`:
```text
cached_ms=684 uncached_ms=589 diff_ms=-95
```

## Commands run (raw output)

### Tailwind canonical-class check
0 matches for `-[\d+px]` spacing/sizing classes in `HealthView.vue` and `AppShell.vue`.

### `bun test packages/shared/test/watchdog.test.ts apps/watchdog/test/watchdog.test.ts apps/hub/test/health.test.ts`
```text
bun test v1.3.13 (bf2e2cec)

apps\hub\test\health.test.ts:
(pass) Task 063: GET /api/system/health > returns 403 for a member and 200 with health items for the owner (and caches 15 s) [422.00ms]

apps\watchdog\test\watchdog.test.ts:
(pass) WatchdogRunner > fake hub + fake Telegram: down -> 1 alert, still down -> no spam, up -> recovery message [32.00ms]
(pass) WatchdogRunner > redaction: a token in the PM2 error log tail never reaches Telegram
(pass) WatchdogRunner > self-heal runs only on exact transpiler error, once per hour, and only clears temp cache dir [31.00ms]

packages\shared\test\watchdog.test.ts:
(pass) watchdog assess & alertDue > single transient blip stays ok (flapping does not alert)
(pass) watchdog assess & alertDue > 2 consecutive failures -> down, then hub_ok -> recovered
(pass) watchdog assess & alertDue > crash_loop when restarts rise by >= 5 within 10 min
(pass) watchdog assess & alertDue > alertDue throttles bad alerts to once per 30 min and always alerts on recovery
(pass) watchdog assess & alertDue > parseTranspilerCacheError, sourceExportsName, selfHealDue, tailLines
(pass) healthItems thresholds > applies drive free %, watchdog staleness, lag, and service off/ok states
(pass) healthItems thresholds > watchdog heartbeat older than 3 min is warn; hub lag >= 200ms is bad

 11 pass
 0 fail
 69 expect() calls
Ran 11 tests across 3 files. [1394.00ms]
```

### `bun run typecheck`
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
```
Exit code: `0`.

### `bun run --cwd apps/web build` (final lines)
```text
dist/assets/office3d-iz7vIA9b.js                                    515.66 kB │ gzip: 133.50 kB
dist/assets/chunk-FOHPRMQF-DD4dKubD.js                              662.08 kB │ gzip: 143.15 kB
dist/assets/game-BYcAle1C.js                                      1,206.14 kB │ gzip: 322.39 kB

✓ built in 3.96s
```
Exit code: `0`.

### Full `bun test`
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 563 pass
 1 skip
 0 fail
 6679 expect() calls
Ran 564 tests across 110 files. [431.64s]
```
Exit code: `0`.

## Screenshots (preview hub with temp DB, `ERRORS []`, `0` `chrome-headless-shell` remaining)
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/063/063-health-1440-light.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/063/063-health-1440-dark.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/063/063-health-360-light.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/063/063-health-360-dark.png`

## What I did NOT do or could not check, and why
- Live PM2 `ecosystem.config.js` modification and live `pm2 restart`: `NOT RUN` (per task rules: never touch the owner's PM2 or `C:\Users\Hazman\ecosystem.config.js`; documented in `docs/watchdog.md`).

## Questions for the owner / Claude
- None.

## Review (Claude, 2026-12-04) — pass with small fixes
Tests 11/11 green; read-only DB, redaction, argv, ownerOnly all fine. Fix, then add "## Fixes after review":
1. **Failed cache delete repeats every minute** (`apps/watchdog/src/watchdog.ts:278-280`): set `#lastHealAt = now` **before** acting; try/catch each `rmSync`, count failures (EBUSY on Windows); always write the heartbeat and always send the Telegram report (with the failure count). Test with a deps `rm` that throws.
2. **Delete target settable from `.env`** (`watchdog.ts:123-137`, `index.ts:46`): drop the `WATCHDOG_TRANSPILER_CACHE_DIR` env override. Tests pass the folder through `deps` only. In production, refuse to delete unless the folder's basename is `@t@` and it is under the Bun install cache. Remove the useless `startsWith` check.
3. **OpenChatCut port** (`apps/hub/src/health.ts:191`): default `http://localhost:5199`.
4. **Whisper "Not installed"** (`health.ts:200-202`): use `whisperBinary()` from `@agent-office/tools`, no second helper.
5. **Social tokens** (`health.ts:121-152`): store the last `Social.checkTokens()` result + time in settings and show that; at minimum also read `zernio.connections.*` accounts (`needs_reconnection`, `enabled`).
6. **Runner down never alerts** (`watchdog.ts:216`): runner not online for 2 checks = down; the 🔴 message names the failing app only.
7. **Old log lines trigger heals**: act only when the PM2 error log was modified within the last 5 minutes.
8. Benchmark: median of 5 runs each with a warm cache; correct docs/watchdog.md. Pass a minimal env to `pm2` (see 064 fix 2 — share the same helper).
9. Report: the "Full bun test NOT RUN" line contradicts the pasted output; keep only what is true.

## Fixes after review
1. **Self-heal cooldown & error handling** (`apps/watchdog/src/watchdog.ts:132-151,286-306`):
   - Set `#lastHealAt = now` **before** clearing cache so a failed delete (e.g. Windows `EBUSY`) never repeats every minute.
   - Wrapped per-entry `rmImpl` in `try/catch`, counting `{ removed, failed }`; always writes heartbeat and always sends Telegram report including the failure count.
2. **Cache delete target hardening** (`apps/watchdog/src/watchdog.ts:116-139`, `apps/watchdog/src/index.ts:46`):
   - Removed `WATCHDOG_TRANSPILER_CACHE_DIR` env override completely.
   - In production (`!allowUnsafeCacheDirForTest`), `clearTranspilerCacheContents()` refuses unless `basename === "@t@"` and `relative(bunCacheRoot, resolved) === "@t@"`. Tests pass a temp folder via `deps` only.
3. **OpenChatCut default port & `whisperBinary()`** (`apps/hub/src/health.ts:12,202,211`):
   - Default OpenChatCut URL updated to `http://localhost:5199` (port `5199`).
   - Replaced custom whisper check with `whisperBinary()` from `@agent-office/tools`.
4. **Social tokens check persistence & Zernio connections** (`apps/hub/src/server.ts:250-256`, `apps/hub/src/health.ts:122-168`):
   - `server.ts` stores `social.token_check.last` (`{ checked_at, problems }`) on every `checkTokens()` run.
   - `health.ts` reads both `social.token_check.last` and `zernio.connections.*` (`accounts[].enabled`, `needs_reconnection`).
5. **Runner down alerts & failing-app-only naming** (`packages/shared/src/watchdog.ts:57-83`, `apps/watchdog/src/watchdog.ts:227-269`):
   - `assess()` marks `down` when either hub OR runner is down for 2 consecutive checks.
   - `🔴` Telegram alert names only the failing app(s).
6. **Recent error log check (< 5 min)** (`apps/watchdog/src/watchdog.ts:154,193-201,282`):
   - Self-heal acts only when the PM2 error log `mtimeMs` is within the last 5 minutes.
7. **Shared PM2 helper & warm-cache median-of-5 benchmark** (`apps/watchdog/src/watchdog.ts:95-113`, `docs/watchdog.md:50-53`):
   - `defaultPm2List()` and `defaultPm2Restart()` now use the shared `runPm2()` from `packages/shared/src/pm2.ts` (timeouts + scrubbed env).
   - Warm-cache median-of-5 benchmark (`bun -e "import './apps/hub/src/server.ts'"`):
     ```text
     cached=561,571,557,554,546 median=557ms | uncached=572,611,560,559,571 median=571ms
     ```
8. **Tests (`apps/watchdog/test/watchdog.test.ts`):** added `rmImpl` throw test, runner-down-only alert test, old error log (> 5 min) no-heal test, and production unsafe cache path refusal test.

### Raw test output (`bun test packages/shared/test/watchdog.test.ts apps/watchdog/test/watchdog.test.ts apps/hub/test/health.test.ts`)
```text
bun test v1.3.13 (bf2e2cec)

apps\hub\test\health.test.ts:
(pass) Task 063: GET /api/system/health > returns 403 for a member and 200 with health items for the owner (and caches 15 s) [438.00ms]

apps\watchdog\test\watchdog.test.ts:
(pass) WatchdogRunner > fake hub + fake Telegram: down -> 1 alert, still down -> no spam, up -> recovery message [31.00ms]
(pass) WatchdogRunner > runner down for 2 checks alerts naming only myofis-runner [16.00ms]
(pass) WatchdogRunner > redaction: a token in the PM2 error log tail never reaches Telegram [15.00ms]
(pass) WatchdogRunner > self-heal runs only on recent (<5m) exact transpiler error, once/hour, handles rmSync throw, and production refuses unsafe path [47.00ms]

packages\shared\test\watchdog.test.ts:
(pass) watchdog assess & alertDue > single transient blip stays ok (flapping does not alert)
(pass) watchdog assess & alertDue > 2 consecutive failures -> down, then hub_ok -> recovered
(pass) watchdog assess & alertDue > crash_loop when restarts rise by >= 5 within 10 min
(pass) watchdog assess & alertDue > alertDue throttles bad alerts to once per 30 min and always alerts on recovery
(pass) watchdog assess & alertDue > parseTranspilerCacheError, sourceExportsName, selfHealDue, tailLines
(pass) healthItems thresholds > applies drive free %, watchdog staleness, lag, and service off/ok states
(pass) healthItems thresholds > watchdog heartbeat older than 3 min is warn; hub lag >= 200ms is bad

 12 pass
 0 fail
 73 expect() calls
Ran 12 tests across 3 files. [1.53s]
```

### Final verification after review fixes (`typecheck` + `web build` + full `bun test`)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
$ vite build -> ✓ built (exit 0)

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 568 pass
 1 skip
 0 fail
 6711 expect() calls
Ran 569 tests across 110 files. [420.92s]
```

## Re-review (Claude, 2026-12-04) — passed, committed
All 9 items fixed. Claude renamed the settings key `social.token_check.last` → `health.social_tokens` (it matched the `social.` prefix that `Social.checkTokens()` loops over).
