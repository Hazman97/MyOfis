import { describe, expect, test } from "bun:test";
import {
  checkFactInPageText,
  checkFactInPageTexts,
  explainerFromResearch,
  explainerRevisionFromResearch,
  pageTextsForMatching,
  parseResearchPaste,
  researchPrompt,
} from "../src/researchPrompt.ts";
import { explainerBrief } from "../src/explainer.ts";

const good = {
  topic: "Kenapa Selangor selalu banjir?",
  researched_at: "2026-12-05",
  fact_sheet: [
    {
      claim: "Hujan lebat di Shah Alam",
      value: "120 mm dalam 3 jam",
      source_url: "https://www.example.gov.my/berita/1",
      title: "Kenyataan media",
      published_at: "2026-11-30",
      quote: "Hujan sebanyak 120 mm direkodkan dalam tempoh 3 jam.",
      source_type: "rasmi",
    },
  ],
  causes: [{ cause: "Hujan lebat luar biasa", fact_refs: [0] }],
  extra_field_from_ai: "ignored",
};

describe("research prompt (2026-12-05)", () => {
  test("fills topic and length and keeps the fact rules", () => {
    const p = researchPrompt({ topic: "  Kenapa Selangor selalu banjir?  ", seconds: 75 });
    expect(p).toContain("TOPIK: Kenapa Selangor selalu banjir?");
    expect(p).toContain("TEMPOH VIDEO: 75 saat");
    expect(p).toContain("PETIKAN TEPAT");
    expect(p).toContain("Jangan reka");
    expect(p).toContain('"source_url"');
    expect(researchPrompt({ topic: "" })).toContain("TOPIK: [tulis topik]");
    expect(researchPrompt({ topic: "x" })).toContain("TEMPOH VIDEO: 60 saat");
  });

  test("technology comparisons ask for specs, named benchmarks, MY prices, the mechanism and when the claim is false", () => {
    const p = researchPrompt({ topic: "Kenapa Mac mini M4 kecil tapi boleh kalahkan PC gaming Intel i5-10400?", kind: "teknologi" });
    expect(p).toContain("JENIS: teknologi");
    expect(p).toContain("JADUAL SPESIFIKASI");
    expect(p).toContain("NAMA ujian + versi");
    expect(p).toContain("Harga Malaysia");
    expect(p).toContain("KENAPA (MEKANISME)");
    expect(p).toContain("BILA DAKWAAN TAK BENAR");
    expect(p).toContain('"verdict"');
    expect(p).not.toContain("nadma.gov.my");
    // news topics keep the news sources and do not ask for benchmarks
    const isu = researchPrompt({ topic: "banjir" });
    expect(isu).toContain("nadma.gov.my");
    expect(isu).not.toContain("benchmarks");
    const tech = parseResearchPaste(
      JSON.stringify({
        ...good,
        topic: "Mac mini M4 vs i5-10400",
        specs: [{ product: "Mac mini M4", spec: "CPU", value: "10 teras", source_url: "https://www.apple.com/my/mac-mini/specs/" }],
        benchmarks: [{ test: "Geekbench 6 single-core", product: "Mac mini M4", score: "…", source_url: "https://browser.geekbench.com/" }],
        verdict: "separa benar — CPU menang, permainan bergantung pada GPU",
      }),
    );
    expect(tech.ok).toBe(true);
  });

  test("reads a pasted answer with a json block and text around it", () => {
    const r = parseResearchPaste(`Berikut hasil:\n\`\`\`json\n${JSON.stringify(good, null, 2)}\n\`\`\`\nRingkasan: ...`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.fact_sheet[0]!.quote).toContain("120 mm");
    expect(r.data.fact_sheet[0]!.verified).toBe(false); // only the hub's source check sets it
    expect(r.data.timeline).toEqual([]);
  });

  test("reads a bare JSON object too", () => {
    expect(parseResearchPaste(`jawapan: ${JSON.stringify(good)} siap`).ok).toBe(true);
  });

  test("plain Malay errors for missing JSON, broken JSON and missing facts", () => {
    expect(parseResearchPaste("tiada apa-apa")).toEqual({ ok: false, error: "Tak jumpa blok JSON dalam teks yang ditampal." });
    expect(parseResearchPaste("```json\n{ broken\n```").ok).toBe(false);
    const noFacts = parseResearchPaste(JSON.stringify({ ...good, fact_sheet: [] }));
    expect(noFacts.ok).toBe(false);
    if (!noFacts.ok) expect(noFacts.error).toContain("Tiada fakta");
    const badUrl = parseResearchPaste(JSON.stringify({ ...good, fact_sheet: [{ ...good.fact_sheet[0], source_url: "bukan url" }] }));
    expect(badUrl.ok).toBe(false);
  });
});

