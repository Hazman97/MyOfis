import { expect, test } from "bun:test";
import { TOOL_REGISTRY } from "@agent-office/tools";

const saveScriptDraftTool = TOOL_REGISTRY.save_script_draft!;
import { cutText, describeIssues, fitTooBig, repairInvalidInput, stripValueEcho } from "../src/runtimes/toolRepair.ts";

const tools = { save_script_draft: { inputSchema: saveScriptDraftTool.input } };
const err = { name: "AI_InvalidToolInputError" };

function scriptInput() {
  return {
    script: {
      topic: "Kenapa cip contoh jadi isu",
      hook: "Satu cip boleh ubah eksport negara?",
      scenes: [
        {
          id: "s1",
          narration: "Eksport contoh ke luar negara bernilai 100 bilion.",
          on_screen: "Eksport 100 bilion",
          visual: { template: "big_stat", number: "100", unit: "bilion", label: "Eksport contoh" },
        },
      ],
      outro: "Ikut untuk lagi fakta tech.",
      sources: ["example.gov.my"],
      fact_sheet: [{ claim: "Eksport contoh bernilai 100 bilion", value: "100 bilion", source_url: "https://example.gov.my/a" }],
    },
    caption: "Cip contoh dan eksport. Sumber: example.gov.my",
    self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true },
  };
}
const call = (input: unknown) => ({ toolCallId: "c1", toolName: "save_script_draft", input: JSON.stringify(input) });

test("cutText cuts at a word break and never exceeds the maximum", () => {
  expect(cutText("pendek", 20)).toBe("pendek");
  const out = cutText("satu dua tiga empat lima enam tujuh", 20);
  expect(out.length).toBeLessThanOrEqual(20);
  expect(out).toBe("satu dua tiga empat");
});

test("over-long text and lists are cut and the call goes ahead", async () => {
  const input = scriptInput();
  input.script.scenes[0]!.on_screen = "Teks atas skrin yang terlalu panjang ".repeat(6); // > 120
  input.script.hook = "Hook yang panjang sangat ".repeat(10); // > 150
  input.script.sources = ["a1", "a2", "a3", "a4", "a5", "a6", "a7"]; // > 6
  const fixed = await repairInvalidInput(tools)({ toolCall: call(input), error: err });
  expect(fixed).not.toBeNull();
  const parsed = JSON.parse(fixed!.input);
  expect(parsed.script.scenes[0].on_screen.length).toBeLessThanOrEqual(120);
  expect(parsed.script.hook.length).toBeLessThanOrEqual(150);
  expect(parsed.script.sources).toHaveLength(6);
  expect(saveScriptDraftTool.input.safeParse(parsed).success).toBe(true);
});

test("URLs are never cut; other problems come back as a short field list without the echo", async () => {
  const input = scriptInput();
  input.script.fact_sheet[0]!.source_url = `https://example.gov.my/${"x".repeat(600)}`;
  (input.script.scenes[0]!.visual as { template: string }).template = "pie_chart";
  const repair = repairInvalidInput(tools);
  let message = "";
  try {
    await repair({ toolCall: call(input), error: err });
  } catch (e) {
    message = (e as Error).message;
  }
  expect(message).toContain("fix ONLY these fields");
  expect(message).toContain("script.fact_sheet.0.source_url");
  expect(message).toContain("script.scenes.0.visual");
  expect(message).not.toContain("Teks"); // no input echo
  expect(message.length).toBeLessThan(1500);
});

test("not an input error, unknown tool or broken JSON: leave it to the SDK", async () => {
  const repair = repairInvalidInput(tools);
  expect(await repair({ toolCall: call(scriptInput()), error: { name: "AI_NoSuchToolError" } })).toBeNull();
  expect(await repair({ toolCall: { toolCallId: "c", toolName: "nope", input: "{}" }, error: err })).toBeNull();
  expect(await repair({ toolCall: { toolCallId: "c", toolName: "save_script_draft", input: "{bad" }, error: err })).toBeNull();
});

test("fitTooBig leaves the input untouched and helpers format plainly", () => {
  const input = { a: "abcdef" };
  const { value, fixed } = fitTooBig(input, [{ code: "too_big", path: ["a"], message: "", origin: "string", maximum: 3 }]);
  expect(fixed).toBe(1);
  expect((value as { a: string }).a).toBe("abc");
  expect(input.a).toBe("abcdef");
  expect(describeIssues([{ code: "x", path: ["a", 0], message: "bad" }])).toBe("- a.0: bad");
  expect(stripValueEcho('Type validation failed: Value: {"big":"…"}.\nError message: [too long]')).toBe("Type validation failed: [too long]");
});
