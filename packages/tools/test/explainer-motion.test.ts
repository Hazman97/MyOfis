import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LUCIDE_ICONS,
  VIDEO_PRESETS,
  buildHookSceneHtml,
  easeOutBack,
  easeOutCubic,
  parseAnimatedNumber,
  pickIcon,
  renderInfographicHtml,
  staggerProgress,
  type ExplainerVisual,
} from "@agent-office/shared";
import {
  buildExplainerAudioFilter,
  buildXfadeTransitions,
  discoverExplainerAudio,
  groupKineticWords,
  hexToAssColor,
  kineticCaptionsAss,
} from "../src/explainerMotion.ts";

/** Tiny deterministic DOM harness to execute generated template <script> at two seek times without a browser. */
function runTemplateAt(html: string, times: number[]): Record<string, string>[] {
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!scriptMatch) throw new Error("No <script> block in template HTML");
  const code = scriptMatch[1]!;

  // Collect all element IDs present in the HTML
  const ids = new Set<string>();
  for (const m of html.matchAll(/\bid="([^"]+)"/g)) ids.add(m[1]!);

  const elements = new Map<string, { style: Record<string, string>; attrs: Record<string, string>; textContent: string }>();
  for (const id of ids) {
    elements.set(id, { style: {}, attrs: {}, textContent: "" });
  }
  const makeEl = (id: string) => {
    const rec = elements.get(id);
    if (!rec) return null;
    return {
      style: rec.style,
      get textContent() {
        return rec.textContent;
      },
      set textContent(v: string) {
        rec.textContent = String(v);
      },
      setAttribute(k: string, v: string) {
        rec.attrs[k] = String(v);
      },
      getAttribute(k: string) {
        return rec.attrs[k] ?? null;
      },
    };
  };

  const win: Record<string, unknown> = {};
  const doc = { getElementById: makeEl };
  const fn = new Function("window", "document", "location", code);
  fn(win, doc, { search: "" });

  const tl = (win.__timelines as { main: { seek: (s: number) => void } }).main;
  return times.map((t) => {
    tl.seek(t);
    const snap: Record<string, string> = {};
    for (const [id, rec] of elements.entries()) {
      snap[id] = JSON.stringify({ s: rec.style, a: rec.attrs, t: rec.textContent });
    }
    return snap;
  });
}

const SAMPLE_VISUALS: ExplainerVisual[] = [
  {
    template: "big_stat",
    number: "RM 4,000",
    unit: "seorang",
    label: "Rebat Solar Kediaman",
    subtitle: "Insentif tenaga hijau contoh",
  },
  {
    template: "bar_chart",
    title: "Kelajuan WiFi",
    unit: "Gbps",
    bars: [
      { label: "WiFi 6", value: 9.6, highlight: false },
      { label: "WiFi 7", value: 46, highlight: true },
    ],
  },
  {
    template: "timeline",
    title: "Evolusi Rangkaian",
    points: [
      { year: "2019", title: "WiFi 6", highlight: false },
      { year: "2024", title: "WiFi 7", highlight: true },
      { year: "2028", title: "WiFi 8", highlight: false },
    ],
  },
  {
    template: "diagram",
    title: "Aliran Cip Eksport",
    nodes: [
      { id: "n1", label: "Kilang Cip", icon: "cpu" },
      { id: "n2", label: "Kapal Eksport", icon: "ship" },
    ],
    arrows: [{ from: "n1", to: "n2", label: "46 Gbps" }],
  },
  {
    template: "compare_table",
    title: "Perbandingan Pelan",
    headers: ["Pelan A", "Pelan B"],
    rows: [
      { feature: "Harga", values: ["RM30", "RM20"], winner_index: 1 },
      { feature: "Kelajuan", values: ["100 Mbps", "300 Mbps"], winner_index: 1 },
      { feature: "Kuota", values: ["50 GB", "Tanpa had"], winner_index: 1 },
    ],
  },
  {
    template: "spectrum",
    title: "Jalur Frekuensi",
    unit: "GHz",
    bands: [
      { name: "2.4 GHz", freq: "2.4 GHz", highlight: false, channels: [{ label: "Ch 1", width: "20 MHz", highlight: false }] },
      { name: "6 GHz", freq: "6 GHz", highlight: true, channels: [{ label: "Ch 37", width: "320 MHz", highlight: true }] },
    ],
  },
];