describe("research paste: honest 'tiada data' answers (2026-12-05)", () => {
  const noWeb = {
    topic: "Kenapa Selangor selalu banjir?",
    fact_sheet: [{ claim: "Hujan ekstrem", value: "tiada data", source_url: "tiada data", title: "tiada data", published_at: "tiada data", quote: "tiada data", source_type: "rasmi" }],
    gaps: ["Akses carian web langsung tidak dibenarkan dalam tetapan sesi ini, maka URL tepat artikel tidak dapat diambil."],
  };

  test("an AI without web access gets a clear message, not a format error", () => {
    const r = parseResearchPaste(JSON.stringify(noWeb));
    expect(r).toEqual({ ok: false, error: expect.stringContaining("tiada akses carian web") });
  });

  test("'tiada data' facts are dropped and listed as a gap; real facts stay", () => {
    const mixed = {
      ...noWeb,
      fact_sheet: [
        ...noWeb.fact_sheet,
        { claim: "Hujan lebat", value: "120 mm", source_url: "https://www.example.gov.my/a", quote: "120 mm direkodkan" },
      ],
    };
    const r = parseResearchPaste(JSON.stringify(mixed));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.fact_sheet).toHaveLength(1);
    expect(r.data.gaps.at(-1)).toContain("1 fakta dibuang");
  });
});

