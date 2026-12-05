/**
 * Pure Windows/POSIX memory parsing, hysteresis level evaluation, alert throttling,
 * and Telegram message formatting for the watchdog (task 075).
 */

export interface MemoryProcess {
  name: string;
  mb: number;
}

export interface MemorySample {
  commit_total_mb: number;
  commit_free_mb: number;
  ram_total_mb: number;
  ram_free_mb: number;
  top: MemoryProcess[];
}

export type MemoryLevel = "ok" | "low";

export interface WatchdogMemoryHeartbeat extends MemorySample {
  level: MemoryLevel;
  checked_at: string;
}

export interface MemoryAlertState {
  level: MemoryLevel;
  low_streak: number;
  alerted: boolean;
  last_alert_at: number | null;
}

export interface MemoryAlertDecision {
  send: boolean;
  kind: "low" | "recovered" | null;
  level: MemoryLevel;
  nextState: MemoryAlertState;
}

export const MEMORY_LOW_MB = 3072; // 3 GB
export const MEMORY_OK_MB = 5120; // 5 GB (hysteresis)
export const MEMORY_LOW_FRACTION = 0.1; // 10 % of commit limit
export const MEMORY_ALERT_COOLDOWN_MS = 30 * 60_000; // 30 min
export const MEMORY_LOW_STREAK_REQUIRED = 2;

export function initialMemoryAlertState(): MemoryAlertState {
  return {
    level: "ok",
    low_streak: 0,
    alerted: false,
    last_alert_at: null,
  };
}

/**
 * Keep only a safe process name — never a filesystem path or command-line arguments.
 */
