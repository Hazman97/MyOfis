import { describe, expect, test } from "bun:test";
import {
  formatMemoryAlert,
  formatMemoryRecovery,
  healthItems,
  initialMemoryAlertState,
  memoryAlertDue,
  memoryLevel,
  parseWinMemory,
  sanitizeProcessName,
  type HealthSnapshotInput,
  type MemorySample,
} from "../src/index.ts";

function makeSample(commitFreeMb: number, commitTotalMb = 32_768, top = [{ name: "chrome", mb: 2048 }]): MemorySample {
  return {
    commit_total_mb: commitTotalMb,
    commit_free_mb: commitFreeMb,
    ram_total_mb: 16_384,
    ram_free_mb: Math.min(commitFreeMb, 16_384),
    top,
  };
}

describe("parseWinMemory", () => {
  test("parses a real-shaped Windows PowerShell JSON sample", () => {
    const json = JSON.stringify({
      TotalVirtualMemorySize: 49_283_072, // ~48128 MB (~47 GB)
      FreeVirtualMemorySize: 2_202_009, // ~2150 MB (~2.1 GB)
      TotalVisibleMemorySize: 33_554_432, // 32768 MB (32 GB)
      FreePhysicalMemory: 4_194_304, // 4096 MB (4 GB)
      top: [
        { name: "chrome", mb: 2048 },
        { name: "WsaClient", mb: 13_926 },
        { name: "vmmemWSA", mb: 5_530 },
        { name: "Code", mb: 1_200 },
      ],
    });

    const sample = parseWinMemory(json);
    expect(sample).not.toBeNull();
    expect(sample!.commit_total_mb).toBe(48_128);
    expect(sample!.commit_free_mb).toBe(2_150);
    expect(sample!.ram_total_mb).toBe(32_768);
    expect(sample!.ram_free_mb).toBe(4_096);
    // Sorted descending and capped to top 3
    expect(sample!.top).toEqual([
      { name: "WsaClient", mb: 13_926 },
      { name: "vmmemWSA", mb: 5_530 },
      { name: "chrome", mb: 2_048 },
    ]);
  });

  test("handles single-object top (PowerShell ConvertTo-Json single-item quirk)", () => {
    const json = JSON.stringify({
      TotalVirtualMemorySize: 16_777_216,
      FreeVirtualMemorySize: 8_388_608,
      TotalVisibleMemorySize: 16_777_216,
      FreePhysicalMemory: 8_388_608,
      top: { Name: "bun", PrivateMemorySize64: 512 * 1024 * 1024 },
    });
    const sample = parseWinMemory(json);
    expect(sample?.top).toEqual([{ name: "bun", mb: 512 }]);
  });

  test("returns null on bad JSON or missing fields", () => {
    expect(parseWinMemory("")).toBeNull();
    expect(parseWinMemory("{not-json")).toBeNull();
    expect(parseWinMemory("[]")).toBeNull();
    expect(parseWinMemory(JSON.stringify({ TotalVirtualMemorySize: 1024 }))).toBeNull();
    expect(
      parseWinMemory(
        JSON.stringify({
          TotalVirtualMemorySize: 0,
          FreeVirtualMemorySize: 100,
          TotalVisibleMemorySize: 1024,
          FreePhysicalMemory: 100,
        }),
      ),
    ).toBeNull();
  });

  test("strips paths and command lines from process names", () => {
    const json = JSON.stringify({
      TotalVirtualMemorySize: 33_554_432,
      FreeVirtualMemorySize: 2_097_152,
      TotalVisibleMemorySize: 16_777_216,
      FreePhysicalMemory: 1_048_576,
      top: [
        { name: "C:\\Program Files\\WindowsApps\\WsaClient.exe --token=secret123 --user=admin", mb: 13_926 },
        { name: "/usr/bin/node /srv/app/index.js --api-key=abc", mb: 1_500 },
      ],
    });
    const sample = parseWinMemory(json);
    expect(sample?.top).toEqual([
      { name: "WsaClient", mb: 13_926 },
      { name: "node", mb: 1_500 },
    ]);
    expect(sanitizeProcessName("C:\\Users\\Hazman\\AppData\\foo.exe --arg")).toBe("foo");
  });
});