describe("explainerFromResearch, checkFactInPageText & explainerBrief (Task 081)", () => {
  test("checkFactInPageText verifies quote (case/ws-insensitive) and digits of value", () => {
    const page = "Laporan rasmi: hujan sebanyak  120 mm  direkodkan dalam tempoh 3 jam di Shah Alam.";
    expect(
      checkFactInPageText(page, {
        quote: "Hujan sebanyak 120 mm direkodkan dalam tempoh 3 jam",
        value: "120 mm dalam 3 jam",
      }),
    ).toEqual({ ok: true });
    expect(
      checkFactInPageText(page, { quote: "ayat tiada dalam halaman", value: "120 mm" }),
    ).toEqual({ ok: false, reason: "quote not found" });
    expect(
      checkFactInPageText(page, { quote: "hujan sebanyak 120 mm", value: "999 mm" }),
    ).toEqual({ ok: false, reason: "number not found" });
  });

  test("explainerFromResearch includes ONLY verified facts and forbids web_search/web_fetch", () => {
    const parsed = parseResearchPaste(
      JSON.stringify({
        topic: "Kenapa Selangor banjir?",
        fact_sheet: [
          { claim: "Fakta sah", value: "120 mm", source_url: "https://met.gov.my/a", quote: "120 mm" },
          { claim: "Fakta gagal", value: "999 mm", source_url: "https://example.com/b", quote: "999 mm" },
        ],
        hook_ideas: ["Kenapa hujan 3 jam terus banjir?"],
        tips_for_public: ["Semak publicinfobanjir sebelum memandu"],
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    parsed.data.fact_sheet[0]!.verified = true;
    parsed.data.fact_sheet[1]!.verified = false;

    const brief = explainerFromResearch(parsed.data, { length_s: 60 });
    expect(brief).toContain("Fakta sah");
    expect(brief).toContain("https://met.gov.my/a");
    expect(brief).not.toContain("Fakta gagal");
    expect(brief).not.toContain("999 mm");
    expect(brief).toContain("JANGAN panggil web_search atau web_fetch");
    expect(brief).toContain("save_script_draft");
  });

  test("explainerBrief includes all required fact rules, fallback MY domains, and trending mode", () => {
    const topicBrief = explainerBrief({ topic: "Kenapa Selangor selalu banjir?", length_s: 60 });
    expect(topicBrief).toContain("TOPIK: Kenapa Selangor selalu banjir?");
    expect(topicBrief).toContain("3 sumber daripada 2 jenis berbeza");
    expect(topicBrief).toContain("menurut");
    expect(topicBrief).toContain("Jangan reka");
    expect(topicBrief).toContain("3 saat pertama");
    expect(topicBrief).toContain("4–5 babak");
    expect(topicBrief).toContain("Sumber:");
    expect(topicBrief).toContain("save_script_draft");
    expect(topicBrief).toContain("met.gov.my");
    expect(topicBrief).toContain("publicinfobanjir.water.gov.my");
    expect(topicBrief).toContain("nadma.gov.my");
    expect(topicBrief).toContain("astroawani.com");

    const trendingBrief = explainerBrief({ trending: true, length_s: 90 });
    expect(trendingBrief).toContain("MOD TRENDING");
    expect(trendingBrief).toContain("7 hari lepas");
    expect(trendingBrief).toContain("2 sumber berita berbeza");
    expect(trendingBrief).toContain("90 saat");
  });

  test("R2: pageTextsForMatching extracts og:description and JSON-escaped script body (Berita Harian style)", () => {
    const bhHtml = `<!doctype html><html><head>
      <meta property="og:description" content="Pelaburan pusat data bernilai RM20 bilion diumumkan di Johor." />
      <script>window.__NUXT__={"body":"&lt;p&gt;Kerajaan meluluskan pelaburan RM20 bilion bersama Nvidia &amp; YTL.&lt;\\/p&gt;"};</script>
    </head><body><div id="app">Loading...</div></body></html>`;

    const texts = pageTextsForMatching(bhHtml, "Loading...");
    expect(texts.length).toBeGreaterThanOrEqual(3);
    expect(
      checkFactInPageTexts(texts, {
        quote: "pelaburan pusat data bernilai RM20 bilion diumumkan di Johor",
        value: "RM20 bilion",
      }),
    ).toEqual({ ok: true });
    expect(
      checkFactInPageTexts(texts, {
        quote: "Kerajaan meluluskan pelaburan RM20 bilion bersama Nvidia & YTL",
        value: "RM20 bilion",
      }),
    ).toEqual({ ok: true });
    expect(
      checkFactInPageTexts(texts, {
        quote: "ayat ini langsung tidak wujud di mana-mana",
        value: "RM20 bilion",
      }),
    ).toEqual({ ok: false, reason: "quote not found" });
  });

  test("R3: explainerRevisionFromResearch keeps only verified facts, previous script, feedback, and no-search rule", () => {
    const parsed = parseResearchPaste(
      JSON.stringify({
        topic: "Nvidia di Malaysia",
        fact_sheet: [
          { claim: "Pelaburan", value: "RM20 bilion", source_url: "https://miti.gov.my/pr.pdf", quote: "RM20 bilion" },
          { claim: "Fakta tak sah", value: "999%", source_url: "https://example.com/bad", quote: "999%" },
        ],
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    parsed.data.fact_sheet[0]!.verified = true;
    parsed.data.fact_sheet[1]!.verified = false;

    const rev = explainerRevisionFromResearch(parsed.data, {
      previousScript: { topic: "Nvidia di Malaysia", hook: "Hook lama" },
      feedback: "Ringkaskan babak 2 dan tukar hook",
      length_s: 60,
    });
    expect(rev).toContain("RM20 bilion");
    expect(rev).toContain("https://miti.gov.my/pr.pdf");
    expect(rev).not.toContain("Fakta tak sah");
    expect(rev).not.toContain("999%");
    expect(rev).toContain("Hook lama");
    expect(rev).toContain("Ringkaskan babak 2 dan tukar hook");
    expect(rev).toContain("JANGAN panggil web_search atau web_fetch");
    expect(rev).toContain("save_script_draft");
  });

  test("081-review-2 M1: checkFactInPageText handles ellipsis (... and …) in order and rejects out-of-order or missing parts", () => {
    const page =
      "Kerajaan Malaysia mengumumkan pelaburan pusat data baharu bernilai RM20 bilion di negeri Johor yang dijangka mewujudkan 3,500 peluang pekerjaan menjelang 2028.";

    // ASCII "..." with parts >= 12 chars in order -> ok
    expect(
      checkFactInPageText(page, {
        quote: "pelaburan pusat data baharu ... mewujudkan 3,500 peluang pekerjaan",
        value: "RM20 bilion",
      }),
    ).toEqual({ ok: true });

    // Unicode "…" in order -> ok
    expect(
      checkFactInPageText(page, {
        quote: "Kerajaan Malaysia mengumumkan…dijangka mewujudkan 3,500 peluang pekerjaan",
        value: "3,500",
      }),
    ).toEqual({ ok: true });

    // Out of order -> fails
    expect(
      checkFactInPageText(page, {
        quote: "mewujudkan 3,500 peluang pekerjaan ... pelaburan pusat data baharu",
        value: "3,500",
      }),
    ).toEqual({ ok: false, reason: "quote not found" });

    // Missing second part -> fails
    expect(
      checkFactInPageText(page, {
        quote: "pelaburan pusat data baharu ... fakta rekaan yang tiada langsung",
        value: "RM20 bilion",
      }),
    ).toEqual({ ok: false, reason: "quote not found" });
  });

  test("081-review-2 M2: explainerRevisionFromResearch includes format and theme when provided", () => {
    const parsed = parseResearchPaste(
      JSON.stringify({
        topic: "Nvidia di Malaysia",
        fact_sheet: [
          { claim: "Pelaburan", value: "RM20 bilion", source_url: "https://miti.gov.my/pr.pdf", quote: "RM20 bilion" },
        ],
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    parsed.data.fact_sheet[0]!.verified = true;

    const rev = explainerRevisionFromResearch(parsed.data, {
      previousScript: { topic: "Nvidia di Malaysia" },
      feedback: "Tambah babak kesimpulan",
      format: "story",
      theme: "paper",
    });
    expect(rev).toContain("FORMAT: story");
    expect(rev).toContain("TEMA VISUAL: paper");
    expect(rev).toContain('format: "story"');
  });
});

describe("research paste: links without https:// and a clearer reason (2026-12-06)", () => {
  test("a link written as a bare domain still counts", () => {
    const r = parseResearchPaste(JSON.stringify({
      topic: "Enjin 3 silinder turbo",
      fact_sheet: [{ claim: "Proton X50 guna enjin 1.5 TGDi 3 silinder", value: "1.5 liter", source_url: "www.proton.com/ms/models/x50", quote: "enjin 1.5 TGDi" }],
    }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.fact_sheet[0]!.source_url).toBe("https://www.proton.com/ms/models/x50");
  });

  test("the error says how many facts had no link or no value", () => {
    const r = parseResearchPaste(JSON.stringify({
      topic: "Enjin 3 silinder turbo",
      fact_sheet: [
        { claim: "Kos selenggara", value: "tiada", source_url: "https://paultan.org/a", quote: "x" },
        { claim: "Peratus model baharu", value: "40%", source_url: "Laporan MAA", quote: "x" },
      ],
      gaps: ["Tiada akses carian web dalam sesi ini."],
    }));
    expect(r).toEqual({ ok: false, error: expect.stringContaining("2 fakta: 1 tiada link sumber http, 1 tiada nilai/dakwaan") });
  });
});
