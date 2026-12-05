import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { envPathValue, resolvePm2Bin, runPm2 } from "../src/node/pm2.ts";

describe("PM2 binary resolution (Windows `Path` key)", () => {
  test("envPathValue finds PATH whatever the key case", () => {
    expect(envPathValue({ Path: "C:/a" })).toBe("C:/a");
    expect(envPathValue({ PATH: "/usr/bin" })).toBe("/usr/bin");
    expect(envPathValue({ HOME: "/x" })).toBeUndefined();
  });

  test("resolvePm2Bin looks up a bare name with the env's Path, keeps explicit paths", () => {
    const seen: string[] = [];
    const which = (cmd: string, o: { PATH: string }) => {
      seen.push(`${cmd}@${o.PATH}`);
      return "C:/nvm4w/nodejs/pm2.cmd";
    };
    expect(resolvePm2Bin("pm2", { Path: "C:/nvm4w/nodejs" }, which)).toBe("C:/nvm4w/nodejs/pm2.cmd");
    expect(seen).toEqual(["pm2@C:/nvm4w/nodejs"]);
    expect(resolvePm2Bin("C:/tools/pm2.cmd", { Path: "C:/x" }, which)).toBe("C:/tools/pm2.cmd");
    expect(resolvePm2Bin("pm2", {}, which)).toBe("pm2");
    expect(resolvePm2Bin("pm2", { Path: "C:/x" }, () => null)).toBe("pm2");
  });

  test("runPm2 starts a bare-named program when the env only has a `Path` key", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pm2-resolve-"));
    try {
      const isWin = process.platform === "win32";
      const name = "fakepm2";
      if (isWin) writeFileSync(join(dir, `${name}.cmd`), "@echo off\r\necho fake-pm2 %1\r\n");
      else writeFileSync(join(dir, name), "#!/bin/sh\necho fake-pm2 $1\n", { mode: 0o755 });
      const sys = process.env.SystemRoot ?? process.env.SYSTEMROOT;
      const env: Record<string, string> = {
        Path: [dir, sys ? join(sys, "system32") : "/usr/bin:/bin"].join(isWin ? ";" : ":"),
        PATHEXT: ".COM;.EXE;.BAT;.CMD",
      };
      if (sys) env.SystemRoot = sys;
      const r = await runPm2(["jlist"], 10_000, { bin: name, env });
      expect(r.stderr).not.toContain("ENOENT");
      expect(r.ok).toBe(true);
      expect(r.stdout).toContain("fake-pm2 jlist");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
