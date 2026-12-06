import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import {
  BLUR_SKIP_THRESHOLD,
  BLOWN_YAVG_THRESHOLD,
  DARK_YAVG_THRESHOLD,
  aiSoundingProblems,
  dHash,
  groupNearDuplicates,
  outputName,
  parseVisionSheetJson,
  pickStory,
  sharedWordCopyProblem,
  technicalScore,
  type PhotoMoment,
  type VisionTileRating,
} from "@agent-office/shared";
import { ToolDenied, defineTool, type ToolContext } from "./types.ts";
import { ffmpegBin } from "./video.ts";

const SUPPORTED_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const MAX_FILES = 2000;
const MAX_SHORTLIST = 45;
const SHEET_TILES = 9;
const MAX_SHEETS = 5;
const MAX_CONCURRENT_FFMPEG = 2;
const FFMPEG_TIMEOUT_MS = 30_000;

/** Scrubbed env for child ffmpeg processes — never leaks .env secrets. */
function scrubbedFfmpegEnv(): Record<string, string> {
  const keep = ["PATH", "Path", "SYSTEMROOT", "SystemRoot", "COMSPEC", "ComSpec", "TEMP", "TMP", "HOME", "USERPROFILE", "PATHEXT", "WINDIR"];
  const env: Record<string, string> = {};
  for (const k of keep) {
    const v = process.env[k];
    if (v !== undefined) env[k] = v;
  }
  return env;
}

/** Observable counter for tests to verify warm cache skips ffmpeg analysis calls. */
export const photoFfmpegStats = {
  analysisCalls: 0,
  sheetCalls: 0,
  reset() {
    this.analysisCalls = 0;
    this.sheetCalls = 0;
  },
};

/** Per-run memory of output folders created by `photo_pick`, checked by `photo_caption_save`. */
const runOutputFolders = new WeakMap<ToolContext, Set<string>>();

function rememberOutputFolder(ctx: ToolContext, realFolder: string): void {
  let set = runOutputFolders.get(ctx);
  if (!set) {
    set = new Set();
    runOutputFolders.set(ctx, set);
  }
  set.add(realFolder);
}

function isInsideRoot(rootReal: string, candidateReal: string): boolean {
  const rel = relative(rootReal, candidateReal);
  if (!rel) return true;
  return !rel.startsWith("..") && !isAbsolute(rel);
}

/** Validate `photo_folder` + relative `subfolder` after `realpath`. */
export function resolvePhotoTarget(photoFolder: string | undefined, subfolder: string): {
  rootReal: string;
  targetReal: string;
  safeSubLabel: string;
} {
  const rootRaw = photoFolder?.trim() ?? "";
  if (!rootRaw) {
    throw new ToolDenied("photo_folder is not configured on this agent (owner sets it in Agents).");
  }
  if (!isAbsolute(rootRaw)) {
    throw new ToolDenied("photo_folder must be an absolute path on the runner PC.");
  }
  if (!existsSync(rootRaw)) {
    throw new ToolDenied(`photo_folder does not exist on this PC: ${rootRaw}`);
  }
  const rootReal = realpathSync(rootRaw);

  const subTrim = subfolder.trim();
  if (subTrim && subTrim !== ".") {
    if (isAbsolute(subTrim) || /^[a-zA-Z]:/.test(subTrim) || subTrim.startsWith("\\") || subTrim.startsWith("/")) {
      throw new ToolDenied("subfolder must be a relative path inside photo_folder.");
    }
    const parts = subTrim.split(/[\\/]+/).filter(Boolean);
    if (parts.some((p) => p === "..")) {
      throw new ToolDenied("subfolder must not contain '..'.");
    }
  }

  const targetRaw = subTrim && subTrim !== "." ? resolve(rootReal, subTrim) : rootReal;
  if (!existsSync(targetRaw)) {
    throw new ToolDenied(`Subfolder not found inside photo_folder: ${subTrim || "(root)"}`);
  }
  const targetReal = realpathSync(targetRaw);
  if (!isInsideRoot(rootReal, targetReal)) {
    throw new ToolDenied("subfolder resolves outside photo_folder (symlink escape refused).");
  }
  if (!statSync(targetReal).isDirectory()) {
    throw new ToolDenied(`Target is not a directory: ${subTrim || rootRaw}`);
  }

  const labelRaw = subTrim && subTrim !== "." ? basename(targetReal) : basename(rootReal);
  const safeSubLabel =
    labelRaw
      .replace(/[^a-zA-Z0-9 _-]+/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 48) || "Foto";

  return { rootReal, targetReal, safeSubLabel };
}

