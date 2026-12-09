/**
 * Pure watchdog assessment, alert throttling, self-heal matching, and system health
 * item builders (task 063). Both `apps/watchdog` and `apps/hub` wire these functions.
 */

import { fmtGb, sanitizeProcessName, type WatchdogMemoryHeartbeat } from "./watchdogMemory.ts";

export type WatchdogStatus = "ok" | "down" | "crash_loop" | "recovered";

export interface WatchdogSample {
  at: number;
  hub_ok: boolean;
  runner_ok?: boolean;
  /** PM2 restart counts keyed by app name (e.g. `myofis-hub`, `myofis-runner`). */
  restarts: Record<string, number>;
}

export interface WatchdogHeartbeat {
  checked_at: string;
  hub_ok: boolean;
  runner_ok: boolean;
  restarts: Record<string, number>;
  last_alert: string | null;
  memory?: WatchdogMemoryHeartbeat;
}

export interface AlertState {
  status: WatchdogStatus;
  last_alert_at: number | null;
  down_since: number | null;
}

export interface AlertDecision {
  send: boolean;
  kind: "down" | "crash_loop" | "recovered" | null;
  downtime_min?: number;
}

const CRASH_LOOP_WINDOW_MS = 10 * 60_000;
const CRASH_LOOP_DELTA = 5;
const ALERT_COOLDOWN_MS = 30 * 60_000;
const SELF_HEAL_COOLDOWN_MS = 60 * 60_000;

/**
 * True if any app's restart count rose by >= 5 within the 10-minute window ending at the
 * latest sample.
 */
function hasCrashLoop(history: WatchdogSample[]): boolean {
  if (history.length < 2) return false;
  const latest = history[history.length - 1]!;
  const cutoff = latest.at - CRASH_LOOP_WINDOW_MS;
  const inWindow = history.filter((s) => s.at >= cutoff);
  if (inWindow.length < 2) return false;
  const first = inWindow[0]!;
  for (const [app, count] of Object.entries(latest.restarts)) {
    const base = first.restarts[app];
    if (typeof base === "number" && count - base >= CRASH_LOOP_DELTA) return true;
  }
  return false;
}

function isDown(history: WatchdogSample[]): boolean {
  if (history.length < 2) return false;
  const a = history[history.length - 2]!;
  const b = history[history.length - 1]!;
  const hubDown = !a.hub_ok && !b.hub_ok;
  const runnerDown = a.runner_ok === false && b.runner_ok === false;
  return hubDown || runnerDown;
}

/**
 * Assess the recent check history:
 * - `crash_loop`: any PM2 app's restart count rose by >= 5 within 10 min.
 * - `down`: 2 failed hub checks in a row, OR 2 failed runner checks in a row.
 * - `recovered`: latest check is healthy (`hub_ok && runner_ok !== false`) and the immediately preceding state was `down` or `crash_loop`.
 * - `ok`: everything else (including a single transient blip).
 */
export function assess(history: WatchdogSample[]): WatchdogStatus {
  if (history.length === 0) return "ok";
  if (hasCrashLoop(history)) return "crash_loop";
  if (isDown(history)) return "down";
  const latest = history[history.length - 1]!;
  if (latest.hub_ok && latest.runner_ok !== false && history.length >= 3) {
    const prev = history.slice(0, -1);
    if (isDown(prev) || hasCrashLoop(prev)) return "recovered";
  }
  return "ok";
}

/**
 * Decide whether to send a Telegram alert:
 * - While `down` or `crash_loop`: at most once per 30 minutes.
 * - On recovery (`recovered`, or transitioning from `down`/`crash_loop` back to `ok`): always once.
 */
export function alertDue(state: AlertState, nextStatus: WatchdogStatus, now: number): AlertDecision {
  if (nextStatus === "down" || nextStatus === "crash_loop") {
    const due = state.last_alert_at == null || now - state.last_alert_at >= ALERT_COOLDOWN_MS;
    return due ? { send: true, kind: nextStatus } : { send: false, kind: null };
  }
  const wasBad = state.status === "down" || state.status === "crash_loop";
  if (nextStatus === "recovered" || (nextStatus === "ok" && wasBad)) {
    const downtime_min = state.down_since != null ? Math.max(1, Math.round((now - state.down_since) / 60_000)) : 0;
    return { send: true, kind: "recovered", downtime_min };
  }
  return { send: false, kind: null };
}

