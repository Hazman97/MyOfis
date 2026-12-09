import { describe, expect, test } from "bun:test";
import {
  alertDue,
  assess,
  healthItems,
  parseTranspilerCacheError,
  portClashHint,
  selfHealDue,
  sourceExportsName,
  tailLines,
  type HealthSnapshotInput,
  type WatchdogSample,
} from "../src/watchdog.ts";

describe("portClashHint", () => {
  test("points at pm2-startup.ps1 when a log shows EADDRINUSE", () => {
    const tail = 'error: Failed to start server. Is port 8788 in use?\n syscall: "listen",\n    code: "EADDRINUSE"';
    const hint = portClashHint(["other", tail]);
    expect(hint).toContain("pm2-startup.ps1");
    expect(hint).toContain("yatim");
  });
  test("null for other crashes", () => {
    expect(portClashHint(["TypeError: x is undefined"])).toBeNull();
    expect(portClashHint([])).toBeNull();
  });
});

const T0 = Date.parse("2026-12-04T04:00:00Z");
const min = (n: number) => T0 + n * 60_000;

describe("watchdog assess & alertDue", () => {
  test("single transient blip stays ok (flapping does not alert)", () => {
    const h: WatchdogSample[] = [
      { at: min(0), hub_ok: true, restarts: { "myofis-hub": 0 } },
      { at: min(1), hub_ok: false, restarts: { "myofis-hub": 0 } },
      { at: min(2), hub_ok: true, restarts: { "myofis-hub": 0 } },
    ];
    expect(assess(h.slice(0, 2))).toBe("ok");
    expect(assess(h)).toBe("ok");
  });

  test("2 consecutive failures -> down, then hub_ok -> recovered", () => {
    const h: WatchdogSample[] = [
      { at: min(0), hub_ok: true, restarts: { "myofis-hub": 0 } },
      { at: min(1), hub_ok: false, restarts: { "myofis-hub": 0 } },
      { at: min(2), hub_ok: false, restarts: { "myofis-hub": 0 } },
    ];
    expect(assess(h)).toBe("down");
    const recovered: WatchdogSample[] = [...h, { at: min(3), hub_ok: true, restarts: { "myofis-hub": 0 } }];
    expect(assess(recovered)).toBe("recovered");
  });

  test("crash_loop when restarts rise by >= 5 within 10 min", () => {
    const h: WatchdogSample[] = [
      { at: min(0), hub_ok: true, restarts: { "myofis-hub": 2 } },
      { at: min(5), hub_ok: true, restarts: { "myofis-hub": 7 } },
    ];
    expect(assess(h)).toBe("crash_loop");

    // Older than 10 min window -> not a crash loop
    const slow: WatchdogSample[] = [
      { at: min(0), hub_ok: true, restarts: { "myofis-hub": 2 } },
      { at: min(11), hub_ok: true, restarts: { "myofis-hub": 7 } },
    ];
    expect(assess(slow)).toBe("ok");
  });

  test("alertDue throttles bad alerts to once per 30 min and always alerts on recovery", () => {
    // First down alert -> send
    expect(alertDue({ status: "ok", last_alert_at: null, down_since: null }, "down", min(2))).toEqual({
      send: true,
      kind: "down",
    });
    // Still down 10 min later -> suppress
    expect(alertDue({ status: "down", last_alert_at: min(2), down_since: min(2) }, "down", min(12))).toEqual({
      send: false,
      kind: null,
    });
    // Still down 30 min later -> send again
    expect(alertDue({ status: "down", last_alert_at: min(2), down_since: min(2) }, "down", min(32))).toEqual({
      send: true,
      kind: "down",
    });
    // Recovery 5 min after alert -> always send with downtime
    expect(alertDue({ status: "down", last_alert_at: min(32), down_since: min(2) }, "recovered", min(37))).toEqual({
      send: true,
      kind: "recovered",
      downtime_min: 35,
    });
  });

  test("parseTranspilerCacheError, sourceExportsName, selfHealDue, tailLines", () => {
    const log = "line1\nSyntaxError: Export named 'probe' not found in module 'C:\\repo\\packages\\tools\\src\\video.ts'.\n";
    expect(parseTranspilerCacheError(log)).toEqual({
      exportName: "probe",
      modulePath: "C:\\repo\\packages\\tools\\src\\video.ts",
    });
    expect(parseTranspilerCacheError("TypeError: undefined is not a function")).toBeNull();

    expect(sourceExportsName("export async function probe(p: string) {}", "probe")).toBe(true);
    expect(sourceExportsName("export { foo, bar as probe };", "probe")).toBe(true);
    expect(sourceExportsName("function probe() {}", "probe")).toBe(false);

    expect(selfHealDue(null, min(0))).toBe(true);
    expect(selfHealDue(min(0), min(59))).toBe(false);
    expect(selfHealDue(min(0), min(60))).toBe(true);

    const many = Array.from({ length: 25 }, (_, i) => `L${i + 1}`).join("\n");
    expect(tailLines(many, 15).split("\n")).toHaveLength(15);
    expect(tailLines(many, 15).startsWith("L11")).toBe(true);
  });
});

