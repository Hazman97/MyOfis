import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EditPlan,
  buildCropXExpr,
  candidateWindows,
  cropPath,
  pickHighlights,
  snapModelHighlights,
  type Transcript,
} from "@agent-office/shared";
import { buildEditArgs, ffmpegBin, type VideoProbe } from "../src/video.ts";
import { detectFacesWithWorker, findHighlightsTool, makeShortsTool } from "../src/highlights.ts";
import type { DraftRequest, ToolContext } from "../src/types.ts";

function makeFakeTranscript(durationSec: number): Transcript {
  const words: Transcript["words"] = [];
  let t = 0;
  let sentence = 0;
  while (t < durationSec - 2) {
    sentence++;
    const line = [`Ayat`, `penting`, `nombor`, `${sentence}`, `untuk`, `penonton`, `TikTok.`];
    for (const w of line) {
      words.push({ w, s: Math.round(t * 100) / 100, e: Math.round((t + 0.55) * 100) / 100 });
      t += 0.6;
    }
    t += 0.8; // sentence pause
  }
  return { language: "ms", duration: durationSec, model: "fake", words, silences: [] };
}

describe("Task 053: Highlights + auto reframe + make_shorts", () => {
  test("candidateWindows, snapModelHighlights (drops out-of-range), and pickHighlights", () => {
    const tr = makeFakeTranscript(180);
    const cands = candidateWindows(tr, 15, 45);
    expect(cands.length).toBeGreaterThanOrEqual(3);
    expect(cands.length).toBeLessThanOrEqual(200);
    for (const c of cands) {
      expect(c.duration).toBeGreaterThanOrEqual(15);
      expect(c.duration).toBeLessThanOrEqual(45);
    }

    const snapped = snapModelHighlights(
      [
        { start: cands[0]!.start + 1, end: cands[0]!.end - 1, score: 92, title: "Hook 1", hook_text: "Tengok ni!" },
        { start: cands[2]!.start, end: cands[2]!.end, score: 85, title: "Hook 2", hook_text: "Rahsia nombor 2" },
        // Out-of-video timestamps MUST be dropped
        { start: 500, end: 530, score: 99, title: "Hallucinated" },
        { start: -5, end: 10, score: 95, title: "Negative" },
      ],
      cands,
      180,
    );
    expect(snapped.length).toBe(2);
    expect(snapped[0]!.start).toBe(cands[0]!.start);
    expect(snapped[0]!.end).toBe(cands[0]!.end);
    expect(snapped.some((s) => s.title === "Hallucinated")).toBe(false);

    const picked = pickHighlights(
      [
        { id: "a", start: 0, end: 30, score: 90, title: "A", hook_text: "", reason: "" },
        { id: "b", start: 15, end: 45, score: 88, title: "B overlaps A", hook_text: "", reason: "" },
        { id: "c", start: 50, end: 80, score: 82, title: "C", hook_text: "", reason: "" },
      ],
      5,
    );
    expect(picked.map((p) => p.id)).toEqual(["a", "c"]);
  });

  test("cropPath handles jitter dead-zone, gap hold, scene cut jump, and multi-speaker turns", () => {
    // 1920x1080 -> 9:16 cropW = 606
    const frames = [
      { t: 0, faces: [{ x: 200, y: 200, w: 150, h: 150 }] },
      { t: 0.5, faces: [{ x: 220, y: 200, w: 150, h: 150 }] }, // within 40% dead-zone -> no move
      { t: 1.0, faces: [] }, // gap -> hold
      { t: 1.5, faces: [{ x: 1400, y: 200, w: 150, h: 150 }] }, // scene cut at t=1.4 -> instant jump
    ];
    const track = cropPath(frames, 1920, 1080, 9 / 16, { sceneChanges: [1.4] });
    expect(track.cropW).toBe(606);
    expect(track.cropH).toBe(1080);
    // Jitter at t=0.5 ignored; jump at t=1.5 lands near right side (1475 - 303 = 1172)
    expect(track.keyframes.at(-1)!.x).toBeGreaterThan(1000);

    // Multi-speaker with speakerTurns
    const twoSpeakers = [
      { t: 0, faces: [{ x: 200, y: 200, w: 120, h: 120 }, { x: 1500, y: 200, w: 120, h: 120 }] },
      { t: 2, faces: [{ x: 200, y: 200, w: 120, h: 120 }, { x: 1500, y: 200, w: 120, h: 120 }] },
    ];
    const turnTrack = cropPath(twoSpeakers, 1920, 1080, 9 / 16, {
      speakerTurns: [
        { start: 0, end: 1, side: "left" },
        { start: 1.5, end: 3, side: "right" },
      ],
      maxPanPxPerSec: 1000,
    });
    expect(turnTrack.keyframes[0]!.x).toBeLessThan(200);
    expect(turnTrack.keyframes.at(-1)!.x).toBeGreaterThan(1000);
  });

  test("buildCropXExpr & buildEditArgs emit dynamic crop expression for Clip.reframe", () => {
    const expr = buildCropXExpr([
      { t: 0, x: 100 },
      { t: 2, x: 500 },
    ]);
    expect(expr).toContain("if(between(t,0,2),100+(400)*(t-0)/2,500)");

    const probe: VideoProbe = {
      duration: 10,
      width: 1920,
      height: 1080,
      fps: 30,
      has_audio: false,
      video_codec: "h264",
      size_bytes: 1_000_000,
    };
    const plan = EditPlan.parse({
      clips: [{ video: 1, start: 0, end: 4, reframe: { keyframes: [{ t: 0, x: 100 }, { t: 4, x: 900 }] } }],
      preset: "tiktok_fhd",
      fit: "crop",
      fps: 30,
      name: "reframe_test",
    });
    const args = buildEditArgs(plan, [{ file: "in.mp4", probe, crop: null }], "x264", "out.mp4", null);
    const fc = args[args.indexOf("-filter_complex") + 1]!;
    expect(fc).toContain("crop=606:1080:x='if(between(t,0,4),100+(800)*(t-0)/4,900)':y=0,scale=1080:1920");
  });

  test("missing ONNX in worker falls back cleanly to centre crop with note", async () => {
    const det = await detectFacesWithWorker({
      videoPath: "nonexistent.mp4",
      fps: 2,
      cwd: tmpdir(),
      signal: new AbortController().signal,
    });
    expect(det.fallback).toBe("center");
    expect(det.reason).toBeTruthy();
    expect(det.frames).toEqual([]);
  });

  test("real ffmpeg reframe render keeps a moving white box inside the 9:16 crop", async () => {
    const bin = ffmpegBin();
    if (!bin) return;
    const dir = mkdtempSync(join(tmpdir(), "myofis-053-reframe-"));
    try {
      const run = async (args: string[]) => {
        const p = Bun.spawn([bin, ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
        const code = await p.exited;
        const stderr = await new Response(p.stderr).text();
        if (code !== 0) throw new Error(`ffmpeg failed (${code}): ${stderr.slice(-400)}`);
      };
      // 1280x720 black video with a 120x120 white box moving from x=100 (t=0) to x=1000 (t=2) via overlay
      await run([
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=1280x720:d=2:r=30",
        "-f",
        "lavfi",
        "-i",
        "color=c=white:s=120x120:d=2:r=30",
        "-filter_complex",
        "[0:v][1:v]overlay=x='100+450*t':y=300",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "moving.mp4",
      ]);

      // Reframe follows the box center (x + 60) -> cropW = 404 -> cropX = clamp(boxCenter - 202)
      const track = cropPath(
        [
          { t: 0, faces: [{ x: 100, y: 300, w: 120, h: 120 }] },
          { t: 2, faces: [{ x: 1000, y: 300, w: 120, h: 120 }] },
        ],
        1280,
        720,
        9 / 16,
        { maxPanPxPerSec: 600, deadZone: 0.1 },
      );
      const probe: VideoProbe = { duration: 2, width: 1280, height: 720, fps: 30, has_audio: false, video_codec: "h264", size_bytes: 50_000 };
      const plan = EditPlan.parse({
        clips: [{ video: 1, start: 0, end: 2, reframe: { keyframes: track.keyframes } }],
        preset: "tiktok_fhd",
        fit: "crop",
        fps: 30,
        name: "tracked",
      });
      await run(buildEditArgs(plan, [{ file: "moving.mp4", probe, crop: null }], "x264", "tracked.mp4", null));

      // Check center pixel at t=1.8s: white box should be right inside the cropped 9:16 frame (bright > 180)
      await run(["-y", "-ss", "1.8", "-i", "tracked.mp4", "-frames:v", "1", "-vf", "format=rgb24,crop=10:10:535:955", "-f", "rawvideo", "-pix_fmt", "rgb24", "center.rgb"]);
      const buf = readFileSync(join(dir, "center.rgb"));
      const avgLuma = buf.reduce((a, b) => a + b, 0) / buf.length;
      expect(avgLuma).toBeGreaterThan(180);
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  }, 60_000);

  test("find_highlights + make_shorts on a 3-min lavfi video produces N drafts with set_id & score", async () => {
    const bin = ffmpegBin();
    if (!bin) return;
    const dir = mkdtempSync(join(tmpdir(), "myofis-053-shorts-"));
    try {
      // Fast 3-min (180s) low-res lavfi video so test runs in a few seconds
      const gen = Bun.spawn(
        [bin, "-y", "-f", "lavfi", "-i", "color=c=0x112233:s=320x180:d=180:r=10", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=180", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "long.mp4"],
        { cwd: dir, stdout: "pipe", stderr: "pipe" },
      );
      expect(await gen.exited).toBe(0);

      const tr = makeFakeTranscript(180);
      let savedHighlights: unknown = null;
      const savedDrafts: DraftRequest[] = [];
      let renderCount = 0;

      const ctx: ToolContext = {
        workspace: dir,
        config: {} as ToolContext["config"],
        permissionLevel: "safe",
        signal: new AbortController().signal,
        requestApproval: async () => true,
        emit: () => {},
        agent: { slug: "editor", name: "Editor" },
        gitea: null,
        handoffTargets: [],
        handoff: () => {},
        projectId: "prj_053",
        baselineDir: null,
        uploadArtifact: async (n) => n,
        projectContext: null,
        saveDraft: async (d) => {
          savedDrafts.push(d);
          return { ok: true };
        },
        addFeatureNote: () => {},
        memoryStores: { memory: [], user: [] },
        memoryWriteApproval: false,
        saveMemory: () => {},
        skills: [],
        proposeSkill: () => {},
        searchSessions: async () => [],
        webSearch: async () => [],
        tts: async () => null,
        consult: async () => ({ ok: false, answer: "", error: "unused" }),
        attachments: [{ id: "up_long_053", name: "long.mp4", content_type: "video/mp4" }],
        downloadAttachment: async (_id, dest) => {
          const data = readFileSync(join(dir, "long.mp4"));
          await Bun.write(dest, data);
        },
        uploadVideo: async (_p, name) => ({ id: `up_short_${++renderCount}_${name}`, size: 1000 }),
        renders: [],
        projectData: async () => ({}),
        clipAttach: async () => ({ id: "c", name: "c", content_type: "video/mp4", number: 1 }),
        describeImages: async () =>
          JSON.stringify([
            { start: 0, end: 25, score: 91, title: "Sorotan 1", hook_text: "Tips pertama!", reason: "Hook kuat" },
            { start: 70, end: 95, score: 84, title: "Sorotan 2", hook_text: "Tips kedua!", reason: "Jelas" },
            { start: 400, end: 430, score: 99, title: "Luar video", hook_text: "Drop ini" },
          ]),
        videoData: async (action, params) => {
          if (action === "transcript_get") return { transcript: tr };
          if (action === "highlights_put") {
            savedHighlights = params.highlights;
            return { saved: true };
          }
          if (action === "highlights_get") return { highlights: savedHighlights };
          if (action === "index_get") return { index: null };
          return {};
        },
        siteData: async () => ({}),
        webPost: async () => ({}),
      };

      const found = await findHighlightsTool.execute({ video: 1, count: 2, min_s: 15, max_s: 45 }, ctx);
      expect(found.ok).toBe(true);
      const fOut = found.output as { highlights: { id: string; score: number }[]; dropped_invalid: number };
      expect(fOut.highlights.length).toBe(2);
      expect(fOut.dropped_invalid).toBe(1);

      const made = await makeShortsTool.execute({ video: 1, highlights: "top", count: 2, reframe: "auto", subtitles: true, hook_caption: true }, ctx);
      expect(made.ok).toBe(true);
      const mOut = made.output as { set_id: string; reframe_used: string; warnings: string[]; shorts: unknown[] };
      expect(mOut.set_id).toBe("shorts:up_long_053");
      expect(mOut.reframe_used).toBe("center"); // missing ONNX -> graceful center crop
      expect(mOut.warnings.length).toBeGreaterThan(0);
      expect(savedDrafts.length).toBe(2);
      for (const d of savedDrafts) {
        expect(d.kind).toBe("video");
        expect((d.meta as { set_id?: string; score?: number }).set_id).toBe("shorts:up_long_053");
        expect((d.meta as { score?: number }).score).toBeGreaterThan(80);
      }
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  }, 90_000);
});
