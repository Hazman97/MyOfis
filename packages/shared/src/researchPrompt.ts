import { z } from "zod";
import { FactSheetItem } from "./explainer.ts";

/**
 * Research done outside MyOfis (owner decision 2026-12-05): the owner pastes this prompt into a generative AI with web
 * search (Gemini Deep Research, ChatGPT search, Perplexity), then pastes its JSON answer back into the Video
 * Infografik page. The agent writes the script only from facts whose quote was found on the cited page.
 * Why: on canopy-ai (32k) the agent's own web research hit CAPTCHAs, context overflow and refetch loops.
 */

export const RESEARCH_LENGTHS = [45, 60, 75, 90] as const;

/**
 * - `isu`: news and public issues (floods, prices, policy): official agencies + news.
 * - `teknologi`: products, specs and comparisons ("why can a Mac mini M4 beat an i5-10400 gaming PC?"): official
 *   spec pages, named benchmarks, Malaysian prices, the mechanism behind the result, and when the claim is NOT true.
 * - `umum`: science, health, history, money: official bodies, peer-reviewed or institutional sources.
 */
export const RESEARCH_KINDS = ["isu", "teknologi", "umum"] as const;
export type ResearchKind = (typeof RESEARCH_KINDS)[number];

export interface ResearchPromptOptions {
  topic: string;
  seconds?: number;
  kind?: ResearchKind;
}

const SOURCES: Record<ResearchKind, string> = {
  isu: `   - Rasmi: laman kerajaan/agensi (contoh met.gov.my, water.gov.my, nadma.gov.my, dosm.gov.my, kementerian), laporan rasmi.
   - Berita dipercayai: Bernama, The Star, Malay Mail, Berita Harian, Astro Awani, Malaysiakini.`,
  teknologi: `   - Rasmi: halaman spesifikasi pengeluar (contoh apple.com, intel.com/ark, amd.com, nvidia.com, samsung.com),
     siaran akhbar pengeluar, dokumen teknikal.
   - Ujian bebas: pangkalan data benchmark (contoh Geekbench Browser, PassMark, 3DMark, Blender Open Data) dan
     ulasan yang menguji sendiri (contoh Notebookcheck, Tom's Hardware, Ars Technica, The Verge, Digital Foundry).
   - Harga Malaysia: kedai rasmi pengeluar (contoh apple.com/my) atau peruncit besar Malaysia, dengan tarikh harga.`,
  umum: `   - Rasmi/institusi: kerajaan, WHO, Bank Negara, universiti, jurnal (abstrak atau ringkasan rasmi).
   - Media dipercayai yang memetik sumber asal (Bernama, BBC, Reuters, The Star, Berita Harian).`,
};

const KIND_TASKS: Record<ResearchKind, string> = {
  isu: "",
  teknologi: `
5. KHAS UNTUK TEKNOLOGI / PERBANDINGAN:
   a. JADUAL SPESIFIKASI setiap produk dari sumber rasmi: cip/CPU (teras, kelajuan), GPU, RAM, storan, proses
      (nm), kuasa (W), saiz, harga Malaysia + tarikh harga. Satu baris = satu spesifikasi dengan sumber.
   b. BENCHMARK: untuk setiap angka, nyatakan NAMA ujian + versi (contoh "Geekbench 6 single-core",
      "Cinebench 2024 multi-core"), skor setiap produk, dan URL. Jangan campur skor dari versi ujian berbeza.
   c. KENAPA (MEKANISME): terangkan sebab teknikal dengan bahasa mudah — contoh seni bina cip, proses nm,
      memori bersatu, kecekapan kuasa, prestasi teras tunggal — setiap sebab mesti ada sumber.
   d. BILA DAKWAAN TAK BENAR: uji dakwaan dalam topik secara adil. Senaraikan kerja di mana produk "kalah"
      (contoh permainan yang perlukan GPU berasingan, sokongan game/perisian, naik taraf, harga keseluruhan),
      dan syarat perbandingan (konfigurasi mana, RAM berapa, GPU apa dalam PC itu).
   e. Kalau dakwaan topik ternyata separa benar atau salah, KATAKAN dengan jelas dalam "verdict".`,
  umum: `
5. Terangkan konsep asas dengan bahasa mudah (setiap penjelasan dengan sumber), dan nyatakan salah faham biasa
   tentang topik ini jika ada.`,
};

