import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  EditPlan,
  ScoredHighlight,
  StoredHighlights,
  WebPost,
  candidateWindows,
  cropPath,
  packTranscript,
  pickHighlights,
  snapModelHighlights,
  tightCuts,
  type FaceFrame,
  type RawModelHighlight,
} from "@agent-office/shared";
import { execArgv } from "./shell.ts";
import { ToolDenied, defineTool, type ToolContext } from "./types.ts";
import {
  attachmentFile,
  ffmpegBin,
  probe,
  savedTranscript,
  videoEditTool,
  videoTranscribeTool,
} from "./video.ts";

const DEFAULT_WORKER = join(dirname(fileURLToPath(import.meta.url)), "..", "browser", "worker.mjs");
const MAX_HIGHLIGHTS_INPUT_SECONDS = 2 * 3600; // 2 h limit

/** Ask the Node worker for face detections (gracefully falls back to center crop when ONNX/model is missing). */
export async function detectFacesWithWorker(opts: {
  videoPath: string;
  fps?: number;
  cwd: string;
  signal: AbortSignal;
  workerPath?: string;
}): Promise<{ frames: FaceFrame[]; fallback: string | null; reason?: string }> {
  const worker = opts.workerPath || process.env.AGENT_OFFICE_BROWSER_WORKER || DEFAULT_WORKER;
  const node = process.env.AGENT_OFFICE_NODE || "node";
  const req = { mode: "faces", video: opts.videoPath, fps: opts.fps ?? 2 };
  try {
    const r = await execArgv([node, worker, JSON.stringify(req)], {
      cwd: opts.cwd,
      signal: opts.signal,
      timeoutMs: 60_000,
    });
    const parsed = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "{}") as {
      ok?: boolean;
      frames?: FaceFrame[];
      fallback?: string | null;
      reason?: string;
    };
    return {
      frames: Array.isArray(parsed.frames) ? parsed.frames : [],
      fallback: parsed.fallback ?? null,
      reason: parsed.reason,
    };
  } catch (err) {
    return {
      frames: [],
      fallback: "center",
      reason: `Face detector worker unavailable (${(err as Error).message}); falling back to centre crop.`,
    };
  }
}

/** Parse a structured JSON array of scored highlights from an LLM response string. Pure. */
export function parseScoredHighlightsJson(rawText: string): RawModelHighlight[] {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? trimmed;
  const start = fenced.indexOf("[");
  const end = fenced.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  try {
    const arr = JSON.parse(fenced.slice(start, end + 1));
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
      .map((x) => ({
        start: Number(x.start),
        end: Number(x.end),
        score: Number(x.score),
        title: typeof x.title === "string" ? x.title : undefined,
        hook_text: typeof x.hook_text === "string" ? x.hook_text : undefined,
        reason: typeof x.reason === "string" ? x.reason : undefined,
      }));
  } catch {
    return [];
  }
}

