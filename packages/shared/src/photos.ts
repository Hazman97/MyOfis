/**
 * Pure photo-curation logic for Task 079 (`photo_pick` + `photo_caption_save`):
 * dHash / Hamming distance, near-duplicate grouping, technical scoring, story selection,
 * safe output filenames, vision JSON parsing, AI-sounding caption checks, and 8-word copy guard.
 */

export const PHOTO_MOMENTS = [
  "persiapan",
  "akad/nikah",
  "sanding",
  "keluarga",
  "kawan",
  "detail",
  "lain-lain",
] as const;

export type PhotoMoment = (typeof PHOTO_MOMENTS)[number];

export interface TechnicalMetrics {
  /** ffmpeg blurdetect value (lower = sharper). */
  blur: number;
  /** ffmpeg signalstats YAVG brightness (0–255). */
  yavg: number;
}

export interface RatedPhoto {
  id: string;
  name: string;
  moment: string;
  score: number;
  why?: string;
}

export interface VisionTileRating {
  n: number;
  moment: PhotoMoment;
  eyes_closed: boolean;
  faces_clear: boolean;
  smile: boolean;
  keep: number;
  why: string;
}

export const BLUR_SKIP_THRESHOLD = 12;
export const DARK_YAVG_THRESHOLD = 40;
export const BLOWN_YAVG_THRESHOLD = 220;

/**
 * Compute a 64-bit difference hash (dHash) from a 9×8 grayscale pixel array (72 bytes, row-major).
 */
export function dHash(gray9x8: Uint8Array): bigint {
  if (gray9x8.length !== 72) {
    throw new Error(`dHash expects 72 bytes (9x8 grayscale), got ${gray9x8.length}`);
  }
  let hash = 0n;
  for (let y = 0; y < 8; y++) {
    const row = y * 9;
    for (let x = 0; x < 8; x++) {
      if (gray9x8[row + x]! < gray9x8[row + x + 1]!) {
        hash |= 1n << BigInt(y * 8 + x);
      }
    }
  }
  return hash;
}

/** Hamming distance between two 64-bit dHashes. */
export function hamming(a: bigint, b: bigint): number {
  let diff = a ^ b;
  let count = 0;
  while (diff > 0n) {
    diff &= diff - 1n;
    count++;
  }
  return count;
}

/**
 * Group near-duplicate photos within `maxDistance` Hamming distance.
 * Keeps the sharpest photo (lowest `blur`) from each group.
 */
export function groupNearDuplicates<T extends { hash: bigint; blur: number }>(
  items: T[],
  maxDistance = 6,
): { kept: T[]; dropped: T[]; groups: T[][] } {
  const sorted = [...items].sort((a, b) => a.blur - b.blur);
  const groups: T[][] = [];
  const reps: T[] = [];
  const dropped: T[] = [];

  for (const item of sorted) {
    let placed = false;
    for (let i = 0; i < reps.length; i++) {
      if (hamming(item.hash, reps[i]!.hash) <= maxDistance) {
        groups[i]!.push(item);
        dropped.push(item);
        placed = true;
        break;
      }
    }
    if (!placed) {
      reps.push(item);
      groups.push([item]);
    }
  }

  return { kept: reps, dropped, groups };
}

/**
 * Technical quality score (0–100):
 * - Lower `blur` is sharper (higher score).
 * - Too dark (`yavg < 40`) or blown out (`yavg > 220`) loses points.
 */
export function technicalScore({ blur, yavg }: TechnicalMetrics): number {
  const safeBlur = Number.isFinite(blur) ? Math.max(0, blur) : 20;
  const safeY = Number.isFinite(yavg) ? Math.max(0, Math.min(255, yavg)) : 128;

  let score = Math.max(0, 100 - safeBlur * 6);
  if (safeY < DARK_YAVG_THRESHOLD) {
    score -= (DARK_YAVG_THRESHOLD - safeY) * 1.2;
  } else if (safeY > BLOWN_YAVG_THRESHOLD) {
    score -= (safeY - BLOWN_YAVG_THRESHOLD) * 1.2;
  }
  return Math.round(Math.max(0, Math.min(100, score)) * 10) / 10;
}

export function normalizeMoment(raw: string | undefined | null): PhotoMoment {
  const s = (raw ?? "").trim().toLowerCase();
  if (s === "persiapan" || s.includes("prep") || s.includes("siap")) return "persiapan";
  if (s === "akad/nikah" || s === "akad" || s === "nikah" || s.includes("akad") || s.includes("nikah")) {
    return "akad/nikah";
  }
  if (s === "sanding" || s.includes("sanding") || s.includes("pelamin") || s.includes("resepsi")) return "sanding";
  if (s === "keluarga" || s.includes("keluarga") || s.includes("family")) return "keluarga";
  if (s === "kawan" || s.includes("kawan") || s.includes("friend")) return "kawan";
  if (s === "detail" || s.includes("detail") || s.includes("cincin") || s.includes("hantaran") || s.includes("bunga")) {
    return "detail";
  }
  return "lain-lain";
}