describe("memoryLevel & hysteresis", () => {
  test("marks low below 3072 MB or below 10% of commit limit", () => {
    expect(memoryLevel(makeSample(2500, 32_768))).toBe("low");
    // 4000 MB is > 3072 MB, but < 10% of 50000 MB (5000 MB)
    expect(memoryLevel(makeSample(4000, 50_000))).toBe("low");
    expect(memoryLevel(makeSample(6000, 32_768))).toBe("ok");
  });

  test("4 GB free after low stays low (hysteresis) and after ok stays ok", () => {
    const fourGb = makeSample(4096, 32_768); // 12.5% of 32 GB, between 3072 and 5120 MB
    expect(memoryLevel(fourGb, "low")).toBe("low");
    expect(memoryLevel(fourGb, "ok")).toBe("ok");
    // Recovers only above 5120 MB
    expect(memoryLevel(makeSample(5200, 32_768), "low")).toBe("ok");
  });
});

describe("memoryAlertDue", () => {
  test("1 low -> none, 2 low -> orange, 3rd within 30 min -> none, >= 30 min -> orange, recovery -> green once", () => {
    const t0 = 1_700_000_000_000;
    let state = initialMemoryAlertState();

    // 1st low reading -> no alert
    const d1 = memoryAlertDue(state, makeSample(2100), t0);
    expect(d1.send).toBe(false);
    expect(d1.kind).toBeNull();
    expect(d1.level).toBe("low");
    state = d1.nextState;

    // 2nd low reading -> orange alert
    const d2 = memoryAlertDue(state, makeSample(2000), t0 + 5 * 60_000);
    expect(d2.send).toBe(true);
    expect(d2.kind).toBe("low");
    expect(d2.level).toBe("low");
    state = d2.nextState;

    // 3rd low reading within 30 min -> nothing
    const d3 = memoryAlertDue(state, makeSample(1900), t0 + 15 * 60_000);
    expect(d3.send).toBe(false);
    expect(d3.kind).toBeNull();
    state = d3.nextState;

    // 4 GB free after low -> stays low (hysteresis), no recovery
    const dHyst = memoryAlertDue(state, makeSample(4096), t0 + 20 * 60_000);
    expect(dHyst.level).toBe("low");
    expect(dHyst.send).toBe(false);
    expect(dHyst.kind).toBeNull();
    state = dHyst.nextState;

    // Still low after >= 30 min from last alert -> orange again
    const dRepeat = memoryAlertDue(state, makeSample(2000), t0 + 36 * 60_000);
    expect(dRepeat.send).toBe(true);
    expect(dRepeat.kind).toBe("low");
    state = dRepeat.nextState;

    // Recovery (> 5 GB free) -> green once
    const dRec1 = memoryAlertDue(state, makeSample(8192), t0 + 41 * 60_000);
    expect(dRec1.send).toBe(true);
    expect(dRec1.kind).toBe("recovered");
    expect(dRec1.level).toBe("ok");
    state = dRec1.nextState;

    // Subsequent ok reading -> no duplicate recovery
    const dRec2 = memoryAlertDue(state, makeSample(9000), t0 + 46 * 60_000);
    expect(dRec2.send).toBe(false);
    expect(dRec2.kind).toBeNull();
    expect(dRec2.level).toBe("ok");
  });

  test("single low blip followed by ok sends no recovery alert", () => {
    const t0 = 1_700_000_000_000;
    const d1 = memoryAlertDue(initialMemoryAlertState(), makeSample(2000), t0);
    expect(d1.send).toBe(false);
    const d2 = memoryAlertDue(d1.nextState, makeSample(8000), t0 + 5 * 60_000);
    expect(d2.send).toBe(false);
    expect(d2.kind).toBeNull();
  });
});