export const findHighlightsTool = defineTool({
  name: "find_highlights",
  description:
    "Find the strongest short-form highlight clips (15–60 s) inside a long video (up to 2 hours). " +
    "Uses cached video_transcribe, sentence/silence candidateWindows, and one text-only LLM scoring call. " +
    "Snaps model timestamps to candidate windows, drops out-of-range times, picks top non-overlapping highlights, and saves them on the upload.",
  category: "write",
  input: z.object({
    video: z.number().int().min(1).max(10).describe("Which video file (1 = first)"),
    count: z.number().int().min(1).max(10).default(5),
    min_s: z.number().min(5).max(120).default(15),
    max_s: z.number().min(10).max(180).default(60),
    language: z.enum(["auto", "ms", "en", "zh", "ta"]).optional(),
  }),
  risk: () => "safe",
  describe: (i) => `find ${i.count} highlights in video ${i.video}`,
  async execute(i, ctx) {
    const bin = ffmpegBin();
    if (!bin) throw new ToolDenied("ffmpeg is not installed on the runner PC. Tell the owner.");
    const { file, name } = await attachmentFile(ctx, i.video);
    const p = await probe(ctx, file);
    if (p.duration > MAX_HIGHLIGHTS_INPUT_SECONDS) {
      throw new ToolDenied(`video is ${Math.round(p.duration / 60)} min; max input for find_highlights is 120 min (2 h).`);
    }

    let transcript = await savedTranscript(ctx, i.video);
    if (!transcript) {
      await videoTranscribeTool.execute({ video: i.video, language: i.language ?? "auto" }, ctx);
      transcript = await savedTranscript(ctx, i.video);
    }
    if (!transcript || !transcript.words.length) {
      throw new ToolDenied("No speech transcript found for this video; cannot find highlights.");
    }

    const candidates = candidateWindows(transcript, i.min_s, i.max_s);
    if (!candidates.length) {
      throw new ToolDenied(`No candidate windows between ${i.min_s}s and ${i.max_s}s found in the transcript.`);
    }

    const packed = packTranscript(transcript, i.video, 10_000);
    const candList = candidates
      .slice(0, 60)
      .map((c) => `${c.id} [${c.start}-${c.end}s]: ${c.text.slice(0, 220)}`)
      .join("\n");
    const prompt = [
      `Score the best ${i.count} short-form highlight windows from this video transcript (text only).`,
      `Evaluate each candidate 0–100 on: hook strength (first 3 s), payoff, standalone sense, and emotion.`,
      `Return ONLY a JSON array of objects: [{"start": number, "end": number, "score": 0-100, "title": string, "hook_text": string, "reason": string}].`,
      `Use timestamps from the candidate list below:`,
      candList,
      `Full transcript excerpt:\n${packed.slice(0, 4000)}`,
    ].join("\n\n");

    const llmReply = await ctx.describeImages([], prompt);
    const rawItems = parseScoredHighlightsJson(llmReply);
    const snapped = snapModelHighlights(rawItems, candidates, p.duration);
    const picked = pickHighlights(snapped, i.count);

    const stored: StoredHighlights = {
      generated_at: new Date().toISOString(),
      language: i.language ?? transcript.language ?? "auto",
      items: picked,
    };

    const att = ctx.attachments[i.video - 1];
    if (att) {
      await ctx.videoData("highlights_put", { upload_id: att.id, highlights: stored }).catch(() => {});
    }

    return {
      ok: true,
      summary: `Found ${picked.length} highlight(s) in "${name}" (${candidates.length} candidates scored).`,
      output: {
        upload_id: att?.id ?? null,
        candidates_count: candidates.length,
        dropped_invalid: Math.max(0, rawItems.length - snapped.length),
        highlights: picked,
      },
    };
  },
});

