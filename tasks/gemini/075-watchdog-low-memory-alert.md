# Task 075: watchdog warns before the PC runs out of memory

On 2026-12-05 the owner's PC ran out of **commit memory**: WSA had taken ~19 GB (WsaClient 13.6 GB + vmmemWSA
5.4 GB). After that, qBittorrent files failed and Gemini's ffmpeg tests failed, and nobody knew why until Claude
looked. The watchdog should send one Telegram message early, naming the process that is eating the memory.

Scope: `apps/watchdog/src/{watchdog,index}.ts`, `apps/watchdog/test/watchdog.test.ts`, new pure helpers in
`packages/shared/src/watchdogMemory.ts` (export from `index.ts`) + `packages/shared/test/watchdogMemory.test.ts`,
`apps/hub/src/health.ts` (read only the new heartbeat field), `apps/web/src/views/HealthView.vue` (one row),
`docs/watchdog.md`. Never commit.

## 1. Reading memory (watchdog side, every 5th check = every 5 min)
- **Windows:** one hidden PowerShell call (`spawn` with `windowsHide: true`, argv, no shell, 15 s timeout, scrubbed env
  like `runPm2`) that prints JSON:
  - `Win32_OperatingSystem`: `TotalVirtualMemorySize`, `FreeVirtualMemorySize` (commit limit / commit free, KB),
    `TotalVisibleMemorySize`, `FreePhysicalMemory` (KB);
  - the top 3 processes by `PrivateMemorySize64` (`Get-Process`), name + MB only. Never command lines, never paths.
- **Linux/macOS:** `os.totalmem()` / `os.freemem()` only, no top list.
- Inject it as `deps.readMemory?: () => Promise<MemorySample | null>` so tests use a fake. A failed read → `null`,
  no alert, no crash.

## 2. Pure logic (`packages/shared/src/watchdogMemory.ts`)
- `parseWinMemory(json: string): MemorySample | null` → `{commit_total_mb, commit_free_mb, ram_total_mb,
  ram_free_mb, top: {name, mb}[]}`. Bad JSON → null.
- `memoryLevel(s)`: `low` when `commit_free_mb < 3072` **or** `< 10 %` of the commit limit; `ok` when
  `commit_free_mb > 5120` (hysteresis); otherwise keep the previous level.
- `memoryAlertDue(state, sample, now)`: alert after **2 low readings in a row**; at most one 🟠 per 30 min while it
  stays low; one 🟢 "memory back to normal" when it returns to `ok`. Same shape as `alertDue` in shared.

## 3. Message (through the existing `#sendTelegram`, so `redactString` still runs)
```
🟠 PC hampir kehabisan memori: 2.1 GB commit lagi (daripada 47 GB)
Paling banyak: WsaClient 13.6 GB, vmmemWSA 5.4 GB, chrome 2.0 GB
Cadangan: tutup app paling atas (WSA: WsaClient.exe /shutdown).
```
The suggestion line names the top process. Add the WSA hint only when the top name starts with `Wsa` or `vmmemWSA`.
The watchdog **never** kills anything.

## 4. Heartbeat + /health
- `WatchdogHeartbeat.memory?: MemorySample & {level, checked_at}` (optional, so old heartbeats still parse).
- `/health` shows a "Memory" row: commit free / total, plus the top 3. It turns amber when `level === "low"`.
  Use the page's existing row component and tokens.

## Tests (each must fail without the change)
- parse: a real-shaped JSON sample, bad JSON, missing fields;
- levels: one low reading → no alert, two → 🟠, a third within 30 min → nothing, recovery → 🟢 once;
  4 GB free after low stays `low` (hysteresis);
- `readMemory` returns null → no message, the heartbeat has no `memory`;
- the message contains no path and no command line (feed a fake process name with `C:\` in it: only the name part is
  kept).

## Proof
`bun run typecheck`, full `bun test`, `bun run --cwd apps/web build`. Paste the real totals into `075-report.md`.
Do not start the watchdog under PM2 yourself (the owner's PM2 runs elevated). Do not commit.
