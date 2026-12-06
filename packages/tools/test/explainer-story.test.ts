import { describe, expect, test } from "bun:test";
import {
  ExplainerScript,
  STAGE_SAFE_ZONE,
  VIDEO_PRESETS,
  computeStageLayout,
  renderInfographicHtml,
  resolveBeatTimes,
  validateExplainerScript,
  validateNumbersInFactSheet,
  type ExplainerScene,
  type StageLayout,
} from "@agent-office/shared";
import { revealCaptionsAss } from "../src/explainerMotion.ts";

describe("Task 087 — Story Beats, Stage Layouts, Themes & Reveal Captions", () => {
  const ALL_LAYOUTS: StageLayout[] = [
    "line_3",
    "stack_7",
    "ground",
    "center",
    "split",
    "metaphor_arrow",
    "metaphor_plus",
  ];

  test("every stage layout keeps every slot box strictly inside STAGE_SAFE_ZONE", () => {
    for (const layout of ALL_LAYOUTS) {
      const count = layout === "stack_7" ? 7 : layout === "line_3" ? 3 : layout === "center" ? 1 : 2;
      const geom = computeStageLayout(layout, count);
      expect(geom.slots.length).toBe(count);
      for (const box of geom.slots) {
        expect(box.x).toBeGreaterThanOrEqual(STAGE_SAFE_ZONE.minX);
        expect(box.x + box.w).toBeLessThanOrEqual(STAGE_SAFE_ZONE.maxX);
        expect(box.y).toBeGreaterThanOrEqual(STAGE_SAFE_ZONE.minY);
        expect(box.y + box.h).toBeLessThanOrEqual(STAGE_SAFE_ZONE.maxY);
      }
    }
  });

  test("resolveBeatTimes matches spoken words and spreads unmatched beats monotonically", () => {
    const words = [
      { w: "Mesej", s: 0.2, e: 0.6 },
      { w: "dihantar", s: 0.7, e: 1.2 },
      { w: "melalui", s: 1.3, e: 1.8 },
      { w: "pelayan", s: 2.0, e: 2.5 },
      { w: "selamat", s: 3.1, e: 3.7 },
    ];
    const beats = [
      { text: "dihantar", show: { kind: "label" as const, text: "Dihantar" } },
      { text: "tiada dalam audio", show: { kind: "marks" as const, target: "0", mark: "!" as const } },
      { text: "pelayan selamat", show: { kind: "pill" as const, fact_index: 0 } },
    ];
    const times = resolveBeatTimes(beats, words, 5.0);
    expect(times.length).toBe(3);
    expect(times[0]).toBeCloseTo(0.7, 1);
    expect(times[2]).toBeGreaterThanOrEqual(2.0);
    expect(times[1]!).toBeGreaterThan(times[0]!);
    expect(times[2]!).toBeGreaterThan(times[1]!);
  });

  test("beats layer HTML embeds timed beats, source pill domain, stamp, and offline CSP", () => {
    const html = renderInfographicHtml(
      {
        template: "stage",
        layout: "line_3",
        slots: [
          { part: "phone", label: "Telefon" },
          { part: "server", label: "Pelayan" },
          { part: "shield", label: "Kunci" },
        ],
      },
      {
        durationSeconds: 5.0,
        theme: "glow",
        section: "LALUAN DATA",
        sectionCarryOver: false,
        progress: { sceneStartSec: 5, totalVideoSec: 40, sectionStartFractions: [0, 0.5] },
        factSheet: [
          {
            claim: "Enkripsi hujung ke hujung",
            value: "256-bit",
            source_url: "https://example.gov.my/crypto",
            verified: true,
          },
        ],
        beats: [
          { time: 1.5, action: { kind: "bubble", target: "0", text: "Hantar!" } },
          { time: 2.5, action: { kind: "pill", fact_index: 0 } },
          { time: 3.5, action: { kind: "stamp", text: "DISAHKAN" } },
        ],
      },
    );

    expect(html).toContain("window.renderAt");
    expect(html).toContain("example.gov.my");
    expect(html).toContain("DISAHKAN");
    expect(html).toContain("Hantar!");
    expect(html).toContain("font-src data:;");
    expect(html).not.toMatch(/https?:\/\/fonts\.googleapis/);
  });

  test("punch template renders both glow (with tail fade) and stamp (rotated double-border + crossed)", () => {
    const glowHtml = renderInfographicHtml(
      { template: "punch", word: "SALAH", tone: "wrong", style: "glow", sub: "Ini cuma mitos" },
      { durationSeconds: 3.0, theme: "glow" },
    );
    expect(glowHtml).toContain("SALAH");
    expect(glowHtml).toContain("Ini cuma mitos");

    const stampHtml = renderInfographicHtml(
      { template: "punch", word: "MITOS", tone: "wrong", style: "stamp", crossed: true },
      { durationSeconds: 3.0, theme: "paper" },
    );
    expect(stampHtml).toContain("MITOS");
    expect(stampHtml).toContain("feTurbulence");
    expect(stampHtml).toContain("punch-cross");
  });

  test("section title carry-over and progress bar with section ticks render cleanly", () => {
    const htmlCarry = renderInfographicHtml(
      { template: "cards", items: [{ label: "Langkah 1", checked: true }, { label: "Langkah 2" }], count_badge: "2/2" },
      {
        durationSeconds: 4.0,
        theme: "paper",
        header: { projectName: "MyOfis", episode: "EP 01" },
        section: "ASAS KESELAMATAN",
        sectionCarryOver: true,
        progress: { sceneStartSec: 10, totalVideoSec: 40, sectionStartFractions: [0, 0.5, 0.8] },
      },
    );
    expect(htmlCarry).toContain("ASAS KESELAMATAN");
    expect(htmlCarry).toContain("EP 01");
    expect(htmlCarry).toContain("2/2");
    expect(htmlCarry).toContain('id="video-progress-fill"');
    expect(htmlCarry).toContain('w.style.opacity = "1"');
  });

  test("all 3 themes (glow, paper, clean) render all 9 templates cleanly without external URLs", () => {
    const visuals: ExplainerScene["visual"][] = [
      { template: "big_stat", number: "99%", label: "Tepat" },
      { template: "bar_chart", title: "Kelajuan", unit: "ms", bars: [{ label: "A", value: 10, highlight: false }, { label: "B", value: 20, highlight: true }] },
      { template: "compare_table", title: "Banding", headers: ["A", "B"], rows: [{ feature: "Masa", values: ["1s", "2s"] }, { feature: "Kos", values: ["RM1", "RM2"] }, { feature: "Had", values: ["10", "20"] }] },
      { template: "spectrum", title: "Spektrum", unit: "GHz", bands: [{ name: "2.4 GHz", freq: "2.4 GHz", channels: [{ label: "Ch 1", width: "20 MHz", highlight: true }], highlight: true }] },
      { template: "timeline", title: "Garis masa", points: [{ year: "2022", title: "Mula", highlight: false }, { year: "2024", title: "Kembang", highlight: true }, { year: "2026", title: "Kini", highlight: false }] },
      { template: "diagram", title: "Aliran", nodes: [{ id: "a", label: "Mula", icon: "phone" }, { id: "b", label: "Akhir", icon: "shield" }], arrows: [{ from: "a", to: "b" }] },
      { template: "punch", word: "BETUL", tone: "right", style: "glow" },
      { template: "cards", items: [{ label: "Satu", checked: true }, { label: "Dua" }] },
      { template: "stage", layout: "metaphor_arrow", slots: [{ part: "phone", label: "Telefon" }, { part: "cloud", label: "Awan" }] },
    ];
    for (const theme of ["glow", "paper", "clean"] as const) {
      for (const visual of visuals) {
        const html = renderInfographicHtml(visual, { durationSeconds: 4, theme });
        expect(html).toContain("<!DOCTYPE html>");
        expect(html).toContain("window.renderAt");
        expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/);
      }
    }
  });

  test("revealCaptionsAss emits faded->solid word reveals, underlines key words, and uses serif in paper theme", () => {
    const assPaper = revealCaptionsAss(
      [
        { w: "Enkripsi", s: 0.0, e: 0.5 },
        { w: "256-bit", s: 0.5, e: 1.0 },
        { w: "lindungi", s: 1.0, e: 1.5 },
        { w: "mesej", s: 1.5, e: 2.0 },
      ],
      VIDEO_PRESETS.tiktok_fhd,
      { theme: "paper", accentHex: "#2563EB", keywords: ["Enkripsi"] },
    );
    expect(assPaper).toContain("DM Serif Display");
    expect(assPaper).toContain("\\alpha&H99&");
    expect(assPaper).toContain("\\alpha&H00&");
    expect(assPaper).toContain("\\u1");
    expect(assPaper).toContain("256-bit");
  });

  test("story format validation allows up to 16 scenes / 190s and fact checker scans punch, stage, cards, beats", () => {
    const makeScene = (i: number): ExplainerScene => ({
      id: `s${i + 1}`,
      narration: "Fakta sah 100 peratus daripada sumber rasmi untuk penonton kita.",
      on_screen: `Babak ${i + 1}`,
      section: i < 5 ? "BAHAGIAN SATU" : "BAHAGIAN DUA",
      visual:
        i === 0
          ? { template: "punch", word: "100%", tone: "right", style: "stamp" }
          : i === 1
            ? { template: "cards", items: [{ label: "100% sah", checked: true }, { label: "Cepat" }] }
            : { template: "stage", layout: "center", slots: [{ part: "shield", label: "100%" }] },
      beats: [{ text: "Fakta sah", show: { kind: "pill", fact_index: 0 } }],
    });

    const storyScript = ExplainerScript.parse({
      topic: "Ujian cerita panjang",
      hook: "Tahu tak macam mana mesej sampai?",
      format: "story",
      theme: "paper",
      captions: "reveal",
      episode: "EP 01",
      scenes: Array.from({ length: 12 }, (_, i) => makeScene(i)),
      outro: "Ikuti untuk episod seterusnya!",
      sources: ["example.gov.my"],
      fact_sheet: [
        { claim: "Kadar sah", value: "100%", source_url: "https://example.gov.my/fakta", verified: true },
      ],
    });

    const vOk = validateExplainerScript(storyScript);
    expect(vOk.valid).toBe(true);

    // Inject an unverified number inside a beat bubble — must be caught!
    const badScript = ExplainerScript.parse({
      ...storyScript,
      scenes: [
        {
          ...makeScene(0),
          beats: [{ text: "Fakta", show: { kind: "bubble", target: "0", text: "9999 ms rahsia" } }],
        },
        ...storyScript.scenes.slice(1),
      ],
    });
    const numCheck = validateNumbersInFactSheet(badScript);
    expect(numCheck.ok).toBe(false);
    expect(numCheck.unverifiedNumbers.some((n) => n.includes("9999"))).toBe(true);
  });

  test("087-review fixes: H1 format/theme inheritance, M2 policy scan on beats/section/stage, M3 bell_curve no 100, M4 pill range, M6/M8 beats, M7 section xfade, Lows", async () => {
    const { StageVisual, validateExplainerFacts, renderStagePartSvg, resolveBeatTimes } = await import("@agent-office/shared");
    const { buildXfadeTransitions } = await import("../src/explainerMotion.ts");
    const { saveScriptDraftTool } = await import("../src/content.ts");

    // M3: bell_curve without value renders NO invented "100"
    const bellNoVal = renderStagePartSvg("bell_curve", 100, { primary: "#111", accent: "#f00" });
    expect(bellNoVal).not.toContain(">100<");
    const bellWithVal = renderStagePartSvg("bell_curve", 100, { primary: "#111", accent: "#f00", value: "IQ 115" });
    expect(bellWithVal).toContain("IQ 115");

    // Low: stage.slots capped at 3 for non-stack_7 layouts, 7 allowed for stack_7
    expect(
      StageVisual.safeParse({
        template: "stage",
        layout: "line_3",
        slots: [{ part: "phone" }, { part: "cloud" }, { part: "server" }, { part: "shield" }],
      }).success,
    ).toBe(false);
    expect(
      StageVisual.safeParse({
        template: "stage",
        layout: "stack_7",
        slots: Array.from({ length: 7 }, () => ({ part: "document" })),
      }).success,
    ).toBe(true);

    // M4 + Low (2-4 sections in story): out-of-range pill.fact_index & 1-section story rejected
    const badStory = ExplainerScript.parse({
      topic: "Ujian",
      hook: "Hook ujian cerita panjang ini.",
      format: "story",
      scenes: [
        {
          id: "s1",
          section: "SATU SAHAJA",
          narration: "Ini adalah ayat panjang untuk ujian cerita supaya cukup masa untuk diuji dengan baik.",
          on_screen: "Satu",
          visual: { template: "punch", word: "BETUL", tone: "right" },
          beats: [{ text: "ayat", show: { kind: "pill", fact_index: 5 } }],
        },
        {
          id: "s2",
          section: "SATU SAHAJA",
          narration: "Ayat kedua yang cukup panjang untuk memastikan anggaran tempoh melebihi dua puluh saat keseluruhan.",
          on_screen: "Dua",
          visual: { template: "punch", word: "FAKTA", tone: "info" },
        },
        {
          id: "s3",
          narration: "Ayat ketiga juga cukup panjang supaya tempoh video lulus semakan tempoh minimum dua puluh saat.",
          on_screen: "Tiga",
          visual: { template: "punch", word: "SIAP", tone: "right" },
        },
      ],
      outro: "Terima kasih kerana menonton video ini.",
      sources: ["example.gov.my"],
      fact_sheet: [{ claim: "A", value: "1", source_url: "https://example.gov.my/a", verified: true }],
    });
    const vBad = validateExplainerScript(badStory);
    expect(vBad.valid).toBe(false);
    expect(vBad.errors.some((e) => e.includes("fact_index"))).toBe(true);
    expect(vBad.errors.some((e) => e.includes("2 to 4 sections"))).toBe(true);

    // M2: validateExplainerFacts scans section, beat texts, and punch/stage/cards texts for disallowed policy terms
    const policyScript = ExplainerScript.parse({
      topic: "Teknologi Moden",
      hook: "Apa yang berlaku hari ini?",
      scenes: [
        {
          id: "s1",
          section: "PARTI POLITIK",
          narration: "Teknologi moden berkembang pesat di seluruh dunia.",
          on_screen: "Teknologi",
          visual: { template: "punch", word: "MODEN", tone: "info" },
        },
      ],
      outro: "Ikuti untuk lagi.",
      sources: ["example.gov.my"],
    });
    const pRes = validateExplainerFacts(policyScript);
    expect(pRes.ok).toBe(false);
    expect(pRes.errors.some((e) => e.includes("politics"))).toBe(true);

    // M7: section-aware xfade uses shorter slide (0.12s) inside a section and full 0.3s at section breaks
    const xPlan = buildXfadeTransitions([5, 5, 5, 5], 0.3, { sectionBreaks: [false, true, false] });
    expect(xPlan.steps[0]!.duration).toBe(0.12);
    expect(xPlan.steps[1]!.duration).toBe(0.3);
    expect(xPlan.steps[2]!.transition).toBe("fade");

    // Low: story beat spacing >= 1.5s when scene duration allows
    const beatTimes = resolveBeatTimes(
      [
        { text: "satu", show: { kind: "label", text: "1" } },
        { text: "dua", show: { kind: "label", text: "2" } },
        { text: "tiga", show: { kind: "label", text: "3" } },
      ],
      [
        { w: "satu", s: 0.2, e: 0.4 },
        { w: "dua", s: 0.5, e: 0.7 },
        { w: "tiga", s: 0.8, e: 1.0 },
      ],
      10,
      1.5,
    );
    expect(beatTimes[1]! - beatTimes[0]!).toBeGreaterThanOrEqual(1.5);
    expect(beatTimes[2]! - beatTimes[1]!).toBeGreaterThanOrEqual(1.5);

    // M6 + M8 + Lows (section title >= 44px, header >= 32px, bubble tail, stamp X SVG, highlight stateless reset)
    const storyHtml = renderInfographicHtml(
      { template: "stage", layout: "line_3", slots: [{ id: "slot-1", part: "phone", label: "Telefon" }, { id: "slot-2", part: "server", label: "Pelayan" }] },
      {
        durationSeconds: 10,
        theme: "paper",
        section: "BAHAGIAN SATU",
        header: { projectName: "KEDAI", episode: "EP 2" },
        beats: [
          { time: 1.0, action: { kind: "bubble", target: "slot-1", text: "Helo" } },
          { time: 2.5, action: { kind: "stamp", text: "SALAH", crossed: true } },
          { time: 4.0, action: { kind: "highlight", target: "slot-2" } },
        ],
      },
    );
    expect(storyHtml).toContain("font-size:46px");
    expect(storyHtml).toContain("font-size:32px");
    expect(storyHtml).toContain("beat-bubble-tail");
    expect(storyHtml).toContain("beat-stamp-x");
    expect(storyHtml).toContain("dataset.origBorder");
    expect(storyHtml).toContain("visibleStackedSet");

    // H1: save_script_draft inherits format="story" and theme="paper" from ctx.jobInput when script omits them
    let savedScript: Record<string, unknown> | undefined;
    const fakeCtx = {
      projectContext: { projects: [{ id: "prj_1", slug: "demo", name: "Demo", brief: null }], recent_drafts: [], feature_log: [] },
      projectId: "prj_1",
      jobInput: { format: "story", theme: "paper" },
      saveDraft: async (d: { meta?: { script?: Record<string, unknown> } }) => {
        savedScript = d.meta?.script;
        return { ok: true };
      },
    } as unknown as Parameters<typeof saveScriptDraftTool.execute>[1];
    const draftRes = await saveScriptDraftTool.execute(
      {
        project: "demo",
        caption: "Kapsyen cerita.\nSumber: example.gov.my",
        self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "ok" },
        script: ExplainerScript.parse({
          topic: "Cerita H1",
          hook: "Tahu tak macam mana sistem ini berjalan setiap hari?",
          scenes: [
            { id: "s1", section: "BAHAGIAN PERTAMA", narration: "Bahagian pertama menerangkan asas teknologi moden untuk semua pengguna tempatan hari ini.", on_screen: "Asas", visual: { template: "punch", word: "ASAS", tone: "info" } },
            { id: "s2", section: "BAHAGIAN KEDUA", narration: "Bahagian kedua pula menunjukkan bagaimana langkah seterusnya membantu mempercepatkan urusan harian anda.", on_screen: "Langkah", visual: { template: "punch", word: "LAJU", tone: "right" } },
            { id: "s3", narration: "Bahagian ketiga merumuskan perkara utama yang perlu anda ingat sebelum membuat keputusan muktamad.", on_screen: "Rumusan", visual: { template: "punch", word: "SIAP", tone: "right" } },
          ],
          outro: "Ikuti saluran kami untuk episod seterusnya.",
          sources: ["example.gov.my"],
          fact_sheet: [{ claim: "Asas", value: "1", source_url: "https://example.gov.my/1", verified: true }],
        }),
      },
      fakeCtx,
    );
    expect(draftRes.ok).toBe(true);
    expect(savedScript?.format).toBe("story");
    expect(savedScript?.theme).toBe("paper");
  });
});