const KIND_JSON: Record<ResearchKind, string> = {
  isu: "",
  teknologi: `
  "specs": [ { "product": "...", "spec": "CPU", "value": "...", "source_url": "https://..." } ],
  "benchmarks": [ { "test": "Geekbench 6 single-core", "product": "...", "score": "...", "source_url": "https://..." } ],
  "mechanisms": [ { "why": "...", "source_url": "https://..." } ],
  "caveats": [ "bila/di mana dakwaan tak benar, dengan sumber" ],
  "verdict": "benar | separa benar | salah — satu ayat kenapa",`,
  umum: `
  "mechanisms": [ { "why": "...", "source_url": "https://..." } ],
  "caveats": [ "salah faham biasa / had maklumat" ],`,
};

/** The research prompt, ready to copy. Pure. */
export function researchPrompt({ topic, seconds = 60, kind = "isu" }: ResearchPromptOptions): string {
  const t = topic.trim() || "[tulis topik]";
  return `Kamu penyelidik fakta untuk video infografik TikTok (Bahasa Melayu, penonton Malaysia).

TOPIK: ${t}
JENIS: ${kind}
TEMPOH VIDEO: ${seconds} saat

TUGAS
1. Cari maklumat terkini (utamakan 12 bulan lepas; untuk berita, 7 hari lepas) dari sekurang-kurangnya 4 sumber,
   campuran 2 jenis:
${SOURCES[kind]}
2. Untuk SETIAP fakta, beri: dakwaan, nilai/angka, URL tepat artikel (bukan homepage), tajuk, tarikh terbit,
   dan PETIKAN TEPAT ayat dari artikel yang mengandungi angka itu (salin perkataan demi perkataan).
3. Jangan reka. Kalau tak jumpa angka, tulis "tiada data" — jangan anggar. Kalau sumber bercanggah, senaraikan
   kedua-dua dan nyatakan yang mana rasmi.
4. Bezakan FAKTA (ada sumber) dengan PENDAPAT/ANALISIS (pakar kata, dsb.).${KIND_TASKS[kind]}

FORMAT JAWAPAN (wajib, satu blok JSON sahaja, kemudian ringkasan 5 baris):
\`\`\`json
{
  "topic": "...",
  "researched_at": "YYYY-MM-DD",
  "fact_sheet": [
    {
      "claim": "...",
      "value": "...",
      "source_url": "https://...",
      "title": "...",
      "published_at": "YYYY-MM-DD",
      "quote": "ayat tepat dari artikel ...",
      "source_type": "rasmi | berita"
    }
  ],
  "causes": [ { "cause": "...", "fact_refs": [0, 2] } ],
  "timeline": [ { "date": "YYYY-MM-DD", "event": "...", "fact_refs": [1] } ],${KIND_JSON[kind]}
  "conflicts": [ { "about": "...", "versions": ["sumber A: ...", "sumber B: ..."] } ],
  "opinions": [ { "who": "...", "says": "...", "source_url": "..." } ],
  "hook_ideas": ["soalan/fakta mengejutkan yang BETUL dari fact_sheet", "..."],
  "tips_for_public": ["... (dengan fact_refs jika ada)"],
  "gaps": ["maklumat penting yang tak dijumpai"]
}
\`\`\``;
}

const ResearchFact = FactSheetItem.extend({
  quote: z.string().max(1000).default(""),
  source_type: z.string().max(20).optional(),
  verified: z.boolean().default(false),
});