/**
 * Pick up to `count` photos (at least 2 when ≥ 2 are available), spreading across
 * story moments (`persiapan` → `akad/nikah` → `sanding` → `keluarga` → `kawan` → `detail` → `lain-lain`).
 * Best score first inside each moment; final order = story order, then score descending.
 */
export function pickStory<T extends RatedPhoto>(rated: T[], count: number): T[] {
  if (rated.length === 0) return [];
  const clamped = Math.max(2, Math.floor(count));
  const target = Math.min(clamped, rated.length);

  const buckets = new Map<PhotoMoment, T[]>();
  for (const m of PHOTO_MOMENTS) buckets.set(m, []);
  for (const item of rated) {
    const m = normalizeMoment(item.moment);
    buckets.get(m)!.push(item);
  }
  for (const list of buckets.values()) {
    list.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }

  const picked: T[] = [];
  while (picked.length < target) {
    let addedInRound = false;
    for (const m of PHOTO_MOMENTS) {
      if (picked.length >= target) break;
      const list = buckets.get(m)!;
      if (list.length > 0) {
        picked.push(list.shift()!);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
  }

  const orderIdx = (m: string) => PHOTO_MOMENTS.indexOf(normalizeMoment(m));
  picked.sort((a, b) => orderIdx(a.moment) - orderIdx(b.moment) || b.score - a.score || a.name.localeCompare(b.name));
  return picked;
}

/**
 * Build a safe output filename like `01-akad-IMG_1234.jpg`, stripping unsafe characters and preserving extension.
 */
export function outputName(index: number, moment: string, originalName: string): string {
  const num = String(Math.max(1, Math.floor(index))).padStart(2, "0");
  const norm = normalizeMoment(moment);
  const momentSlug =
    norm === "akad/nikah"
      ? "akad"
      : norm.replace(/[^a-z0-9-]+/gi, "-").replace(/^-+|-+$/g, "") || "foto";

  const base = originalName.replace(/^.*[\\/]/, "");
  const dot = base.lastIndexOf(".");
  const rawStem = dot > 0 ? base.slice(0, dot) : base;
  const rawExt = dot > 0 ? base.slice(dot).toLowerCase() : ".jpg";

  const safeExt = /^\.[a-z0-9]{1,8}$/.test(rawExt) ? rawExt : ".jpg";
  const safeStem =
    rawStem
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 60) || "photo";

  return `${num}-${momentSlug}-${safeStem}${safeExt}`;
}

export const BANNED_AI_CAPTION_PHRASES = [
  "sebuah perjalanan",
  "detik indah ini",
  "tidak dapat digambarkan dengan kata-kata",
  "kenangan terindah selamanya",
  "dalam lembaran baru kehidupan",
  "momen yang tidak akan dilupakan",
  "embark",
  "journey",
  "cherish every moment",
] as const;

/**
 * Return a list of problems if a caption sounds AI-generated or violates the `ig-caption-santai` rules.
 * Empty array = caption passes.
 */
export function aiSoundingProblems(caption: string): string[] {
  const problems: string[] = [];
  const trimmed = caption.trim();
  if (!trimmed) {
    problems.push("caption is empty");
    return problems;
  }

  const lower = trimmed.toLowerCase();
  for (const phrase of BANNED_AI_CAPTION_PHRASES) {
    if (lower.includes(phrase)) {
      problems.push(`contains banned AI-sounding phrase "${phrase}"`);
    }
  }

  if (trimmed.includes("—")) {
    problems.push("contains em dash (—)");
  }

  const exclamations = (trimmed.match(/!/g) ?? []).length;
  if (exclamations > 1) {
    problems.push(`too many exclamation marks (${exclamations}, max 1)`);
  }

  const emojis = (trimmed.match(/\p{Extended_Pictographic}/gu) ?? []).length;
  if (emojis > 2) {
    problems.push(`too many emoji (${emojis}, max 2)`);
  }

  const hashtags = (trimmed.match(/(?:^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;
  if (hashtags > 3) {
    problems.push(`too many hashtags (${hashtags}, max 3)`);
  }

  return problems;
}

function tokenizeWords(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Refuse a caption that shares `minConsecutive` (default 8) or more consecutive words
 * with any `web_search` / `web_fetch` text from the same run.
 */
export function sharedWordCopyProblem(
  caption: string,
  sources: string[],
  minConsecutive = 8,
): string | null {
  if (sources.length === 0) return null;
  const capWords = tokenizeWords(caption);
  if (capWords.length < minConsecutive) return null;

  const windows = new Set<string>();
  for (let i = 0; i <= capWords.length - minConsecutive; i++) {
    windows.add(capWords.slice(i, i + minConsecutive).join(" "));
  }

  for (const src of sources) {
    const srcWords = tokenizeWords(src);
    if (srcWords.length < minConsecutive) continue;
    for (let i = 0; i <= srcWords.length - minConsecutive; i++) {
      const phrase = srcWords.slice(i, i + minConsecutive).join(" ");
      if (windows.has(phrase)) {
        return `shares ${minConsecutive}+ consecutive words with web text ("${phrase}")`;
      }
    }
  }
  return null;
}

/**
 * Parse strict JSON array returned by vision rating of a contact sheet.
 * Accepts raw JSON or a markdown-fenced JSON array. Returns `null` on invalid JSON or empty valid items.
 */
export function parseVisionSheetJson(raw: string): VisionTileRating[] | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!cleaned) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // Try extracting the first JSON array if the model wrapped it with brief prose
    const start = cleaned.indexOf("[");
    const end = cleaned.lastIndexOf("]");
    if (start < 0 || end <= start) return null;
    try {
      parsed = JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      return null;
    }
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { tiles?: unknown }).tiles)
      ? ((parsed as { tiles: unknown[] }).tiles)
      : null;
  if (!list) return null;

  const out: VisionTileRating[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const n = typeof rec.n === "number" ? Math.round(rec.n) : Number.NaN;
    const keep = typeof rec.keep === "number" ? rec.keep : Number.NaN;
    if (!Number.isFinite(n) || n < 1 || n > 9) continue;
    if (!Number.isFinite(keep) || keep < 0 || keep > 10) continue;

    const whyWords = String(rec.why ?? "")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 8)
      .join(" ");

    out.push({
      n,
      moment: normalizeMoment(typeof rec.moment === "string" ? rec.moment : undefined),
      eyes_closed: rec.eyes_closed === true,
      faces_clear: rec.faces_clear !== false,
      smile: rec.smile === true,
      keep: Math.round(keep * 10) / 10,
      why: whyWords || "gambar jelas",
    });
  }

  return out.length > 0 ? out : null;
}