interface PhotoCacheEntry {
  size: number;
  mtimeMs: number;
  blur: number;
  yavg: number;
  hashHex: string;
  thumb: string;
}

type PhotoCacheIndex = Record<string, PhotoCacheEntry>;

function readCacheIndex(indexPath: string): PhotoCacheIndex {
  if (!existsSync(indexPath)) return {};
  try {
    const raw = JSON.parse(readFileSync(indexPath, "utf8"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as PhotoCacheIndex) : {};
  } catch {
    return {};
  }
}

async function spawnFfmpeg(args: string[]): Promise<{ code: number; stdout: Uint8Array; stderr: string }> {
  const bin = ffmpegBin();
  if (!bin) return { code: 127, stdout: new Uint8Array(0), stderr: "ffmpeg not found" };
  const proc = Bun.spawn([bin, ...args], {
    windowsHide: true,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: scrubbedFfmpegEnv(),
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill();
    } catch {
      /* ignore */
    }
  }, FFMPEG_TIMEOUT_MS);

  try {
    const [outBuf, errText, code] = await Promise.all([
      proc.stdout && typeof proc.stdout !== "number"
        ? new Response(proc.stdout).arrayBuffer().then((b) => new Uint8Array(b))
        : Promise.resolve(new Uint8Array(0)),
      proc.stderr && typeof proc.stderr !== "number" ? new Response(proc.stderr).text() : Promise.resolve(""),
      proc.exited,
    ]);
    return { code: timedOut ? 124 : code, stdout: outBuf, stderr: errText };
  } finally {
    clearTimeout(timer);
  }
}

async function canFfmpegDecodeHeic(samplePath: string): Promise<boolean> {
  const res = await spawnFfmpeg(["-hide_banner", "-v", "error", "-i", samplePath, "-frames:v", "1", "-f", "null", "-"]);
  return res.code === 0;
}

function parseBlurAndYavg(stderr: string): { blur: number; yavg: number } {
  const blurMatch =
    stderr.match(/lavfi\.blur=([0-9.]+)/) ?? stderr.match(/blur mean:\s*([0-9.]+)/i);
  const yavgMatch = stderr.match(/lavfi\.signalstats\.YAVG=([0-9.]+)/);
  const blur = blurMatch?.[1] ? Number(blurMatch[1]) : 5;
  const yavg = yavgMatch?.[1] ? Number(yavgMatch[1]) : 128;
  return {
    blur: Number.isFinite(blur) ? blur : 5,
    yavg: Number.isFinite(yavg) ? yavg : 128,
  };
}

/**
 * Single ffmpeg call per photo: creates a 512px JPG thumbnail, measures blurdetect + signalstats YAVG,
 * and outputs 72-byte 9×8 grayscale pixels to stdout for dHash.
 */
