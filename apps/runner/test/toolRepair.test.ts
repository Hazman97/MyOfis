import { expect, test } from "bun:test";
import { TOOL_REGISTRY } from "@agent-office/tools";

const saveScriptDraftTool = TOOL_REGISTRY.save_script_draft!;
import { cutText, describeIssues, fitTooBig, balanceBrackets, fitNearOption, mergePatch, looseJsonCandidates, looseJsonParse, repairInvalidInput, stripValueEcho } from "../src/runtimes/toolRepair.ts";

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
  expect(message).toContain("WHOLE input");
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

test("sandbox 2026-12-06: script sent as a JSON string is parsed back and the call goes ahead", async () => {
  const good = scriptInput();
  const stringified = { ...good, script: JSON.stringify(good.script) };
  const out = await repairInvalidInput(tools)({ toolCall: call(stringified), error: err });
  expect(out).not.toBeNull();
  expect(JSON.parse(out!.input).script).toEqual(good.script);

  // a string that is not JSON for the expected object is still refused with the short field list
  const bad = { ...good, script: "bukan json" };
  await expect(repairInvalidInput(tools)({ toolCall: call(bad), error: err })).rejects.toThrow(/script/);
});
test("sandbox 2026-12-06 (02-scam): JSON strings with model slips are still read back", async () => {
  const good = scriptInput();
  const pretty = JSON.stringify(good.script, null, 2);
  // raw newline inside a string value, a trailing comma, a code fence, and text after the closing brace
  const sloppy = "```json\n" + pretty.replace('"Ikut untuk lagi fakta tech."', '"Ikut untuk\nlagi fakta tech."').replace('"example.gov.my"', '"example.gov.my",') + "\n```\nSiap.";
  expect(() => JSON.parse(sloppy)).toThrow();
  const out = await repairInvalidInput(tools)({ toolCall: call({ ...good, script: sloppy }), error: err });
  expect(out).not.toBeNull();
  expect(JSON.parse(out!.input).script.outro).toBe("Ikut untuk\nlagi fakta tech.");
  // encoded twice
  expect(looseJsonParse(JSON.stringify(JSON.stringify({ a: 1 })))).toEqual({ a: 1 });
});

test("a JSON string that cannot be read back tells the model why, with its length and ending", async () => {
  const good = scriptInput();
  const cutOff = JSON.stringify(good.script).slice(0, 200);
  const p = repairInvalidInput(tools)({ toolCall: call({ ...good, script: cutOff }), error: err });
  await expect(p).rejects.toThrow(/script: was sent as a text string, not as an object, and the JSON inside is broken/);
  await expect(repairInvalidInput(tools)({ toolCall: call({ ...good, script: cutOff }), error: err })).rejects.toThrow(/200 characters long/);
});

test("sandbox 2026-12-06 (02-scam): a list the model forgot to close is closed again", async () => {
  // scenes list never closed before the next key, fact_sheet list closed by the object's } instead
  expect(JSON.parse(balanceBrackets('{"scenes": [{"id": "s1"}, {"id": "s2"}, "outro": "x", "fact_sheet": [{"claim": "a: [b"}}'))).toEqual({
    scenes: [{ id: "s1" }, { id: "s2" }],
    outro: "x",
    fact_sheet: [{ claim: "a: [b" }],
  });
  expect(balanceBrackets('{"a": [1, 2]}')).toBe('{"a": [1, 2]}');
  expect(JSON.parse(balanceBrackets('{"a": ["x", "y"'))).toEqual({ a: ["x", "y"] });

  const good = scriptInput();
  const broken = JSON.stringify(good.script).replace('}],"outro"', '},"outro"');
  expect(() => JSON.parse(broken)).toThrow();
  const out = await repairInvalidInput(tools)({ toolCall: call({ ...good, script: broken }), error: err });
  expect(JSON.parse(out!.input).script).toEqual(good.script);
});