/** What the owner pastes back. Lenient on extras, strict on facts. */
export const ResearchImport = z.object({
  topic: z.string().min(1).max(200),
  researched_at: z.string().max(40).optional(),
  fact_sheet: z.array(ResearchFact).min(1).max(40),
  causes: z.array(z.object({ cause: z.string().max(300), fact_refs: z.array(z.number().int()).default([]) })).max(20).default([]),
  timeline: z.array(z.object({ date: z.string().max(40), event: z.string().max(300), fact_refs: z.array(z.number().int()).default([]) })).max(30).default([]),
  conflicts: z.array(z.object({ about: z.string().max(300), versions: z.array(z.string().max(400)).max(6) })).max(10).default([]),
  opinions: z.array(z.object({ who: z.string().max(150), says: z.string().max(500), source_url: z.string().max(500).optional() })).max(10).default([]),
  specs: z.array(z.object({ product: z.string().max(150), spec: z.string().max(100), value: z.string().max(200), source_url: z.string().max(500).optional() })).max(60).default([]),
  benchmarks: z.array(z.object({ test: z.string().max(150), product: z.string().max(150), score: z.string().max(100), source_url: z.string().max(500).optional() })).max(40).default([]),
  mechanisms: z.array(z.object({ why: z.string().max(500), source_url: z.string().max(500).optional() })).max(15).default([]),
  caveats: z.array(z.string().max(400)).max(15).default([]),
  verdict: z.string().max(400).optional(),
  hook_ideas: z.array(z.string().max(300)).max(10).default([]),
  tips_for_public: z.array(z.string().max(300)).max(10).default([]),
  gaps: z.array(z.string().max(300)).max(10).default([]),
});
export type ResearchImport = z.infer<typeof ResearchImport>;

/**
 * Reads the AI's answer as pasted: a ```json block, or the first {...} object in the text.
 * Returns the parsed import or a plain Malay error. Pure.
 */
export function parseResearchPaste(text: string): { ok: true; data: ResearchImport } | { ok: false; error: string } {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1];
  let raw = fenced?.trim();
  if (!raw) {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) return { ok: false, error: "Tak jumpa blok JSON dalam teks yang ditampal." };
    raw = text.slice(start, end + 1);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: "JSON tak sah: pastikan salin seluruh blok JSON dari jawapan AI." };
  }
  // facts the AI could not find ("tiada data", no real link) are dropped and listed as gaps, not a format error
  // (found 2026-12-05: an AI without web access answered honestly with "tiada data" everywhere)
  if (json && typeof json === "object" && Array.isArray((json as { fact_sheet?: unknown }).fact_sheet)) {
    const obj = json as { fact_sheet: Record<string, unknown>[]; gaps?: unknown };
    // a link written without https:// ("www.jpj.gov.my/...", "paultan.org/...") is still a link
    for (const f of obj.fact_sheet) {
      if (f && typeof f.source_url === "string" && /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(f.source_url.trim())) {
        f.source_url = `https://${f.source_url.trim()}`;
      }
    }
    const isUrl = (v: unknown) => typeof v === "string" && /^https?:\/\/\S+\.\S+/i.test(v.trim());
    const missing = (v: unknown) => typeof v !== "string" || !v.trim() || /^(tiada data|tiada|n\/?a|-|—|tidak diketahui|unknown)$/i.test(v.trim());
    const kept = obj.fact_sheet.filter((f) => f && isUrl(f.source_url) && !missing(f.value) && !missing(f.claim));
    const dropped = obj.fact_sheet.length - kept.length;
    if (!kept.length) {
      const gapText = Array.isArray(obj.gaps) ? obj.gaps.join(" ") : "";
      const noLink = obj.fact_sheet.filter((f) => f && !isUrl(f.source_url)).length;
      const noValue = obj.fact_sheet.filter((f) => f && isUrl(f.source_url) && (missing(f.value) || missing(f.claim))).length;
      const why = obj.fact_sheet.length
        ? ` (${obj.fact_sheet.length} fakta: ${noLink} tiada link sumber http, ${noValue} tiada nilai/dakwaan)`
        : " (fact_sheet kosong)";
      return {
        ok: false,
        error: /carian web|web search|akses.*web|internet|browse/i.test(gapText)
          ? `AI itu tiada akses carian web, jadi tiada fakta bersumber${why}. Hidupkan carian web / Deep Research dalam AI itu dan cuba lagi.`
          : `Tiada fakta dengan link sumber sebenar${why}. Pastikan AI itu boleh cari web, kemudian cuba lagi.`,
      };
    }
    if (dropped) {
      const prevGaps = Array.isArray(obj.gaps) ? obj.gaps : [];
      json = { ...obj, fact_sheet: kept, gaps: [...prevGaps, `${dropped} fakta dibuang: tiada data atau tiada link sumber`].slice(0, 10) };
    }
  }
  const parsed = ResearchImport.safeParse(json);
  if (!parsed.success) {
    const first = parsed.error.issues[0]!;
    return { ok: false, error: `Format tak lengkap: ${first.path.join(".") || "jawapan"}: ${first.message}` };
  }
  return { ok: true, data: parsed.data };
}