describe("formatMemoryAlert & formatMemoryRecovery", () => {
  test("includes WSA hint only when top process starts with Wsa or vmmemWSA", () => {
    const wsaMsg = formatMemoryAlert(
      makeSample(2150, 48_128, [
        { name: "WsaClient", mb: 13_926 },
        { name: "vmmemWSA", mb: 5_530 },
        { name: "chrome", mb: 2_048 },
      ]),
    );
    expect(wsaMsg).toContain("🟠 PC hampir kehabisan memori: 2.1 GB commit lagi (daripada 47 GB)");
    expect(wsaMsg).toContain("Paling banyak: WsaClient 13.6 GB, vmmemWSA 5.4 GB, chrome 2.0 GB");
    expect(wsaMsg).toContain("WsaClient.exe /shutdown");

    const vmmemMsg = formatMemoryAlert(
      makeSample(2150, 48_128, [{ name: "vmmemWSA", mb: 12_000 }]),
    );
    expect(vmmemMsg).toContain("WsaClient.exe /shutdown");

    const chromeMsg = formatMemoryAlert(
      makeSample(2150, 48_128, [{ name: "chrome", mb: 12_000 }]),
    );
    expect(chromeMsg).toContain("chrome");
    expect(chromeMsg).not.toContain("WsaClient.exe /shutdown");
  });

  test("sanitizes paths and command lines even on unparsed samples", () => {
    const msg = formatMemoryAlert(
      makeSample(2150, 48_128, [
        { name: "C:\\Program Files\\SecretApp\\WsaClient.exe --password=hunter2", mb: 10_240 },
      ]),
    );
    expect(msg).not.toContain("C:\\");
    expect(msg).not.toContain("Program Files");
    expect(msg).not.toContain("hunter2");
    expect(msg).toContain("WsaClient");
  });

  test("formats recovery message", () => {
    const msg = formatMemoryRecovery(makeSample(12_288, 48_128));
    expect(msg).toContain("🟢");
    expect(msg).toContain("12.0 GB");
    expect(msg).toContain("47 GB");
  });
});

describe("healthItems memory row", () => {
  function baseHealthInput(): HealthSnapshotInput {
    return {
      hubStartedAt: "2026-12-05T05:58:00.000Z",
      hubUptimeSec: 120,
      rssBytes: 64 * 1024 * 1024,
      eventLoopLagMs: 1.5,
      watchdog: {
        checked_at: "2026-12-05T06:00:00.000Z",
        hub_ok: true,
        runner_ok: true,
        restarts: {},
        last_alert: null,
      },
      runners: [],
      dbBytes: 1024,
      drives: [],
      lastBackup: null,
      telegram: { configured: false, lastOkAt: null, lastError: null },
      socialTokens: { total: 0, expired: 0, expiringSoon: 0, checkedAt: null },
      services: {
        nineRouter: { ok: true, detail: "OK" },
        comfyui: { open: false, detail: "Off" },
        openchatcut: { open: false, detail: "Off" },
        whisper: { present: false, detail: "Off" },
      },
    };
  }

  test("omits Memory row when heartbeat has no memory field (backwards compatible)", () => {
    const items = healthItems(baseHealthInput(), Date.parse("2026-12-05T06:01:00.000Z"));
    expect(items.find((i) => i.key === "memory")).toBeUndefined();
  });

  test("includes Memory row with warn state when level is low and ok when normal", () => {
    const input = baseHealthInput();
    input.watchdog!.memory = {
      commit_total_mb: 48_128,
      commit_free_mb: 2_150,
      ram_total_mb: 32_768,
      ram_free_mb: 4_096,
      top: [
        { name: "WsaClient", mb: 13_926 },
        { name: "vmmemWSA", mb: 5_530 },
      ],
      level: "low",
      checked_at: "2026-12-05T06:00:00.000Z",
    };
    const lowItems = healthItems(input, Date.parse("2026-12-05T06:01:00.000Z"));
    const lowMem = lowItems.find((i) => i.key === "memory");
    expect(lowMem).toBeDefined();
    expect(lowMem!.label).toBe("Memory");
    expect(lowMem!.state).toBe("warn");
    expect(lowMem!.detail).toContain("2.1 GB commit free of 47.0 GB");
    expect(lowMem!.detail).toContain("WsaClient 13.6 GB");

    input.watchdog!.memory.level = "ok";
    input.watchdog!.memory.commit_free_mb = 12_288;
    const okItems = healthItems(input, Date.parse("2026-12-05T06:01:00.000Z"));
    expect(okItems.find((i) => i.key === "memory")?.state).toBe("ok");
  });
});
