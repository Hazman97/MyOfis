import { describe, expect, test } from "bun:test";
import {
  ExplainerScript,
  FactSheetItem,
  SpectrumVisual,
  CompareTableVisual,
  BarChartVisual,
  BigStatVisual,
  TimelineVisual,
  DiagramVisual,
  countWords,
  validateExplainerScript,
  extractVisualNumbers,
  extractTextNumbers,
  validateNumbersInFactSheet,
  validateExplainerFacts,
  ensureSourcesLine,
  factsOutsideVerifiedResearch,
  buildComposition,
} from "../src/index.ts";

describe("Task 029 Pure Logic: ExplainerScript, FactSheet, Layout & HTML Composition", () => {
  const sampleFactSheet: FactSheetItem[] = [
    {
      claim: "WiFi 8 (802.11bn) dan WiFi 7",
      value: "WiFi 7, WiFi 8, 802.11bn",
      source_url: "https://ieee802.org/11/Reports/tgbn_update.htm",
      verified: true,
    },
    {
      claim: "Kelajuan maksimum WiFi 7",
      value: "46 Gbps",
      source_url: "https://www.wi-fi.org/discover-wi-fi/wi-fi-certified-7",
      verified: true,
    },
    {
      claim: "Lebar saluran maksimum WiFi 7",
      value: "320 MHz",
      source_url: "https://www.wi-fi.org/discover-wi-fi/wi-fi-certified-7",
      verified: true,
    },
    {
      claim: "Jalur frekuensi",
      value: "2.4 GHz, 5 GHz, 6 GHz",
      source_url: "https://www.wi-fi.org",
      verified: true,
    },
    {
      claim: "Tahun pelancaran jangkaan WiFi 8",
      value: "2028",
      source_url: "https://ieee802.org",
      verified: true,
    },
  ];

  test("1. countWords accurately counts words in Malay and English", () => {
    expect(countWords("WiFi 8 dah sampai? Ni beza dia!")).toBe(7);
    expect(countWords("Ramai tak tahu, WiFi 7 baru keluar tapi jurutera dah rancang WiFi 8.")).toBe(13);
    expect(countWords("")).toBe(0);
  });

  test("2. validateExplainerScript enforces <= 40 words per scene and duration bounds", () => {
    const validScript: ExplainerScript = {
      topic: "WiFi 8 vs WiFi 7",
      language: "ms",
      hook: "WiFi 8 dah sampai? Ni beza sebenar yang ramai terlepas!",
      scenes: [
        {
          id: "intro_freq",
          narration: "WiFi 7 guna tiga jalur iaitu 2.4, 5 dan 6 GHz dengan lebar 320 MHz.",
          on_screen: "3 Jalur: 2.4 / 5 / 6 GHz",
          visual: {
            template: "spectrum",
            title: "Spektrum Frekuensi",
            unit: "GHz",
            bands: [
              {
                name: "Jalur 6 GHz",
                freq: "6 GHz",
                channels: [{ label: "CH 1", width: "320 MHz", highlight: true }],
                highlight: true,
              },
            ],
          },
        },
        {
          id: "speed_comp",
          narration: "Kelajuan maksimum mencecah 46 Gbps, tapi WiFi 8 fokus pada kestabilan.",
          on_screen: "46 Gbps Max Speed",
          visual: {
            template: "big_stat",
            number: "46 Gbps",
            label: "Kelajuan Maksimum",
          },
        },
      ],
      outro: "Korang rasa berbaloi ke tunggu WiFi 8? Komen kat bawah!",
      sources: ["IEEE 802.11bn Working Group", "Wi-Fi Alliance"],
      fact_sheet: sampleFactSheet,
      pasted: false,
    };

    const res = validateExplainerScript(validScript);
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);

    // Too many words in a scene narration
    const longNarration = "perkataan ".repeat(42);
    const invalidScript = {
      ...validScript,
      scenes: [{ ...validScript.scenes[0]!, narration: longNarration }],
    };
    const resLong = validateExplainerScript(invalidScript);
    expect(resLong.valid).toBe(false);
    expect(resLong.errors.some((e) => e.includes("exceeds 40 words"))).toBe(true);
  });

  test("3. extractVisualNumbers and validateNumbersInFactSheet detects unverified numbers", () => {
    const validScript: ExplainerScript = {
      topic: "WiFi 8 vs WiFi 7",
      language: "ms",
      hook: "WiFi 8 dah sampai?",
      scenes: [
        {
          id: "s1",
          narration: "WiFi 7 laju sehingga 46 Gbps.",
          on_screen: "46 Gbps",
          visual: {
            template: "big_stat",
            number: "46 Gbps",
            label: "Kelajuan",
          },
        },
      ],
      outro: "Jom sembang!",
      sources: ["https://wi-fi.org"],
      fact_sheet: sampleFactSheet,
      pasted: false,
    };

    const validCheck = validateNumbersInFactSheet(validScript);
    expect(validCheck.ok).toBe(true);
    expect(validCheck.unverifiedNumbers).toEqual([]);

    // Add unverified number in visual
    const unverifiedScript: ExplainerScript = {
      ...validScript,
      scenes: [
        {
          id: "s_invented",
          narration: "Kelajuan rahsia 999 Gbps.",
          on_screen: "999 Gbps",
          visual: {
            template: "big_stat",
            number: "999 Gbps",
            label: "Angka Rekaan",
          },
        },
      ],
    };

    const unverifiedCheck = validateNumbersInFactSheet(unverifiedScript);
    expect(unverifiedCheck.ok).toBe(false);
    expect(unverifiedCheck.unverifiedNumbers.length).toBeGreaterThan(0);
    expect(unverifiedCheck.unverifiedNumbers[0]).toContain("999");

    // Normalisation: "6 GHz", "6GHz", and "6.0" all match "6 GHz" in fact_sheet
    const normScript = ExplainerScript.parse({
      ...validScript,
      scenes: [
        {
          id: "s_norm",
          narration: "Jalur 6.0 dan 6GHz dibuka.",
          on_screen: "6 GHz",
          visual: { template: "big_stat", number: "6GHz", label: "Spektrum" },
        },
      ],
    });
    expect(validateNumbersInFactSheet(normScript)).toEqual({ ok: true, unverifiedNumbers: [], unverified: false });

    // Number in narration/on_screen not in fact_sheet fails even if present in sources URL
    const urlOnlyScript = ExplainerScript.parse({
      ...validScript,
      sources: ["https://example.com/report-777"],
      scenes: [
        {
          id: "s_narration_bad",
          narration: "Kadar naik 777 peratus.",
          on_screen: "777%",
          visual: { template: "big_stat", number: "46 Gbps", label: "Laju" },
        },
      ],
    });
    const urlCheck = validateNumbersInFactSheet(urlOnlyScript);
    expect(urlCheck.ok).toBe(false);
    expect(urlCheck.unverifiedNumbers.join(" ")).toContain("777");

    // Empty fact_sheet fails unless pasted: true
    expect(validateNumbersInFactSheet(ExplainerScript.parse({ ...validScript, fact_sheet: [] })).ok).toBe(false);
    expect(validateNumbersInFactSheet(ExplainerScript.parse({ ...validScript, fact_sheet: [], pasted: true }))).toEqual({
      ok: true,
      unverifiedNumbers: [],
      unverified: true,
    });
  });

  test("9. buildComposition generates valid offline HTML for all 6 infographic templates", () => {
    // 1. Spectrum
    const compSpectrum = buildComposition("spectrum", {
      template: "spectrum",
      title: "Jalur Spektrum WiFi",
      unit: "GHz",
      duration: 5,
      bands: [
        {
          name: "2.4 GHz",
          freq: "2.4 GHz",
          channels: [{ label: "CH 1-11", width: "20 MHz", highlight: false }],
        },
        {
          name: "6 GHz",
          freq: "6 GHz",
          highlight: true,
          channels: [{ label: "Ultra Wide", width: "320 MHz", highlight: true }],
        },
      ],
    });
    expect(compSpectrum.html).toContain('data-composition-id="main"');
    expect(compSpectrum.html).toContain("window.__timelines");
    expect(compSpectrum.html).toContain("Jalur Spektrum WiFi");
    expect(compSpectrum.html).toContain("320 MHz");

    // 2. Compare Table
    const compTable = buildComposition("compare_table", {
      template: "compare_table",
      title: "WiFi 6 vs 7 vs 8",
      duration: 6,
      headers: ["Ciri", "WiFi 7", "WiFi 8"],
      rows: [
        { feature: "Kelajuan", values: ["46 Gbps", "46 Gbps+"], winner_index: 1 },
        { feature: "Saluran", values: ["320 MHz", "320 MHz"] },
        { feature: "Fokus", values: ["Speed", "Reliability"], winner_index: 1 },
      ],
    });
    expect(compTable.html).toContain("compare-table");
    expect(compTable.html).toContain("WiFi 6 vs 7 vs 8");

    // 3. Bar Chart
    const compChart = buildComposition("bar_chart", {
      template: "bar_chart",
      title: "Perbandingan Kelajuan Puncak",
      unit: "Gbps",
      duration: 5,
      bars: [
        { label: "WiFi 5", value: 3.5 },
        { label: "WiFi 6", value: 9.6 },
        { label: "WiFi 7", value: 46, highlight: true },
      ],
    });
    expect(compChart.html).toContain("bar-track");
    expect(compChart.html).toContain("46 Gbps");

    // 4. Big Stat
    const compStat = buildComposition("big_stat", {
      template: "big_stat",
      number: "46 Gbps",
      label: "Kelajuan Puncak Teoritikal",
      subtitle: "Hampir 5 kali ganda lebih pantas berbanding WiFi 6",
      duration: 4,
    });
    expect(compStat.html).toContain("stat-number");
    expect(compStat.html).toContain("46 Gbps");

    // 5. Timeline
    const compTimeline = buildComposition("timeline", {
      template: "timeline",
      title: "Evolusi Standard WiFi",
      duration: 6,
      points: [
        { year: "2019", title: "WiFi 6 (802.11ax)", desc: "Pengenalan OFDMA" },
        { year: "2024", title: "WiFi 7 (802.11be)", desc: "Saluran 320 MHz" },
        { year: "2028 (dijangka)", title: "WiFi 8 (802.11bn)", desc: "Ultra High Reliability", highlight: true },
      ],
    });
    expect(compTimeline.html).toContain("timeline-container");
    expect(compTimeline.html).toContain("2028 (dijangka)");

    // 6. Diagram
    const compDiagram = buildComposition("diagram", {
      template: "diagram",
      title: "Aliran Isyarat WiFi",
      duration: 5,
      nodes: [
        { id: "p", label: "Telefon", icon: "phone" },
        { id: "r", label: "Router WiFi 7", icon: "router" },
        { id: "c", label: "Internet Awan", icon: "cloud" },
      ],
      arrows: [
        { from: "p", to: "r", label: "320 MHz" },
        { from: "r", to: "c", label: "Fiber 1 Gbps" },
      ],
    });
    expect(compDiagram.html).toContain("diagram-container");
    expect(compDiagram.html).toContain("Router WiFi 7");
    expect(compDiagram.html).toContain("<svg");
  });
});