function normWs(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Check that a fetched page's plain text contains both the fact's `quote` (case/whitespace-insensitive)
 * AND every numeric digit sequence from `value`. Pure.
 * If the quote contains an ellipsis (`...` or `…`), each segment of length >= 12 characters
 * must appear in order in the same page text.
 */
export function checkFactInPageText(
  pageText: string,
  fact: { quote: string; value: string },
): { ok: true } | { ok: false; reason: "quote not found" | "number not found" } {
  const normPage = normWs(pageText);
  const normQuote = normWs(fact.quote);
  if (!normQuote) {
    return { ok: false, reason: "quote not found" };
  }
  const rawParts = normQuote.split(/\s*(?:\.{3,}|…)\s*/).filter(Boolean);
  if (!rawParts.length) {
    return { ok: false, reason: "quote not found" };
  }
  const significantParts = rawParts.length > 1 ? rawParts.filter((p) => p.length >= 12) : rawParts;
  const partsToMatch = significantParts.length > 0 ? significantParts : rawParts;
  let searchFrom = 0;
  for (const part of partsToMatch) {
    const idx = normPage.indexOf(part, searchFrom);
    if (idx === -1) {
      return { ok: false, reason: "quote not found" };
    }
    searchFrom = idx + part.length;
  }
  const nums = fact.value.match(/\d[\d,.]*/g) ?? [];
  const compactPage = normPage.replace(/,/g, "");
  for (const num of nums) {
    const cleanNum = num.replace(/,/g, "").replace(/\.+$/, "");
    if (!cleanNum) continue;
    if (!normPage.includes(num.toLowerCase()) && !compactPage.includes(cleanNum)) {
      return { ok: false, reason: "number not found" };
    }
  }
  return { ok: true };
}

const MATCH_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  mdash: "—",
  ndash: "–",
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  "#39": "'",
};

function decodeHtmlEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return MATCH_ENTITIES[e.toLowerCase()] ?? m;
  });
}

