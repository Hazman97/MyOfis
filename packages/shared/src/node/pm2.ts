import { redactString } from "../redact.ts";

/**
 * Shared PM2 runner used by both `apps/hub/src/services.ts` (064) and `apps/watchdog` (063).
 *
 * Security notes:
 * - Always invokes PM2 as an argv array (no shell option), with a scrubbed environment so
 *   a freshly spawned PM2 daemon never inherits `SECRETS_KEY`, `LOCAL_AUTH_TOKEN`, or `.env` keys.
 * - On Windows, `pm2.cmd` still runs through `cmd.exe`, which is why every caller MUST validate
 *   service names against the strict `^[A-Za-z0-9._-]{1,64}$` regex (no spaces, quotes, `&`, `|`, `;`, `%`, `^`).
 * - Every call has a hard timeout; on timeout the entire process tree is killed and
 *   `{ ok: false, timedOut: true, stderr: "PM2 not responding" }` is returned.
 */

export const PM2_JLIST_TIMEOUT_MS = 10_000;
export const PM2_ACTION_TIMEOUT_MS = 30_000;

const ALLOWED_ENV_KEYS = new Set([
  "path",
  "pathext",
  "systemroot",
  "comspec",
  "userprofile",
  "home",
  "appdata",
  "localappdata",
  "temp",
  "tmp",
  "pm2_home",
]);

/** Build a minimal env object containing only safe OS/PM2 variables (no secrets). */
export function scrubbedPm2Env(source: Record<string, string | undefined> = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(source)) {
    if (v === undefined) continue;
    if (ALLOWED_ENV_KEYS.has(k.toLowerCase())) {
      out[k] = v;
    }
  }
  return out;
}

export function pm2Binary(env: Record<string, string | undefined> = process.env): string {
  return env.PM2_BIN?.trim() || "pm2";
}

/** The PATH value of an env object, whatever its key case (Windows/PowerShell use `Path`). */
export function envPathValue(env: Record<string, string | undefined>): string | undefined {
  for (const [k, v] of Object.entries(env)) if (k.toUpperCase() === "PATH" && v) return v;
  return undefined;
}

/**
 * Resolve the PM2 binary to an absolute path before spawning. Bun.spawn only reads an upper-case `PATH` key from
 * the env it is given, so under PowerShell/PM2 (key `Path`) a bare "pm2" failed with `ENOENT uv_spawn 'pm2'`
 * (found 2026-12-05: the watchdog and the Services page could not list PM2 apps).
 */
export function resolvePm2Bin(
  bin: string,
  env: Record<string, string | undefined>,
  which: (cmd: string, opts: { PATH: string }) => string | null = (cmd, opts) =>
    (globalThis as unknown as { Bun: { which(c: string, o: { PATH: string }): string | null } }).Bun.which(cmd, opts),
): string {
  if (/[\\/]/.test(bin)) return bin;
  const path = envPathValue(env);
  if (!path) return bin;
  return which(bin, { PATH: path }) ?? bin;
}

interface SpawnedProc {
  pid: number;
  stdout?: ReadableStream<Uint8Array> | number | null;
  stderr?: ReadableStream<Uint8Array> | number | null;
  exited: Promise<number>;
  unref(): void;
}
interface BunRuntime {
  spawn(cmd: string[], opts: Record<string, unknown>): SpawnedProc;
}
const bunSpawn = (cmd: string[], opts: Record<string, unknown>): SpawnedProc =>
  (globalThis as unknown as { Bun: BunRuntime }).Bun.spawn(cmd, opts);

/** Kill a child process and its descendants (Windows `taskkill /T /F`, Unix `SIGKILL`). */
export async function killProcessTree(pid: number): Promise<void> {
  if (!pid || pid <= 0) return;
  try {
    if (process.platform === "win32") {
      const killer = bunSpawn(["taskkill", "/PID", String(pid), "/T", "/F"], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      await killer.exited.catch(() => {});
    } else {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        process.kill(pid, "SIGKILL");
      }
    }
  } catch {
    /* already exited */
  }
}

export interface RunPm2Result {
  ok: boolean;
  timedOut: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

export async function runPm2(
  args: string[],
  timeoutMs: number,
  opts: { bin?: string; env?: Record<string, string | undefined> } = {},
): Promise<RunPm2Result> {
  const cleanEnv = scrubbedPm2Env(opts.env);
  const bin = resolvePm2Bin(opts.bin ?? pm2Binary(opts.env), cleanEnv);
  const safeCwd = cleanEnv.TEMP || cleanEnv.TMP || cleanEnv.USERPROFILE || cleanEnv.HOME || undefined;
  let proc: SpawnedProc;
  try {
    proc = bunSpawn([bin, ...args], {
      cwd: safeCwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: cleanEnv,
    });
  } catch (err) {
    return { ok: false, timedOut: false, code: -1, stdout: "", stderr: redactString((err as Error).message) };
  }

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Race the output against the timer: an orphan grandchild that taskkill missed can keep a pipe open forever,
  // so on timeout we return at once instead of waiting for the pipes to close.
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      void killProcessTree(proc.pid);
      resolve(null);
    }, Math.max(100, timeoutMs));
  });

  try {
    const done = await Promise.race([
      Promise.all([
        proc.stdout && typeof proc.stdout !== "number" ? new Response(proc.stdout).text().catch(() => "") : Promise.resolve(""),
        proc.stderr && typeof proc.stderr !== "number" ? new Response(proc.stderr).text().catch(() => "") : Promise.resolve(""),
        proc.exited.catch(() => -1),
      ]),
      timeout,
    ]);
    if (timedOut || !done) {
      return { ok: false, timedOut: true, code: -1, stdout: "", stderr: "PM2 not responding" };
    }
    const [stdout, stderr, code] = done;
    return {
      ok: code === 0,
      timedOut: false,
      code,
      stdout,
      stderr: redactString(stderr),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Spawn a detached PM2 command (used only for `myofis-hub` self-restart) with a scrubbed env. */
export function spawnPm2Detached(
  args: string[],
  opts: { bin?: string; env?: Record<string, string | undefined> } = {},
): void {
  const cleanEnv = scrubbedPm2Env(opts.env);
  const bin = resolvePm2Bin(opts.bin ?? pm2Binary(opts.env), cleanEnv);
  const safeCwd = cleanEnv.TEMP || cleanEnv.TMP || cleanEnv.USERPROFILE || cleanEnv.HOME || undefined;
  const child = bunSpawn([bin, ...args], {
    cwd: safeCwd,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    detached: true,
    env: cleanEnv,
  });
  child.unref();
}