test("sandbox 2026-12-06 (08-harga-ram): a scene closed one } too early is read back with its beats", async () => {
  const good = scriptInput();
  const scene = { ...good.script.scenes[0]!, beats: [{ text: "Eksport naik", show: { kind: "label", text: "Naik" } }] };
  const script = { ...good.script, scenes: [scene] };
  // the model wrote `...}}, "beats": [...]}` : visual and scene closed, then the scene's beats outside it
  const broken = JSON.stringify(script).replace('"Eksport contoh"}', '"Eksport contoh"}}');
  expect(() => JSON.parse(broken)).toThrow();
  expect(looseJsonCandidates(broken).length).toBeGreaterThan(0);
  const out = await repairInvalidInput(tools)({ toolCall: call({ ...good, script: broken }), error: err });
  expect(JSON.parse(out!.input).script).toEqual(script);
});

test("enum values that miss only by a plural s or letter case are fixed", () => {
  const issues = [{ code: "invalid_union", path: ["beats", 0, "show", "kind"], message: "Invalid discriminator value. Expected 'label' | 'marks' | 'stamp'" }];
  const fixed = fitNearOption({ beats: [{ show: { kind: "mark" } }] }, issues);
  expect(fixed).toEqual({ value: { beats: [{ show: { kind: "marks" } }] }, fixed: 1 });
  expect(fitNearOption({ beats: [{ show: { kind: "Stamp" } }] }, issues).value).toEqual({ beats: [{ show: { kind: "stamp" } }] });
  expect(fitNearOption({ beats: [{ show: { kind: "arrow" } }] }, issues).fixed).toBe(0);
});

test("sandbox 2026-12-06 (08-harga-ram): a retry with only the fixed field is merged with the refused call", async () => {
  const repair = repairInvalidInput(tools);
  const good = scriptInput();
  const longUrl = "https://www.example.gov.my/berita/" + "a".repeat(330) + "?utm_source=x&utm_medium=y&utm_campaign=zzzzzzzzzzzzzzzz";
  // 1st call: everything there, one source too long to keep (cutting a URL would break it)
  const bad = { ...good, script: { ...good.script, sources: ["example.gov.my", "https://example.gov.my/" + "a".repeat(450)] } };
  await expect(repair({ toolCall: call(bad), error: err })).rejects.toThrow(/WHOLE input/);
  // 2nd call: the model sends only the field it fixed
  const out = await repair({ toolCall: call({ script: { sources: ["example.gov.my", "thestar.com.my"] } }), error: err });
  expect(out).not.toBeNull();
  const merged = JSON.parse(out!.input);
  expect(merged.script.sources).toEqual(["example.gov.my", "thestar.com.my"]);
  expect(merged.script.scenes).toEqual(good.script.scenes);
  expect(merged.caption).toBe(good.caption);

  // a long URL loses its ?query instead of being refused
  const withQuery = await repairInvalidInput(tools)({ toolCall: call({ ...good, script: { ...good.script, sources: [longUrl] } }), error: err });
  expect(JSON.parse(withQuery!.input).script.sources[0]).toBe(longUrl.replace(/\?.*$/, ""));
});

test("mergePatch merges objects and replaces lists", () => {
  expect(mergePatch({ a: { b: 1, c: [1, 2] }, d: 1 }, { a: { c: [3] } })).toEqual({ a: { b: 1, c: [3] }, d: 1 });
});

test("sandbox 2026-12-06 (08-harga-ram, 2nd): a } that closes the whole script before its last fields is dropped", async () => {
  const good = scriptInput();
  // `...}]}, "outro"`: the scene's } missing before ], and one } too many after it
  const broken = JSON.stringify(good.script).replace('}}],"outro"', '}]},"outro"');
  expect(() => JSON.parse(broken)).toThrow();
  const out = await repairInvalidInput(tools)({ toolCall: call({ ...good, script: broken }), error: err });
  expect(JSON.parse(out!.input).script).toEqual(good.script);
  expect(balanceBrackets('{"a": [1]}, "b": 2}')).toBe('{"a": [1], "b": 2}');
});