function decodeJsonEscapes(s: string): string {
  return s
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\\//g, "/")
    .replace(/\\"/g, '"')
    .replace(/\\n/g, " ")
    .replace(/\\r/g, " ")
    .replace(/\\t/g, " ");
}

/**
 * R2 (081-review): Extract candidate texts from an HTML page in order:
 * (a) visible text (when provided, e.g. from `htmlToText`),
 * (b) `<meta name="description" | property="og:description" | name="twitter:description">` contents,
 * (c) raw HTML after decoding JSON string escapes (`\/`, `\"`, `\uXXXX`), decoding HTML entities, and stripping tags.
 * Handles JS-hydrated Malaysian news sites (e.g. Berita Harian) where article body lives inside `<script>` JSON. Pure.
 */
export function pageTextsForMatching(html: string, visibleText?: string): string[] {
  const out: string[] = [];
  if (visibleText && visibleText.trim()) out.push(visibleText);

  const metaDescs: string[] = [];
  const metaTagRe = /<meta\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaTagRe.exec(html)) !== null) {
    const tag = m[0];
    const nameMatch = tag.match(/\b(?:name|property)\s*=\s*["']([^"']+)["']/i);
    if (!nameMatch) continue;
    const key = nameMatch[1]!.toLowerCase();
    if (key !== "description" && key !== "og:description" && key !== "twitter:description") continue;
    const contentMatch = tag.match(/\bcontent\s*=\s*("([^"]*)"|'([^']*)')/i);
    const val = contentMatch?.[2] ?? contentMatch?.[3] ?? "";
    if (val.trim()) metaDescs.push(decodeHtmlEntities(val));
  }
  if (metaDescs.length) out.push(metaDescs.join("\n"));

  // Decode JSON escapes first, then HTML entities (twice to handle double-escaped `&lt;p&gt;` in JSON), then strip tags.
  const decodedRaw = decodeHtmlEntities(decodeHtmlEntities(decodeJsonEscapes(html)))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (decodedRaw) out.push(decodedRaw);

  return out;
}

/** Check a fact against multiple candidate texts; verified if ANY single text matches both quote AND digits of value. Pure. */
export function checkFactInPageTexts(
  texts: readonly string[],
  fact: { quote: string; value: string },
): { ok: true } | { ok: false; reason: "quote not found" | "number not found" } {
  let sawQuoteMissingNum = false;
  for (const t of texts) {
    const res = checkFactInPageText(t, fact);
    if (res.ok) return res;
    if (res.reason === "number not found") sawQuoteMissingNum = true;
  }
  return { ok: false, reason: sawQuoteMissingNum ? "number not found" : "quote not found" };
}

/**
 * R3 (081-review): Build the revision brief when the owner rejects a `video_script` draft from an imported research job.
 * Preserves ONLY verified facts, includes the previous script + owner's comment, and forbids `web_search` / `web_fetch`. Pure.
 */
export function explainerRevisionFromResearch(
  research: ResearchImport,
  opts: {
    previousScript: unknown;
    feedback: string;
    length_s?: number;
    voice?: string;
    format?: "short" | "story";
    theme?: "glow" | "paper" | "clean";
  },
): string {
  const verifiedFacts = research.fact_sheet.filter((f) => f.verified);
  const lengthS = opts.length_s ?? 60;
  const isStory = opts.format === "story";
  const prevJson = opts.previousScript ? JSON.stringify(opts.previousScript, null, 2).slice(0, 6000) : "(tiada skrip terdahulu)";
  return [
    isStory
      ? `Baiki skrip video cerita infografik (format: "story", <= 190 saat, tema "${opts.theme ?? "glow"}", Bahasa Melayu santai) untuk topik "${research.topic}" mengikut komen pemilik di bawah.`
      : `Baiki skrip video infografik (${lengthS} saat, Bahasa Melayu santai) untuk topik "${research.topic}" mengikut komen pemilik di bawah.`,
    ...(opts.format ? [`FORMAT: ${opts.format}`] : []),
    ...(opts.theme ? [`TEMA VISUAL: ${opts.theme}`] : []),
    ...(opts.voice ? [`SUARA TTS: ${opts.voice}`] : []),
    "",
    `KOMEN PEMILIK: ${opts.feedback}`,
    "",
    "ARAHAN WAJIB:",
    "- Tulis semula skrip HANYA daripada senarai FAKTA DISAHKAN di bawah. JANGAN reka angka atau fakta baharu.",
    "- JANGAN panggil web_search atau web_fetch — semua penyelidikan sudah disahkan.",
    "- Masukkan setiap fakta yang digunakan ke dalam fact_sheet dengan verified: true dan source_url tepat.",
    "- Simpan semula dengan save_script_draft.",
    "",
    "FAKTA DISAHKAN:",
    ...verifiedFacts.map(
      (f, idx) =>
        `${idx + 1}. ${f.claim} — ${f.value} (sumber: ${f.source_url}${f.title ? ` · ${f.title}` : ""}${f.published_at ? ` · ${f.published_at}` : ""})`,
    ),
    "",
    "SKRIP TERDAHULU:",
    prevJson,
  ].join("\n");
}

