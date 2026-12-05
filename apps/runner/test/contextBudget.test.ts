import { beforeEach, describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  clearContextCache,
  contextTokensFor,
  fitToContext,
  inputCharBudget,
  messagesChars,
  outputTokenCap,
  shortenOldToolInputs,
  toolsChars,
} from "../src/runtimes/contextBudget.ts";

type Msg = { role: string; content: unknown };

const big = (n: number) => "lorem ipsum ".repeat(Math.ceil(n / 12)).slice(0, n);
const call = (id: string, toolName: string, input: unknown): Msg => ({ role: "assistant", content: [{ type: "tool-call", toolCallId: id, toolName, input }] });
const result = (id: string, toolName: string, text: string): Msg => ({
  role: "tool",
  content: [{ type: "tool-result", toolCallId: id, toolName, output: { type: "text", value: text } }],
});

/** The shape of the failed Cikgu run (2026-12-05): many 10k web_fetch results and two 6k save_script_draft calls. */
function cikguLike(): Msg[] {
  const m: Msg[] = [{ role: "user", content: "Job: cari topik trending" }];
  for (let i = 0; i < 8; i++) {
    m.push(call(`f${i}`, "web_fetch", { url: `https://example.com/${i}`, max_chars: 10000 }));
    m.push(result(`f${i}`, "web_fetch", big(10_000)));
  }
  for (let i = 0; i < 2; i++) {
    m.push(call(`s${i}`, "save_script_draft", { script: { scenes: big(6000) } }));
    m.push(result(`s${i}`, "save_script_draft", "denied: Unverified numbers: 30"));
  }
  return m;
}

describe("context budget", () => {
  beforeEach(() => clearContextCache());

  test("answer budget is capped on small windows only", () => {
    expect(outputTokenCap(null)).toBe(8000);
    expect(outputTokenCap(32768)).toBe(6553);
    expect(outputTokenCap(131072)).toBe(8000);
    expect(outputTokenCap(4096)).toBe(1024);
  });

  test("reads the window from vLLM, OpenRouter and Groq style /models lists, caches it, and fails soft", async () => {
    let calls = 0;
    const fake = (body: unknown, ok = true) =>
      (async () => {
        calls++;
        return new Response(JSON.stringify(body), { status: ok ? 200 : 500 });
      }) as never;
    const p = { kind: "openai_compatible", base_url: "http://x/v1/", api_key: "k" };
    expect(await contextTokensFor(p, "canopy-ai", fake({ data: [{ id: "canopy-ai", max_model_len: 32768 }] }))).toBe(32768);
    expect(await contextTokensFor(p, "canopy-ai", fake({ data: [] }))).toBe(32768); // cached
    expect(calls).toBe(1);
    expect(await contextTokensFor(p, "or", fake({ data: [{ id: "or", context_length: 262144 }] }))).toBe(262144);
    expect(await contextTokensFor(p, "tp", fake({ data: [{ id: "tp", top_provider: { context_length: 65536 } }] }))).toBe(65536);
    expect(await contextTokensFor(p, "down", fake({}, false))).toBeNull();
    expect(await contextTokensFor(p, "boom", (async () => { throw new Error("offline"); }) as never)).toBeNull();
    expect(await contextTokensFor({ kind: "anthropic", base_url: null }, "claude", fake({}))).toBeNull();
  });

  test("tool sizes count zod schemas", () => {
    const n = toolsChars({ a: { description: "desc", inputSchema: z.object({ url: z.string(), max: z.number() }) } });
    expect(n).toBeGreaterThan(60);
  });

  test("the failed Cikgu run now fits a 32k window", () => {
    const messages = cikguLike();
    const fixedChars = 29_000 + 3000; // prompt + 13 tool schemas + notes
    const maxInputChars = inputCharBudget(32768, outputTokenCap(32768), 3)!;
    expect(fixedChars + messagesChars(messages)).toBeGreaterThan(maxInputChars);
    const fitted = fitToContext(messages, { fixedChars, maxInputChars })!;
    expect(fitted).not.toBeNull();
    expect(fixedChars + messagesChars(fitted)).toBeLessThanOrEqual(maxInputChars);
    // every tool call still has its result, in order
    expect(fitted.length).toBe(messages.length);
    expect(fitted.map((m) => m.role)).toEqual(messages.map((m) => m.role));
    // the input was not touched
    expect(messagesChars(messages)).toBeGreaterThan(messagesChars(fitted));
    expect(JSON.stringify(messages)).not.toContain("shortened");
  });

  test("stops at the lightest stage that fits", () => {
    const messages = cikguLike();
    const roomy = fitToContext(messages, { fixedChars: 0, maxInputChars: 1_000_000 })!;
    // only the plain trim: the 3 newest tool results and every tool-call input stay whole
    expect(JSON.stringify(roomy)).toContain(big(6000));
    expect(fitToContext([{ role: "user", content: "hi" }], { fixedChars: 0, maxInputChars: 100 })).toBeNull();
    expect(fitToContext(messages.slice(0, 3), { fixedChars: 0, maxInputChars: null })).toBeNull();
  });

  test("old tool-call inputs are shortened, the newest assistant message is kept", () => {
    const m = [call("a", "save_script_draft", { s: big(5000) }), result("a", "save_script_draft", "denied"), call("b", "save_script_draft", { s: big(5000) })];
    const out = shortenOldToolInputs(m)!;
    expect(JSON.stringify(out[0])).toContain("removed to save space");
    expect(out[2]).toBe(m[2]!);
    expect(shortenOldToolInputs([call("x", "t", { a: 1 })])).toBeNull();
  });
});
