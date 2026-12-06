import { expect, test } from "bun:test";
import { alignScriptWords } from "../src/explainer.ts";
import { kineticCaptionsAss, revealCaptionsAss } from "../src/explainerMotion.ts";

test("captions keep the script's words and borrow Whisper's timing (sandbox 03-datacentre)", () => {
  const script = "caj naik jadi RM89.64 sekilowatt, dari RM8.50 dulu.".split(" ");
  const heard = [
    { w: "caj", s: 0, e: 0.3 }, { w: "naik", s: 0.3, e: 0.6 }, { w: "jadi", s: 0.6, e: 0.9 },
    { w: "89.64", s: 0.9, e: 1.6 }, { w: "RM", s: 1.6, e: 1.8 }, { w: "sekilowat,", s: 1.8, e: 2.4 },
    { w: "dari", s: 2.4, e: 2.6 }, { w: "8.50", s: 2.6, e: 3.0 }, { w: "RM", s: 3.0, e: 3.2 }, { w: "dulu.", s: 3.2, e: 3.5 },
  ];
  const out = alignScriptWords(script, heard);
  expect(out.map((w) => w.w)).toEqual(script);
  expect(out[3]).toEqual({ w: "RM89.64", s: 0.9, e: 1.6 });
  // "sekilowatt," was misheard as "sekilowat,": it sits between its neighbours
  expect(out[4]!.s).toBeGreaterThanOrEqual(1.6);
  expect(out[4]!.e).toBeLessThanOrEqual(2.4);
  expect(out[6]).toEqual({ w: "RM8.50", s: 2.6, e: 3.0 });
  for (let i = 1; i < out.length; i++) expect(out[i]!.s).toBeGreaterThanOrEqual(out[i - 1]!.s);
});

test("words squeezed into no time still get their own slot, so caption lines never stack (sandbox 04-whatsapp)", () => {
  // "keselamatan. Ada kod" was matched a few words ahead, leaving the words before it no time at all
  const script = "kod keselamatan. Ada kod QR dan".split(" ");
  const heard = [
    { w: "kod", s: 41.0, e: 43.43 }, { w: "QR", s: 43.43, e: 43.5 }, { w: "dan", s: 43.5, e: 43.67 },
  ];
  const out = alignScriptWords(script, heard);
  expect(out.map((w) => w.w)).toEqual(script);
  for (let i = 1; i < out.length; i++) {
    expect(out[i]!.s).toBeGreaterThanOrEqual(out[i - 1]!.e);
    expect(out[i]!.e).toBeGreaterThan(out[i]!.s);
  }
});

test("caption ASS events never overlap, even when word times do", () => {
  const words = [
    { w: "Ada", s: 43.43, e: 43.43 }, { w: "kod", s: 43.43, e: 43.48 }, { w: "QR", s: 43.43, e: 43.5 },
    { w: "dan", s: 43.5, e: 43.67 }, { w: "satu", s: 43.67, e: 43.96 }, { w: "nombor", s: 43.96, e: 44.59 },
  ];
  const preset = { width: 1080, height: 1920 } as Parameters<typeof revealCaptionsAss>[1];
  for (const ass of [revealCaptionsAss(words, preset), kineticCaptionsAss(words, preset)]) {
    const ev = ass.split("\n").filter((l) => l.startsWith("Dialogue:")).map((l) => {
      const m = /^Dialogue: 0,(\d+):(\d+):([\d.]+),(\d+):(\d+):([\d.]+),/.exec(l)!;
      return { s: +m[1]! * 3600 + +m[2]! * 60 + +m[3]!, e: +m[4]! * 3600 + +m[5]! * 60 + +m[6]! };
    });
    expect(ev.length).toBeGreaterThan(0);
    for (let i = 0; i < ev.length; i++) {
      expect(ev[i]!.e).toBeGreaterThan(ev[i]!.s);
      if (i > 0) expect(ev[i]!.s).toBeGreaterThanOrEqual(ev[i - 1]!.e - 1e-9);
    }
  }
});

test("filler words from on_screen phrases are not lit up as caption key words (sandbox 05-nvidia)", () => {
  const words = [{ w: "Speedmatrix", s: 0, e: 0.5 }, { w: "dan", s: 0.5, e: 0.7 }, { w: "MSFusion", s: 0.7, e: 1.2 }];
  const preset = { width: 1080, height: 1920 } as Parameters<typeof revealCaptionsAss>[1];
  const ass = kineticCaptionsAss(words, preset, { keywords: ["Speedmatrix dan MSFusion"], accentHex: "#FFE600" });
  const last = ass.split("\n").filter((l) => l.startsWith("Dialogue:")).at(-1)!;
  expect(last).toContain(String.raw`{\c&H0000E6FF&}Speedmatrix`);
  expect(last).not.toContain(String.raw`{\c&H0000E6FF&}dan`);
});