/**
 * Build the `explainer_daily` job brief from a verified `ResearchImport` (Task 081 Part A0).
 * Includes ONLY facts with `verified: true` and forbids `web_search` / `web_fetch`. Pure.
 */
export function explainerFromResearch(
  research: ResearchImport,
  opts: { length_s?: number; voice?: string; notes?: string; format?: "short" | "story"; theme?: "glow" | "paper" | "clean" } = {},
): string {
  const verifiedFacts = research.fact_sheet.filter((f) => f.verified);
  const lengthS = opts.length_s ?? 60;
  const isStory = opts.format === "story";
  const lines: string[] = [
    isStory
      ? `Buat 1 skrip video cerita infografik (format: "story", <= 190 saat, tema "${opts.theme ?? "glow"}", Bahasa Melayu santai) berdasarkan fakta yang SUDAH DISEMAK di bawah.`
      : `Buat 1 skrip video infografik (${lengthS} saat, Bahasa Melayu santai) berdasarkan fakta yang SUDAH DISEMAK di bawah.`,
    `TOPIK: ${research.topic}`,
    ...(opts.format ? [`FORMAT: ${opts.format}`] : []),
    ...(opts.theme ? [`TEMA VISUAL: ${opts.theme}`] : []),
    ...(opts.voice ? [`SUARA TTS: ${opts.voice}`] : []),
    ...(opts.notes ? [`NOTA PEMILIK: ${opts.notes}`] : []),
    "",
    "ARAHAN WAJIB:",
    "- Tulis skrip HANYA daripada senarai FAKTA DISAHKAN di bawah. JANGAN reka angka atau fakta baharu.",
    "- JANGAN panggil web_search atau web_fetch — semua penyelidikan sudah selesai.",
    "- Masukkan setiap fakta yang digunakan ke dalam fact_sheet dengan verified: true dan source_url tepat.",
    isStory
      ? "- Hook kuat dalam 3 saat pertama, 8–14 babak merentas 2–4 bahagian (`section`), gunakan `punch`, `stage`, `cards`, `beats`, dan `pill` sumber, tutup dengan ajakan follow, dan akhiri kapsyen dengan 'Sumber: <sumber>'."
      : "- Hook kuat dalam 3 saat pertama, 4–5 babak (scenes) yang padat, tutup dengan ajakan follow, dan akhiri kapsyen dengan 'Sumber: <sumber>'.",
    "- Simpan skrip dengan save_script_draft. Jika semakan fakta menolak, baiki dan simpan semula.",
    "",
    "FAKTA DISAHKAN:",
    ...verifiedFacts.map(
      (f, idx) =>
        `${idx + 1}. ${f.claim} — ${f.value} (sumber: ${f.source_url}${f.title ? ` · ${f.title}` : ""}${f.published_at ? ` · ${f.published_at}` : ""})`,
    ),
  ];

  if (research.hook_ideas.length) {
    lines.push("", "IDEA HOOK:", ...research.hook_ideas.map((h) => `- ${h}`));
  }
  if (research.causes.length) {
    lines.push("", "PUNCA / SEBAB:", ...research.causes.map((c) => `- ${c.cause}`));
  }
  if (research.mechanisms.length) {
    lines.push("", "MEKANISME:", ...research.mechanisms.map((m) => `- ${m.why}`));
  }
  if (research.caveats.length) {
    lines.push("", "HAD / KAVEAT:", ...research.caveats.map((c) => `- ${c}`));
  }
  if (research.verdict) {
    lines.push("", `RUMUSAN: ${research.verdict}`);
  }
  if (research.tips_for_public.length) {
    lines.push("", "TIP ORANG RAMAI:", ...research.tips_for_public.map((t) => `- ${t}`));
  }

  return lines.join("\n");
}
