import { existsSync, readFileSync, statfsSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname, join, parse, resolve } from "node:path";
import { eq } from "drizzle-orm";
import {
  freshFetch,
  healthItems,
  type HealthDriveInput,
  type HealthItem,
  type HealthSnapshotInput,
  type WatchdogHeartbeat,
} from "@agent-office/shared";
import { whisperBinary } from "@agent-office/tools";
import type { Hub } from "./core.ts";
import { runners as runnersTable, settings } from "./db/schema.ts";
import type { DiskUsage } from "./diskUsage.ts";
import type { Integrations } from "./integrations.ts";
import type { TelegramBot } from "./telegram.ts";

const CACHE_MS = 15_000;
const PROBE_TIMEOUT_MS = 1_500;

export interface SystemHealthResponse {
  generated_at: string;
  items: HealthItem[];
  has_bad: boolean;
}

/** Measure event-loop lag once via a short 20 ms timer drift. */
function measureEventLoopLag(): Promise<number> {
  return new Promise((res) => {
    const t0 = performance.now();
    setTimeout(() => {
      res(Math.max(0, performance.now() - t0 - 20));
    }, 20);
  });
}

/** Probe a local TCP port without starting anything. */
function probeTcpPort(host: string, port: number, timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
  return new Promise((res) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      res(ok);
    };
    const sock = createConnection({ host, port });
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => done(true));
    sock.once("timeout", () => done(false));
    sock.once("error", () => done(false));
  });
}

async function probeNineRouter(baseUrl: string): Promise<{ ok: boolean; detail: string }> {
  const url = `${baseUrl.replace(/\/$/, "")}/v1/models`;
  try {
    const res = await freshFetch(url, { timeoutMs: PROBE_TIMEOUT_MS });
    if (!res.ok) return { ok: false, detail: `HTTP ${res.status}` };
    const body = (await res.json().catch(() => null)) as { data?: unknown[] } | null;
    const count = Array.isArray(body?.data) ? body.data.length : null;
    return { ok: true, detail: count != null ? `OK (${count} models)` : "OK" };
  } catch {
    return { ok: false, detail: "Not reachable" };
  }
}

function readWatchdogHeartbeat(dbPath: string): WatchdogHeartbeat | null {
  const dir = dbPath === ":memory:" ? resolve("data") : dirname(resolve(dbPath));
  const file = join(dir, "watchdog.json");
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as WatchdogHeartbeat;
    if (typeof raw?.checked_at !== "string") return null;
    if (raw.memory !== undefined) {
      const m = raw.memory as unknown as Record<string, unknown>;
      const validMem =
        m &&
        typeof m === "object" &&
        typeof m.commit_total_mb === "number" &&
        typeof m.commit_free_mb === "number" &&
        Array.isArray(m.top) &&
        (m.level === "ok" || m.level === "low") &&
        typeof m.checked_at === "string";
      if (!validMem) {
        const { memory: _drop, ...rest } = raw;
        return rest;
      }
    }
    return raw;
  } catch {
    return null;
  }
}

function dbSizeBytes(dbPath: string): number | null {
  if (!dbPath || dbPath === ":memory:" || !existsSync(dbPath)) return null;
  let total = 0;
  for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    if (existsSync(f)) {
      try {
        total += statSync(f).size;
      } catch {
        /* ignore */
      }
    }
  }
  return total;
}

function driveFreeSpaces(disk: DiskUsage): HealthDriveInput[] {
  const roots = new Map<string, string>();
  for (const p of disk.places()) {
    const full = resolve(p.path);
    const root = parse(full).root;
    if (!root) continue;
    const label = root.replace(/[\\/]+$/, "") || "/";
    if (!roots.has(label) && existsSync(root)) roots.set(label, root);
  }
  const out: HealthDriveInput[] = [];
  for (const [drive, root] of roots) {
    try {
      const s = statfsSync(root);
      const bsize = Number(s.bsize);
      const totalBytes = Number(s.blocks) * bsize;
      const freeBytes = Number(s.bavail) * bsize;
      if (totalBytes > 0) out.push({ drive, freeBytes, totalBytes });
    } catch {
      /* statfs unsupported or unreadable */
    }
  }
  return out;
}

function socialTokenSummary(hub: Hub, now: number): HealthSnapshotInput["socialTokens"] {
  const allSettings = hub.db.select().from(settings).all();
  const lastCheck = allSettings.find((r) => r.key === "health.social_tokens")?.value as
    | { checked_at?: string; problems?: string[] }
    | undefined;
  let total = 0;
  let expired = 0;
  let expiringSoon = 0;
  const weekMs = 7 * 86_400_000;

  // Read Zernio connections (`zernio.connections.<workspace>`)
  for (const row of allSettings.filter((r) => r.key.startsWith("zernio.connections."))) {
    const conns = row.value as { accounts?: { enabled?: boolean; needs_reconnection?: boolean }[] }[] | null;
    if (!Array.isArray(conns)) continue;
    for (const c of conns) {
      for (const a of c.accounts ?? []) {
        if (a.enabled === false) continue;
        total++;
        if (a.needs_reconnection) expired++;
      }
    }
  }

  // Direct Meta / TikTok social.* settings
  for (const row of allSettings.filter((r) => r.key.startsWith("social."))) {
    const v = row.value as {
      token_enc?: string | null;
      expires_at?: string | null;
      access_expires_at?: string | null;
    } | null;
    if (!v?.token_enc) continue;
    total++;
    const exp = v.expires_at ?? v.access_expires_at ?? null;
    if (exp) {
      const ms = Date.parse(exp) - now;
      if (Number.isFinite(ms)) {
        if (ms <= 0) expired++;
        else if (ms < weekMs) expiringSoon++;
      }
    }
  }

  if (lastCheck?.problems?.length) {
    expired = Math.max(expired, lastCheck.problems.length);
  }
  return {
    total,
    expired,
    expiringSoon,
    checkedAt: lastCheck?.checked_at ?? new Date(now).toISOString(),
  };
}