/** Last `n` non-empty lines of a log string (default 15). */
export function tailLines(text: string, n = 15): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines.slice(-n).join("\n");
}

/**
 * Hint for a crash loop caused by a port clash: an old copy of the app (usually orphaned when the PM2 daemon
 * crashed and resurrected itself) still holds the port, so `pm2 restart` cannot help. Null when no log tail
 * shows EADDRINUSE.
 */
export function portClashHint(logTails: string[]): string | null {
  if (!logTails.some((t) => /EADDRINUSE|address already in use/i.test(t))) return null;
  return [
    "Port dipegang proses lama (app yatim dari daemon PM2 yang crash); pm2 restart tak membantu.",
    "Baiki (PowerShell admin): powershell -ExecutionPolicy Bypass -File C:\\Users\\Hazman\\pm2-startup.ps1",
  ].join("\n");
}

/**
 * Match Bun's corrupt transpiler-cache error:
 * `SyntaxError: Export named 'probe' not found in module 'C:\...\video.ts'.`
 */
export function parseTranspilerCacheError(logTail: string): { exportName: string; modulePath: string } | null {
  const m = logTail.match(/Export named '([^']+)' not found in module '([^']+)'/);
  if (!m) return null;
  const exportName = m[1]?.trim();
  const modulePath = m[2]?.trim();
  if (!exportName || !modulePath) return null;
  return { exportName, modulePath };
}

/** Check whether a TypeScript/JS source file text exports `name`. */
export function sourceExportsName(sourceText: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const declRe = new RegExp(`\\bexport\\s+(?:declare\\s+)?(?:async\\s+)?(?:function|const|let|var|class|type|interface|enum)\\s+${escaped}\\b`);
  if (declRe.test(sourceText)) return true;
  const braceRe = /export\s+(?:type\s+)?\{([^}]+)\}/g;
  for (const m of sourceText.matchAll(braceRe)) {
    const inner = m[1] ?? "";
    for (const part of inner.split(",")) {
      const cleaned = part.trim().replace(/^type\s+/, "");
      const asMatch = cleaned.match(/\bas\s+([A-Za-z_$][\w$]*)$/);
      const exported = asMatch ? asMatch[1] : cleaned;
      if (exported === name) return true;
    }
  }
  return false;
}

/** Self-heal is allowed at most once per hour. */
export function selfHealDue(lastHealAt: number | null, now: number): boolean {
  return lastHealAt == null || now - lastHealAt >= SELF_HEAL_COOLDOWN_MS;
}

// ---------------------------------------------------------------------------
// Health page items (Part B)
// ---------------------------------------------------------------------------

export type HealthState = "ok" | "warn" | "bad" | "off";

export interface HealthItem {
  key: string;
  label: string;
  state: HealthState;
  detail: string;
  since: string | null;
}

export interface HealthDriveInput {
  drive: string;
  freeBytes: number;
  totalBytes: number;
}

export interface HealthRunnerInput {
  id: string;
  name: string;
  online: boolean;
  last_seen_at: string | null;
  programs?: string[];
}

export interface HealthSnapshotInput {
  hubUptimeSec: number;
  hubStartedAt: string;
  rssBytes: number;
  eventLoopLagMs: number;
  watchdog: WatchdogHeartbeat | null;
  runners: HealthRunnerInput[];
  dbBytes: number | null;
  drives: HealthDriveInput[];
  lastBackup: { date: string; created_at: string; size_bytes: number } | null;
  lastOffsiteBackup?: { ok: boolean; at: string; detail?: string } | null;
  telegram: { configured: boolean; lastOkAt: string | null; lastError: string | null };
  socialTokens: { total: number; expired: number; expiringSoon: number; checkedAt: string | null };
  services: {
    nineRouter: { ok: boolean; detail: string; since?: string | null };
    comfyui: { open: boolean; detail: string; since?: string | null };
    openchatcut: { open: boolean; detail: string; since?: string | null };
    whisper: { present: boolean; detail: string };
  };
}

function fmtBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function fmtUptime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

export function healthItems(input: HealthSnapshotInput, now = Date.now()): HealthItem[] {
  const items: HealthItem[] = [];

  // 1. Hub process (uptime, RSS, event-loop lag)
  const lag = Math.round(input.eventLoopLagMs);
  const hubState: HealthState = lag >= 200 ? "bad" : lag >= 80 ? "warn" : "ok";
  items.push({
    key: "hub",
    label: "Hub",
    state: hubState,
    detail: `Up ${fmtUptime(input.hubUptimeSec)} · RSS ${fmtBytes(input.rssBytes)} · lag ${lag} ms`,
    since: input.hubStartedAt,
  });

  // 2. Watchdog heartbeat
  if (!input.watchdog) {
    items.push({
      key: "watchdog",
      label: "Watchdog",
      state: "warn",
      detail: "No heartbeat (data/watchdog.json missing)",
      since: null,
    });
  } else {
    const ageMs = now - Date.parse(input.watchdog.checked_at);
    const stale = !Number.isFinite(ageMs) || ageMs > 3 * 60_000;
    const wdState: HealthState = !input.watchdog.hub_ok ? "bad" : stale ? "warn" : "ok";
    const totalRestarts = Object.values(input.watchdog.restarts ?? {}).reduce((a, b) => a + b, 0);
    items.push({
      key: "watchdog",
      label: "Watchdog",
      state: wdState,
      detail: stale
        ? `Heartbeat stale (${Math.round(ageMs / 60_000)}m old)`
        : `Hub ${input.watchdog.hub_ok ? "OK" : "DOWN"} · Runner ${input.watchdog.runner_ok ? "OK" : "OFF"} · ${totalRestarts} restarts`,
      since: input.watchdog.checked_at,
    });
  }

  // 2b. Host memory (optional — present once watchdog samples memory)
  if (input.watchdog?.memory) {
    const m = input.watchdog.memory;
    const topStr = m.top.length
      ? ` · Top: ${m.top
          .slice(0, 3)
          .map((p) => `${sanitizeProcessName(p.name)} ${fmtGb(p.mb)}`)
          .join(", ")}`
      : "";
    items.push({
      key: "memory",
      label: "Memory",
      state: m.level === "low" ? "warn" : "ok",
      detail: `${fmtGb(m.commit_free_mb)} commit free of ${fmtGb(m.commit_total_mb)}${topStr}`,
      since: m.checked_at,
    });
  }

  // 3. Runners
  if (input.runners.length === 0) {
    items.push({
      key: "runners",
      label: "Runners",
      state: "warn",
      detail: "No runner paired",
      since: null,
    });
  } else {
    for (const r of input.runners) {
      const progs = r.programs?.length ? ` · ${r.programs.join(", ")}` : "";
      items.push({
        key: `runner:${r.id}`,
        label: `Runner: ${r.name}`,
        state: r.online ? "ok" : "bad",
        detail: `${r.online ? "Online" : "Offline"}${progs}`,
        since: r.last_seen_at,
      });
    }
  }

  // 4. Database size
  items.push({
    key: "database",
    label: "Database",
    state: input.dbBytes != null ? "ok" : "warn",
    detail: input.dbBytes != null ? fmtBytes(input.dbBytes) : "Size unavailable",
    since: null,
  });

  // 5. Drives free space (< 10% warn, < 5% bad)
  for (const d of input.drives) {
    const pct = d.totalBytes > 0 ? (d.freeBytes / d.totalBytes) * 100 : 100;
    const state: HealthState = pct < 5 ? "bad" : pct < 10 ? "warn" : "ok";
    items.push({
      key: `drive:${d.drive}`,
      label: `Drive ${d.drive}`,
      state,
      detail: `${fmtBytes(d.freeBytes)} free of ${fmtBytes(d.totalBytes)} (${pct.toFixed(1)}%)`,
      since: null,
    });
  }

  // 6. Last nightly backup
  if (!input.lastBackup) {
    items.push({
      key: "backup",
      label: "Nightly backup",
      state: "warn",
      detail: "No backup yet",
      since: null,
    });
  } else {
    const ageH = (now - Date.parse(input.lastBackup.created_at)) / 3_600_000;
    const stale = !Number.isFinite(ageH) || ageH > 48;
    items.push({
      key: "backup",
      label: "Nightly backup",
      state: stale ? "warn" : "ok",
      detail: `${input.lastBackup.date} (${fmtBytes(input.lastBackup.size_bytes)})`,
      since: input.lastBackup.created_at,
    });
  }

  // 7. Offsite backup (when 068 exists / reported)
  if (input.lastOffsiteBackup !== undefined) {
    if (!input.lastOffsiteBackup) {
      items.push({
        key: "offsite-backup",
        label: "Offsite backup",
        state: "off",
        detail: "Not configured",
        since: null,
      });
    } else {
      const ageH = (now - Date.parse(input.lastOffsiteBackup.at)) / 3_600_000;
      const state: HealthState = !input.lastOffsiteBackup.ok ? "bad" : ageH > 48 ? "warn" : "ok";
      items.push({
        key: "offsite-backup",
        label: "Offsite backup",
        state,
        detail: input.lastOffsiteBackup.detail ?? (input.lastOffsiteBackup.ok ? "Synced" : "Failed"),
        since: input.lastOffsiteBackup.at,
      });
    }
  }

  // 8. Telegram polling
  if (!input.telegram.configured) {
    items.push({ key: "telegram", label: "Telegram", state: "off", detail: "Not configured", since: null });
  } else if (input.telegram.lastError && !input.telegram.lastOkAt) {
    items.push({ key: "telegram", label: "Telegram", state: "bad", detail: input.telegram.lastError, since: null });
  } else {
    const ageMs = input.telegram.lastOkAt ? now - Date.parse(input.telegram.lastOkAt) : Infinity;
    const stale = !Number.isFinite(ageMs) || ageMs > 5 * 60_000;
    items.push({
      key: "telegram",
      label: "Telegram",
      state: input.telegram.lastError ? "warn" : stale ? "warn" : "ok",
      detail: input.telegram.lastError ? `Last error: ${input.telegram.lastError}` : stale ? "Polling stale" : "Polling OK",
      since: input.telegram.lastOkAt,
    });
  }

  // 9. Social tokens
  if (input.socialTokens.total === 0) {
    items.push({ key: "social-tokens", label: "Social tokens", state: "off", detail: "No social accounts", since: input.socialTokens.checkedAt });
  } else {
    const st: HealthState = input.socialTokens.expired > 0 ? "bad" : input.socialTokens.expiringSoon > 0 ? "warn" : "ok";
    const parts = [`${input.socialTokens.total} accounts`];
    if (input.socialTokens.expired > 0) parts.push(`${input.socialTokens.expired} expired`);
    if (input.socialTokens.expiringSoon > 0) parts.push(`${input.socialTokens.expiringSoon} expiring soon`);
    items.push({
      key: "social-tokens",
      label: "Social tokens",
      state: st,
      detail: parts.join(" · "),
      since: input.socialTokens.checkedAt,
    });
  }

  // 10. Local services (probed only, never started)
  items.push({
    key: "svc:9router",
    label: "9Router",
    state: input.services.nineRouter.ok ? "ok" : "warn",
    detail: input.services.nineRouter.detail,
    since: input.services.nineRouter.since ?? null,
  });
  items.push({
    key: "svc:comfyui",
    label: "ComfyUI",
    state: input.services.comfyui.open ? "ok" : "off",
    detail: input.services.comfyui.detail,
    since: input.services.comfyui.since ?? null,
  });
  items.push({
    key: "svc:openchatcut",
    label: "OpenChatCut",
    state: input.services.openchatcut.open ? "ok" : "off",
    detail: input.services.openchatcut.detail,
    since: input.services.openchatcut.since ?? null,
  });
  items.push({
    key: "svc:whisper",
    label: "Whisper",
    state: input.services.whisper.present ? "ok" : "off",
    detail: input.services.whisper.detail,
    since: null,
  });

  return items;
}
