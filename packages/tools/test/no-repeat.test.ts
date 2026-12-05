import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { keyLines } from "@agent-office/shared";
import { runTool, type ToolDef } from "../src/index.ts";
import { makeCtx } from "./helpers.ts";

const ws = mkdtempSync(join(tmpdir(), "ao-norepeat-"));
afterAll(() => rmSync(ws, { recursive: true, force: true }));

const page = "Banjir kilat di Shah Alam. ".repeat(40) + "Hujan 120 mm turun dalam 3 jam pada 30 November 2026. " + "Lain-lain. ".repeat(200);

function fakeFetch(calls: string[]): ToolDef {
  return {
    name: "web_fetch",
    description: "fake",
    category: "read_docs",
    input: z.object({ url: z.string() }),
    risk: () => "safe",
    describe: (i: { url: string }) => `fetch ${i.url}`,
    execute: async (i: { url: string }) => {
      calls.push(i.url);
      return { ok: true, summary: "fetched", output: `${i.url}: ${page}` };
    },
  } as unknown as ToolDef;
}

describe("read-only web tools are not repeated in one run (2026-12-05)", () => {
  test("the same web_fetch runs once; the repeat gets the key lines, including the numbers", async () => {
    const calls: string[] = [];
    const def = fakeFetch(calls);
    const { ctx } = makeCtx(ws, {});
    expect((await runTool(def, { url: "https://a.my/1" }, ctx)).ok).toBe(true);
    const again = await runTool(def, { url: "https://a.my/1" }, ctx);
    expect(again.ok).toBe(true);
    expect(again.summary).toContain("not repeated");
    expect(String(again.output)).toContain("120 mm");
    expect(String(again.output)).toContain("already ran web_fetch");
    // a different page, or a new run, still runs
    await runTool(def, { url: "https://a.my/2" }, ctx);
    await runTool(def, { url: "https://a.my/1" }, makeCtx(ws, {}).ctx);
    expect(calls).toEqual(["https://a.my/1", "https://a.my/2", "https://a.my/1"]);
  });

  test("a failed fetch is not remembered as done", async () => {
    let n = 0;
    const def = { ...fakeFetch([]), execute: async () => (++n === 1 ? { ok: false, summary: "error: timeout", output: { error: "timeout" } } : { ok: true, summary: "ok", output: "fine" }) } as ToolDef;
    const { ctx } = makeCtx(ws, {});
    expect((await runTool(def, { url: "https://b.my" }, ctx)).ok).toBe(false);
    expect((await runTool(def, { url: "https://b.my" }, ctx)).output).toBe("fine");
  });

  test("keyLines keeps the opening and the sentences with numbers", () => {
    const k = keyLines(page, 600);
    expect(k.length).toBeLessThanOrEqual(600);
    expect(k.startsWith("Banjir kilat")).toBe(true);
    expect(k).toContain("120 mm");
    expect(keyLines("pendek")).toBe("pendek");
  });
});