function readOffsiteBackupStatus(hub: Hub): HealthSnapshotInput["lastOffsiteBackup"] {
  const row = hub.db.select().from(settings).where(eq(settings.key, "offsite_backup.last")).get();
  if (!row?.value) return undefined;
  const v = row.value as { ok?: boolean; at?: string; detail?: string };
  if (typeof v.at !== "string") return undefined;
  return { ok: v.ok === true, at: v.at, detail: v.detail };
}

function parsePort(urlOrPort: string | undefined, fallback: number): { host: string; port: number } {
  if (!urlOrPort) return { host: "127.0.0.1", port: fallback };
  try {
    const u = new URL(urlOrPort);
    return { host: u.hostname || "127.0.0.1", port: Number(u.port) || (u.protocol === "https:" ? 443 : 80) };
  } catch {
    const n = Number(urlOrPort);
    return { host: "127.0.0.1", port: Number.isFinite(n) && n > 0 ? n : fallback };
  }
}

export class SystemHealth {
  readonly #startedAt = new Date(Date.now() - Math.floor(process.uptime() * 1000)).toISOString();
  #cache: { at: number; res: SystemHealthResponse } | null = null;

  constructor(
    private readonly hub: Hub,
    private readonly integrations: Integrations,
    private readonly telegram: TelegramBot,
    private readonly disk: DiskUsage,
    private readonly env: Record<string, string | undefined> = process.env,
  ) {}

  async snapshot(force = false): Promise<SystemHealthResponse> {
    const now = Date.now();
    if (!force && this.#cache && now - this.#cache.at < CACHE_MS) return this.#cache.res;

    const nineUrl = this.env.NINEROUTER_URL?.trim() || "http://127.0.0.1:20128";
    const comfy = parsePort(this.env.COMFYUI_URL, 8188);
    const occ = parsePort(this.env.OPENCHATCUT_URL || "http://localhost:5199", 5199);

    const [lagMs, nineRes, comfyOpen, occOpen] = await Promise.all([
      measureEventLoopLag(),
      probeNineRouter(nineUrl),
      probeTcpPort(comfy.host, comfy.port),
      probeTcpPort(occ.host, occ.port),
    ]);

    const whisperPath = whisperBinary();

    const dbRunners = this.hub.db.select().from(runnersTable).all();
    const stateRunners = this.hub.store.state.runners;
    const runnerInputs = dbRunners.map((r) => {
      const live = stateRunners[r.id];
      const caps = (r.capabilities ?? {}) as { programs?: string[] };
      return {
        id: r.id,
        name: r.name,
        online: live ? live.online : r.status === "online",
        last_seen_at: r.last_seen_at ?? null,
        programs: Array.isArray(caps.programs) ? caps.programs : undefined,
      };
    });

    const lastBackup = this.hub.backups.list()[0] ?? null;
    const tgConfigured = !!this.integrations.telegram();

    const input: HealthSnapshotInput = {
      hubUptimeSec: process.uptime(),
      hubStartedAt: this.#startedAt,
      rssBytes: process.memoryUsage().rss,
      eventLoopLagMs: lagMs,
      watchdog: readWatchdogHeartbeat(this.hub.config.databasePath),
      runners: runnerInputs,
      dbBytes: dbSizeBytes(this.hub.config.databasePath),
      drives: driveFreeSpaces(this.disk),
      lastBackup,
      lastOffsiteBackup: readOffsiteBackupStatus(this.hub),
      telegram: {
        configured: tgConfigured,
        lastOkAt: this.telegram.lastPollOkAt,
        lastError: this.telegram.lastPollError,
      },
      socialTokens: socialTokenSummary(this.hub, now),
      services: {
        nineRouter: nineRes,
        comfyui: { open: comfyOpen, detail: comfyOpen ? `Port ${comfy.port} open` : `Off (port ${comfy.port} closed)` },
        openchatcut: { open: occOpen, detail: occOpen ? `Port ${occ.port} open` : `Off (port ${occ.port} closed)` },
        whisper: { present: !!whisperPath, detail: whisperPath ?? "Not installed" },
      },
    };

    const items = healthItems(input, now);
    const res: SystemHealthResponse = {
      generated_at: new Date(now).toISOString(),
      items,
      has_bad: items.some((i) => i.state === "bad"),
    };
    this.#cache = { at: now, res };
    return res;
  }
}