async function analyzePhotoWithFfmpeg(
  filePath: string,
  thumbPath: string,
): Promise<{ blur: number; yavg: number; hash: bigint } | null> {
  photoFfmpegStats.analysisCalls += 1;
  const res = await spawnFfmpeg([
    "-hide_banner",
    "-i",
    filePath,
    "-filter_complex",
    "[0:v]split=3[vt][vs][vh];[vt]scale='min(512,iw)':-2[ot];[vs]blurdetect,signalstats,metadata=mode=print[os];[vh]scale=9:8:flags=area,format=gray[oh]",
    "-map",
    "[ot]",
    "-frames:v",
    "1",
    "-q:v",
    "4",
    "-y",
    thumbPath,
    "-map",
    "[os]",
    "-frames:v",
    "1",
    "-f",
    "null",
    "-",
    "-map",
    "[oh]",
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "gray",
    "pipe:1",
  ]);
  if (res.code !== 0 || res.stdout.length < 72 || !existsSync(thumbPath)) return null;
  const { blur, yavg } = parseBlurAndYavg(res.stderr);
  const hash = dHash(res.stdout.subarray(0, 72));
  return { blur, yavg, hash };
}

/** Build a 3×3 contact sheet (up to 9 tiles) from thumbnail paths. */
async function buildContactSheet(thumbPaths: string[], outPath: string): Promise<boolean> {
  if (thumbPaths.length === 0) return false;
  photoFfmpegStats.sheetCalls += 1;
  const inputs: string[] = [];
  const scaleChains: string[] = [];
  const concatRefs: string[] = [];
  for (let i = 0; i < thumbPaths.length; i++) {
    inputs.push("-i", thumbPaths[i]!);
    // Normalize every tile to 320x320 letterboxed so `tile=3x3` always succeeds regardless of aspect ratio
    scaleChains.push(
      `[${i}:v]scale=320:320:force_original_aspect_ratio=decrease,pad=320:320:(ow-iw)/2:(oh-ih)/2:color=black[t${i}]`,
    );
    concatRefs.push(`[t${i}]`);
  }
  const cols = Math.min(3, thumbPaths.length);
  const rows = Math.ceil(thumbPaths.length / 3);
  const fc = `${scaleChains.join(";")};${concatRefs.join("")}concat=n=${thumbPaths.length}:v=1:a=0,tile=${cols}x${rows}:padding=8:margin=8:color=white[out]`;
  const res = await spawnFfmpeg([
    "-hide_banner",
    "-v",
    "error",
    ...inputs,
    "-filter_complex",
    fc,
    "-map",
    "[out]",
    "-frames:v",
    "1",
    "-q:v",
    "4",
    "-y",
    outPath,
  ]);
  return res.code === 0 && existsSync(outPath);
}

/** Run async mapper with bounded concurrency (`limit`). */
async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
  return results;
}

