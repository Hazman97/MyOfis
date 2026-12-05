import { describe, expect, test } from "bun:test";
import { trimOldToolResults } from "../src/runtimes/contextTrim.ts";

const result = (id: string, toolName: string, value: string) => ({
  role: "tool",
  content: [{ type: "tool-result", toolCallId: id, toolName, output: { type: "text", value } }],
});
const big = (n: number) => "x".repeat(n);

describe("trimOldToolResults (small-context models)", () => {
  test("small totals are left alone", () => {
    const msgs = [{ role: "user", content: "hi" }, result("1", "web_fetch", big(5_000)), result("2", "web_fetch", big(5_000))];
    expect(trimOldToolResults(msgs)).toBeNull();
  });

  test("older big results are shortened, the newest three stay in full, input is not mutated", () => {
    const msgs = [
      { role: "user", content: "buat video" },
      result("1", "web_fetch", "MCMC 2016: 8 Mbps " + big(12_000)),
      result("2", "web_search", big(9_000)),
      { role: "assistant", content: [{ type: "text", text: "ok" }] },
      result("3", "web_fetch", big(10_000)),
      result("4", "web_fetch", big(10_000)),
      result("5", "skill_view", big(3_000)),
    ];
    const before = JSON.stringify(msgs);
    const out = trimOldToolResults(msgs)!;
    expect(out).not.toBeNull();
    expect(JSON.stringify(msgs)).toBe(before);
    const value = (i: number) => ((out[i]!.content as any[])[0].output.value as string);
    expect(value(1)).toContain("Older web_fetch result shortened");
    expect(value(1)).toContain("MCMC 2016: 8 Mbps");
    expect(value(1).length).toBeLessThan(800);
    expect(value(2)).toContain("Older web_search result shortened");
    expect(value(4)).toBe(big(10_000));
    expect(value(5)).toBe(big(10_000));
    expect(value(6)).toBe(big(3_000));
    expect(out[0]).toBe(msgs[0]);
    expect(out[3]).toBe(msgs[3]);
  });

  test("running it again on its own output changes nothing more", () => {
    const msgs = [result("1", "web_fetch", big(20_000)), result("2", "a", big(9_000)), result("3", "b", big(9_000)), result("4", "c", big(9_000))];
    const once = trimOldToolResults(msgs)!;
    expect(trimOldToolResults(once)).toBeNull();
  });
});