describe("Task 074: validateExplainerFacts (pillars, trend 2-domain/7-day, money, health, blocked topics)", () => {
  const now = new Date("2026-12-04T12:00:00Z");

  const makeScript = (overrides: Partial<ExplainerScript>): ExplainerScript => ({
    topic: "Tip Jimat Bil Elektrik",
    pillar: "general",
    language: "ms",
    hook: "Ramai tak perasan cara mudah ni!",
    scenes: [
      {
        id: "s1",
        narration: "Tutup suis utama boleh jimat 10% bil bulanan.",
        on_screen: "Jimat 10%",
        visual: { template: "big_stat", number: "10%", label: "Penjimatan" },
      },
    ],
    outro: "Korang dah cuba cara ni? Komen di bawah!",
    sources: ["https://tnb.com.my/tips"],
    fact_sheet: [
      {
        claim: "Tutup standby power jimat 10%",
        value: "10%",
        source_url: "https://tnb.com.my/tips",
        title: "Panduan Jimat Tenaga TNB",
        published_at: "2026-12-02",
        verified: true,
      },
    ],
    pasted: false,
    ...overrides,
  });

  test("trend pillar requires >= 2 independent domains each dated within 7 days", () => {
    // 1 domain only -> rejected
    const oneDom = validateExplainerFacts(makeScript({ pillar: "trend" }), { now });
    expect(oneDom.ok).toBe(false);
    expect(oneDom.errors.some((e) => e.includes(">= 2 independent source domains"))).toBe(true);

    // 2 domains, one older than 7 days -> rejected
    const stale = validateExplainerFacts(
      makeScript({
        pillar: "trend",
        fact_sheet: [
          { claim: "Fakta 10%", value: "10%", source_url: "https://reuters.com/tech/a", published_at: "2026-12-03", verified: true },
          { claim: "Fakta lama", value: "10%", source_url: "https://theverge.com/tech/b", published_at: "2026-11-20", verified: true },
        ],
      }),
      { now },
    );
    expect(stale.ok).toBe(false);
    expect(stale.errors.some((e) => e.includes("older than 7 days"))).toBe(true);

    // 2 independent domains within 7 days -> passes!
    const goodTrend = validateExplainerFacts(
      makeScript({
        pillar: "trend",
        fact_sheet: [
          { claim: "Fakta 10%", value: "10%", source_url: "https://www.reuters.com/tech/a", published_at: "2026-12-03", verified: true },
          { claim: "Pengesahan", value: "10%", source_url: "https://theverge.com/tech/b", published_at: "2026-12-01", verified: true },
        ],
      }),
      { now },
    );
    expect(goodTrend.ok).toBe(true);
  });

  test("money pillar forbids guaranteed returns and named investment products, allows general tips", () => {
    const guaranteed = validateExplainerFacts(
      makeScript({
        pillar: "money",
        hook: "Simpan cara ni dijamin untung setiap bulan!",
      }),
      { now },
    );
    expect(guaranteed.ok).toBe(false);
    expect(guaranteed.errors.some((e) => e.includes("guaranteed"))).toBe(true);

    const namedProd = validateExplainerFacts(
      makeScript({
        pillar: "money",
        outro: "Jom mula beli Bitcoin atau guna StashAway hari ini!",
      }),
      { now },
    );
    expect(namedProd.ok).toBe(false);
    expect(namedProd.errors.some((e) => e.includes("named investment products"))).toBe(true);

    const generalTip = validateExplainerFacts(
      makeScript({
        pillar: "money",
        topic: "Peraturan Bajet 10% Simpanan",
        hook: "Asingkan 10% gaji sebaik sahaja masuk akaun.",
      }),
      { now },
    );
    expect(generalTip.ok).toBe(true);
  });

  test("health topics require 'rujuk doktor' and forbid medical advice", () => {
    const missingDisclaimer = validateExplainerFacts(
      makeScript({
        pillar: "general",
        topic: "Fakta Kesihatan: Minum Air Kosong",
        hook: "Dehidrasi ringan boleh kurangkan fokus 10%.",
      }),
      { now },
    );
    expect(missingDisclaimer.ok).toBe(false);
    expect(missingDisclaimer.errors.some((e) => e.includes("rujuk doktor"))).toBe(true);

    const medicalAdvice = validateExplainerFacts(
      makeScript({
        pillar: "general",
        topic: "Fakta Kesihatan: Diabetes",
        outro: "Boleh berhenti makan ubat jika ikut tip ini, atau rujuk doktor.",
      }),
      { now },
    );
    expect(medicalAdvice.ok).toBe(false);
    expect(medicalAdvice.errors.some((e) => e.includes("medical advice"))).toBe(true);

    const safeHealth = validateExplainerFacts(
      makeScript({
        pillar: "general",
        topic: "Fakta Kesihatan: Tidur Cukup",
        outro: "Untuk nasihat peribadi, sentiasa rujuk doktor.",
      }),
      { now },
    );
    expect(safeHealth.ok).toBe(true);
  });

  test("disallowed topics (politics, religion, race) and unverified numbers are rejected", () => {
    const pol = validateExplainerFacts(makeScript({ topic: "Analisis Parti Politik Pilihan Raya" }), { now });
    expect(pol.ok).toBe(false);
    expect(pol.errors.some((e) => e.includes("politics"))).toBe(true);

    const badNum = validateExplainerFacts(
      makeScript({
        scenes: [
          {
            id: "s_bad",
            narration: "Boleh jimat sehingga 88% sebulan.",
            on_screen: "88%",
            visual: { template: "big_stat", number: "88%", label: "Rekaan" },
          },
        ],
      }),
      { now },
    );
    expect(badNum.ok).toBe(false);
    expect(badNum.errors.some((e) => e.includes("Unverified numbers"))).toBe(true);
  });

  test("L3: caption (extraText) is checked for money, health, blocked topics, and trailing Sumber: line", () => {
    const base = makeScript({ pillar: "money", topic: "Tip Simpanan Harian" });

    // Missing Sumber: line -> rejected
    const noSources = validateExplainerFacts(base, { now, extraText: "Simpan 10% gaji setiap bulan!" });
    expect(noSources.ok).toBe(false);
    expect(noSources.errors.some((e) => e.includes("Sumber:"))).toBe(true);

    // Money guarantee in caption -> rejected
    const badMoneyCap = validateExplainerFacts(base, {
      now,
      extraText: "Cara ni dijamin untung setiap bulan!\nSumber: TNB",
    });
    expect(badMoneyCap.ok).toBe(false);
    expect(badMoneyCap.errors.some((e) => e.includes("guaranteed"))).toBe(true);

    // Blocked topic in caption -> rejected
    const badPolCap = validateExplainerFacts(makeScript({}), {
      now,
      extraText: "Ini berkaitan parti politik tempatan.\nSumber: TNB",
    });
    expect(badPolCap.ok).toBe(false);
    expect(badPolCap.errors.some((e) => e.includes("politics"))).toBe(true);

    // Health mention in caption without "rujuk doktor" -> rejected
    const badHealthCap = validateExplainerFacts(makeScript({}), {
      now,
      extraText: "Bagus untuk pesakit diabetes dan darah tinggi.\nSumber: TNB",
    });
    expect(badHealthCap.ok).toBe(false);
    expect(badHealthCap.errors.some((e) => e.includes("rujuk doktor"))).toBe(true);

    // Clean caption ending with Sumber: -> passes
    const goodCap = validateExplainerFacts(base, {
      now,
      extraText: "Tip jimat elektrik harian untuk keluarga.\n\nSumber: TNB",
    });
    expect(goodCap.ok).toBe(true);
  });
});


