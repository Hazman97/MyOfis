import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  formatKlTimestamp,
  formatVerifyMarkdown,
  parseBunTestSummary,
  parseVerifyArgs,
  runVerify,
  tailLines,
  type CheckRunResult,
} from "./verify.ts";

const temps: string[] = [];
const makeTemp = () => {
  const d = mkdtempSync(join(tmpdir(), "myofis-verify-"));
  temps.push(d);
  return d;
};

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe("parseBunTestSummary", () => {
  test("parses real bun test output tail with pass, skip, fail", () => {
    const realTail = [
      "packages\\tools\\test\\web.test.ts:",
      "(pass) http_check > reports status and text",
      "(pass) system_metrics and write_report > metrics and report",
      "",
      "1 tests skipped:",
      "(skip) motion_render with real hyperframes CLI > renders hook template to MP4",
      "",
      " 638 pass",
      " 1 skip",
      " 0 fail",
      " 7206 expect() calls",
      "Ran 639 tests across 115 files. [477.79s]",
      "",
    ].join("\n");

    expect(parseBunTestSummary(realTail)).toEqual({
      pass: 638,
      skip: 1,
      fail: 0,
      tests: 639,
      files: 115,
    });
  });

  test("parses bun test output with failures and ANSI colors (no skip line)", () => {
    const failedTail = [
      "\x1b[31m(fail)\x1b[0m parseWinMemory > strips paths",
      "",
      " \x1b[32m12 pass\x1b[0m",
      " \x1b[31m1 fail\x1b[0m",
      " 61 expect() calls",
      "Ran 13 tests across 1 file. [228.00ms]",
    ].join("\n");

    expect(parseBunTestSummary(failedTail)).toEqual({
      pass: 12,
      skip: 0,
      fail: 1,
      tests: 13,
      files: 1,
    });
  });

  test("returns null (unparsed) on garbage or truncated output", () => {
    expect(parseBunTestSummary("")).toBeNull();
    expect(parseBunTestSummary("Segmentation fault (core dumped)")).toBeNull();
    expect(parseBunTestSummary(" 10 pass\n 0 fail\n")).toBeNull(); // missing Ran line
    expect(parseBunTestSummary("Ran 10 tests across 2 files.")).toBeNull(); // missing pass/fail
  });
});

describe("parseVerifyArgs & helpers", () => {
  test("parses --task and --only flags and rejects bad values", () => {
    expect(parseVerifyArgs([])).toEqual({ task: undefined, only: ["typecheck", "test", "build"] });
    expect(parseVerifyArgs(["--task", "076", "--only", "typecheck,build"])).toEqual({
      task: "076",
      only: ["typecheck", "build"],
    });
    expect(parseVerifyArgs(["--task=076", "--only=test"])).toEqual({
      task: "076",
      only: ["test"],
    });
    expect(() => parseVerifyArgs(["--task", "../evil"])).toThrow(/Invalid --task/);
    expect(() => parseVerifyArgs(["--only", "lint"])).toThrow(/Unknown check/);
  });

  test("formats KL timestamp in UTC+8 and keeps last 40 lines", () => {
    expect(formatKlTimestamp(new Date("2026-12-05T06:03:00.000Z"))).toBe("2026-12-05 14:03 KL");
    const fifty = Array.from({ length: 50 }, (_, i) => `line-${i + 1}`).join("\n");
    const tail = tailLines(fifty, 40).split("\n");
    expect(tail).toHaveLength(40);
    expect(tail[0]).toBe("line-11");
    expect(tail[39]).toBe("line-50");
  });
});

