import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export type VerifyCheckName = "typecheck" | "test" | "build";

export interface CheckRunResult {
  code: number;
  ms: number;
  output: string;
}

export interface BunTestSummary {
  pass: number;
  skip: number;
  fail: number;
  tests: number;
  files: number;
}

export interface CheckReport {
  name: VerifyCheckName;
  cmd: string[];
  code: number;
  ms: number;
  tail: string;
  testSummary?: BunTestSummary | null;
}

export interface VerifyArgs {
  task?: string;
  only: VerifyCheckName[];
}

export interface VerifyDeps {
  runCheck?: (cmd: string[], cwd: string) => Promise<CheckRunResult>;
  getGitInfo?: (cwd: string) => Promise<string>;
  now?: () => Date;
  repoRoot?: string;
}

export const ALL_CHECKS: readonly VerifyCheckName[] = ["typecheck", "test", "build"] as const;

export const CHECK_COMMANDS: Record<VerifyCheckName, string[]> = {
  typecheck: ["bun", "run", "typecheck"],
  test: ["bun", "test"],
  build: ["bun", "run", "--cwd", "apps/web", "build"],
};

const ANSI_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;
const TAIL_LINES = 40;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

export function tailLines(output: string, maxLines = TAIL_LINES): string {
  const lines = stripAnsi(output).replace(/\r\n/g, "\n").split("\n");
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines.slice(-maxLines).join("\n");
}

/**
 * Parse `bun test` summary lines from the tail of output.
 * Returns `null` when the summary cannot be reliably parsed (never guesses).
 */
export function parseBunTestSummary(output: string): BunTestSummary | null {
  const clean = stripAnsi(output).replace(/\r\n/g, "\n");
  const lines = clean.split("\n").map((l) => l.trimEnd());
  // Inspect only the tail so earlier test logs cannot be mistaken for the summary.
  const tail = lines.slice(-30);

  let pass: number | null = null;
  let skip: number | null = null;
  let fail: number | null = null;
  let tests: number | null = null;
  let files: number | null = null;

  for (const line of tail) {
    const passMatch = line.match(/^\s*(\d+)\s+pass\s*$/);
    if (passMatch) {
      pass = Number(passMatch[1]);
      continue;
    }
    const skipMatch = line.match(/^\s*(\d+)\s+skip\s*$/);
    if (skipMatch) {
      skip = Number(skipMatch[1]);
      continue;
    }
    const failMatch = line.match(/^\s*(\d+)\s+fail\s*$/);
    if (failMatch) {
      fail = Number(failMatch[1]);
      continue;
    }
    const ranMatch = line.match(/^\s*Ran\s+(\d+)\s+tests?\s+across\s+(\d+)\s+files?\b/);
    if (ranMatch) {
      tests = Number(ranMatch[1]);
      files = Number(ranMatch[2]);
    }
  }

  if (pass === null || fail === null || tests === null || files === null) {
    return null;
  }
  return {
    pass,
    skip: skip ?? 0,
    fail,
    tests,
    files,
  };
}

export function parseVerifyArgs(argv: string[]): VerifyArgs {
  let task: string | undefined;
  let only: VerifyCheckName[] = [...ALL_CHECKS];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--task" || arg.startsWith("--task=")) {
      const val = arg === "--task" ? argv[++i] : arg.slice("--task=".length);
      if (!val || !/^[a-zA-Z0-9_-]+$/.test(val)) {
        throw new Error(`Invalid --task value: ${val ?? "(missing)"}`);
      }
      task = val;
    } else if (arg === "--only" || arg.startsWith("--only=")) {
      const val = arg === "--only" ? argv[++i] : arg.slice("--only=".length);
      if (!val) throw new Error("Missing value for --only");
      const picked: VerifyCheckName[] = [];
      for (const raw of val.split(",")) {
        const name = raw.trim() as VerifyCheckName;
        if (!name) continue;
        if (!(ALL_CHECKS as readonly string[]).includes(name)) {
          throw new Error(`Unknown check in --only: ${name} (expected: ${ALL_CHECKS.join(", ")})`);
        }
        if (!picked.includes(name)) picked.push(name);
      }
      if (picked.length === 0) throw new Error("Empty --only check list");
      only = picked;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { task, only };
}

/** Format a Date as `YYYY-MM-DD HH:MM KL` (UTC+8, no DST). */
export function formatKlTimestamp(date: Date): string {
  const kl = new Date(date.getTime() + 8 * 60 * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${kl.getUTCFullYear()}-${pad(kl.getUTCMonth() + 1)}-${pad(kl.getUTCDate())} ${pad(kl.getUTCHours())}:${pad(kl.getUTCMinutes())} KL`;
}

function fmtDurationSec(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  return `${sec} s`;
}

function formatCheckResultCell(r: CheckReport): string {
  if (r.name === "test") {
    if (!r.testSummary) return "unparsed";
    const s = r.testSummary;
    const testWord = s.tests === 1 ? "test" : "tests";
    const fileWord = s.files === 1 ? "file" : "files";
    return `${s.pass} pass / ${s.skip} skip / ${s.fail} fail (Ran ${s.tests} ${testWord} across ${s.files} ${fileWord})`;
  }
  return r.code === 0 ? "ok" : "fail";
}

export function formatVerifyMarkdown(opts: {
  timestamp: string;
  gitInfo: string;
  results: CheckReport[];
}): string {
  const lines: string[] = [
    `## Verify (auto, ${opts.timestamp}, ${opts.gitInfo})`,
    "| check | exit | time | result |",
    "| --- | --- | --- | --- |",
  ];

  for (const r of opts.results) {
    lines.push(`| ${r.name} | ${r.code} | ${fmtDurationSec(r.ms)} | ${formatCheckResultCell(r)} |`);
  }

  const failed = opts.results.filter((r) => r.code !== 0);
  if (failed.length > 0) {
    lines.push("");
    lines.push("<details>");
    lines.push(`<summary>Failed check output (last ${TAIL_LINES} lines)</summary>`);
    for (const r of failed) {
      lines.push("");
      lines.push(`### ${r.name} (exit ${r.code})`);
      lines.push("```text");
      lines.push(r.tail || "(no output)");
      lines.push("```");
    }
    lines.push("");
    lines.push("</details>");
  }

  return lines.join("\n");
}