export interface PhotoPickBriefOptions {
  subfolder: string;
  count?: number;
  notes?: string;
}

/**
 * Fixed Malay prompt template for `POST /api/photos/pick` (Task 082 Part A.2).
 * Instructs `photo-picker` to run `photo_pick` with exact parameters, read `ig-caption-santai`,
 * save 3 captions with `photo_caption_save`, and use only facts from `notes`. Pure.
 */
export function photoPickBrief(opts: PhotoPickBriefOptions): string {
  const subfolder = opts.subfolder.trim();
  const count = Math.max(5, Math.min(10, Math.round(opts.count ?? 8)));
  const notes = (opts.notes ?? "").trim().slice(0, 500);
  const subArg = JSON.stringify(subfolder);
  const notesArg = notes ? `, notes: ${JSON.stringify(notes)}` : "";

  return [
    `Pilih ${count} gambar terbaik daripada folder ${subfolder ? `"${subfolder}"` : "(root photo_folder)"}.`,
    "",
    "LANGKAH WAJIB (ikut urutan tepat):",
    `1. Panggil \`photo_pick({ subfolder: ${subArg}, count: ${count}${notesArg} })\` dengan nilai tepat ini.`,
    `2. Panggil \`skill_view("ig-caption-santai")\` sebelum menulis kapsyen.`,
    `3. Tulis 3 pilihan kapsyen Instagram santai (Pilihan 1 = 1 baris, Pilihan 2 = 2 baris, Pilihan 3 = 3 baris) dan simpan dengan \`photo_caption_save({ folder, captions: [opt1, opt2, opt3] })\` menggunakan \`folder\` tepat dari \`photo_pick\`.`,
    notes
      ? `4. Guna HANYA fakta daripada nota pemilik ini (jangan reka tarikh, tempat atau nama lain): ${notes}`
      : "4. Tiada nota pemilik — JANGAN reka tarikh, tempat, nama dewan/masjid atau nama orang dalam kapsyen.",
    "5. Jangan ubah, alih atau padam gambar asal, dan jangan post ke mana-mana.",
  ].join("\n");
}

/**
 * Parse `caption.txt` saved by `photo_caption_save` into the 3 caption strings.
 * Returns `null` if the file does not contain all 3 options. Pure.
 */
export function parseCaptionFile(content: string): [string, string, string] | null {
  const m1 = content.match(/Pilihan 1 \(1 baris\)\r?\n([\s\S]*?)(?:\r?\n\r?\nPilihan 2 \(2 baris\)\r?\n)/);
  const m2 = content.match(/Pilihan 2 \(2 baris\)\r?\n([\s\S]*?)(?:\r?\n\r?\nPilihan 3 \(3 baris\)\r?\n)/);
  const m3 = content.match(/Pilihan 3 \(3 baris\)\r?\n([\s\S]*)$/);
  if (!m1 || !m2 || !m3) return null;
  const c1 = m1[1]!.trim();
  const c2 = m2[1]!.trim();
  const c3 = m3[1]!.trim();
  if (!c1 || !c2 || !c3) return null;
  return [c1, c2, c3];
}
