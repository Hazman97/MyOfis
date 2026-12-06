import { expect, test } from "bun:test";
import { STUCK_STEPS, repairForBridge, repeatStop, repeating, runTokenLimit, stuckStop, toolErrors } from "../src/runtimes/aiSdk.ts";

const step = (text: string, ok: number, errors: { toolName: string; error: unknown }[] = []) => ({
  text,
  toolResults: Array.from({ length: ok }, () => ({})),
  content: errors.map((e) => ({ type: "tool-error", ...e })),
});

test("a run stops after STUCK_STEPS steps in a row with no text and no working tool call", async () => {
  const stop = stuckStop();
  const bad = step("", 0, [{ toolName: "get_editor_url", error: new Error("no such tool") }]);
  expect(await stop({ steps: [step("", 1), bad, bad] as never })).toBe(false);
  expect(await stop({ steps: Array.from({ length: STUCK_STEPS }, () => bad) as never })).toBe(true);
  // one working step in the last few keeps it going
  expect(await stop({ steps: [bad, bad, step("", 1)] as never })).toBe(false);
  expect(await stop({ steps: [bad, bad, step("Here is the link", 0)] as never })).toBe(false);
  expect(toolErrors(bad)).toEqual(["get_editor_url: no such tool"]);
});

test("an OpenChatCut tool called by its own name goes through the openchatcut bridge", async () => {
  const repair = repairForBridge(["openchatcut", "memory"]);
  const call = (toolName: string, input: unknown) => ({ type: "tool-call" as const, toolCallId: "c1", toolName, input: JSON.stringify(input) });
  expect(await repair({ toolCall: call("get_editor_url", { projectId: "p1" }), error: { name: "AI_NoSuchToolError" } })).toMatchObject({
    toolName: "openchatcut",
    input: JSON.stringify({ tool: "get_editor_url", arguments: { projectId: "p1" } }),
  });
  // arguments sent as a JSON string, or the tool under "name"
  expect(await repair({ toolCall: call("openchatcut", { name: "list_projects", arguments: "{\"includeDeleted\":false}" }), error: { name: "AI_InvalidToolInputError" } })).toMatchObject({
    toolName: "openchatcut",
    input: JSON.stringify({ tool: "list_projects", arguments: { includeDeleted: false } }),
  });
  // agents without the bridge are left alone
  expect(await repairForBridge(["memory"])({ toolCall: call("get_editor_url", {}), error: { name: "AI_NoSuchToolError" } })).toBeNull();
});

test("the same tool call 3 times in a row is a loop; different calls are not", async () => {
  const call = (toolName: string, input: unknown) => ({ toolCalls: [{ toolName, input }] });
  const same = call("openchatcut", { tool: "list_projects", arguments: {} });
  expect(repeating([same, same])).toBe(false);
  expect(repeating([call("memory", {}), same, same, same])).toBe(true);
  expect(repeating([same, call("openchatcut", { tool: "read_timeline", arguments: {} }), same])).toBe(false);
  // steps without tool calls are not a "same call" loop (the stuck guard handles them)
  expect(repeating([{ toolCalls: [] }, { toolCalls: [] }, { toolCalls: [] }])).toBe(false);
  expect(await repeatStop()({ steps: [same, same, same] as never })).toBe(true);
});

test("a run's token limit is its own cap, or today's budget when that is smaller", () => {
  expect(runTokenLimit(250_000, null)).toBe(250_000);
  expect(runTokenLimit(250_000, 40_000)).toBe(40_000);
  expect(runTokenLimit(undefined, 40_000)).toBe(40_000);
  expect(runTokenLimit(undefined, null)).toBeNull();
});

test("sandbox 2026-12-06 (08-harga-ram): past 60% of the run's tokens the research tools are switched off", async () => {
  const { wrapUpTools } = await import("../src/runtimes/aiSdk.ts");
  const names = ["web_search", "web_fetch", "save_script_draft", "skill_view"];
  expect(wrapUpTools(100_000, 400_000, names)).toBeNull();
  expect(wrapUpTools(250_000, 400_000, names)).toEqual(["save_script_draft", "skill_view"]);
  expect(wrapUpTools(900_000, null, names)).toBeNull(); // no limit, nothing to wrap up for
  expect(wrapUpTools(300_000, 400_000, ["save_script_draft"])).toBeNull(); // no research tools to take away
});

test("sandbox 2026-12-06 (08-harga-ram): research that keeps failing switches to writing, not a loop stop", async () => {
  const { researchStalled, wrapUpTools, STALLED_RESEARCH } = await import("../src/runtimes/aiSdk.ts");
  const ok = { type: "tool-result", toolName: "web_fetch", output: "page text" };
  const bad = { type: "tool-result", toolName: "web_search", output: { error: "CAPTCHA" } };
  const thrown = { type: "tool-error", toolName: "web_fetch" };
  const steps = (parts: object[]) => parts.map((c) => ({ content: [c] })) as never;
  expect(researchStalled(steps([ok, ...Array(STALLED_RESEARCH).fill(bad)]))).toBe(true);
  expect(researchStalled(steps([ok, ...Array(STALLED_RESEARCH - 1).fill(bad), thrown]))).toBe(true);
  expect(researchStalled(steps(Array(STALLED_RESEARCH + 1).fill(bad)))).toBe(false); // nothing found yet: no point writing
  expect(researchStalled(steps([ok, ...Array(STALLED_RESEARCH - 1).fill(bad), ok]))).toBe(false);
  expect(wrapUpTools(10_000, 400_000, ["web_search", "save_script_draft"], true)).toEqual(["save_script_draft"]);
});

test("sandbox 2026-12-06 (08-harga-ram): while wrapping up, the model is made to call the save tool until it has worked", async () => {
  const { finishToolChoice } = await import("../src/runtimes/aiSdk.ts");
  const active = ["save_script_draft", "skill_view"];
  expect(finishToolChoice(active, [])).toBe("save_script_draft");
  const refused = [{ content: [{ type: "tool-result", toolName: "save_script_draft", output: { error: "Unverified numbers" } }] }];
  expect(finishToolChoice(active, refused)).toBe("save_script_draft");
  const saved = [{ content: [{ type: "tool-result", toolName: "save_script_draft", output: "Draf disimpan" }] }];
  expect(finishToolChoice(active, saved)).toBeNull();
  expect(finishToolChoice(["skill_view"], [])).toBeNull();
});
