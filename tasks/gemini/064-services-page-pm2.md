# 064: Services page (see and control the owner's PM2 apps from MyOfis)

The owner wants MyOfis to be the centre of everything running on this PC. PM2 runs 12 apps from
`C:\Users\Hazman\ecosystem.config.js`: 9router, CanopyNet-Backend/Frontend, LayanMovie-Dev, Man-Storage,
YTDownload-Engine, mind-smart-hub-backend/frontend, mind-stream-server/license, myofis-hub and myofis-runner. He
wants to see them and start/stop them from his phone.

Read first: `SUPERVISOR.md`, `063-watchdog-health-page.md` (reuse its `pm2 jlist` reader), CLAUDE.md "Telegram"
(signed callback buttons), "Members and workspaces" (`ownerOnly`), shared `redact`.

## Hub: `apps/hub/src/services.ts`
- **Reading:** pure `parsePm2List(json)` in shared. It returns `{name, pm_id, status, cpu, memory, restarts,
  uptime_ms, cwd, out_log, err_log}` and drops everything else; never return `pm2_env.env` (it holds secrets).
- **Routes:**
  - `GET /api/services` (`ownerOnly`): the list plus settings `services.config` = `{allow: string[], urls:
    {name: url}, labels}`.
  - `POST /api/services/:name/{start|stop|restart}` (`ownerOnly`):
    - only for a name that is in `services.config.allow` **and** appears in the current jlist (exact match);
    - `all`, ids, globs and names with spaces or quotes are refused with a 400;
    - it runs `pm2 <action> <name>` as argv with no shell;
    - it never runs `delete`, `kill`, `save`, `startup`, `flush` or any other command.
  - `GET /api/services/:name/logs?stream=out|err&lines=N` (N ≤ 500). It reads the tail of the log path that came
    from jlist, never a path from the request, and puts every line through `redact` plus the hub's secret
    patterns.
  - `PUT /api/services/config` (`ownerOnly`). The default `allow` is empty: every app starts read-only until the
    owner ticks it.
- **Self-restart:** when `myofis-hub` restarts itself, answer first, then spawn the restart detached.
  `myofis-runner` is fine.
- **Audit:** each action emits a `service.action` event `{name, action, by, ok}`. Add it to the reducer if needed
  and to `REACTIONS` in the office brain (keep them in sync).
- **Telegram:**
  - `/services` lists status emojis.
  - `/restart <name>`, `/stop <name>` and `/start <name>` answer with a signed confirm button (same HMAC pattern
    as `q:`/`d:` callbacks) and act only after the owner taps it.

## Web: `views/ServicesView.vue` (`/services`, System menu, owner only)
- One card per app: a status dot, CPU, memory, restarts (red when it climbs), uptime, an "Open" link when a URL is
  set, and Start/Stop/Restart buttons (disabled unless allowed; Stop/Restart ask for confirmation).
- A log drawer with out/err tabs, 200 lines and a Refresh button (no live stream needed).
- Settings: the allow switches, URL and label per app.
- Works at 360 px.

## Tests
- `parsePm2List` against a fixture (with a fake secret in `pm2_env.env`, which must not appear in the output).
- Allow-list enforcement and refused names (`all`, `0`, `a b`, `x;calc`, `"x"`).
- The action runner gets argv, not a string (use a fake pm2 binary via env `PM2_BIN`).
- Logs are redacted and capped.
- A member gets 403.
- Telegram confirm-button signature check.

## Proof
Raw new tests, typecheck, full `bun test`, the web build, and screenshots (fake pm2 data) at desktop + 360 px.
Never run real pm2 actions. Anything not run is NOT RUN. Do not commit.
