import { closeSync, existsSync, fstatSync, openSync, readSync } from "node:fs";
import { eq } from "drizzle-orm";
import {
  ServiceActionSchema,
  ServicesConfigSchema,
  assertServiceAllowed,
  clampLogLines,
  defaultServicesConfig,
  parsePm2List,
  redactLogTail,
  redactString,
  validateServiceName,
  type Pm2Service,
  type ServiceAction,
  type ServicesConfig,
} from "@agent-office/shared";
import {
  PM2_ACTION_TIMEOUT_MS,
  PM2_JLIST_TIMEOUT_MS,
  runPm2,
  spawnPm2Detached,
} from "@agent-office/shared/node/pm2";
import type { Hub } from "./core.ts";
import { settings } from "./db/schema.ts";
import { HttpError } from "./repo.ts";
import { OWNER_WORKSPACE } from "./scope.ts";

const CONFIG_KEY = "services.config";
const MAX_LOG_READ_BYTES = 256 * 1024; // 256 KB seek-from-end cap

export interface ServicesListResult {
  services: Pm2Service[];
  config: ServicesConfig;
  pm2_available: boolean;
  timed_out?: boolean;
}

export interface ServiceActionResult {
  ok: boolean;
  name: string;
  action: ServiceAction;
  self_restart?: boolean;
  error?: string;
}