/**
 * Append a Markdown verify block to `reportPath` without editing any existing content.
 * Creates the file (and parent directory) if missing.
 */
export function appendVerifyBlock(reportPath: string, markdown: string): void {
  mkdirSync(dirname(reportPath), { recursive: true });
  let prefix = "";
  if (existsSync(reportPath)) {
    const existing = readFileSync(reportPath, "utf8");
    if (existing.length > 0) {
      prefix = existing.endsWith("\n\n") ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
    }
  }
  appendFileSync(reportPath, `${prefix}${markdown}\n`, "utf8");
}

async function runCaptureQuiet(cmd: string[], cwd: string): Promise<{ code: number; stdout: string }> {
  try {
    const proc = Bun.spawn(cmd, {
      cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
    });
    const [stdout, code] = await Promise.all([
      proc.stdout && typeof proc.stdout !== "number" ? new Response(proc.stdout).text() : Promise.resolve(""),
      proc.exited,
    ]);
    return { code, stdout };
  } catch {
    return { code: 1, stdout: "" };
  }
}

export async function defaultGetGitInfo(cwd: string): Promise<string> {
  const head = await runCaptureQuiet(["git", "rev-parse", "--short", "HEAD"], cwd);
  const sha = head.stdout.trim();
  if (head.code !== 0 || !sha) return "git n/a";

  const status = await runCaptureQuiet(["git", "status", "--porcelain"], cwd);
  if (status.code !== 0) return "git n/a";
  const changed = status.stdout
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0).length;
  return `git ${sha} + ${changed} changed files`;
}

async function pumpStream(
  stream: ReadableStream<Uint8Array>,
  target: NodeJS.WriteStream,
  chunks: string[],
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      chunks.push(text);
      target.write(text);
    }
    const rest = decoder.decode();
    if (rest) {
      chunks.push(rest);
      target.write(rest);
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Spawn a check command via argv (no shell), streaming output live to the terminal while capturing it.
 */
export async function defaultRunCheck(cmd: string[], cwd: string): Promise<CheckRunResult> {
  const t0 = Date.now();
  const proc = Bun.spawn(cmd, {
    cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: process.env,
  });
  const chunks: string[] = [];
  const tasks: Promise<unknown>[] = [];
  if (proc.stdout && typeof proc.stdout !== "number") {
    tasks.push(pumpStream(proc.stdout, process.stdout, chunks));
  }
  if (proc.stderr && typeof proc.stderr !== "number") {
    tasks.push(pumpStream(proc.stderr, process.stderr, chunks));
  }
  const [code] = await Promise.all([proc.exited, ...tasks]);
  return {
    code,
    ms: Date.now() - t0,
    output: chunks.join(""),
  };
}

export async function runVerify(
  args: VerifyArgs,
  deps: VerifyDeps = {},
): Promise<{
  exitCode: number;
  markdown: string;
  results: CheckReport[];
  reportPath: string | null;
}> {
  const repoRoot = deps.repoRoot ?? resolve(import.meta.dir, "..");
  const runCheck = deps.runCheck ?? defaultRunCheck;
  const getGitInfo = deps.getGitInfo ?? defaultGetGitInfo;
  const now = deps.now ?? (() => new Date());

  const results: CheckReport[] = [];
  let exitCode = 0;

  for (const name of args.only) {
    const cmd = CHECK_COMMANDS[name];
    const res = await runCheck(cmd, repoRoot);
    if (res.code !== 0 && exitCode === 0) {
      exitCode = res.code;
    }
    results.push({
      name,
      cmd,
      code: res.code,
      ms: res.ms,
      tail: tailLines(res.output, TAIL_LINES),
      ...(name === "test" ? { testSummary: parseBunTestSummary(res.output) } : {}),
    });
  }

  const gitInfo = await getGitInfo(repoRoot);
  const markdown = formatVerifyMarkdown({
    timestamp: formatKlTimestamp(now()),
    gitInfo,
    results,
  });

  let reportPath: string | null = null;
  if (args.task) {
    reportPath = join(repoRoot, "tasks", "gemini", `${args.task}-report.md`);
    appendVerifyBlock(reportPath, markdown);
  }

  return { exitCode, markdown, results, reportPath };
}

if (import.meta.main) {
  try {
    const parsed = parseVerifyArgs(process.argv.slice(2));
    const { exitCode, markdown, reportPath } = await runVerify(parsed);
    process.stdout.write(`\n${markdown}\n`);
    if (reportPath) {
      process.stdout.write(`\nAppended verify block to ${reportPath}\n`);
    }
    process.exit(exitCode);
  } catch (err) {
    process.stderr.write(`[verify] ${(err as Error).message}\n`);
    process.exit(1);
  }
}
