import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  WatchdogRunner,
  defaultReadMemory,
  defaultTranspilerCacheDir,
  parseDotEnv,
  readTelegramFromDb,
  type WatchdogTelegram,
} from "./watchdog.ts";

const REPO_ROOT = resolve(import.meta.dir, "../../..");

function loadEnvConfig(): Record<string, string> {
  const envFile = join(REPO_ROOT, ".env");
  const fromFile = existsSync(envFile) ? parseDotEnv(readFileSync(envFile, "utf8")) : {};
  const merged: Record<string, string> = { ...fromFile };
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) merged[k] = v;
  }
  return merged;
}

const cfg = loadEnvConfig();
const port = Number(cfg.HUB_PORT || cfg.PORT || "8787") || 8787;
const dbPath = resolve(REPO_ROOT, cfg.DATABASE_PATH || "data/agent-office.db");
const secretsKey = cfg.SECRETS_KEY || "";
const intervalMs = Math.max(5_000, Number(cfg.WATCHDOG_INTERVAL_MS || "60000") || 60_000);
const appNames = (cfg.WATCHDOG_PM2_APPS || "myofis-hub,myofis-runner")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const heartbeatPath = resolve(REPO_ROOT, cfg.WATCHDOG_HEARTBEAT_PATH || join(dirname(dbPath), "watchdog.json"));
const telegramApiBase = cfg.TELEGRAM_API_BASE || "https://api.telegram.org";

let cachedTelegram: WatchdogTelegram | null = readTelegramFromDb(dbPath, secretsKey);

const runner = new WatchdogRunner({
  hubUrl: `http://127.0.0.1:${port}`,
  heartbeatPath,
  appNames,
  telegramApiBase,
  getTelegram: () => {
    if (!cachedTelegram) cachedTelegram = readTelegramFromDb(dbPath, secretsKey);
    return cachedTelegram;
  },
  transpilerCacheDir: defaultTranspilerCacheDir(),
  readMemory: defaultReadMemory,
});

console.log(`[watchdog] watching http://127.0.0.1:${port}/api/health every ${intervalMs}ms (apps: ${appNames.join(", ")})`);

async function tick() {
  try {
    await runner.checkOnce();
  } catch (err) {
    console.error(`[watchdog] check failed: ${(err as Error).message}`);
  }
}

await tick();
const timer = setInterval(() => void tick(), intervalMs);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    clearInterval(timer);
    process.exit(0);
  });
}
