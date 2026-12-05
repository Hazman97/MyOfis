import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ffmpegBin,
  photoCaptionSaveTool,
  photoFfmpegStats,
  photoPickTool,
  resolvePhotoTarget,
} from "../src/index.ts";
import { makeCtx } from "./helpers.ts";

const temps: string[] = [];
const makeTemp = () => {
  const d = mkdtempSync(join(tmpdir(), "myofis-photos-"));
  temps.push(d);
  return d;
};

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

function sha256(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function genJpg(outPath: string, filter: string): void {
  const bin = ffmpegBin();
  if (!bin) throw new Error("ffmpeg not found");
  const proc = Bun.spawnSync(
    [bin, "-hide_banner", "-v", "error", "-f", "lavfi", "-i", filter, "-frames:v", "1", "-q:v", "2", "-y", outPath],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0 || !existsSync(outPath)) {
    throw new Error(`ffmpeg failed generating ${outPath}: ${new TextDecoder().decode(proc.stderr)}`);
  }
}

function blurJpg(src: string, outPath: string): void {
  const bin = ffmpegBin();
  if (!bin) throw new Error("ffmpeg not found");
  const proc = Bun.spawnSync(
    [bin, "-hide_banner", "-v", "error", "-i", src, "-vf", "gblur=sigma=18", "-frames:v", "1", "-q:v", "2", "-y", outPath],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0 || !existsSync(outPath)) {
    throw new Error(`ffmpeg failed blurring ${src}: ${new TextDecoder().decode(proc.stderr)}`);
  }
}

describe("photo path safety", () => {
  test("refuses missing photo_folder, .., absolute subfolder, and symlink escape", () => {
    const root = makeTemp();
    const outside = makeTemp();
    writeFileSync(join(outside, "secret.jpg"), "nope");

    expect(() => resolvePhotoTarget("", "sub")).toThrow(/not configured/i);
    expect(() => resolvePhotoTarget("relative/path", "sub")).toThrow(/absolute/i);
    expect(() => resolvePhotoTarget(root, "../outside")).toThrow(/\.\./);
    expect(() => resolvePhotoTarget(root, outside)).toThrow(/relative/i);
    expect(() => resolvePhotoTarget(root, "C:\\Windows")).toThrow(/relative/i);

    const linkDir = join(root, "escape-link");
    let linked = false;
    try {
      symlinkSync(outside, linkDir, process.platform === "win32" ? "junction" : "dir");
      linked = true;
    } catch {
      linked = false;
    }
    if (linked) {
      expect(() => resolvePhotoTarget(root, "escape-link")).toThrow(/outside photo_folder/i);
    }
  });
});

describe("photo_pick & photo_caption_save end-to-end", () => {
  test("skips blurred & duplicate photos, keeps originals untouched, caches on 2nd run, never overwrites output folder", async () => {
    const root = makeTemp();
    const sub = join(root, "Kahwin");
    mkdirSync(sub, { recursive: true });

    // 6 distinct sharp patterns + 1 exact duplicate + 1 heavily blurred copy
    const patterns = [
      "testsrc2=s=640x480:d=0.1",
      "smptebars=s=640x480:d=0.1",
      "mandelbrot=s=640x480:rate=1",
      "cellauto=s=640x480:rate=1",
      "life=s=640x480:rate=1",
      "rgbtestsrc=s=640x480:d=0.1",
    ];
    for (let i = 0; i < patterns.length; i++) {
      genJpg(join(sub, `IMG_00${i + 1}.jpg`), patterns[i]!);
    }
    // Duplicate of IMG_001
    copyFileSync(join(sub, "IMG_001.jpg"), join(sub, "IMG_001_dup.jpg"));
    // Heavily blurred copy of IMG_002
    blurJpg(join(sub, "IMG_002.jpg"), join(sub, "IMG_002_blur.jpg"));

    // Hash every original file before running
    const originalFiles = readdirSync(sub).sort();
    const hashesBefore = Object.fromEntries(originalFiles.map((f) => [f, sha256(join(sub, f))]));

    const attached: string[] = [];
    let visionCalls = 0;
    const { ctx } = makeCtx(makeTemp());
    ctx.providerName = "canopy-ai";
    ctx.webTexts = [
      "Ini ayat dari web yang panjang sekali untuk diuji salinan lapan patah perkataan berturut turut.",
    ];
    ctx.clipAttach = async (_path, name, contentType) => {
      attached.push(name);
      return { id: `att_${attached.length}`, name, content_type: contentType, number: attached.length };
    };
    ctx.describeImages = async () => {
      visionCalls++;
      // First call returns valid JSON for up to 6 tiles
      const moments = ["persiapan", "akad/nikah", "sanding", "keluarga", "kawan", "detail"];
      return JSON.stringify(
        moments.map((m, idx) => ({
          n: idx + 1,
          moment: m,
          eyes_closed: false,
          faces_clear: true,
          smile: true,
          keep: 9 - idx * 0.2,
          why: `momen ${m} jelas`,
        })),
      );
    };
    ctx.config.photo_folder = root;

    photoFfmpegStats.reset();
    const r1 = await photoPickTool.execute({ subfolder: "Kahwin", count: 5 }, ctx);
    expect(r1.ok).toBe(true);
    const out1 = r1.output as {
      folder: string;
      picks: { file: string; original: string; moment: string }[];
      skipped: { blurry: number; duplicate: number; dark_or_bright: number; heic: number };
      provider: string;
      vision_used: boolean;
      vision_fallback: boolean;
      attached_thumbnails: number;
    };

    expect(out1.provider).toBe("canopy-ai");
    expect(out1.vision_used).toBe(true);
    expect(out1.vision_fallback).toBe(false);
    expect(out1.picks).toHaveLength(5);
    expect(out1.skipped.duplicate).toBeGreaterThanOrEqual(1);
    expect(out1.skipped.blurry).toBeGreaterThanOrEqual(1);
    expect(out1.attached_thumbnails).toBe(4);
    expect(attached).toHaveLength(4);
    expect(visionCalls).toBe(1);
    expect(photoFfmpegStats.analysisCalls).toBe(8);

    // Every picked file exists in output folder with safe numbered name
    const copiedNames = readdirSync(out1.folder).sort();
    expect(copiedNames).toHaveLength(5);
    expect(copiedNames[0]).toMatch(/^01-/);

    // Originals completely untouched
    const originalFilesAfter = readdirSync(sub).sort();
    expect(originalFilesAfter).toEqual(originalFiles);
    for (const f of originalFiles) {
      expect(sha256(join(sub, f))).toBe(hashesBefore[f]!);
    }

    // Second run: cache reused (0 new ffmpeg analysis calls) and creates a DIFFERENT output folder
    photoFfmpegStats.reset();
    const r2 = await photoPickTool.execute({ subfolder: "Kahwin", count: 5 }, ctx);
    expect(r2.ok).toBe(true);
    const out2 = r2.output as { folder: string };
    expect(photoFfmpegStats.analysisCalls).toBe(0);
    expect(out2.folder).not.toBe(out1.folder);
    expect(existsSync(out1.folder)).toBe(true);
    expect(existsSync(out2.folder)).toBe(true);

    // photo_caption_save: refuses a folder not made in this run
    const foreignDir = makeTemp();
    const badFolderRes = await photoCaptionSaveTool.execute(
      {
        folder: foreignDir,
        captions: ["Alhamdulillah sah.", "14 Disember, Masjid Putra.\nAkhirnya sah juga.", "Terima kasih semua."],
      },
      ctx,
    );
    expect(badFolderRes.ok).toBe(false);

    // photo_caption_save: refuses AI-sounding phrase and 8-word web copy
    const badCaptionRes = await photoCaptionSaveTool.execute(
      {
        folder: out1.folder,
        captions: [
          "Ini sebuah perjalanan indah kami.",
          "Ini ayat dari web yang panjang sekali untuk diuji salinan.",
          "Terima kasih semua yang hadir 🤍",
        ],
      },
      ctx,
    );
    expect(badCaptionRes.ok).toBe(false);
    expect(existsSync(join(out1.folder, "caption.txt"))).toBe(false);

    // photo_caption_save: succeeds with 3 clean everyday captions
    const goodCaptionRes = await photoCaptionSaveTool.execute(
      {
        folder: out1.folder,
        captions: [
          "14 Disember, Masjid Putra — tidak, guna koma: 14 Disember, Masjid Putra, akhirnya sah 🤍".replace(" — tidak, guna koma:", ","),
          "14 Disember di Shah Alam, akhirnya sah juga.\nTerima kasih keluarga dan kawan yang datang 🤍",
          "Hari yang ditunggu dah selesai dengan lancar.\nSyukur ramai yang sudi datang doakan kami.\nMoga kekal sampai bila-bila. #nikah #2026",
        ],
      },
      ctx,
    );
    expect(goodCaptionRes.ok).toBe(true);
    const capTxt = readFileSync(join(out1.folder, "caption.txt"), "utf8");
    expect(capTxt).toContain("Pilihan 1 (1 baris)");
    expect(capTxt).toContain("Pilihan 2 (2 baris)");
    expect(capTxt).toContain("Pilihan 3 (3 baris)");
  });

  test("vision bad JSON retries once, then falls back to technical score when retry also fails", async () => {
    const root = makeTemp();
    const sub = join(root, "Batch");
    mkdirSync(sub, { recursive: true });
    genJpg(join(sub, "A.jpg"), "testsrc2=s=320x240:d=0.1");
    genJpg(join(sub, "B.jpg"), "smptebars=s=320x240:d=0.1");
    genJpg(join(sub, "C.jpg"), "rgbtestsrc=s=320x240:d=0.1");

    // Case 1: 1st call bad JSON, 2nd call (retry) valid JSON
    let calls1 = 0;
    const { ctx: ctxRetryOk } = makeCtx(makeTemp());
    ctxRetryOk.describeImages = async () => {
      calls1++;
      if (calls1 === 1) return "Sorry, here are my thoughts in prose!";
      return JSON.stringify([
        { n: 1, moment: "akad", eyes_closed: false, faces_clear: true, smile: true, keep: 9, why: "jelas" },
        { n: 2, moment: "sanding", eyes_closed: false, faces_clear: true, smile: true, keep: 8, why: "cantik" },
        { n: 3, moment: "keluarga", eyes_closed: false, faces_clear: true, smile: true, keep: 7, why: "ramai" },
      ]);
    };
    ctxRetryOk.config.photo_folder = root;
    const res1 = await photoPickTool.execute({ subfolder: "Batch", count: 5 }, ctxRetryOk);
    expect(res1.ok).toBe(true);
    expect(calls1).toBe(2);
    expect((res1.output as { vision_used: boolean; vision_fallback: boolean }).vision_used).toBe(true);
    expect((res1.output as { vision_used: boolean; vision_fallback: boolean }).vision_fallback).toBe(false);

    // Case 2: both calls bad JSON -> falls back to technical score
    let calls2 = 0;
    const { ctx: ctxFallback } = makeCtx(makeTemp());
    ctxFallback.describeImages = async () => {
      calls2++;
      return "still not json";
    };
    ctxFallback.config.photo_folder = root;
    const res2 = await photoPickTool.execute({ subfolder: "Batch", count: 5 }, ctxFallback);
    expect(res2.ok).toBe(true);
    expect(calls2).toBe(2);
    expect((res2.output as { vision_used: boolean; vision_fallback: boolean }).vision_used).toBe(false);
    expect((res2.output as { vision_used: boolean; vision_fallback: boolean }).vision_fallback).toBe(true);
    expect(res2.summary).toContain("fell back to technical score");
  });
});
