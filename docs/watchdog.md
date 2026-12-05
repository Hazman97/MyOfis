# MyOfis Watchdog (`apps/watchdog`)

The watchdog runs as a **separate Bun process** so it can alert you on Telegram even when `myofis-hub` is down or crash-looping under PM2.

- Reads `.env` directly (`SECRETS_KEY`, `DATABASE_PATH`, `HUB_PORT`) and opens SQLite **read-only** to load & decrypt the Telegram bot token and owner chat id.
- Checks `GET http://127.0.0.1:<port>/api/health` (5 s timeout) and `pm2 jlist` every `WATCHDOG_INTERVAL_MS` (default 60 s).
- Writes a heartbeat to `data/watchdog.json` (read by the `/health` page).
- **Alerts:** 2 consecutive failures = `down`; restart count up by `>= 5` within 10 min = `crash_loop` (at most 1 alert per 30 min while bad; always 1 recovery message with downtime in minutes). Error log tails (last 15 lines) are redacted before sending.
- **Self-heal (at most once/hour):** only when the error log matches Bun's corrupt transpiler cache error (`Export named '...' not found in module '...'`) **and** the source file exists and exports that name. Clears only the contents of `~/.bun/install/cache/@t@` and restarts `myofis-hub` and `myofis-runner`.

## Option 1: PM2 (`C:\Users\Hazman\ecosystem.config.js`)

Paste this block into the `apps` array of your `ecosystem.config.js` (do not run from inside the hub):

```js
{
  name: "myofis-watchdog",
  script: "apps/watchdog/src/index.ts",
  interpreter: "bun",
  cwd: "C:\\Users\\Hazman\\Documents\\GitHub\\MyOfis",
  autorestart: true,
  max_restarts: 10,
  restart_delay: 5000,
  env: {
    WATCHDOG_INTERVAL_MS: "60000",
    WATCHDOG_PM2_APPS: "myofis-hub,myofis-runner",
  },
}
```

Then run `pm2 start ecosystem.config.js --only myofis-watchdog && pm2 save`.

## Option 2: `scripts/background.ps1` variant

If you run MyOfis with `scripts/background.ps1` instead of PM2, you can add `watchdog` to `$Apps` in `scripts/background.ps1`:

```powershell
$Apps = [ordered]@{
  hub      = "apps/hub/src/index.ts"
  runner   = "apps/runner/src/index.ts"
  watchdog = "apps/watchdog/src/index.ts"
}
```

And include `"watchdog"` in `Stop-All` (`@("watchdog", "runner", "hub")`) and `logs`.

## Optional: `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0`

Setting `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0` in the `env` block of `myofis-hub` and `myofis-runner` disables Bun's on-disk transpiler cache (`~/.bun/install/cache/@t@`) so corrupt cache entries cannot happen in the first place.

Measured on this Windows PC (median of 5 runs after warm-up, `bun -e "import './apps/hub/src/server.ts'"`):
- Default (warm cache): **557 ms** (`561, 571, 557, 554, 546 ms`)
- `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0`: **571 ms** (`572, 611, 560, 559, 571 ms`, +14 ms / ~2.5%)

## Telegram PM2 service commands (Task 064)
- `/services` — list PM2 apps with status emojis and restart counts.
- `/svcstart <name>`, `/svcstop <name>`, `/svcrestart <name>` — reply with an HMAC-signed confirmation button (only for apps enabled in **Services → Settings**; `/start` remains the chat-id setup command). Stopping `myofis-hub` is refused; restarting `myofis-hub` confirms the Telegram offset first to prevent a restart loop.

## Low-memory early warning (Task 075)
- Every 5th check (= every 5 minutes at the default 60 s cadence), the watchdog reads host commit memory and (on Windows) the top 3 processes by private memory (`Win32_OperatingSystem` + `Get-Process` via a hidden PowerShell call with 15 s timeout and scrubbed env; process name + MB only, never paths or command lines). On Linux/macOS it falls back to `os.totalmem()` / `os.freemem()` with no process list.
- **Thresholds & hysteresis:** `low` when free commit memory is `< 3 GB` (`3072 MB`) or `< 10%` of the commit limit; returns to `ok` only above `5 GB` (`5120 MB`).
- **Alerts:** sends one 🟠 Telegram warning after **2 consecutive `low` readings**, at most once per 30 minutes while it stays low, and one 🟢 recovery message when back to `ok`. Names the top 3 processes and includes the `WsaClient.exe /shutdown` hint only when the top process starts with `Wsa` or `vmmemWSA`. The watchdog **never** kills any process.
- **Heartbeat & `/health`:** saved under `memory` in `data/watchdog.json` (optional so old heartbeats still parse) and shown as a **Memory** card on `/health` (turns amber when `level === "low"`).