describe("healthItems thresholds", () => {
  const base = (): HealthSnapshotInput => ({
    hubUptimeSec: 3660,
    hubStartedAt: new Date(T0 - 3_660_000).toISOString(),
    rssBytes: 120 * 1024 * 1024,
    eventLoopLagMs: 12,
    watchdog: {
      checked_at: new Date(T0 - 30_000).toISOString(),
      hub_ok: true,
      runner_ok: true,
      restarts: { "myofis-hub": 0, "myofis-runner": 0 },
      last_alert: null,
    },
    runners: [{ id: "r1", name: "Office-PC", online: true, last_seen_at: new Date(T0 - 5_000).toISOString(), programs: ["ffmpeg", "whisper"] }],
    dbBytes: 18 * 1024 * 1024,
    drives: [
      { drive: "C:", freeBytes: 50 * 1024 ** 3, totalBytes: 200 * 1024 ** 3 }, // 25% ok
      { drive: "D:", freeBytes: 8 * 1024 ** 3, totalBytes: 100 * 1024 ** 3 },  // 8% warn
      { drive: "E:", freeBytes: 3 * 1024 ** 3, totalBytes: 100 * 1024 ** 3 },  // 3% bad
    ],
    lastBackup: { date: "2026-12-04", created_at: new Date(T0 - 3_600_000).toISOString(), size_bytes: 20 * 1024 * 1024 },
    telegram: { configured: true, lastOkAt: new Date(T0 - 15_000).toISOString(), lastError: null },
    socialTokens: { total: 2, expired: 0, expiringSoon: 1, checkedAt: new Date(T0 - 60_000).toISOString() },
    services: {
      nineRouter: { ok: true, detail: "HTTP 200 (12 models)" },
      comfyui: { open: false, detail: "Port closed" },
      openchatcut: { open: true, detail: "Port 3000 open" },
      whisper: { present: true, detail: "C:\\whisper\\whisper-cli.exe" },
    },
  });

  test("applies drive free %, watchdog staleness, lag, and service off/ok states", () => {
    const items = healthItems(base(), T0);
    const byKey = Object.fromEntries(items.map((i) => [i.key, i]));

    expect(byKey["hub"]?.state).toBe("ok");
    expect(byKey["watchdog"]?.state).toBe("ok");
    expect(byKey["runner:r1"]?.state).toBe("ok");
    expect(byKey["drive:C:"]?.state).toBe("ok");
    expect(byKey["drive:D:"]?.state).toBe("warn");
    expect(byKey["drive:E:"]?.state).toBe("bad");
    expect(byKey["backup"]?.state).toBe("ok");
    expect(byKey["telegram"]?.state).toBe("ok");
    expect(byKey["social-tokens"]?.state).toBe("warn");
    expect(byKey["svc:9router"]?.state).toBe("ok");
    expect(byKey["svc:comfyui"]?.state).toBe("off");
    expect(byKey["svc:openchatcut"]?.state).toBe("ok");
    expect(byKey["svc:whisper"]?.state).toBe("ok");
  });

  test("watchdog heartbeat older than 3 min is warn; hub lag >= 200ms is bad", () => {
    const input = base();
    input.eventLoopLagMs = 240;
    input.watchdog!.checked_at = new Date(T0 - 4 * 60_000).toISOString();
    const items = healthItems(input, T0);
    const byKey = Object.fromEntries(items.map((i) => [i.key, i]));
    expect(byKey["hub"]?.state).toBe("bad");
    expect(byKey["watchdog"]?.state).toBe("warn");
  });
});
