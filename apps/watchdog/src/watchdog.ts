import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { freemem, homedir, totalmem } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import {
  alertDue,
  assess,
  formatMemoryAlert,
  formatMemoryRecovery,
  freshFetch,
  initialMemoryAlertState,
  memoryAlertDue,
  parsePm2List,
  parseTranspilerCacheError,
  portClashHint,
  parseWinMemory,
  redactString,
  selfHealDue,
  sourceExportsName,
  tailLines,
  type AlertState,
  type MemoryAlertState,
  type MemorySample,
  type WatchdogHeartbeat,
  type WatchdogMemoryHeartbeat,
  type WatchdogSample,
} from "@agent-office/shared";
import {
  killProcessTree,
  PM2_ACTION_TIMEOUT_MS,
  PM2_JLIST_TIMEOUT_MS,
  runPm2,
  scrubbedPm2Env,
} from "@agent-office/shared/node/pm2";
import { Secrets } from "../../hub/src/crypto.ts";

export interface Pm2AppInfo {
  name: string;
  status: string;
  restarts: number;
  errLogPath: string | null;
}

export interface WatchdogTelegram {
  token: string;
  chatId: string;
}

export interface WatchdogDeps {
  hubUrl: string;
  heartbeatPath: string;
  appNames: string[];
  telegramApiBase: string;
  getTelegram: () => WatchdogTelegram | null;
  /** In production, always defaults to `~/.bun/install/cache/@t@` (never settable from `.env`). */
  transpilerCacheDir?: string;
  /** Only tests may set this true to allow a temp fake cache dir outside `~/.bun/install/cache/@t@`. */
  allowUnsafeCacheDirForTest?: boolean;
  fetchImpl?: typeof freshFetch;
  pm2List?: () => Promise<Pm2AppInfo[] | null>;
  pm2Restart?: (apps: string[]) => Promise<boolean>;
  readMemory?: () => Promise<MemorySample | null>;
  /** Sample host memory every Nth check (default 5 = every 5 min at 1-min cadence). */
  memoryCheckEvery?: number;
  readFileText?: (path: string) => string | null;
  getFileMtimeMs?: (path: string) => number | null;
  rmImpl?: (target: string) => void;
  now?: () => number;
}

/** Parse a minimal .env file without printing or mutating process.env. */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