describe("Task 086: Motion templates, kinetic captions, hook, xfade, icons, and audio", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) {
      try {
        rmSync(d, { recursive: true, force: true });
      } catch {}
    }
  });

  test("Part A, B & H: two seek times produce different DOM state for all 6 templates + camera push-in + 70% settle", () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutBack(1)).toBeCloseTo(1, 4);
    expect(staggerProgress(3.5, 2, 3, 3.5)).toBeCloseTo(1, 6);
    expect(parseAnimatedNumber("RM 4,000.50")).toEqual({
      prefix: "RM ",
      target: 4000.5,
      decimals: 2,
      useCommas: true,
      suffix: "",
      raw: "RM 4,000.50",
    });
    // 086-review M3 + sandbox 2026-12-06: years ("2030", "Tahun 2026") are shown as they are, never counted up
    // (a count-up showed "1914" on the way); Malay decimal commas ("1,5 juta") skip count-up too
    expect(parseAnimatedNumber("2030")).toBeNull();
    expect(parseAnimatedNumber("Tahun 2026")).toBeNull();
    expect(parseAnimatedNumber("2000 MW")?.target).toBe(2000); // a quantity with a unit still counts up
    expect(parseAnimatedNumber("2026%")?.target).toBe(2026);
    expect(parseAnimatedNumber("1,5 juta")).toBeNull();

    for (const visual of SAMPLE_VISUALS) {
      const html = renderInfographicHtml(visual, { durationSeconds: 5 });
      const [early, mid, settled] = runTemplateAt(html, [0.05, 1.4, 3.6]);
      expect(JSON.stringify(early)).not.toBe(JSON.stringify(mid));
      expect(JSON.stringify(early)).not.toBe(JSON.stringify(settled));
      // Part H: camera-rig scales over time
      expect(early!["camera-rig"]).not.toBe(settled!["camera-rig"]);
      expect(settled!["camera-rig"]).toContain("scale(1.0");
    }
  });

  test("Part D: buildHookSceneHtml creates <= 1.5s punch-in hook and returns null when empty", () => {
    expect(buildHookSceneHtml("")).toBeNull();
    expect(buildHookSceneHtml("   ")).toBeNull();

    const hook = buildHookSceneHtml("WiFi 7 benar-benar 4 kali lebih laju?", { durationSeconds: 2.5 });
    expect(hook).not.toBeNull();
    expect(hook!.durationSeconds).toBeLessThanOrEqual(1.5);
    expect(hook!.html).toContain("hook-underline");
    const [t0, t1] = runTemplateAt(hook!.html, [0.02, 1.0]);
    expect(t0!["hook-text"]).not.toBe(t1!["hook-text"]);
    expect(t0!["hook-underline"]).not.toBe(t1!["hook-underline"]);
  });

  test("Part C: kineticCaptionsAss groups 2-4 words without splitting number+unit, highlights active word + numbers + keywords, escapes ASS", () => {
    const words = [
      { w: "Kelajuan", s: 0.0, e: 0.4 },
      { w: "mencecah", s: 0.4, e: 0.8 },
      { w: "46", s: 0.8, e: 1.1 },
      { w: "Gbps", s: 1.1, e: 1.5 },
      { w: "dengan", s: 1.5, e: 1.8 },
      { w: "rebat", s: 1.8, e: 2.1 },
      { w: "RM", s: 2.1, e: 2.3 },
      { w: "4,000", s: 2.3, e: 2.7 },
      { w: "{ujian}\\ok", s: 2.7, e: 3.1 },
    ];
    const groups = groupKineticWords(words, { maxWords: 3 });
    // "46" and "Gbps" MUST stay in the same group; "RM" and "4,000" MUST stay in the same group
    const texts = groups.map((g) => g.words.map((x) => x.w).join(" "));
    expect(texts.some((t) => t.includes("46 Gbps"))).toBe(true);
    expect(texts.some((t) => t.includes("RM 4,000"))).toBe(true);
    // 086-review L2: every group obeys maxWords cap (even with number-unit glue — never creates 5-word groups)
    expect(groups.every((g) => g.words.length <= 3)).toBe(true);

    const glue4Words = [
      { w: "Satu", s: 0.0, e: 0.3 },
      { w: "dua", s: 0.3, e: 0.6 },
      { w: "tiga", s: 0.6, e: 0.9 },
      { w: "46", s: 0.9, e: 1.2 },
      { w: "Gbps", s: 1.2, e: 1.5 },
    ];
    const groups4 = groupKineticWords(glue4Words, { maxWords: 4 });
    expect(groups4.every((g) => g.words.length <= 4)).toBe(true);
    expect(groups4.some((g) => g.words.map((x) => x.w).join(" ").includes("46 Gbps"))).toBe(true);

    const ass = kineticCaptionsAss(words, VIDEO_PRESETS.tiktok_fhd, {
      accentHex: "#10B981",
      keywords: ["Kelajuan WiFi"],
    });
    const bgr = hexToAssColor("#10B981");
    expect(bgr).toBe("&H0081B910&");
    expect(ass).toContain("Style: Kinetic,");
    expect(ass).toContain(`\\c${bgr}`);
    // Escaped curly braces and backslash
    expect(ass).not.toContain("{ujian}");
    expect(ass).toContain("ujian/ok");
    // TikTok safe margin >= 12% of 1920 (230px -> MarginV is 307)
    expect(ass).toContain(",307,1");
    // 086-review L2: verify ASS Dialogue lines are non-empty and monotonically timed
    const dialogueLines = ass.split("\n").filter((l) => l.startsWith("Dialogue:"));
    expect(dialogueLines.length).toBe(words.length);
    let prevStart = -1;
    for (const dl of dialogueLines) {
      const m = dl.match(/^Dialogue: 0,(\d+):(\d+):(\d+)\.(\d+),(\d+):(\d+):(\d+)\.(\d+),/);
      expect(m).not.toBeNull();
      const s = Number(m![1]) * 3600 + Number(m![2]) * 60 + Number(m![3]) + Number(m![4]) / 100;
      const e = Number(m![5]) * 3600 + Number(m![6]) * 60 + Number(m![7]) + Number(m![8]) / 100;
      expect(e).toBeGreaterThan(s);
      expect(s).toBeGreaterThanOrEqual(prevStart);
      prevStart = s;
    }
  });

  test("Part E: buildXfadeTransitions rotates slideleft/smoothup/zoomin, uses fade on last, and totals match", () => {
    const plan = buildXfadeTransitions([1.2, 5.0, 4.5, 6.0, 5.5], 0.3);
    expect(plan.steps.map((s) => s.transition)).toEqual(["slideleft", "smoothup", "zoomin", "fade"]);
    expect(plan.steps[0]!.offset).toBeCloseTo(0.9, 2);
    expect(plan.steps[1]!.offset).toBeCloseTo(5.6, 2);
    expect(plan.steps[2]!.offset).toBeCloseTo(9.8, 2);
    expect(plan.steps[3]!.offset).toBeCloseTo(15.5, 2);
    // Total = (1.2 + 5 + 4.5 + 6 + 5.5) - 4 * 0.3 = 22.2 - 1.2 = 21.0
    expect(plan.totalDuration).toBeCloseTo(21.0, 2);
    expect(plan.videoFilter).toContain("xfade=transition=slideleft");
    expect(plan.videoFilter).toContain("xfade=transition=fade");
    expect(plan.audioFilter).toContain("acrossfade=d=0.3");
  });

  test("Part F: pickIcon maps Malay & English keywords and LUCIDE_ICONS has ~60 vendored icons", () => {
    expect(Object.keys(LUCIDE_ICONS).length).toBeGreaterThanOrEqual(55);
    expect(pickIcon("Cip semikonduktor 3nm")).toBe("cpu");
    expect(pickIcon("Eksport Malaysia naik")).toBe("ship");
    expect(pickIcon("Rebat RM 4,000")).toBe("wallet");
    expect(pickIcon("WiFi 7 kelajuan tinggi")).toBe("wifi");
    expect(pickIcon("Amaran penipuan scam")).toBe("shield");
    expect(pickIcon("Kenaikan 35% tahun ini")).toBe("percent");
    expect(pickIcon("xyz tidak wujud", "sparkles")).toBe("sparkles");
  });

  test("Part G: audio discovery & filter graph handle empty folder cleanly and build ducking + SFX when files exist", () => {
    const emptyDir = mkdtempSync(join(tmpdir(), "myofis-086-audio-empty-"));
    dirs.push(emptyDir);
    const none = discoverExplainerAudio(emptyDir);
    expect(none).toEqual({ musicPath: null, whooshPath: null, popPath: null });
    expect(buildExplainerAudioFilter({ voiceLabel: "[aout]", totalDuration: 20, musicInputIdx: null, sfxCues: [] })).toBeNull();

    mkdirSync(join(emptyDir, "music"), { recursive: true });
    mkdirSync(join(emptyDir, "sfx"), { recursive: true });
    writeFileSync(join(emptyDir, "music", "lofi.mp3"), "fake");
    writeFileSync(join(emptyDir, "sfx", "whoosh-1.wav"), "fake");
    writeFileSync(join(emptyDir, "sfx", "pop-1.wav"), "fake");

    const found = discoverExplainerAudio(emptyDir);
    expect(found.musicPath).toContain("lofi.mp3");
    expect(found.whooshPath).toContain("whoosh-1.wav");
    expect(found.popPath).toContain("pop-1.wav");

    const mix = buildExplainerAudioFilter({
      voiceLabel: "[aout]",
      totalDuration: 25,
      musicInputIdx: 4,
      musicVolumeDb: -20,
      sfxCues: [
        { inputIdx: 5, atSec: 1.2, kind: "whoosh" },
        { inputIdx: 6, atSec: 4.5, kind: "pop" },
      ],
    });
    expect(mix).not.toBeNull();
    expect(mix!.filter).toContain("sidechaincompress");
    expect(mix!.filter).toContain("volume=-20dB");
    expect(mix!.filter).toContain("adelay=1200|1200");
    expect(mix!.filter).toContain("adelay=4500|4500");
    expect(mix!.filter).toContain("amix=inputs=4");
  });

  test("Part A worker test: browser worker frames mode captures 3 frames whose bytes differ", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "myofis-086-worker-"));
    dirs.push(workDir);
    const htmlPath = join(workDir, "scene.html");
    const sampleDir = join(workDir, "frames");
    writeFileSync(htmlPath, renderInfographicHtml(SAMPLE_VISUALS[0]!, { durationSeconds: 5 }), "utf8");

    const workerPath = fileURLToPath(new URL("../browser/worker.mjs", import.meta.url));
    const nodeBin = process.platform === "win32" ? "node.exe" : "node";
    const req = JSON.stringify({
      mode: "frames",
      html_path: htmlPath,
      sample_times: [0.05, 1.0, 3.6],
      sample_dir: sampleDir,
      width: 540,
      height: 960,
    });
    const proc = Bun.spawn([nodeBin, workerPath, req], { stdout: "pipe", stderr: "pipe" });
    const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    // 086-review L2: skip gracefully if Chromium is not installed on this machine
    if (code !== 0 && /executable doesn't exist|browserType\.launch/i.test(stdout)) {
      return;
    }
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout.trim()) as { ok: boolean; sample_paths: string[] };
    expect(parsed.ok).toBe(true);
    expect(parsed.sample_paths).toHaveLength(3);
    const b0 = readFileSync(parsed.sample_paths[0]!);
    const b1 = readFileSync(parsed.sample_paths[1]!);
    const b2 = readFileSync(parsed.sample_paths[2]!);
    expect(existsSync(parsed.sample_paths[0]!)).toBe(true);
    expect(b0.equals(b1)).toBe(false);
    expect(b1.equals(b2)).toBe(false);
  });

  test("086-review M2: renderSceneVisual throws immediately on aborted signal without falling back to static", async () => {
    const { renderSceneVisual } = await import("../src/explainer.ts");
    const ac = new AbortController();
    ac.abort(new Error("user cancelled"));
    const workDir = mkdtempSync(join(tmpdir(), "myofis-086-abort-"));
    dirs.push(workDir);
    let emitted = false;
    await expect(
      renderSceneVisual({
        htmlPath: join(workDir, "missing.html"),
        outMp4: join(workDir, "out.mp4"),
        workDir,
        duration: 3,
        ffmpeg: "ffmpeg",
        signal: ac.signal,
        emit: () => {
          emitted = true;
        },
      }),
    ).rejects.toThrow(/cancelled|aborted/i);
    expect(emitted).toBe(false);
  });

  test("086-review H1: save_draft copies render_mode from ctx.renders into meta.render_mode", async () => {
    const { saveDraftTool } = await import("../src/content.ts");
    let savedMeta: Record<string, unknown> | undefined;
    const fakeCtx = {
      projectContext: {
        projects: [{ id: "prj_1", slug: "demo", name: "Demo", brief: null }],
        recent_drafts: [],
        feature_log: [],
      },
      projectId: "prj_1",
      renders: [{ id: "upl_vid_1", name: "explainer.mp4", content_type: "video/mp4", render_mode: "frames" as const }],
      attachments: [],
      saveDraft: async (d: { meta?: Record<string, unknown> }) => {
        savedMeta = d.meta;
        return { ok: true };
      },
    } as unknown as Parameters<typeof saveDraftTool.execute>[1];
    const res = await saveDraftTool.execute(
      {
        project: "demo",
        platform: "tiktok",
        kind: "video",
        title: "Test render_mode",
        body: "Kapsyen ujian.",
        video: "upl_vid_1",
        self_check: {
          facts_match_brief: true,
          only_released_features: true,
          no_overclaims: true,
          tone_and_language_match: true,
          notes: "ok",
        },
      } as Parameters<typeof saveDraftTool.execute>[0],
      fakeCtx,
    );
    expect(res.ok).toBe(true);
    expect(savedMeta?.render_mode).toBe("frames");
  });
});