/** Read at most the last `maxBytes` of a file by seeking from EOF. */
function readTailBytes(path: string, maxBytes = MAX_LOG_READ_BYTES): string {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    if (size <= 0) return "";
    const len = Math.min(size, maxBytes);
    const start = size - len;
    const buf = Buffer.allocUnsafe(len);
    let off = 0;
    while (off < len) {
      const n = readSync(fd, buf, off, len - off, start + off);
      if (n === 0) break;
      off += n;
    }
    return buf.subarray(0, off).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/**
 * Owner-only PM2 services manager (task 064).
 * Uses the shared `runPm2` helper (argv-only, scrubbed env without secrets, hard timeout + killTree).
 * Note: on Windows, `pm2.cmd` runs through `cmd.exe`, which is why `validateServiceName` enforces
 * a strict `^[A-Za-z0-9._-]{1,64}$` regex with no spaces, quotes, or shell metacharacters.
 */
export class ServicesManager {
  constructor(
    private readonly hub: Hub,
    private readonly timeouts: { jlistMs?: number; actionMs?: number } = {},
  ) {}

  #jlistTimeout(): number {
    return this.timeouts.jlistMs ?? (Number(process.env.PM2_JLIST_TIMEOUT_MS) || PM2_JLIST_TIMEOUT_MS);
  }

  #actionTimeout(): number {
    return this.timeouts.actionMs ?? (Number(process.env.PM2_ACTION_TIMEOUT_MS) || PM2_ACTION_TIMEOUT_MS);
  }

  getConfig(): ServicesConfig {
    const row = this.hub.db.select().from(settings).where(eq(settings.key, CONFIG_KEY)).get();
    const parsed = ServicesConfigSchema.safeParse(row?.value);
    return parsed.success ? parsed.data : defaultServicesConfig();
  }

  setConfig(input: unknown): ServicesConfig {
    const parsed = ServicesConfigSchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid services config");
    const cleanAllow: string[] = [];
    for (const name of parsed.data.allow) {
      if (validateServiceName(name).ok && !cleanAllow.includes(name)) cleanAllow.push(name);
    }
    const clean: ServicesConfig = {
      allow: cleanAllow,
      urls: parsed.data.urls,
      labels: parsed.data.labels,
    };
    this.hub.db
      .insert(settings)
      .values({ key: CONFIG_KEY, value: clean })
      .onConflictDoUpdate({ target: settings.key, set: { value: clean } })
      .run();
    return clean;
  }

  async #runPm2Jlist(): Promise<{ available: boolean; timedOut: boolean; list: Pm2Service[] }> {
    const res = await runPm2(["jlist"], this.#jlistTimeout());
    if (res.timedOut) return { available: false, timedOut: true, list: [] };
    if (!res.ok) return { available: false, timedOut: false, list: [] };
    return { available: true, timedOut: false, list: parsePm2List(res.stdout) };
  }

  async list(): Promise<ServicesListResult> {
    const { available, timedOut, list } = await this.#runPm2Jlist();
    if (timedOut) throw new HttpError(504, "PM2 not responding");
    return { services: list, config: this.getConfig(), pm2_available: available };
  }

  async act(name: string, rawAction: string, by: "web" | "telegram"): Promise<ServiceActionResult> {
    const parsedAction = ServiceActionSchema.safeParse(rawAction);
    if (!parsedAction.success) throw new HttpError(400, "Action must be start, stop, or restart");
    const action = parsedAction.data;

    // Stopping myofis-hub would kill the hub before it can answer; only restart is permitted.
    if (name === "myofis-hub" && action === "stop") {
      throw new HttpError(400, "Stopping myofis-hub is not allowed (use restart instead)");
    }

    const config = this.getConfig();
    const { available, timedOut, list } = await this.#runPm2Jlist();
    if (timedOut) throw new HttpError(504, "PM2 not responding");
    if (!available) throw new HttpError(502, "PM2 is not available");

    const check = assertServiceAllowed(name, config, list);
    if (!check.ok) throw new HttpError(check.status, check.reason);

    // Self-restart: answer first, then spawn detached with scrubbed env
    if (name === "myofis-hub" && action === "restart") {
      this.#emitAudit(name, action, by, true);
      setTimeout(() => {
        try {
          spawnPm2Detached(["restart", name]);
        } catch {
          /* ignore */
        }
      }, 150);
      return { ok: true, name, action, self_restart: true };
    }

    const res = await runPm2([action, name], this.#actionTimeout());
    if (res.timedOut) {
      this.#emitAudit(name, action, by, false);
      throw new HttpError(504, "PM2 not responding");
    }
    this.#emitAudit(name, action, by, res.ok);
    if (!res.ok) {
      const safeErr = redactString(res.stderr).trim().slice(0, 300) || `pm2 exited with code ${res.code}`;
      return { ok: false, name, action, error: safeErr };
    }
    return { ok: true, name, action };
  }

  async logs(name: string, stream: "out" | "err", linesRaw: unknown): Promise<{ name: string; stream: "out" | "err"; lines: string[] }> {
    const valid = validateServiceName(name);
    if (!valid.ok) throw new HttpError(400, valid.reason);
    const { available, timedOut, list } = await this.#runPm2Jlist();
    if (timedOut) throw new HttpError(504, "PM2 not responding");
    if (!available) throw new HttpError(502, "PM2 is not available");
    const found = list.find((s) => s.name === name);
    if (!found) throw new HttpError(404, `'${name}' not found in PM2`);

    const logPath = stream === "err" ? found.err_log : found.out_log;
    if (!logPath || !existsSync(logPath)) {
      return { name, stream, lines: [] };
    }
    const text = readTailBytes(logPath, MAX_LOG_READ_BYTES);
    const extraSecrets: string[] = [];
    if (this.hub.config.secretsKey) extraSecrets.push(this.hub.config.secretsKey);
    if (this.hub.config.localAuthToken) extraSecrets.push(this.hub.config.localAuthToken);
    return {
      name,
      stream,
      lines: redactLogTail(text, clampLogLines(linesRaw), extraSecrets),
    };
  }

  #emitAudit(name: string, action: ServiceAction, by: "web" | "telegram", ok: boolean) {
    this.hub.store.transact((_tx, emit) =>
      emit({ type: "service.action", payload: { name, action, by, ok } }, { workspace_id: OWNER_WORKSPACE }),
    );
  }
}