function formatRunFolderStamp(date: Date): string {
  const kl = new Date(date.getTime() + 8 * 60 * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${kl.getUTCFullYear()}-${pad(kl.getUTCMonth() + 1)}-${pad(kl.getUTCDate())} ${pad(kl.getUTCHours())}${pad(kl.getUTCMinutes())}`;
}

function createUniqueOutputFolder(rootReal: string, safeSubLabel: string): string {
  const baseName = `Pilihan AI - ${safeSubLabel} - ${formatRunFolderStamp(new Date())}`;
  let candidate = join(rootReal, baseName);
  let suffix = 2;
  while (existsSync(candidate)) {
    candidate = join(rootReal, `${baseName} - ${suffix++}`);
  }
  mkdirSync(candidate, { recursive: false });
  return realpathSync(candidate);
}

const VISION_SHEET_PROMPT = (tileCount: number, notes?: string) =>
  [
    `This contact sheet shows ${tileCount} numbered photos in reading order (1 to ${tileCount}, left-to-right, top-to-bottom).`,
    notes ? `Owner notes: ${notes}` : "",
    "Rate EVERY tile. Reply with STRICT JSON array ONLY (no markdown prose), one object per tile:",
    `[{"n":1,"moment":"persiapan|akad/nikah|sanding|keluarga|kawan|detail|lain-lain","eyes_closed":false,"faces_clear":true,"smile":true,"keep":8,"why":"<= 8 words in Malay"}]`,
  ]
    .filter(Boolean)
    .join("\n");

const VISION_RETRY_PROMPT = (tileCount: number) =>
  `Previous reply was not valid JSON. Return ONLY a raw JSON array for tiles 1..${tileCount} with keys n, moment, eyes_closed, faces_clear, smile, keep (0-10), why (<= 8 words). No other text.`;

interface AnalyzedPhoto {
  id: string;
  name: string;
  absPath: string;
  relKey: string;
  thumbPath: string;
  size: number;
  atime: Date;
  mtime: Date;
  blur: number;
  yavg: number;
  hash: bigint;
  techScore: number;
}

export const photoPickTool = defineTool({
  name: "photo_pick",
  description:
    "Scan a subfolder inside the agent's photo_folder, filter out blurry/dark/near-duplicate photos, rate a shortlist with vision contact sheets, copy the best 5–10 story photos into a new output folder (originals are NEVER modified), and attach up to 4 thumbnails.",
  category: "write",
  input: z.object({
    subfolder: z.string().max(300).default("").describe("Relative subfolder inside photo_folder (no '..')"),
    count: z.number().int().min(5).max(10).default(8).describe("How many photos to pick (5–10, default 8)"),
    notes: z.string().max(500).optional().describe("Optional guidance from the owner (e.g. 'fokus akad dan keluarga')"),
  }),
  risk: () => "safe",
  describe: (i) => `pick ${i.count} best photos from "${i.subfolder || "(root)"}"`,
  async execute(i, ctx) {
    const { rootReal, targetReal, safeSubLabel } = resolvePhotoTarget(ctx.config.photo_folder, i.subfolder);

    // 1. List candidate photos (cap at 2,000)
    const entries = readdirSync(targetReal, { withFileTypes: true });
    const supportedPaths: string[] = [];
    const heicPaths: string[] = [];

    for (const ent of entries) {
      if (!ent.isFile() && !ent.isSymbolicLink()) continue;
      const ext = extname(ent.name).toLowerCase();
      const full = join(targetReal, ent.name);
      let realFile: string;
      try {
        realFile = realpathSync(full);
      } catch {
        continue;
      }
      if (!isInsideRoot(rootReal, realFile)) {
        throw new ToolDenied(`Photo symlink points outside photo_folder: ${ent.name}`);
      }
      if (!statSync(realFile).isFile()) continue;

      if (SUPPORTED_EXTS.has(ext)) {
        supportedPaths.push(realFile);
      } else if (ext === ".heic") {
        heicPaths.push(realFile);
      }
      if (supportedPaths.length + heicPaths.length >= MAX_FILES) break;
    }

    let heicSkipped = 0;
    let heicNote: string | undefined;
    if (heicPaths.length > 0) {
      const heicOk = await canFfmpegDecodeHeic(heicPaths[0]!);
      if (heicOk) {
        for (const p of heicPaths) {
          if (supportedPaths.length >= MAX_FILES) break;
          supportedPaths.push(p);
        }
      } else {
        heicSkipped = heicPaths.length;
        heicNote = `${heicSkipped} HEIC file(s) skipped — convert HEIC to JPG first.`;
      }
    }

    if (supportedPaths.length === 0) {
      return {
        ok: false,
        summary: `No supported photos found in "${i.subfolder || "(root)"}"${heicNote ? ` (${heicNote})` : ""}`,
        output: {
          folder: null,
          total_scanned: 0,
          heic_skipped: heicSkipped,
          ...(heicNote ? { heic_note: heicNote } : {}),
        },
      };
    }

    // 2. Analyze + cache in <photo_folder>/.myofis-photos/
    const cacheDir = join(rootReal, ".myofis-photos");
    const thumbsDir = join(cacheDir, "thumbs");
    const sheetsDir = join(cacheDir, "sheets");
    mkdirSync(thumbsDir, { recursive: true });
    mkdirSync(sheetsDir, { recursive: true });

    const indexPath = join(cacheDir, "index.json");
    const cache = readCacheIndex(indexPath);
    let cacheDirty = false;

    const analyzed = (
      await mapPool(supportedPaths, MAX_CONCURRENT_FFMPEG, async (absPath): Promise<AnalyzedPhoto | null> => {
        const st = statSync(absPath);
        const relKey = relative(rootReal, absPath).replace(/\\/g, "/");
        const cached = cache[relKey];
        if (
          cached &&
          cached.size === st.size &&
          Math.abs(cached.mtimeMs - st.mtimeMs) < 1 &&
          cached.thumb &&
          existsSync(join(thumbsDir, cached.thumb))
        ) {
          const hash = BigInt(`0x${cached.hashHex}`);
          return {
            id: relKey,
            name: basename(absPath),
            absPath,
            relKey,
            thumbPath: join(thumbsDir, cached.thumb),
            size: st.size,
            atime: st.atime,
            mtime: st.mtime,
            blur: cached.blur,
            yavg: cached.yavg,
            hash,
            techScore: technicalScore({ blur: cached.blur, yavg: cached.yavg }),
          };
        }

        const keyHash = createHash("sha1").update(`${relKey}:${st.size}:${st.mtimeMs}`).digest("hex").slice(0, 16);
        const thumbName = `${keyHash}.jpg`;
        const thumbPath = join(thumbsDir, thumbName);
        const res = await analyzePhotoWithFfmpeg(absPath, thumbPath);
        if (!res) return null;

        cache[relKey] = {
          size: st.size,
          mtimeMs: st.mtimeMs,
          blur: Math.round(res.blur * 1000) / 1000,
          yavg: Math.round(res.yavg * 100) / 100,
          hashHex: res.hash.toString(16).padStart(16, "0"),
          thumb: thumbName,
        };
        cacheDirty = true;

        return {
          id: relKey,
          name: basename(absPath),
          absPath,
          relKey,
          thumbPath,
          size: st.size,
          atime: st.atime,
          mtime: st.mtime,
          blur: res.blur,
          yavg: res.yavg,
          hash: res.hash,
          techScore: technicalScore({ blur: res.blur, yavg: res.yavg }),
        };
      })
    ).filter((x): x is AnalyzedPhoto => x !== null);

    if (cacheDirty) {
      writeFileSync(indexPath, JSON.stringify(cache, null, 2), "utf8");
    }

    if (analyzed.length === 0) {
      return {
        ok: false,
        summary: "Could not decode any photos with ffmpeg.",
        output: { total_scanned: supportedPaths.length },
      };
    }

    // 3. Filter blurry & badly exposed, then near-duplicates
    let skippedBlurry = 0;
    let skippedDarkOrBright = 0;
    const qualityPassed: AnalyzedPhoto[] = [];

    for (const p of analyzed) {
      if (p.blur > BLUR_SKIP_THRESHOLD) {
        skippedBlurry++;
      } else if (p.yavg < DARK_YAVG_THRESHOLD || p.yavg > BLOWN_YAVG_THRESHOLD) {
        skippedDarkOrBright++;
      } else {
        qualityPassed.push(p);
      }
    }

    // Never leave fewer than 2 photos if >= 2 exist in the folder
    const poolForDedup =
      qualityPassed.length >= Math.min(2, analyzed.length)
        ? qualityPassed
        : [...analyzed].sort((a, b) => b.techScore - a.techScore);

    const { kept: deduped, dropped: dupDropped } = groupNearDuplicates(poolForDedup, 6);
    const skippedDuplicate = dupDropped.length;

    const shortlist = [...deduped]
      .sort((a, b) => b.techScore - a.techScore || a.name.localeCompare(b.name))
      .slice(0, MAX_SHORTLIST);

    // 4. Vision rating on contact sheets (up to 5 sheets × 9 tiles)
    const visionById = new Map<string, VisionTileRating>();
    let visionUsed = false;
    let visionFallback = false;

    const sheetCount = Math.min(MAX_SHEETS, Math.ceil(shortlist.length / SHEET_TILES));
    for (let s = 0; s < sheetCount; s++) {
      const batch = shortlist.slice(s * SHEET_TILES, (s + 1) * SHEET_TILES);
      const sheetPath = join(sheetsDir, `sheet-${Date.now()}-${s + 1}.jpg`);
      const okSheet = await buildContactSheet(
        batch.map((b) => b.thumbPath),
        sheetPath,
      );
      if (!okSheet) {
        visionFallback = true;
        continue;
      }

      let rawReply = "";
      try {
        rawReply = await ctx.describeImages([sheetPath], VISION_SHEET_PROMPT(batch.length, i.notes));
      } catch {
        rawReply = "";
      }
      let ratings = parseVisionSheetJson(rawReply);

      // Bad JSON -> retry once, then fall back to technical score only
      if (!ratings) {
        try {
          const retryReply = await ctx.describeImages([sheetPath], VISION_RETRY_PROMPT(batch.length));
          ratings = parseVisionSheetJson(retryReply);
        } catch {
          ratings = null;
        }
      }

      if (ratings) {
        visionUsed = true;
        for (const r of ratings) {
          const photo = batch[r.n - 1];
          if (photo) visionById.set(photo.id, r);
        }
      } else {
        visionFallback = true;
      }
    }

    // 5. Combine scores & pick story
    const rated = shortlist.map((p) => {
      const v = visionById.get(p.id);
      if (v) {
        let combined = v.keep * 8 + p.techScore * 0.2;
        if (v.eyes_closed) combined -= 25;
        if (!v.faces_clear) combined -= 15;
        if (v.smile) combined += 5;
        return {
          ...p,
          moment: v.moment as PhotoMoment,
          score: Math.round(Math.max(0, Math.min(100, combined)) * 10) / 10,
          why: v.why,
        };
      }
      return {
        ...p,
        moment: "lain-lain" as PhotoMoment,
        score: p.techScore,
        why: `skor teknikal ${p.techScore} (tajam & cerah)`,
      };
    });

    const picks = pickStory(rated, i.count);

    // 6. Copy picks into a new output folder (byte copy, preserve original date)
    const outFolder = createUniqueOutputFolder(rootReal, safeSubLabel);
    rememberOutputFolder(ctx, outFolder);

    const copiedPicks: {
      index: number;
      file: string;
      original: string;
      moment: PhotoMoment;
      score: number;
      why: string;
      thumbnail_upload_id?: string;
    }[] = [];

    for (let idx = 0; idx < picks.length; idx++) {
      const p = picks[idx]!;
      const destName = outputName(idx + 1, p.moment, p.name);
      const destPath = join(outFolder, destName);
      copyFileSync(p.absPath, destPath);
      try {
        utimesSync(destPath, p.atime, p.mtime);
      } catch {
        /* best effort on filesystems that disallow utimes */
      }
      copiedPicks.push({
        index: idx + 1,
        file: destName,
        original: p.name,
        moment: p.moment,
        score: p.score,
        why: p.why,
      });
    }

    // 7. Attach thumbnails so the owner sees them in Chat/Telegram (4) or the Photos page (all picks <= 10)
    const maxThumbs = ctx.jobType === "photo_pick" ? Math.min(10, picks.length) : Math.min(4, picks.length);
    let attachedThumbnails = 0;
    for (let idx = 0; idx < maxThumbs; idx++) {
      const p = picks[idx]!;
      try {
        const att = await ctx.clipAttach(p.thumbPath, `pick-${outputName(idx + 1, p.moment, p.name)}.jpg`, "image/jpeg");
        copiedPicks[idx]!.thumbnail_upload_id = att.id;
        attachedThumbnails++;
      } catch {
        /* non-fatal if hub attach unavailable */
      }
    }

    const provider = ctx.providerName ?? "agent-provider";
    const summaryParts = [
      `Picked ${copiedPicks.length}/${analyzed.length} photos → ${outFolder}`,
      `skipped: ${skippedBlurry} blurry, ${skippedDarkOrBright} dark/bright, ${skippedDuplicate} duplicate`,
      ...(heicSkipped ? [`${heicSkipped} HEIC skipped`] : []),
      ...(visionFallback ? ["vision fell back to technical score"] : []),
      `provider: ${provider}`,
    ];

    const pickPayload = {
      folder: outFolder,
      picks: copiedPicks,
      total_scanned: analyzed.length,
      skipped: {
        blurry: skippedBlurry,
        dark_or_bright: skippedDarkOrBright,
        duplicate: skippedDuplicate,
        heic: heicSkipped,
      },
      ...(heicNote ? { heic_note: heicNote } : {}),
      provider,
      vision_used: visionUsed,
      vision_fallback: visionFallback,
      attached_thumbnails: attachedThumbnails,
    };

    return {
      ok: true,
      summary: summaryParts.join(" · "),
      output: pickPayload,
      eventData: pickPayload,
    };
  },
});

export const photoCaptionSaveTool = defineTool({
  name: "photo_caption_save",
  description:
    "Save 3 Instagram caption options (1-line, 2-line, 3-line) into caption.txt inside the output folder created by photo_pick in this run. Refuses AI-sounding clichés or 8-word copies from web search.",
  category: "write",
  input: z.object({
    folder: z.string().min(1).max(600).describe("Exact output folder path returned by photo_pick in this run"),
    captions: z
      .tuple([
        z.string().min(1).max(1000).describe("Pilihan 1 (1 baris)"),
        z.string().min(1).max(1000).describe("Pilihan 2 (2 baris)"),
        z.string().min(1).max(1000).describe("Pilihan 3 (3 baris)"),
      ])
      .describe("Three caption options: 1 baris, 2 baris, 3 baris"),
  }),
  risk: () => "safe",
  describe: (i) => `save caption.txt in ${basename(i.folder)}`,
  async execute(i, ctx) {
    const allowed = runOutputFolders.get(ctx);
    let folderReal: string;
    try {
      folderReal = realpathSync(i.folder);
    } catch {
      return {
        ok: false,
        summary: "Refused: output folder does not exist.",
        output: { error: "folder does not exist" },
      };
    }

    if (!allowed || !allowed.has(folderReal)) {
      return {
        ok: false,
        summary: "Refused: folder was not created by photo_pick in this run.",
        output: { error: "folder must be an output folder created by photo_pick in this run" },
      };
    }

    const webSources = ctx.webTexts ?? [];
    const allProblems: { option: number; issues: string[] }[] = [];
    for (let idx = 0; idx < i.captions.length; idx++) {
      const cap = i.captions[idx]!;
      const issues = [...aiSoundingProblems(cap)];
      const copyIssue = sharedWordCopyProblem(cap, webSources, 8);
      if (copyIssue) issues.push(copyIssue);
      if (issues.length > 0) {
        allProblems.push({ option: idx + 1, issues });
      }
    }

    if (allProblems.length > 0) {
      return {
        ok: false,
        summary: `Caption check failed on option(s) ${allProblems.map((p) => p.option).join(", ")} — rewrite without AI clichés or copied phrases.`,
        output: { problems: allProblems },
      };
    }

    const content = [
      "Pilihan 1 (1 baris)",
      i.captions[0].trim(),
      "",
      "Pilihan 2 (2 baris)",
      i.captions[1].trim(),
      "",
      "Pilihan 3 (3 baris)",
      i.captions[2].trim(),
      "",
    ].join("\n");

    const captionPath = join(folderReal, "caption.txt");
    writeFileSync(captionPath, content, "utf8");

    const captionPayload = {
      path: captionPath,
      folder: folderReal,
      captions: [i.captions[0].trim(), i.captions[1].trim(), i.captions[2].trim()],
    };

    return {
      ok: true,
      summary: `Saved 3 captions to ${captionPath}`,
      output: captionPayload,
      eventData: captionPayload,
    };
  },
});

/** Count supported photo files directly inside `dirReal`, ignoring any symlink pointing outside `rootReal`. */
function countDirectPhotos(rootReal: string, dirReal: string): number {
  let count = 0;
  for (const ent of readdirSync(dirReal, { withFileTypes: true })) {
    if (!ent.isFile() && !ent.isSymbolicLink()) continue;
    const ext = extname(ent.name).toLowerCase();
    if (!SUPPORTED_EXTS.has(ext) && ext !== ".heic") continue;
    try {
      const realFile = realpathSync(join(dirReal, ent.name));
      if (!isInsideRoot(rootReal, realFile)) continue;
      if (statSync(realFile).isFile()) count++;
    } catch {
      /* broken symlink or unreadable */
    }
  }
  return count;
}

export interface PhotoSubfolderItem {
  name: string;
  count: number;
}

/**
 * Task 082: List direct subfolders of `photo_folder` (1 level deep) with photo counts.
 * Reuses `resolvePhotoTarget` and refuses/excludes any symlink resolving outside `photo_folder`.
 */
export function listPhotoSubfolders(photoFolder: string | undefined): {
  root_count: number;
  folders: PhotoSubfolderItem[];
  refused_symlinks: string[];
} {
  const { rootReal } = resolvePhotoTarget(photoFolder, "");
  const rootCount = countDirectPhotos(rootReal, rootReal);
  const folders: PhotoSubfolderItem[] = [];
  const refusedSymlinks: string[] = [];

  for (const ent of readdirSync(rootReal, { withFileTypes: true })) {
    if (ent.name.startsWith(".")) continue;
    if (ent.name.startsWith("Pilihan AI - ")) continue;
    if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
    try {
      const sub = resolvePhotoTarget(rootReal, ent.name);
      folders.push({
        name: ent.name,
        count: countDirectPhotos(rootReal, sub.targetReal),
      });
    } catch (err) {
      if (err instanceof ToolDenied && /outside photo_folder/i.test(err.message)) {
        refusedSymlinks.push(ent.name);
      }
    }
  }

  folders.sort((a, b) => a.name.localeCompare(b.name));
  return { root_count: rootCount, folders, refused_symlinks: refusedSymlinks };
}

/**
 * Task 082: Open an output folder in Windows Explorer without a shell, strictly after verifying
 * `realpath(targetPath)` is inside `realpath(photoFolder)`.
 */
export function openPhotoFolderOnHost(
  photoFolder: string | undefined,
  targetPath: string,
  opts: { platform?: string; spawnFn?: (argv: string[]) => void } = {},
): { ok: true; opened: string } | { ok: false; status: number; error: string } {
  const plat = opts.platform ?? process.platform;
  if (plat !== "win32") {
    return { ok: false, status: 400, error: "buka folder hanya untuk PC Windows" };
  }

  let rootReal: string;
  try {
    rootReal = resolvePhotoTarget(photoFolder, "").rootReal;
  } catch (err) {
    return { ok: false, status: 400, error: (err as Error).message };
  }

  const rawTarget = targetPath.trim();
  if (!rawTarget || !existsSync(rawTarget)) {
    return { ok: false, status: 404, error: "Folder output tidak ditemui pada PC runner." };
  }

  let targetReal: string;
  try {
    targetReal = realpathSync(rawTarget);
  } catch {
    return { ok: false, status: 404, error: "Folder output tidak dapat dibuka." };
  }

  if (!isInsideRoot(rootReal, targetReal)) {
    return { ok: false, status: 403, error: "Folder berada di luar photo_folder yang dibenarkan." };
  }
  if (!statSync(targetReal).isDirectory()) {
    return { ok: false, status: 400, error: "Laluan sasaran bukan folder." };
  }

  const argv = ["explorer.exe", targetReal];
  if (opts.spawnFn) {
    opts.spawnFn(argv);
  } else {
    const proc = Bun.spawn(argv, { stdin: "ignore", stdout: "ignore", stderr: "ignore", env: scrubbedFfmpegEnv() });
    proc.unref?.();
  }
  return { ok: true, opened: targetReal };
}

export const PHOTO_TOOLS = [photoPickTool, photoCaptionSaveTool];