export function sanitizeProcessName(raw: string): string {
  let s = raw.trim().replace(/[\r\n\t\0"']+/g, " ").trim();
  if (!s) return "unknown";

  // If the string looks like a path + executable + args (e.g. `C:\Program Files\App\foo.exe --flag`),
  // drop everything after `.exe` first so spaces inside directory names don't cut off the basename.
  const exeMatch = s.match(/^(.+?\.exe)(?:\s+.*)?$/i);
  if (exeMatch?.[1]) {
    s = exeMatch[1];
  } else {
    // Otherwise drop any command-line arguments after the first whitespace token
    s = s.split(/\s+/)[0] ?? s;
  }

  // Strip directory components (Windows `\` or POSIX `/`)
  const lastSep = Math.max(s.lastIndexOf("\\"), s.lastIndexOf("/"));
  if (lastSep >= 0) {
    s = s.slice(lastSep + 1);
  }

  // Strip any remaining arguments after whitespace, drive prefix, or `.exe` suffix
  s = (s.split(/\s+/)[0] ?? "").replace(/^[a-zA-Z]:/, "").replace(/\.exe$/i, "").trim();

  // Keep only safe filename characters
  s = s.replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 64);
  return s || "unknown";
}

function asNonNegNumber(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
  return v;
}

/**
 * Parse JSON printed by the Windows PowerShell memory probe into a `MemorySample`.
 * Expects `Win32_OperatingSystem` values in KB (`TotalVirtualMemorySize`, `FreeVirtualMemorySize`,
 * `TotalVisibleMemorySize`, `FreePhysicalMemory`) and `top` (or `Top`) processes with name + MB.
 * Returns `null` on bad JSON or missing/invalid required fields.
 */
export function parseWinMemory(json: string): MemorySample | null {
  if (typeof json !== "string" || !json.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;

  const totalVirtKb = asNonNegNumber(obj.TotalVirtualMemorySize);
  const freeVirtKb = asNonNegNumber(obj.FreeVirtualMemorySize);
  const totalPhysKb = asNonNegNumber(obj.TotalVisibleMemorySize);
  const freePhysKb = asNonNegNumber(obj.FreePhysicalMemory);

  if (
    totalVirtKb === null ||
    freeVirtKb === null ||
    totalPhysKb === null ||
    freePhysKb === null ||
    totalVirtKb <= 0 ||
    totalPhysKb <= 0
  ) {
    return null;
  }

  const rawTop = obj.top ?? obj.Top;
  const topList = Array.isArray(rawTop)
    ? rawTop
    : rawTop && typeof rawTop === "object"
      ? [rawTop]
      : [];

  const top: MemoryProcess[] = [];
  for (const item of topList) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawName = typeof rec.name === "string" ? rec.name : typeof rec.Name === "string" ? rec.Name : null;
    const rawMb =
      asNonNegNumber(rec.mb) ??
      asNonNegNumber(rec.MB) ??
      (asNonNegNumber(rec.PrivateMemorySize64) !== null
        ? Math.round((rec.PrivateMemorySize64 as number) / (1024 * 1024))
        : null);
    if (!rawName || rawMb === null) continue;
    top.push({
      name: sanitizeProcessName(rawName),
      mb: Math.round(rawMb),
    });
  }

  top.sort((a, b) => b.mb - a.mb);

  return {
    commit_total_mb: Math.round(totalVirtKb / 1024),
    commit_free_mb: Math.round(freeVirtKb / 1024),
    ram_total_mb: Math.round(totalPhysKb / 1024),
    ram_free_mb: Math.round(freePhysKb / 1024),
    top: top.slice(0, 3),
  };
}

/**
 * Evaluate memory level with hysteresis:
 * - `low` when `commit_free_mb < 3072` (3 GB) OR `< 10%` of `commit_total_mb`.
 * - `ok` when `commit_free_mb > 5120` (5 GB) and not `< 10%` of `commit_total_mb`.
 * - otherwise keep `prevLevel` (default `"ok"`).
 */
export function memoryLevel(s: MemorySample, prevLevel: MemoryLevel = "ok"): MemoryLevel {
  const belowPct = s.commit_total_mb > 0 && s.commit_free_mb < s.commit_total_mb * MEMORY_LOW_FRACTION;
  if (s.commit_free_mb < MEMORY_LOW_MB || belowPct) {
    return "low";
  }
  if (s.commit_free_mb > MEMORY_OK_MB) {
    return "ok";
  }
  return prevLevel;
}

/**
 * Decide whether to send a low-memory or recovery Telegram alert:
 * - Requires 2 consecutive `low` readings before alerting.
 * - At most one 🟠 alert per 30 minutes while it stays `low`.
 * - One 🟢 recovery alert when returning to `ok` after an alert was sent.
 */
export function memoryAlertDue(
  state: MemoryAlertState,
  sample: MemorySample,
  now: number,
): MemoryAlertDecision {
  const level = memoryLevel(sample, state.level);

  if (level === "low") {
    const low_streak = state.low_streak + 1;
    if (low_streak >= MEMORY_LOW_STREAK_REQUIRED) {
      const due =
        state.last_alert_at == null || now - state.last_alert_at >= MEMORY_ALERT_COOLDOWN_MS;
      if (due) {
        return {
          send: true,
          kind: "low",
          level,
          nextState: {
            level: "low",
            low_streak,
            alerted: true,
            last_alert_at: now,
          },
        };
      }
    }
    return {
      send: false,
      kind: null,
      level,
      nextState: {
        level: "low",
        low_streak,
        alerted: state.alerted,
        last_alert_at: state.last_alert_at,
      },
    };
  }

  if (state.alerted) {
    return {
      send: true,
      kind: "recovered",
      level,
      nextState: {
        level: "ok",
        low_streak: 0,
        alerted: false,
        last_alert_at: null,
      },
    };
  }

  return {
    send: false,
    kind: null,
    level,
    nextState: {
      level: "ok",
      low_streak: 0,
      alerted: false,
      last_alert_at: state.last_alert_at,
    },
  };
}

export function fmtGb(mb: number, decimals = 1): string {
  const gb = mb / 1024;
  return `${gb.toFixed(decimals)} GB`;
}

function fmtTotalGb(mb: number): string {
  const gb = mb / 1024;
  return gb >= 10 ? `${Math.round(gb)} GB` : `${gb.toFixed(1)} GB`;
}

export function formatMemoryAlert(sample: MemorySample): string {
  const lines: string[] = [
    `🟠 PC hampir kehabisan memori: ${fmtGb(sample.commit_free_mb)} commit lagi (daripada ${fmtTotalGb(sample.commit_total_mb)})`,
  ];

  const safeTop = sample.top.slice(0, 3).map((p) => ({
    name: sanitizeProcessName(p.name),
    mb: p.mb,
  }));

  if (safeTop.length > 0) {
    lines.push(
      `Paling banyak: ${safeTop.map((p) => `${p.name} ${fmtGb(p.mb)}`).join(", ")}`,
    );
    const topName = safeTop[0]!.name;
    const isWsa = topName.startsWith("Wsa") || topName.startsWith("vmmemWSA");
    if (isWsa) {
      lines.push(`Cadangan: tutup ${topName} (WSA: WsaClient.exe /shutdown).`);
    } else {
      lines.push(`Cadangan: tutup ${topName} atau app yang guna memori paling banyak.`);
    }
  } else {
    lines.push("Cadangan: tutup app yang guna memori paling banyak.");
  }

  return lines.join("\n");
}

export function formatMemoryRecovery(sample: MemorySample): string {
  return `🟢 Memori PC kembali normal: ${fmtGb(sample.commit_free_mb)} commit lagi (daripada ${fmtTotalGb(sample.commit_total_mb)}).`;
}