/** Open SQLite read-only and decrypt the Telegram bot token + owner chat id. Never logs secrets. */
export function readTelegramFromDb(dbPath: string, secretsKey: string): WatchdogTelegram | null {
  if (!dbPath || !secretsKey || !existsSync(dbPath)) return null;
  let db: Database | null = null;
  try {
    db = new Database(dbPath, { readonly: true });
    const row = db.query("SELECT value FROM settings WHERE key = 'integrations.telegram'").get() as { value: string } | null;
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value) as { token_enc?: string | null; chat_id?: string; enabled?: boolean };
    if (!parsed.token_enc || !parsed.chat_id || parsed.enabled === false) return null;
    const secrets = new Secrets(secretsKey);
    const token = secrets.decrypt(parsed.token_enc);
    if (!token) return null;
    return { token, chatId: parsed.chat_id };
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

/** Run `pm2 jlist` via the shared `runPm2` helper (10 s timeout + scrubbed env). */
export async function defaultPm2List(): Promise<Pm2AppInfo[] | null> {
  const res = await runPm2(["jlist"], PM2_JLIST_TIMEOUT_MS);
  if (!res.ok) return null;
  return parsePm2List(res.stdout).map((s) => ({
    name: s.name,
    status: s.status,
    restarts: s.restarts,
    errLogPath: s.err_log,
  }));
}

/** Run `pm2 restart <apps...>` via the shared `runPm2` helper (30 s timeout + scrubbed env). */
export async function defaultPm2Restart(apps: string[]): Promise<boolean> {
  if (!apps.length) return false;
  const res = await runPm2(["restart", ...apps], PM2_ACTION_TIMEOUT_MS);
  return res.ok;
}

const MEMORY_READ_TIMEOUT_MS = 15_000;
// Commit numbers come from the PerfOS counters, not Win32_OperatingSystem: on the owner's PC (pagefile on H:)
// FreeVirtualMemorySize reads 0 MB while the counters show 5.5 GB free (checked 2026-12-05), which would send a
// false 🟠 every 30 min. Values are converted to KB so parseWinMemory keeps its input shape.
const WIN_MEMORY_PS_SCRIPT = [
  "$os = Get-CimInstance Win32_OperatingSystem",
  "$pm = Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory",
  "$top = @(Get-Process | Sort-Object PrivateMemorySize64 -Descending | Select-Object -First 3 | ForEach-Object { @{ name = $_.ProcessName; mb = [math]::Round($_.PrivateMemorySize64 / 1MB) } })",
  "@{ TotalVirtualMemorySize = [double]$pm.CommitLimit / 1KB; FreeVirtualMemorySize = [double]($pm.CommitLimit - $pm.CommittedBytes) / 1KB; TotalVisibleMemorySize = [double]$os.TotalVisibleMemorySize; FreePhysicalMemory = [double]$pm.AvailableBytes / 1KB; top = $top } | ConvertTo-Json -Compress -Depth 3",
].join("; ");

/**
 * Sample host memory:
 * - Windows: one hidden PowerShell call (`windowsHide: true`, argv, no shell, 15 s timeout, scrubbed env)
 *   reading the PerfOS commit counters (+ total RAM from `Win32_OperatingSystem`) + top 3 processes by
 *   `PrivateMemorySize64` (name + MB only).
 * - Linux/macOS: `os.totalmem()` / `os.freemem()` only, no top list.
 * Returns `null` on any failure (never throws).
 */
export async function defaultReadMemory(): Promise<MemorySample | null> {
  if (process.platform !== "win32") {
    try {
      const totalMb = Math.round(totalmem() / (1024 * 1024));
      const freeMb = Math.round(freemem() / (1024 * 1024));
      if (!Number.isFinite(totalMb) || totalMb <= 0 || !Number.isFinite(freeMb) || freeMb < 0) {
        return null;
      }
      return {
        commit_total_mb: totalMb,
        commit_free_mb: freeMb,
        ram_total_mb: totalMb,
        ram_free_mb: freeMb,
        top: [],
      };
    } catch {
      return null;
    }
  }

  let proc: ReturnType<typeof Bun.spawn> | null = null;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    proc = Bun.spawn(
      ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", WIN_MEMORY_PS_SCRIPT],
      {
        windowsHide: true,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        env: scrubbedPm2Env(),
      },
    );
    timer = setTimeout(() => {
      timedOut = true;
      if (proc?.pid) killProcessTree(proc.pid);
    }, MEMORY_READ_TIMEOUT_MS);

    const [stdout, exitCode] = await Promise.all([
      proc.stdout && typeof proc.stdout !== "number" ? new Response(proc.stdout).text() : Promise.resolve(""),
      proc.exited,
    ]);
    if (timedOut || exitCode !== 0) return null;
    return parseWinMemory(stdout);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Default Bun runtime transpiler cache directory (`~/.bun/install/cache/@t@`). Never overridable via `.env`. */
export function defaultTranspilerCacheDir(env: Record<string, string | undefined> = process.env): string {
  const home = env.USERPROFILE ?? env.HOME ?? homedir();
  return join(home, ".bun", "install", "cache", "@t@");
}

function isSafeProductionCacheDir(targetDir: string, env: Record<string, string | undefined> = process.env): boolean {
  const resolved = resolve(targetDir);
  if (basename(resolved) !== "@t@") return false;
  const home = env.USERPROFILE ?? env.HOME ?? homedir();
  const bunCacheRoot = resolve(home, ".bun", "install", "cache");
  return relative(bunCacheRoot, resolved) === "@t@";
}

/**
 * Empty only the contents inside `cacheDir`, never deleting `cacheDir` itself or anything outside it.
 * In production (`!allowUnsafeForTest`), refuses unless the folder is `~/.bun/install/cache/@t@`.
 * Catches per-entry errors (e.g. Windows EBUSY) and returns `{ removed, failed }`.
 */
export function clearTranspilerCacheContents(
  cacheDir: string,
  opts: { allowUnsafeForTest?: boolean; rmImpl?: (target: string) => void } = {},
): { removed: number; failed: number } {
  const resolved = resolve(cacheDir);
  if (!opts.allowUnsafeForTest && !isSafeProductionCacheDir(resolved)) {
    throw new Error(`Refusing to clear unsafe cache path: ${resolved}`);
  }
  if (!existsSync(resolved)) return { removed: 0, failed: 0 };
  const doRm = opts.rmImpl ?? ((p: string) => rmSync(p, { recursive: true, force: true }));
  let removed = 0;
  let failed = 0;
  for (const entry of readdirSync(resolved)) {
    const target = join(resolved, entry);
    try {
      doRm(target);
      removed++;
    } catch {
      failed++;
    }
  }
  return { removed, failed };
}

const MAX_HISTORY = 30;
const RECENT_LOG_MS = 5 * 60_000;

export class WatchdogRunner {
  #history: WatchdogSample[] = [];
  #alert: AlertState = { status: "ok", last_alert_at: null, down_since: null };
  #memoryAlert: MemoryAlertState = initialMemoryAlertState();
  #lastMemory: WatchdogMemoryHeartbeat | null = null;
  #checkCount = 0;
  #lastHealAt: number | null = null;
  #lastAlertIso: string | null = null;

  constructor(private readonly deps: WatchdogDeps) {}

  get alertState(): AlertState {
    return { ...this.#alert };
  }

  get lastHealAt(): number | null {
    return this.#lastHealAt;
  }

  async #sendTelegram(text: string): Promise<boolean> {
    const tg = this.deps.getTelegram();
    if (!tg?.token || !tg.chatId) return false;
    const doFetch = this.deps.fetchImpl ?? freshFetch;
    const safe = redactString(text).slice(0, 3800);
    try {
      const res = await doFetch(`${this.deps.telegramApiBase.replace(/\/$/, "")}/bot${tg.token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: tg.chatId, text: safe }),
        timeoutMs: 10_000,
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  #readText(path: string | null): string {
    if (!path) return "";
    if (this.deps.readFileText) return this.deps.readFileText(path) ?? "";
    try {
      return existsSync(path) ? readFileSync(path, "utf8") : "";
    } catch {
      return "";
    }
  }

  #getMtimeMs(path: string | null): number | null {
    if (!path) return null;
    if (this.deps.getFileMtimeMs) return this.deps.getFileMtimeMs(path);
    try {
      return existsSync(path) ? statSync(path).mtimeMs : null;
    } catch {
      return null;
    }
  }

  async checkOnce(): Promise<WatchdogHeartbeat> {
    const now = this.deps.now ? this.deps.now() : Date.now();
    const doFetch = this.deps.fetchImpl ?? freshFetch;

    let hubOk = false;
    try {
      const res = await doFetch(`${this.deps.hubUrl.replace(/\/$/, "")}/api/health`, { timeoutMs: 5_000 });
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
        hubOk = body?.ok === true;
      }
    } catch {
      hubOk = false;
    }

    const pm2Apps = await (this.deps.pm2List ?? defaultPm2List)();
    const restarts: Record<string, number> = {};
    let runnerOk = true;
    const watchedApps: Pm2AppInfo[] = [];

    if (pm2Apps) {
      for (const name of this.deps.appNames) {
        const found = pm2Apps.find((a) => a.name === name);
        if (found) {
          restarts[name] = found.restarts;
          watchedApps.push(found);
          if (name.includes("runner") && found.status !== "online") runnerOk = false;
        }
      }
    }

    const sample: WatchdogSample = { at: now, hub_ok: hubOk, runner_ok: runnerOk, restarts };
    this.#history.push(sample);
    if (this.#history.length > MAX_HISTORY) this.#history.shift();

    const nextStatus = assess(this.#history);
    const decision = alertDue(this.#alert, nextStatus, now);

    // Determine which specific app(s) are failing so the 🔴 message names only failing apps
    const failingApps: string[] = [];
    if (!hubOk) {
      const hubApp = this.deps.appNames.find((n) => n.includes("hub")) ?? this.deps.appNames[0];
      if (hubApp) failingApps.push(hubApp);
    }
    if (!runnerOk) {
      for (const n of this.deps.appNames) {
        if (n.includes("runner") && !failingApps.includes(n)) failingApps.push(n);
      }
    }
    if (nextStatus === "crash_loop" && this.#history.length >= 2) {
      const cutoff = now - 10 * 60_000;
      const first = this.#history.find((s) => s.at >= cutoff) ?? this.#history[0]!;
      for (const [app, count] of Object.entries(restarts)) {
        if (typeof first.restarts[app] === "number" && count - first.restarts[app]! >= 5 && !failingApps.includes(app)) {
          failingApps.push(app);
        }
      }
    }
    const failingLabel = failingApps.length ? failingApps.join(", ") : this.deps.appNames.join(", ");

    // Collect error log tails + mtimes from watched PM2 apps
    const errLogs: { name: string; tail: string; mtimeMs: number | null }[] = [];
    for (const app of watchedApps) {
      const raw = this.#readText(app.errLogPath);
      if (raw) errLogs.push({ name: app.name, tail: tailLines(raw, 15), mtimeMs: this.#getMtimeMs(app.errLogPath) });
    }

    if (decision.send) {
      if (decision.kind === "down" || decision.kind === "crash_loop") {
        const label = decision.kind === "crash_loop" ? "crash loop" : "down";
        const restartSummary = Object.entries(restarts).map(([k, v]) => `${k}: ${v}`).join(", ") || "n/a";
        const shownLogs = errLogs.filter((l) => !failingApps.length || failingApps.includes(l.name));
        const logBlock = shownLogs
          .map((l) => `--- ${l.name} (last 15 lines) ---\n${redactString(l.tail)}`)
          .join("\n\n");
        const hint = portClashHint(shownLogs.map((l) => l.tail));
        const msg = [
          `🔴 MyOfis ${label}: ${failingLabel}`,
          `Restarts: ${restartSummary}`,
          ...(hint ? [hint] : []),
          logBlock || "(no PM2 error log)",
        ].join("\n");
        await this.#sendTelegram(msg);
        this.#alert = {
          status: decision.kind,
          last_alert_at: now,
          down_since: this.#alert.down_since ?? now,
        };
        this.#lastAlertIso = new Date(now).toISOString();
      } else if (decision.kind === "recovered") {
        const mins = decision.downtime_min ?? 0;
        await this.#sendTelegram(`🟢 MyOfis back up (downtime ~${mins} min)`);
        this.#alert = { status: "ok", last_alert_at: null, down_since: null };
        this.#lastAlertIso = new Date(now).toISOString();
      }
    } else if (nextStatus === "ok") {
      this.#alert = { status: "ok", last_alert_at: null, down_since: null };
    } else if (nextStatus === "down" || nextStatus === "crash_loop") {
      this.#alert = {
        ...this.#alert,
        status: nextStatus,
        down_since: this.#alert.down_since ?? now,
      };
    }

    // Self-heal: one known fix only (corrupt Bun transpiler cache), at most once per hour,
    // and only when the error log was modified within the last 5 minutes.
    if ((nextStatus === "down" || nextStatus === "crash_loop") && selfHealDue(this.#lastHealAt, now)) {
      for (const l of errLogs) {
        if (l.mtimeMs == null || now - l.mtimeMs > RECENT_LOG_MS) continue;
        const match = parseTranspilerCacheError(l.tail);
        if (!match) continue;
        const sourceText = this.#readText(match.modulePath);
        if (!sourceText || !sourceExportsName(sourceText, match.exportName)) continue;

        // Set cooldown BEFORE acting so a failed delete (e.g. EBUSY) never repeats every minute
        this.#lastHealAt = now;
        const cacheDir = this.deps.transpilerCacheDir ?? defaultTranspilerCacheDir();
        let removed = 0;
        let failed = 0;
        let errNote = "";
        try {
          const res = clearTranspilerCacheContents(cacheDir, {
            allowUnsafeForTest: this.deps.allowUnsafeCacheDirForTest,
            rmImpl: this.deps.rmImpl,
          });
          removed = res.removed;
          failed = res.failed;
        } catch (err) {
          errNote = ` (${redactString((err as Error).message)})`;
        }
        const restarted = await (this.deps.pm2Restart ?? defaultPm2Restart)(this.deps.appNames);
        await this.#sendTelegram(
          `🛠️ MyOfis self-heal: cleared ${removed} item(s)${failed ? ` (${failed} failed)` : ""}${errNote} in Bun transpiler cache for '${match.exportName}' and restarted ${this.deps.appNames.join(", ")} (${restarted ? "ok" : "restart failed"}).`,
        );
        break;
      }
    }

    // Memory check: every 5th check (= every 5 min at 1-min cadence), advisory only (never kills).
    this.#checkCount += 1;
    const memEvery = Math.max(1, this.deps.memoryCheckEvery ?? 5);
    if (this.#checkCount % memEvery === 0) {
      let memSample: MemorySample | null = null;
      try {
        memSample = await (this.deps.readMemory ?? defaultReadMemory)();
      } catch {
        memSample = null;
      }
      if (memSample) {
        const memDecision = memoryAlertDue(this.#memoryAlert, memSample, now);
        this.#memoryAlert = memDecision.nextState;
        this.#lastMemory = {
          ...memSample,
          level: memDecision.level,
          checked_at: new Date(now).toISOString(),
        };
        if (memDecision.send) {
          if (memDecision.kind === "low") {
            await this.#sendTelegram(formatMemoryAlert(memSample));
            this.#lastAlertIso = new Date(now).toISOString();
          } else if (memDecision.kind === "recovered") {
            await this.#sendTelegram(formatMemoryRecovery(memSample));
            this.#lastAlertIso = new Date(now).toISOString();
          }
        }
      }
    }

    const heartbeat: WatchdogHeartbeat = {
      checked_at: new Date(now).toISOString(),
      hub_ok: hubOk,
      runner_ok: runnerOk,
      restarts,
      last_alert: this.#lastAlertIso,
      ...(this.#lastMemory ? { memory: this.#lastMemory } : {}),
    };
    try {
      mkdirSync(dirname(this.deps.heartbeatPath), { recursive: true });
      writeFileSync(this.deps.heartbeatPath, JSON.stringify(heartbeat, null, 2));
    } catch {
      /* non-fatal */
    }
    return heartbeat;
  }
}
