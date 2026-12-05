import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WatchdogRunner, clearTranspilerCacheContents } from "../src/watchdog.ts";

const temps: string[] = [];
const makeTemp = () => {
  const d = mkdtempSync(join(tmpdir(), "myofis-watchdog-"));
  temps.push(d);
  return d;
};

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe("WatchdogRunner", () => {
  test("fake hub + fake Telegram: down -> 1 alert, still down -> no spam, up -> recovery message", async () => {
    const dir = makeTemp();
    let hubUp = true;
    const sent: string[] = [];

    const hubSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return hubUp ? Response.json({ ok: true }) : new Response("down", { status: 503 });
      },
    });
    const tgSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const body = (await req.json()) as { text?: string };
        sent.push(body.text ?? "");
        return Response.json({ ok: true, result: { message_id: sent.length } });
      },
    });

    try {
      let clock = Date.parse("2026-12-04T04:00:00Z");
      const hbPath = join(dir, "watchdog.json");
      const wd = new WatchdogRunner({
        hubUrl: `http://127.0.0.1:${hubSrv.port}`,
        heartbeatPath: hbPath,
        appNames: ["myofis-hub", "myofis-runner"],
        telegramApiBase: `http://127.0.0.1:${tgSrv.port}`,
        getTelegram: () => ({ token: "123456:TESTTOKEN_ABCDEFGHIJKLMNOP", chatId: "999" }),
        transpilerCacheDir: join(dir, "cache"),
        allowUnsafeCacheDirForTest: true,
        pm2List: async () => [
          { name: "myofis-hub", status: "online", restarts: 1, errLogPath: null },
          { name: "myofis-runner", status: "online", restarts: 0, errLogPath: null },
        ],
        readMemory: async () => null,
        now: () => clock,
      });

      await wd.checkOnce();
      expect(sent).toHaveLength(0);

      hubUp = false;
      clock += 60_000;
      await wd.checkOnce();
      expect(sent).toHaveLength(0);

      clock += 60_000;
      await wd.checkOnce();
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain("🔴 MyOfis down: myofis-hub");
      expect(sent[0]).not.toContain("down: myofis-hub, myofis-runner");

      clock += 5 * 60_000;
      await wd.checkOnce();
      expect(sent).toHaveLength(1);

      hubUp = true;
      clock += 5 * 60_000;
      const hb = await wd.checkOnce();
      expect(hb.hub_ok).toBe(true);
      expect(sent).toHaveLength(2);
      expect(sent[1]).toContain("🟢 MyOfis back up");
      expect(sent[1]).toContain("10 min");

      const written = JSON.parse(readFileSync(hbPath, "utf8")) as { hub_ok: boolean };
      expect(written.hub_ok).toBe(true);
    } finally {
      hubSrv.stop(true);
      tgSrv.stop(true);
    }
  });

  test("runner down for 2 checks alerts naming only myofis-runner", async () => {
    const dir = makeTemp();
    const sent: string[] = [];
    const hubSrv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ ok: true }) });
    const tgSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const body = (await req.json()) as { text?: string };
        sent.push(body.text ?? "");
        return Response.json({ ok: true, result: {} });
      },
    });

    try {
      let clock = Date.parse("2026-12-04T04:00:00Z");
      const wd = new WatchdogRunner({
        hubUrl: `http://127.0.0.1:${hubSrv.port}`,
        heartbeatPath: join(dir, "watchdog.json"),
        appNames: ["myofis-hub", "myofis-runner"],
        telegramApiBase: `http://127.0.0.1:${tgSrv.port}`,
        getTelegram: () => ({ token: "123456:TESTTOKEN_ABCDEFGHIJKLMNOP", chatId: "999" }),
        pm2List: async () => [
          { name: "myofis-hub", status: "online", restarts: 0, errLogPath: null },
          { name: "myofis-runner", status: "errored", restarts: 1, errLogPath: null },
        ],
        readMemory: async () => null,
        now: () => clock,
      });

      await wd.checkOnce();
      expect(sent).toHaveLength(0);
      clock += 60_000;
      await wd.checkOnce();
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain("🔴 MyOfis down: myofis-runner");
      expect(sent[0]).not.toContain("down: myofis-hub");
    } finally {
      hubSrv.stop(true);
      tgSrv.stop(true);
    }
  });

  test("redaction: a token in the PM2 error log tail never reaches Telegram", async () => {
    const dir = makeTemp();
    const errLog = join(dir, "hub-err.log");
    const secret = "sk-ant-api03-SUPERSECRETTOKEN1234567890abcdef";
    writeFileSync(errLog, `boot error\nAuthorization: Bearer ${secret}\nfailed\n`);

    const sent: string[] = [];
    const tgSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const body = (await req.json()) as { text?: string };
        sent.push(body.text ?? "");
        return Response.json({ ok: true, result: {} });
      },
    });

    try {
      let clock = Date.parse("2026-12-04T04:00:00Z");
      const wd = new WatchdogRunner({
        hubUrl: "http://127.0.0.1:1",
        heartbeatPath: join(dir, "watchdog.json"),
        appNames: ["myofis-hub"],
        telegramApiBase: `http://127.0.0.1:${tgSrv.port}`,
        getTelegram: () => ({ token: "123456:TESTTOKEN_ABCDEFGHIJKLMNOP", chatId: "999" }),
        pm2List: async () => [{ name: "myofis-hub", status: "errored", restarts: 3, errLogPath: errLog }],
        readMemory: async () => null,
        now: () => clock,
      });

      await wd.checkOnce();
      clock += 60_000;
      await wd.checkOnce();
      expect(sent).toHaveLength(1);
      expect(sent[0]).not.toContain(secret);
      expect(sent[0]).toContain("[REDACTED]");
    } finally {
      tgSrv.stop(true);
    }
  });

  test("self-heal runs only on recent (<5m) exact transpiler error, once/hour, handles rmSync throw, and production refuses unsafe path", async () => {
    const dir = makeTemp();
    const cacheDir = join(dir, "fake-cache");
    const outsideFile = join(dir, "keep-me.txt");
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(cacheDir, "corrupt.entry"), "bad");
    writeFileSync(outsideFile, "untouched");

    // Production guard refuses clearing a random temp folder when allowUnsafeForTest is not set
    expect(() => clearTranspilerCacheContents(cacheDir)).toThrow(/unsafe cache path/i);

    const srcFile = join(dir, "video.ts");
    writeFileSync(srcFile, "export async function probe(file: string) { return file; }\n");

    const errLog = join(dir, "hub-err.log");
    writeFileSync(errLog, `SyntaxError: Export named 'probe' not found in module '${srcFile}'.\n`);

    const sent: string[] = [];
    const restartedApps: string[][] = [];
    const tgSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const body = (await req.json()) as { text?: string };
        sent.push(body.text ?? "");
        return Response.json({ ok: true, result: {} });
      },
    });

    try {
      let clock = Date.parse("2026-12-04T04:00:00Z");
      let logMtime = clock - 10 * 60_000; // 10 min old -> must NOT trigger heal!
      let throwOnRm = false;
      const hbPath = join(dir, "watchdog.json");

      const wd = new WatchdogRunner({
        hubUrl: "http://127.0.0.1:1",
        heartbeatPath: hbPath,
        appNames: ["myofis-hub", "myofis-runner"],
        telegramApiBase: `http://127.0.0.1:${tgSrv.port}`,
        getTelegram: () => ({ token: "123456:TESTTOKEN_ABCDEFGHIJKLMNOP", chatId: "999" }),
        transpilerCacheDir: cacheDir,
        allowUnsafeCacheDirForTest: true,
        getFileMtimeMs: () => logMtime,
        rmImpl: (target) => {
          if (throwOnRm) throw new Error("EBUSY: resource busy");
          rmSync(target, { recursive: true, force: true });
        },
        pm2List: async () => [{ name: "myofis-hub", status: "errored", restarts: 10, errLogPath: errLog }],
        pm2Restart: async (apps) => {
          restartedApps.push(apps);
          return true;
        },
        readMemory: async () => null,
        now: () => clock,
      });

      // Old log (> 5 min) -> down alert fires, but NO self-heal
      await wd.checkOnce();
      clock += 60_000;
      await wd.checkOnce();
      expect(restartedApps).toHaveLength(0);

      // Fresh log (< 5 min) with rmImpl throwing EBUSY -> still sets #lastHealAt before acting, writes heartbeat, reports failure count
      logMtime = clock - 30_000;
      throwOnRm = true;
      clock += 60_000;
      await wd.checkOnce();
      expect(restartedApps).toHaveLength(1);
      expect(existsSync(hbPath)).toBe(true);
      expect(sent.some((m) => m.includes("self-heal") && m.includes("1 failed"))).toBe(true);

      // Next minute -> must NOT repeat self-heal even though delete failed!
      clock += 60_000;
      await wd.checkOnce();
      expect(restartedApps).toHaveLength(1);

      // 60 min later with rmImpl working -> clears cache & keeps outsideFile
      throwOnRm = false;
      clock += 60 * 60_000;
      logMtime = clock - 10_000;
      await wd.checkOnce();
      expect(restartedApps).toHaveLength(2);
      expect(readdirSync(cacheDir)).toHaveLength(0);
      expect(existsSync(outsideFile)).toBe(true);
    } finally {
      tgSrv.stop(true);
    }
  });

  test("memory check runs every 5th check, alerts on 2 consecutive lows, suppresses spam, sanitizes paths, and sends recovery once", async () => {
    const dir = makeTemp();
    const sent: string[] = [];
    const hubSrv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ ok: true }) });
    const tgSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const body = (await req.json()) as { text?: string };
        sent.push(body.text ?? "");
        return Response.json({ ok: true, result: { message_id: sent.length } });
      },
    });

    try {
      let clock = Date.parse("2026-12-05T04:00:00Z");
      const hbPath = join(dir, "watchdog.json");
      let readCalls = 0;
      const samples = [
        // 1st low reading -> no alert
        {
          commit_total_mb: 32_768,
          commit_free_mb: 2_150,
          ram_total_mb: 16_384,
          ram_free_mb: 2_000,
          top: [
            { name: "C:\\Program Files\\WSA\\WsaClient.exe --secret=abc", mb: 13_926 },
            { name: "vmmemWSA", mb: 5_530 },
            { name: "chrome", mb: 2_048 },
          ],
        },
        // 2nd low reading -> orange alert
        {
          commit_total_mb: 32_768,
          commit_free_mb: 2_000,
          ram_total_mb: 16_384,
          ram_free_mb: 1_900,
          top: [
            { name: "C:\\Program Files\\WSA\\WsaClient.exe --secret=abc", mb: 13_926 },
            { name: "vmmemWSA", mb: 5_530 },
            { name: "chrome", mb: 2_048 },
          ],
        },
        // 3rd low reading within 30 min -> nothing
        {
          commit_total_mb: 32_768,
          commit_free_mb: 1_800,
          ram_total_mb: 16_384,
          ram_free_mb: 1_700,
          top: [{ name: "WsaClient", mb: 14_000 }],
        },
        // 4 GB free after low -> hysteresis keeps level "low", no recovery
        {
          commit_total_mb: 32_768,
          commit_free_mb: 4_096,
          ram_total_mb: 16_384,
          ram_free_mb: 4_096,
          top: [{ name: "WsaClient", mb: 10_000 }],
        },
        // Recovery (> 5 GB) -> green once
        {
          commit_total_mb: 32_768,
          commit_free_mb: 10_240,
          ram_total_mb: 16_384,
          ram_free_mb: 8_192,
          top: [{ name: "chrome", mb: 2_048 }],
        },
        // Still ok -> no duplicate green
        {
          commit_total_mb: 32_768,
          commit_free_mb: 12_288,
          ram_total_mb: 16_384,
          ram_free_mb: 9_000,
          top: [{ name: "chrome", mb: 2_048 }],
        },
      ];

      const wd = new WatchdogRunner({
        hubUrl: `http://127.0.0.1:${hubSrv.port}`,
        heartbeatPath: hbPath,
        appNames: ["myofis-hub"],
        telegramApiBase: `http://127.0.0.1:${tgSrv.port}`,
        getTelegram: () => ({ token: "123456:TESTTOKEN_ABCDEFGHIJKLMNOP", chatId: "999" }),
        pm2List: async () => [{ name: "myofis-hub", status: "online", restarts: 0, errLogPath: null }],
        readMemory: async () => samples[readCalls++] ?? null,
        now: () => clock,
      });

      const runFiveTicks = async () => {
        let lastHb;
        for (let i = 0; i < 5; i++) {
          clock += 60_000;
          lastHb = await wd.checkOnce();
        }
        return lastHb!;
      };

      // Checks 1..4 do not call readMemory; check 5 calls it once (1st low -> no alert)
      const hb1 = await runFiveTicks();
      expect(readCalls).toBe(1);
      expect(sent).toHaveLength(0);
      expect(hb1.memory?.level).toBe("low");

      // Check 10 -> 2nd low -> orange alert, sanitized (no C:\ or --secret)
      await runFiveTicks();
      expect(readCalls).toBe(2);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain("🟠 PC hampir kehabisan memori:");
      expect(sent[0]).toContain("WsaClient");
      expect(sent[0]).toContain("WsaClient.exe /shutdown");
      expect(sent[0]).not.toContain("C:\\");
      expect(sent[0]).not.toContain("Program Files");
      expect(sent[0]).not.toContain("--secret");

      // Check 15 -> 3rd low within 30 min -> no spam
      await runFiveTicks();
      expect(sent).toHaveLength(1);

      // Check 20 -> 4 GB free after low stays low (hysteresis)
      const hbHyst = await runFiveTicks();
      expect(hbHyst.memory?.level).toBe("low");
      expect(sent).toHaveLength(1);

      // Check 25 -> recovery -> green once
      const hbRec = await runFiveTicks();
      expect(hbRec.memory?.level).toBe("ok");
      expect(sent).toHaveLength(2);
      expect(sent[1]).toContain("🟢");

      // Check 30 -> still ok -> no second recovery
      await runFiveTicks();
      expect(sent).toHaveLength(2);

      const persisted = JSON.parse(readFileSync(hbPath, "utf8")) as { memory?: { level: string } };
      expect(persisted.memory?.level).toBe("ok");
    } finally {
      hubSrv.stop(true);
      tgSrv.stop(true);
    }
  });

  test("readMemory returning null sends no alert and omits memory from heartbeat", async () => {
    const dir = makeTemp();
    const sent: string[] = [];
    const hubSrv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ ok: true }) });
    const tgSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const body = (await req.json()) as { text?: string };
        sent.push(body.text ?? "");
        return Response.json({ ok: true, result: {} });
      },
    });

    try {
      const hbPath = join(dir, "watchdog.json");
      const wd = new WatchdogRunner({
        hubUrl: `http://127.0.0.1:${hubSrv.port}`,
        heartbeatPath: hbPath,
        appNames: ["myofis-hub"],
        telegramApiBase: `http://127.0.0.1:${tgSrv.port}`,
        getTelegram: () => ({ token: "123456:TESTTOKEN_ABCDEFGHIJKLMNOP", chatId: "999" }),
        pm2List: async () => [{ name: "myofis-hub", status: "online", restarts: 0, errLogPath: null }],
        readMemory: async () => null,
        memoryCheckEvery: 1,
        now: () => Date.parse("2026-12-05T05:00:00Z"),
      });

      const hb = await wd.checkOnce();
      expect(sent).toHaveLength(0);
      expect(hb.memory).toBeUndefined();
      const persisted = JSON.parse(readFileSync(hbPath, "utf8")) as Record<string, unknown>;
      expect("memory" in persisted).toBe(false);
    } finally {
      hubSrv.stop(true);
      tgSrv.stop(true);
    }
  });
});
