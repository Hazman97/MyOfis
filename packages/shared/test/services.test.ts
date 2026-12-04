import { describe, expect, test } from "bun:test";
import {
  assertServiceAllowed,
  clampLogLines,
  defaultServicesConfig,
  parsePm2List,
  redactLogTail,
  validateServiceName,
} from "../src/services.ts";

describe("Task 064: parsePm2List & guards", () => {
  test("parsePm2List strips pm2_env.env secrets and picks only safe fields", () => {
    const now = Date.parse("2026-12-04T05:00:00Z");
    const fixture = JSON.stringify([
      {
        name: "myofis-hub",
        pm_id: 10,
        monit: { cpu: 1.5, memory: 128_000_000 },
        pm2_env: {
          status: "online",
          restart_time: 3,
          pm_uptime: now - 120_000,
          pm_cwd: "C:\\Users\\Hazman\\Documents\\GitHub\\MyOfis",
          pm_out_log_path: "C:\\logs\\hub-out.log",
          pm_err_log_path: "C:\\logs\\hub-err.log",
          env: {
            SECRETS_KEY: "TOP_SECRET_BASE64_KEY_VALUE",
            ANTHROPIC_API_KEY: "sk-ant-api03-SECRET1234567890",
          },
        },
      },
    ]);
    const list = parsePm2List(fixture, now);
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      name: "myofis-hub",
      pm_id: 10,
      status: "online",
      cpu: 1.5,
      memory: 128_000_000,
      restarts: 3,
      uptime_ms: 120_000,
      cwd: "C:\\Users\\Hazman\\Documents\\GitHub\\MyOfis",
      out_log: "C:\\logs\\hub-out.log",
      err_log: "C:\\logs\\hub-err.log",
    });
    const serialized = JSON.stringify(list);
    expect(serialized).not.toContain("TOP_SECRET_BASE64_KEY_VALUE");
    expect(serialized).not.toContain("sk-ant-api03-SECRET1234567890");
  });

  test("validateServiceName refuses all, numeric ids, globs, spaces, quotes, and shell chars", () => {
    for (const bad of ["all", "ALL", "0", "12", "a b", "x;calc", '"x"', "foo*", "a&b", "../etc", ""]) {
      expect(validateServiceName(bad).ok).toBe(false);
    }
    for (const good of ["9router", "myofis-hub", "CanopyNet-Backend", "app_1.2"]) {
      expect(validateServiceName(good).ok).toBe(true);
    }
  });

  test("assertServiceAllowed enforces allow list and presence in jlist", () => {
    const list = parsePm2List([{ name: "9router", pm_id: 0, pm2_env: { status: "online" }, monit: {} }]);
    const empty = defaultServicesConfig();
    expect(assertServiceAllowed("9router", empty, list)).toMatchObject({ ok: false, status: 403 });
    expect(assertServiceAllowed("all", { ...empty, allow: ["all"] }, list)).toMatchObject({ ok: false, status: 400 });
    expect(assertServiceAllowed("missing", { ...empty, allow: ["missing"] }, list)).toMatchObject({ ok: false, status: 404 });
    expect(assertServiceAllowed("9router", { ...empty, allow: ["9router"] }, list)).toMatchObject({ ok: true });
  });

  test("redactLogTail caps lines <= 500 and redacts tokens + hub secrets", () => {
    expect(clampLogLines(9999)).toBe(500);
    expect(clampLogLines(-5)).toBe(200);
    const lines = Array.from({ length: 600 }, (_, i) => `line ${i} Authorization: Bearer sk-ant-api03-SECRET1234567890ABCDEF custom=MY_HUB_SECRET_999`);
    const out = redactLogTail(lines.join("\n"), 900, ["MY_HUB_SECRET_999"]);
    expect(out).toHaveLength(500);
    expect(out.join("\n")).not.toContain("sk-ant-api03-SECRET1234567890ABCDEF");
    expect(out.join("\n")).not.toContain("MY_HUB_SECRET_999");
    expect(out[0]).toContain("[REDACTED]");
  });
});
