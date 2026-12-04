import { z } from "zod";
import { redactString } from "./redact.ts";

/**
 * Pure PM2 service parsing, name/allow-list guards, and log redaction (task 064).
 * Never exposes `pm2_env.env` (which holds process secrets).
 */

export interface Pm2Service {
  name: string;
  pm_id: number;
  status: string;
  cpu: number;
  memory: number;
  restarts: number;
  uptime_ms: number;
  cwd: string;
  out_log: string | null;
  err_log: string | null;
}

export const ServiceActionSchema = z.enum(["start", "stop", "restart"]);
export type ServiceAction = z.infer<typeof ServiceActionSchema>;

const SafeUrl = z
  .string()
  .trim()
  .max(500)
  .refine((u) => u === "" || /^https?:\/\//i.test(u), "URL must start with http:// or https://");

export const ServicesConfigSchema = z.object({
  allow: z.array(z.string().min(1).max(64)).default([]),
  urls: z.record(z.string(), SafeUrl).default({}),
  labels: z.record(z.string(), z.string().max(80)).default({}),
});

export type ServicesConfig = z.infer<typeof ServicesConfigSchema>;

export function defaultServicesConfig(): ServicesConfig {
  return { allow: [], urls: {}, labels: {} };
}

/**
 * Parse `pm2 jlist` JSON output into a minimal, secret-free array.
 * Explicitly picks only safe fields and drops `pm2_env.env` and everything else.
 */
export function parsePm2List(raw: string | unknown, now = Date.now()): Pm2Service[] {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const out: Pm2Service[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!name) continue;
    const pmId = typeof rec.pm_id === "number" && Number.isFinite(rec.pm_id) ? rec.pm_id : -1;
    const env = (rec.pm2_env && typeof rec.pm2_env === "object" ? rec.pm2_env : {}) as Record<string, unknown>;
    const monit = (rec.monit && typeof rec.monit === "object" ? rec.monit : {}) as Record<string, unknown>;
    const status = typeof env.status === "string" ? env.status : "unknown";
    const pmUptime = typeof env.pm_uptime === "number" && Number.isFinite(env.pm_uptime) ? env.pm_uptime : 0;
    const uptimeMs = status === "online" && pmUptime > 0 ? Math.max(0, now - pmUptime) : 0;
    out.push({
      name,
      pm_id: pmId,
      status,
      cpu: typeof monit.cpu === "number" && Number.isFinite(monit.cpu) ? monit.cpu : 0,
      memory: typeof monit.memory === "number" && Number.isFinite(monit.memory) ? monit.memory : 0,
      restarts: typeof env.restart_time === "number" && Number.isFinite(env.restart_time) ? env.restart_time : 0,
      uptime_ms: uptimeMs,
      cwd: typeof env.pm_cwd === "string" ? env.pm_cwd : "",
      out_log: typeof env.pm_out_log_path === "string" && env.pm_out_log_path ? env.pm_out_log_path : null,
      err_log: typeof env.pm_err_log_path === "string" && env.pm_err_log_path ? env.pm_err_log_path : null,
    });
  }
  return out;
}

const VALID_SERVICE_NAME = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * Refuse `all`, numeric pm_ids, globs, spaces, quotes, or any shell metacharacters.
 */
export function validateServiceName(name: string): { ok: true } | { ok: false; reason: string } {
  if (!name || typeof name !== "string") return { ok: false, reason: "Service name is required" };
  if (name.toLowerCase() === "all") return { ok: false, reason: "'all' is not allowed" };
  if (/^\d+$/.test(name)) return { ok: false, reason: "Numeric PM2 ids are not allowed" };
  if (!VALID_SERVICE_NAME.test(name)) return { ok: false, reason: "Invalid service name" };
  return { ok: true };
}

export function assertServiceAllowed(
  name: string,
  config: ServicesConfig,
  list: Pm2Service[],
): { ok: true; service: Pm2Service } | { ok: false; status: 400 | 403 | 404; reason: string } {
  const valid = validateServiceName(name);
  if (!valid.ok) return { ok: false, status: 400, reason: valid.reason };
  if (!config.allow.includes(name)) return { ok: false, status: 403, reason: `'${name}' is read-only (not in allow list)` };
  const found = list.find((s) => s.name === name);
  if (!found) return { ok: false, status: 404, reason: `'${name}' not found in PM2` };
  return { ok: true, service: found };
}

export function clampLogLines(raw: unknown, fallback = 200, max = 500): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.floor(n));
}

/** Return the last `lines` lines, each redacted with shared `redactString` plus optional extra literals. */
export function redactLogTail(text: string, lines: number, extraSecrets: string[] = []): string[] {
  const cap = clampLogLines(lines);
  const split = text.replace(/\r\n/g, "\n").split("\n");
  while (split.length && split[split.length - 1] === "") split.pop();
  const tail = split.slice(-cap);
  const extras = extraSecrets.filter((s) => s && s.length >= 6);
  return tail.map((line) => {
    let safe = redactString(line);
    for (const sec of extras) {
      if (safe.includes(sec)) safe = safe.split(sec).join("[REDACTED]");
    }
    return safe;
  });
}