describe("runVerify", () => {
  test("mixed pass/fail run formats table + <details>, continues after failure, and returns first non-zero exit code", async () => {
    const ran: string[][] = [];
    const responses: Record<string, CheckRunResult> = {
      typecheck: { code: 2, ms: 41_200, output: "packages/shared/src/a.ts(1,1): error TS2305" },
      test: { code: 1, ms: 212_400, output: "crashed before summary" },
      build: { code: 0, ms: 38_100, output: "✓ built in 3.2s" },
    };

    const res = await runVerify(
      { only: ["typecheck", "test", "build"] },
      {
        repoRoot: makeTemp(),
        now: () => new Date("2026-12-05T06:03:00.000Z"),
        getGitInfo: async () => "git abc1234 + 23 changed files",
        runCheck: async (cmd) => {
          ran.push(cmd);
          if (cmd.includes("typecheck")) return responses.typecheck!;
          if (cmd.includes("test")) return responses.test!;
          return responses.build!;
        },
      },
    );

    // Keeps going after failure so all 3 checks run
    expect(ran).toHaveLength(3);
    // Exit code = first non-zero exit code (typecheck returned 2 before test returned 1)
    expect(res.exitCode).toBe(2);

    expect(res.markdown).toContain("## Verify (auto, 2026-12-05 14:03 KL, git abc1234 + 23 changed files)");
    expect(res.markdown).toContain("| typecheck | 2 | 41 s | fail |");
    expect(res.markdown).toContain("| test | 1 | 212 s | unparsed |");
    expect(res.markdown).toContain("| build | 0 | 38 s | ok |");
    expect(res.markdown).toContain("<details>");
    expect(res.markdown).toContain("### typecheck (exit 2)");
    expect(res.markdown).toContain("error TS2305");
    expect(res.markdown).toContain("### test (exit 1)");
    expect(res.markdown).toContain("crashed before summary");
    expect(res.markdown).not.toContain("### build");
  });

  test("--task appends to report and never rewrites existing content (two runs -> two blocks)", async () => {
    const dir = makeTemp();
    const reportDir = join(dir, "tasks", "gemini");
    mkdirSync(reportDir, { recursive: true });
    const reportPath = join(reportDir, "076-report.md");
    const original = "# 076 report\n\nExisting notes that must stay untouched.\n";
    writeFileSync(reportPath, original, "utf8");

    const okTestOutput = " 612 pass\n 1 skip\n 0 fail\nRan 613 tests across 140 files. [212.00s]\n";
    const fakeRun = async (cmd: string[]): Promise<CheckRunResult> => ({
      code: 0,
      ms: 5_000,
      output: cmd.includes("test") ? okTestOutput : "ok\n",
    });

    const r1 = await runVerify(
      { task: "076", only: ["typecheck", "test", "build"] },
      {
        repoRoot: dir,
        now: () => new Date("2026-12-05T06:00:00.000Z"),
        getGitInfo: async () => "git aaa1111 + 1 changed files",
        runCheck: fakeRun,
      },
    );
    expect(r1.exitCode).toBe(0);
    expect(r1.reportPath).toBe(reportPath);

    const r2 = await runVerify(
      { task: "076", only: ["test"] },
      {
        repoRoot: dir,
        now: () => new Date("2026-12-05T06:10:00.000Z"),
        getGitInfo: async () => "git bbb2222 + 2 changed files",
        runCheck: fakeRun,
      },
    );
    expect(r2.exitCode).toBe(0);

    const finalText = readFileSync(reportPath, "utf8");
    expect(finalText.startsWith(original)).toBe(true);
    expect(finalText).toContain("## Verify (auto, 2026-12-05 14:00 KL, git aaa1111 + 1 changed files)");
    expect(finalText).toContain("## Verify (auto, 2026-12-05 14:10 KL, git bbb2222 + 2 changed files)");
    expect(finalText).toContain("612 pass / 1 skip / 0 fail (Ran 613 tests across 140 files)");
    expect(finalText.match(/## Verify \(auto,/g)).toHaveLength(2);
    // Clean passing run has no <details> failure block
    expect(finalText).not.toContain("<details>");
  });

  test("formatVerifyMarkdown handles clean pass with git n/a", () => {
    const md = formatVerifyMarkdown({
      timestamp: "2026-12-05 14:03 KL",
      gitInfo: "git n/a",
      results: [{ name: "typecheck", cmd: ["bun", "run", "typecheck"], code: 0, ms: 1200, tail: "" }],
    });
    expect(md).toContain("## Verify (auto, 2026-12-05 14:03 KL, git n/a)");
    expect(md).toContain("| typecheck | 0 | 1 s | ok |");
    expect(md).not.toContain("<details>");
  });
});
