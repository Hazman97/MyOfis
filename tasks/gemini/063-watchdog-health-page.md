# 063: Watchdog + Health page

Owner (2026-12-03): MyOfis should be the centre for all his AI work. On 2026-12-03 the hub crashed **132 times in a
row** under PM2 and nobody knew, because the Telegram bot lives inside the hub.

The cause: Bun's runtime transpiler cache (`~/.bun/install/cache/@t@`) held a corrupt entry for
`packages/tools/src/video.ts`, a big file (84 KB). Importing it gave **0 exports**, so every import of `probe`
failed with `SyntaxError: Export named 'probe' not found`. With `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0` it had 46
exports, so the source itself was fine.

Read first: `SUPERVISOR.md`, CLAUDE.md "Telegram", "Nightly backup", "Background mode", "System page",
`apps/hub/src/http.ts` (`GET /api/health` exists and returns `{ok:true}`), `apps/hub/src/crypto.ts`,
`apps/hub/src/telegram.ts`, `apps/hub/src/systemInfo.ts`, `apps/hub/src/diskUsage.ts`, `scripts/background.ps1`.

## Part A: the watchdog (a separate process; it must work when the hub is dead)
- New workspace app `apps/watchdog` (Bun; deps: `@agent-office/shared` only; you may import the hub's
  `crypto.ts`). Entry `apps/watchdog/src/index.ts`. Allowed: one new workspace package, no npm packages.
- **Config:** it reads the repo `.env` itself (`SECRETS_KEY`, `DATABASE_PATH`, `HUB_PORT`) and never prints it. It
  opens the SQLite DB **read-only** to get the Telegram bot token (decrypt with `SECRETS_KEY`) and the owner chat
  id, and caches both in memory. `WATCHDOG_INTERVAL_MS` defaults to 60 000.
- **Each check:**
  - `GET http://127.0.0.1:<port>/api/health` with a 5 s timeout, through `freshFetch`.
  - When `pm2` is on PATH: `pm2 jlist`, run as argv with no shell. Read `restart_time`, `status` and
    `pm_err_log_path` for the apps named `myofis-hub` and `myofis-runner` (names configurable).
  - Write a heartbeat to `data/watchdog.json`: `{checked_at, hub_ok, runner_ok, restarts, last_alert}`.
- **Pure logic** in `packages/shared/src/watchdog.ts`, tested:
  - `assess(history)` returns `ok | down | crash_loop | recovered`.
    - `down` = 2 failed checks in a row.
    - `crash_loop` = restart count up by ≥ 5 within 10 min.
  - `alertDue(state, now)`: at most one alert per 30 min while the state stays bad, and always one on recovery.
- **Telegram alerts** (`TELEGRAM_API_BASE` for tests):
  - 🔴 down / crash loop: app name, restart count, and the last 15 lines of the PM2 error log, put through the
    shared `redact`.
  - 🟢 back up: the downtime in minutes.
- **Self-heal**, one known fix only, at most once per hour, always reported on Telegram:
  - Trigger: the error log tail matches `/Export named '.+' not found in module/` **and** the file named exists and
    exports that name in its source text.
  - Action: empty `~/.bun/install/cache/@t@` (the contents only, nothing outside it), then
    `pm2 restart myofis-hub myofis-runner`.
  - It never deletes or restarts anything else.
- **Running it:** add a `myofis-watchdog` block to `docs/watchdog.md` for the owner to paste into
  `C:\Users\Hazman\ecosystem.config.js` (do not edit that file yourself), plus a `scripts/background.ps1` variant.
- **Docs:** also mention the option `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0` for hub/runner (it costs startup time;
  measure it and put the numbers in the report).

## Part B: Health page `/health` (owner only, System menu)
- `GET /api/system/health` (`ownerOnly`). Each item has `{key, label, state: ok|warn|bad|off, detail, since}`;
  the pure `healthItems()` lives in shared. Items:
  - hub uptime, RSS memory, event-loop lag;
  - the watchdog heartbeat (`data/watchdog.json` older than 3 min = warn);
  - each runner: online, last seen, programs;
  - DB size and the free space on each drive used by `diskUsage` places (< 10 % free = warn, < 5 % = bad);
  - last backup (`Backups`), and last offsite backup when 068 exists;
  - Telegram polling last OK; the social token check (`checkTokens` result);
  - local services, probed only and **never started**: 9Router `GET /v1/models`, ComfyUI only if its port is open
    (else `off`), OpenChatCut port, whisper binary present.
- Cache it for 15 s. Do not call paid APIs.
- Web `views/HealthView.vue`: a grid of cards with a coloured dot, the detail, and "since"; works at 360 px. Add a
  small dot in the sidebar footer that turns red when any item is `bad` (poll every 60 s, owner only).

## Tests
- `assess` / `alertDue` cases (flapping, recovery, crash loop).
- The watchdog against a fake hub and a fake Telegram: down → one alert, still down → no spam, up → recovery
  message.
- Redaction: a token in the log tail never reaches Telegram.
- Self-heal: runs only on the exact error, only once per hour, and only touches a temp fake cache dir (the dir comes
  from an env var in tests).
- The health route is 403 for a member.
- `healthItems` thresholds.

## Proof
Raw new tests, `bun run typecheck`, full `bun test`, the web build's final lines, and `/health` screenshots
(desktop + 360 px) from a preview hub. Anything not run is NOT RUN. Do not commit; do not touch the owner's PM2.