describe("Live failure 2026-12-06: numbers from the fact claim, and the Sumber line", () => {
  const base = (): ExplainerScript =>
    ExplainerScript.parse({
      topic: "Internet di Malaysia",
      pillar: "tech",
      language: "ms",
      hook: "Betul ke internet kita laju?",
      scenes: [
        {
          id: "s4",
          narration: "Bulan Speed Test Selangor 2026 sahaja, hampir 100,000 ujian direkodkan.",
          on_screen: "~100,000 ujian",
          visual: { template: "big_stat", number: "100,000", label: "Ujian kelajuan" },
        },
      ],
      outro: "Komen di bawah!",
      sources: ["https://www.mcmc.gov.my/x"],
      fact_sheet: [
        {
          claim: "Inisiatif Bulan Speed Test Selangor 2026 merekodkan hampir 100,000 ujian",
          value: "~100,000 ujian",
          source_url: "https://www.mcmc.gov.my/x",
        },
      ],
    });

  test("a year that is only in the claim is sourced", () => {
    expect(validateNumbersInFactSheet(base()).ok).toBe(true);
  });

  test("a number in neither value, claim nor title is still refused", () => {
    const s = base();
    s.scenes[0]!.narration = "Lebih 250,000 ujian pada 2026.";
    const r = validateNumbersInFactSheet(s);
    expect(r.ok).toBe(false);
    expect(r.unverifiedNumbers.join(" ")).toContain("250");
  });

  test("import mode: a fact that failed the source check cannot be cited (sandbox 01-internet)", () => {
    const research = [
      { claim: "U Mobile capai lebih 90% liputan 5G", value: ">90%", source_url: "https://a.my/5g", verified: true },
      { claim: "Kelajuan purata 214.69 Mbps, tangga ke-28", value: "214.69 Mbps", source_url: "https://b.my/speed", verified: false },
      { claim: "Putrajaya 224 Mbps", value: "224 Mbps", source_url: "https://a.my/5g", verified: false },
    ];
    expect(factsOutsideVerifiedResearch([{ claim: "Lebih 90% liputan 5G", value: "lebih 90%", source_url: "https://a.my/5g/" }], research)).toEqual([]);
    const bad = factsOutsideVerifiedResearch(
      [
        { claim: "Purata 214.69 Mbps", value: "214.69 Mbps", source_url: "https://b.my/speed" },
        { claim: "Putrajaya 224 Mbps", value: "224 Mbps", source_url: "https://a.my/5g" },
      ],
      research,
    );
    expect(bad).toHaveLength(2);
    expect(bad[0]).toContain("not one of the verified research links");
    expect(bad[1]).toContain("224 Mbps");
  });

  test("ensureSourcesLine appends, moves, and keeps the length cap", () => {
    const fs = base().fact_sheet;
    expect(ensureSourcesLine("Caption\n#tech", fs)).toBe("Caption\n#tech\n\nSumber: mcmc.gov.my");
    expect(ensureSourcesLine("Caption\nSumber: MCMC\n#tech #my", fs)).toBe("Caption\n#tech #my\n\nSumber: MCMC");
    const long = ensureSourcesLine("x ".repeat(1500), fs, 200);
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long.endsWith("Sumber: mcmc.gov.my")).toBe(true);
    expect(validateExplainerFacts(base(), { extraText: ensureSourcesLine("Caption tanpa sumber", fs) }).ok).toBe(true);
  });

  test("sandbox run 01-internet: section labels, thousands commas, number words, 5G and RM5B", () => {
    expect(extractTextNumbers("Fakta 2")).toEqual([]);
    expect(extractTextNumbers("Langkah 3: 3 GB")).toEqual(["3 GB"]);
    expect(extractTextNumbers("nombor 60 digit")).toEqual(["60"]); // sandbox 04-whatsapp: a real number, not an ordinal
    expect(extractTextNumbers("~100,000 ujian, 1,200 lokasi")).toEqual(["100,000", "1,200"]);
    expect(extractTextNumbers("U Mobile: 5G >90%")).toEqual(["90%"]);
    expect(extractTextNumbers("4K 120fps")).toEqual(["4K", "120fps"]);

    const s = ExplainerScript.parse({
      topic: "5G",
      pillar: "tech",
      language: "ms",
      hook: "5G kita dah luas?",
      scenes: [
        {
          id: "s2",
          section: "Fakta 2",
          narration: "U Mobile capai lebih 90% liputan 5G, 9 bulan awal. Kerajaan beri RM5 bilion.",
          on_screen: "5G >90%, 9 bulan awal",
          visual: { template: "big_stat", number: "RM5B", label: "JENDELA" },
        },
        {
          id: "s4",
          narration: "Hampir 100,000 ujian dari 1,200 lokasi.",
          on_screen: "~100,000 ujian",
          visual: { template: "bar_chart", title: "MCMC", bars: [{ label: "Ujian", value: 100000 }, { label: "Lokasi", value: 1200 }] },
        },
      ],
      outro: "Follow!",
      sources: ["https://example.my/a"],
      fact_sheet: [
        { claim: "Lebih 90% liputan 5G, sembilan bulan lebih awal", value: ">90%", source_url: "https://example.my/a" },
        { claim: "RM5 bilion untuk JENDELA", value: "RM5 bilion", source_url: "https://example.my/a" },
        { claim: "Hampir 100,000 ujian dari 1,200 lokasi baharu", value: "~100,000; 1,200", source_url: "https://example.my/a" },
      ],
    });
    expect(validateNumbersInFactSheet(s).unverifiedNumbers).toEqual([]);

    // Cards: "3 tip" over 3 cards and a "1/3" badge are structure, not claims; "5 tip" over 3 cards is not.
    expect(extractVisualNumbers({ template: "cards", title: "3 tip elak rugi", items: [{ label: "a" }, { label: "b" }, { label: "c" }], count_badge: "1/3" } as never)).toEqual([]);
    expect(extractVisualNumbers({ template: "cards", title: "5 tip", items: [{ label: "a" }, { label: "b" }, { label: "c" }] } as never)).toEqual(["5"]);

    // Sandbox run 03-datacentre: "8.5" vs sourced "RM8.50", and "73" rounded from "73.088" are the same facts.
    s.fact_sheet.push({ claim: "Kadar lama RM8.50; dimohon 73.088 juta liter", value: "RM8.50; 73.088", source_url: "https://example.my/a" } as never);
    s.scenes[1]!.narration = "Dulu RM8.50, kini 8.5 dan dulu minta 73 juta liter, kira-kira 73.1 juta.";
    expect(validateNumbersInFactSheet(s).unverifiedNumbers).toEqual([]);
    s.scenes[1]!.narration = "Dalam 7 tahun sahaja."; // derived span of years: still refused
    expect(validateNumbersInFactSheet(s).unverifiedNumbers.join(" ")).toContain("7");
    s.scenes[1]!.narration = "Hampir 100,000 ujian dari 1,200 lokasi.";

    // An invented target is still caught.
    s.scenes[0]!.on_screen = "Sasaran 100%";
    expect(validateNumbersInFactSheet(s).unverifiedNumbers.join(" ")).toContain("100%");
  });
});