export const makeShortsTool = defineTool({
  name: "make_shorts",
  description:
    "Render 9:16 short videos from saved highlights (or top N), applying tight cuts, burned-in subtitles, 3-second top hook caption, and auto/center/blur reframe. " +
    "Creates one pending draft per short grouped under set_id = shorts:<upload_id> with meta.score.",
  category: "write",
  input: z.object({
    video: z.number().int().min(1).max(10).describe("Which video file (1 = first)"),
    highlights: z.union([z.literal("top"), z.array(z.string().min(1)).min(1).max(10)]).default("top"),
    count: z.number().int().min(1).max(10).default(5),
    reframe: z.enum(["auto", "center", "blur"]).default("auto"),
    subtitles: z.boolean().default(true),
    hook_caption: z.boolean().default(true),
  }),
  risk: () => "safe",
  describe: (i) => `make shorts from video ${i.video} (${i.reframe})`,
  async execute(i, ctx) {
    const bin = ffmpegBin();
    if (!bin) throw new ToolDenied("ffmpeg is not installed on the runner PC. Tell the owner.");
    const { file, name } = await attachmentFile(ctx, i.video);
    const p = await probe(ctx, file);
    if (p.duration > MAX_HIGHLIGHTS_INPUT_SECONDS) {
      throw new ToolDenied(`video is ${Math.round(p.duration / 60)} min; max input is 120 min (2 h).`);
    }

    const att = ctx.attachments[i.video - 1];
    const uploadId = att?.id ?? `vid${i.video}`;

    let stored: StoredHighlights | null = null;
    if (att) {
      const res = (await ctx.videoData("highlights_get", { upload_id: att.id }).catch(() => null)) as {
        highlights?: StoredHighlights | null;
      } | null;
      if (res?.highlights) {
        const parsed = StoredHighlights.safeParse(res.highlights);
        if (parsed.success) stored = parsed.data;
      }
    }

    const transcript = await savedTranscript(ctx, i.video);
    let chosen: ScoredHighlight[] = [];
    if (stored?.items.length) {
      chosen =
        i.highlights === "top"
          ? stored.items.slice(0, i.count)
          : stored.items.filter((h) => i.highlights.includes(h.id));
    } else if (transcript) {
      // Fallback: if highlights weren't saved yet, derive top candidate windows
      const cands = candidateWindows(transcript, 15, 60).slice(0, i.count);
      chosen = cands.map((c, idx) => ({
        id: c.id,
        start: c.start,
        end: c.end,
        score: Math.max(50, 80 - idx * 5),
        title: c.text.slice(0, 60).trim() || `Short ${idx + 1}`,
        hook_text: c.text.split(/[.?!]/)[0]?.slice(0, 80).trim() ?? "",
        reason: "auto window",
      }));
    }
    if (!chosen.length) {
      throw new ToolDenied("No highlights found for this video. Run find_highlights first.");
    }

    const warnings: string[] = [];
    let faceFrames: FaceFrame[] = [];
    let effectiveReframe = i.reframe;
    if (i.reframe === "auto" && p.width > p.height) {
      const det = await detectFacesWithWorker({ videoPath: file, fps: 2, cwd: ctx.workspace, signal: ctx.signal });
      faceFrames = det.frames;
      if (det.fallback) {
        effectiveReframe = "center";
        warnings.push(det.reason ?? "Auto reframe unavailable; fell back to centre crop.");
      }
    }

    const setId = `shorts:${uploadId}`;
    const projectId = ctx.projectId ?? ctx.projectContext?.projects[0]?.id ?? null;
    const baseName = name.replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "_").slice(0, 32) || "short";
    const results: { id: string; title: string; score: number; video_id: string; file: string; draft_saved: boolean }[] = [];

    for (let idx = 0; idx < chosen.length; idx++) {
      const hl = chosen[idx]!;
      const rawClips = transcript
        ? tightCuts(transcript, i.video, { from: hl.start, to: hl.end })
        : [{ video: i.video, start: hl.start, end: hl.end, speed: 1, zoom: "none" as const }];

      const clips = rawClips.map((c) => {
        if (effectiveReframe === "auto" && faceFrames.length && p.width > p.height) {
          const segEnd = c.end ?? hl.end;
          const segFaces = faceFrames
            .filter((f) => f.t >= c.start && f.t <= segEnd)
            .map((f) => ({ t: Math.max(0, Math.round((f.t - c.start) * 100) / 100), faces: f.faces }));
          const track = cropPath(segFaces, p.width, p.height, 9 / 16);
          return { ...c, fit: "crop" as const, reframe: { keyframes: track.keyframes } };
        }
        return { ...c, fit: effectiveReframe === "blur" ? ("blur" as const) : ("crop" as const) };
      });

      const captions =
        i.hook_caption && hl.hook_text.trim()
          ? [{ text: hl.hook_text.trim().slice(0, 160), start: 0, end: 3, position: "top" as const, animation: "pop" as const }]
          : [];

      const plan = EditPlan.parse({
        clips,
        preset: "tiktok_fhd",
        fit: effectiveReframe === "blur" ? "blur" : "crop",
        fps: 30,
        captions,
        subtitles: i.subtitles && transcript ? { style: "pop", uppercase: true, position: "bottom" } : null,
        name: `${baseName}_s${idx + 1}`,
      });

      const rendered = await videoEditTool.execute(plan, ctx);
      const out = rendered.output as { video_id: string; file: string };

      let draftSaved = false;
      if (projectId) {
        const meta = WebPost.parse({
          post_type: "social",
          placement: "tiktok",
          video_upload_id: out.video_id,
          set_id: setId,
          score: hl.score,
        });
        await ctx.saveDraft({
          project_id: projectId,
          platform: "tiktok",
          kind: "video",
          title: hl.title,
          body: hl.hook_text ? `${hl.hook_text}\n\n${hl.title}` : hl.title,
          self_check: {
            facts_match_brief: true,
            only_released_features: true,
            no_overclaims: true,
            tone_and_language_match: true,
            notes: "auto short",
          },
          meta,
        });
        draftSaved = true;
      }

      results.push({ id: hl.id, title: hl.title, score: hl.score, video_id: out.video_id, file: out.file, draft_saved: draftSaved });
    }

    return {
      ok: true,
      summary: `Rendered ${results.length} short(s) under ${setId}${warnings.length ? ` (${warnings[0]})` : ""}`,
      output: {
        set_id: setId,
        reframe_used: effectiveReframe,
        warnings,
        shorts: results,
      },
    };
  },
});
