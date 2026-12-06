import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ExplainerScript,
  validateExplainerFacts,
  validateExplainerScript,
  validateNumbersInFactSheet,
  buildComposition,
  buildHookSceneHtml,
  renderInfographicHtml,
  resolveBeatTimes,
  EditPlan,
  VIDEO_PRESETS,
  finishedSeconds,
  subtitleCues,
  type ExplainerScene,
  type Transcript,
  type TranscriptWord,
  type RenderInfo,
} from "@agent-office/shared";
import { defineTool, ToolDenied, type ToolContext } from "./types.ts";
import { withGpuLock } from "./gpuLock.ts";
import {
  captionsAss,
  ffmpegBin,
  mediaDir,
  parseWhisperJson,
  probe,
  round2,
  spawn,
  videoReviewTool,
  whisperBinary,
  whisperModel,
  type Encoder,
} from "./video.ts";
import { buildHyperframesArgs, hyperframesBinary, spawnMotion } from "./motion.ts";
import {
  buildExplainerAudioFilter,
  buildXfadeTransitions,
  discoverExplainerAudio,
  kineticCaptionsAss,
  revealCaptionsAss,
  type SfxCue,
} from "./explainerMotion.ts";

/** Load offline OFL vendored fonts for `paper` theme (DM Serif Display + Bebas Neue). Zero network calls. */
function loadPaperFontsCss(): string {
  const fontsRoot = fileURLToPath(new URL("../../../assets/fonts", import.meta.url));
  const specs = [
    { family: "DM Serif Display", file: join(fontsRoot, "dm-serif-display", "400.woff2"), weight: 400 },
    { family: "Bebas Neue", file: join(fontsRoot, "bebas-neue", "400.woff2"), weight: 400 },
  ];
  const rules: string[] = [];
  for (const s of specs) {
    if (!existsSync(s.file)) continue;
    const b64 = readFileSync(s.file).toString("base64");
    rules.push(
      `@font-face { font-family: "${s.family}"; font-style: normal; font-weight: ${s.weight}; src: url("data:font/woff2;base64,${b64}") format("woff2"); }`,
    );
  }
  return rules.join("\n");
}

export * from "./explainerMotion.ts";

export type ExplainerRenderMode = "hyperframes" | "frames" | "static";

/**
 * Render one HTML composition (`index.html` with `window.__timelines.main.seek(t)`) to a 1080×1920 30fps MP4.
 * Order (Task 086 Part A):
 *   1. HyperFrames CLI (if installed and succeeds)
 *   2. Seek-capture via Playwright browser worker (`{ mode: "frames" }` piped to ffmpeg)
 *   3. Static screenshot + slow zoompan (last resort, emits "tanpa animasi")
 */
export async function renderSceneVisual(opts: {
  htmlPath: string;
  outMp4: string;
  workDir: string;
  duration: number;
  ffmpeg: string;
  signal: AbortSignal;
  emit?: ToolContext["emit"];
  label?: string;
}): Promise<ExplainerRenderMode> {
  const { htmlPath, outMp4, workDir, duration, ffmpeg, signal, emit, label = "babak" } = opts;

  if (signal.aborted) throw signal.reason ?? new Error("aborted");

  // 1. HyperFrames (optional, when CLI is installed)
  const hfBin = hyperframesBinary();
  if (hfBin) {
    try {
      const hfArgs = buildHyperframesArgs(hfBin, htmlPath, outMp4, { fps: 30, width: 1080, height: 1920 });
      const r = await spawnMotion(hfArgs, workDir, signal, undefined, Math.max(90_000, Math.ceil(duration * 20_000)));
      if (r.code === 0 && existsSync(outMp4)) {
        return "hyperframes";
      }
    } catch (err) {
      if (signal.aborted) throw err;
      // fall through to seek capture
    }
  }

  if (signal.aborted) throw signal.reason ?? new Error("aborted");

  // 2. Seek capture via browser worker (`mode: "frames"`) -> ffmpeg image2pipe
  const workerPath = fileURLToPath(new URL("../browser/worker.mjs", import.meta.url));
  const nodeBin = process.platform === "win32" ? "node.exe" : "node";
  const frameTimeout = Math.max(90_000, Math.ceil(duration * 18_000));
  const framesReq = JSON.stringify({
    mode: "frames",
    html_path: htmlPath,
    out_mp4: outMp4,
    ffmpeg,
    fps: 30,
    duration,
    width: 1080,
    height: 1920,
    timeout_ms: frameTimeout,
  });
  try {
    const fRes = await spawn([nodeBin, workerPath, framesReq], workDir, signal, undefined, frameTimeout + 15_000, true);
    if (fRes.code === 0 && existsSync(outMp4)) {
      return "frames";
    }
  } catch (err) {
    if (signal.aborted) throw err;
    // fall through to static fallback
  }

  if (signal.aborted) throw signal.reason ?? new Error("aborted");

  // 3. Static screenshot + slow zoompan (last resort)
  emit?.({
    type: "agent.thinking",
    payload: { summary: `Render ${label}: jatuh balik ke mod statik (tanpa animasi)` },
  });
  const pngPath = join(workDir, `static-fallback.png`);
  const reqJson = JSON.stringify({
    url: `${pathToFileURL(htmlPath).href}?t=${duration}`,
    screenshot_path: pngPath,
    viewport: { width: 1080, height: 1920 },
    timeout_ms: 30_000,
  });
  const wRes = await spawn([nodeBin, workerPath, reqJson], workDir, signal, undefined, 45_000, true);
  if (signal.aborted) throw signal.reason ?? new Error("aborted");
  if (wRes.code !== 0 || !existsSync(pngPath)) {
    throw new ToolDenied(`Gagal merender grafik ${label} melalui browser worker: ${wRes.stderr || wRes.stdout}`);
  }
  const frames = Math.max(30, Math.ceil(duration * 30));
  const animRes = await spawn(
    [
      ffmpeg,
      "-hide_banner",
      "-nostdin",
      "-y",
      "-loop",
      "1",
      "-i",
      pngPath,
      "-vf",
      `zoompan=z='min(zoom+0.0006,1.06)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30,format=yuv420p`,
      "-t",
      String(duration),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      outMp4,
    ],
    workDir,
    signal,
    undefined,
    60_000,
    true,
  );
  if (animRes.code !== 0 || !existsSync(outMp4)) {
    throw new ToolDenied(`Gagal menganimasikan grafik ${label}: ${animRes.stderr.slice(-400)}`);
  }
  return "static";
}

/**
 * Render multiple HTML scenes in a single Chromium browser process (`mode: "frames"` batch)
 * to eliminate per-scene browser startup overhead (086-review M5).
 */
async function renderScenesBatch(opts: {
  scenes: { htmlPath: string; outMp4: string; duration: number; staticAfter?: number }[];
  workDir: string;
  ffmpeg: string;
  signal: AbortSignal;
}): Promise<boolean> {
  if (!opts.scenes.length) return true;
  if (opts.signal.aborted) throw opts.signal.reason ?? new Error("aborted");
  const workerPath = fileURLToPath(new URL("../browser/worker.mjs", import.meta.url));
  const nodeBin = process.platform === "win32" ? "node.exe" : "node";
  const totalDur = opts.scenes.reduce((a, s) => a + s.duration, 0);
  const timeoutMs = Math.max(120_000, Math.ceil(totalDur * 18_000));
  const req = JSON.stringify({
    mode: "frames",
    scenes: opts.scenes.map((s) => ({
      html_path: s.htmlPath,
      out_mp4: s.outMp4,
      duration: s.duration,
      ...(typeof s.staticAfter === "number" ? { static_after: s.staticAfter } : {}),
    })),
    ffmpeg: opts.ffmpeg,
    fps: 30,
    width: 1080,
    height: 1920,
    timeout_ms: timeoutMs,
  });
  try {
    const res = await spawn([nodeBin, workerPath, req], opts.workDir, opts.signal, undefined, timeoutMs + 20_000, true);
    if (res.code !== 0) return false;
    return opts.scenes.every((s) => existsSync(s.outMp4));
  } catch (err) {
    if (opts.signal.aborted) throw err;
    return false;
  }
}

/**
 * Render a quick <= 6 s silent motion preview of Scene 1 (for the "Pratonton gerakan" button on script-review cards).
 */
export async function renderScenePreviewMp4(opts: {
  scene: ExplainerScene;
  workDir: string;
  outMp4: string;
  duration?: number;
  accentColor?: string;
  signal?: AbortSignal;
}): Promise<{ mp4Path: string; renderMode: ExplainerRenderMode; duration: number }> {
  const ffmpeg = ffmpegBin();
  if (!ffmpeg) throw new Error("ffmpeg tidak dipasang pada komputer ini.");
  const dur = Math.max(2, Math.min(6, opts.duration ?? 4.5));
  mkdirSync(opts.workDir, { recursive: true });
  const htmlPath = join(opts.workDir, "preview.html");
  const html = renderInfographicHtml(opts.scene.visual, {
    durationSeconds: dur,
    accentColor: opts.accentColor,
  });
  writeFileSync(htmlPath, html, "utf8");
  const renderMode = await renderSceneVisual({
    htmlPath,
    outMp4: opts.outMp4,
    workDir: opts.workDir,
    duration: dur,
    ffmpeg,
    signal: opts.signal ?? new AbortController().signal,
    label: "pratonton babak 1",
  });
  return { mp4Path: opts.outMp4, renderMode, duration: dur };
}

/**
 * Task 029 + Task 086: Tech explainer video rendering tool (`explainer_render`).
 * Assembles opening Hook (0.0–1.5s) + 1..8 animated infographic scenes into a 1080×1920 TikTok/Reels video with:
 * - Deterministic seek-capture animation (or HyperFrames when installed, static fallback last)
 * - Hub voice-over (TTS) in Malay per scene (or silent fallback)
 * - Word-level kinetic ASS captions (accent highlight on spoken word, numbers, and on_screen keywords)
 * - Rotating ffmpeg xfade transitions (slideleft / smoothup / zoomin, fade on last)
 * - Optional background music (ducked under voice) + whoosh/pop SFX from owner's audio folder
 */
export const explainerRenderTool = defineTool({
  name: "explainer_render",
  description:
    "Render an animated infographic tech explainer video (30–75s, 1080×1920) from a structured ExplainerScript. " +
    "Generates Malay voice-over via hub TTS, animated motion visuals (spectrum, compare table, bar chart, big stat, timeline, diagram), " +
    "kinetic word-highlighted captions, rotating xfade transitions, and optional music/SFX.",
  category: "write",
  input: ExplainerScript,
  risk: () => "safe",
  describe: (i) => `render tech explainer video: "${i.topic}" (${i.scenes.length} scenes)`,
  async execute(rawScript, ctx) {
    const ffmpeg = ffmpegBin();
    if (!ffmpeg) throw new ToolDenied("ffmpeg is not installed on the runner PC. Tell the owner.");

    // 087-review H1: inherit format/theme from job.input when the script omits them, before validation.
    const ji = ctx.jobInput ?? {};
    const jReq = ji.explainer_request && typeof ji.explainer_request === "object" ? (ji.explainer_request as Record<string, unknown>) : null;
    const rawFmt = ji.format ?? jReq?.format;
    const inheritedFormat = rawFmt === "short" || rawFmt === "story" ? rawFmt : undefined;
    const rawThm = ji.theme ?? jReq?.theme;
    const inheritedTheme = rawThm === "glow" || rawThm === "paper" || rawThm === "clean" ? rawThm : undefined;
    const script = {
      ...rawScript,
      format: rawScript.format ?? inheritedFormat,
      theme: rawScript.theme ?? inheritedTheme,
    };

    // 1. Script validation
    const vRes = validateExplainerScript(script);
    if (!vRes.valid) {
      throw new ToolDenied(`Script validation failed: ${vRes.errors.join("; ")}`);
    }

    // 2. Fact sheet & pillar policy verification
    const factCheck = validateNumbersInFactSheet(script);
    const policyCheck = validateExplainerFacts(script);
    if (!policyCheck.ok) {
      throw new ToolDenied(
        `Fact/policy check failed: ${policyCheck.errors.join("; ")}. Verify with web_fetch and fix the script before rendering.`,
      );
    }

    const dir = mediaDir(ctx);
    const sessionDir = join(dir, `explainer-${Date.now()}`);
    mkdirSync(sessionDir, { recursive: true });

    ctx.emit({
      type: "agent.thinking",
      payload: { summary: `Mula bina video penerangan beranimasi: "${script.topic}" (${script.scenes.length} babak)` },
    });

    interface SceneClipInfo {
      videoPath: string;
      audioPath: string | null;
      duration: number;
      transcript: Transcript;
      template: string;
      onScreen: string;
      isNewSection?: boolean;
      stampTimes?: number[];
    }

    const pc = ctx.projectContext;
    const proj = pc?.projects.length
      ? pc.projects.find((x) => x.id === ctx.projectId) ?? pc.projects[0]
      : undefined;
    const brand = proj?.brief?.brand;
    const theme = script.theme ?? brand?.video?.explainer_theme ?? "clean";
    const fontFaceCss = theme === "paper" ? loadPaperFontsCss() : "";
    const brandAccent = brand?.colors?.accent && /^#[0-9a-fA-F]{6}$/.test(brand.colors.accent) ? brand.colors.accent : undefined;
    const accentHex = brandAccent ?? (theme === "paper" ? "#B91C1C" : "#FFE600");
    const musicVolumeDb = typeof brand?.video?.music_volume === "number" ? brand.video.music_volume : -20;
    const brandProjectName = proj?.name?.trim() || brand?.handle?.trim() || undefined;

    const sceneClips: SceneClipInfo[] = [];
    let voiceSynthesized = false;
    let overallRenderMode: ExplainerRenderMode = "frames";
    const modesUsed = new Set<ExplainerRenderMode>();

    // Pass 1: Synthesize TTS & compute exact durations/words for all scenes up-front so progress bar + section ticks are exact.
    const preparedScenes: {
      scene: ExplainerScene;
      audioFile: string | null;
      audioDur: number;
      sceneDur: number;
      words: TranscriptWord[];
    }[] = [];

    for (let sIdx = 0; sIdx < script.scenes.length; sIdx++) {
      const scene = script.scenes[sIdx]!;
      let audioFile: string | null = null;
      let audioDur = 0;
      try {
        audioFile = await ctx.tts(scene.narration);
      } catch (err) {
        ctx.emit({
          type: "agent.thinking",
          payload: { summary: `TTS hub tidak tersedia untuk babak ${sIdx + 1}: ${(err as Error).message}` },
        });
      }
      if (audioFile && existsSync(audioFile)) {
        try {
          const pr = await probe(ctx, audioFile);
          audioDur = pr.duration;
          voiceSynthesized = true;
        } catch {
          audioDur = 0;
        }
      }
      const sceneDur =
        audioDur > 0
          ? round2(audioDur + 0.3)
          : Math.max(4, round2(scene.narration.trim().split(/\s+/).length / 2.3));
      const words = await extractWords(ctx, audioFile, scene.narration, 0, audioDur > 0 ? audioDur : sceneDur);
      preparedScenes.push({ scene, audioFile, audioDur, sceneDur, words });
    }

    const hookDuration = script.hook?.trim() ? 0.9 : 0;
    const estDurations = [
      ...(hookDuration > 0 ? [hookDuration] : []),
      ...preparedScenes.map((p) => p.sceneDur),
    ];
    const estXfade = buildXfadeTransitions(estDurations, 0.3);
    const estTotalSec = Math.max(1, estXfade.totalDuration);
    const estOffsets: number[] = [0];
    for (let i = 1; i < estDurations.length; i++) {
      estOffsets.push(estXfade.steps[i - 1]!.offset);
    }
    const sectionStartFractions: number[] = [];
    let prevEstSection: string | null = null;
    for (let sIdx = 0; sIdx < preparedScenes.length; sIdx++) {
      const secName = preparedScenes[sIdx]!.scene.section?.trim() || "";
      if (secName && secName !== prevEstSection) {
        prevEstSection = secName;
        const offsetIdx = hookDuration > 0 ? sIdx + 1 : sIdx;
        sectionStartFractions.push((estOffsets[offsetIdx] ?? 0) / estTotalSec);
      }
    }
    const headerInfo =
      theme === "paper" || script.episode
        ? { ...(brandProjectName ? { projectName: brandProjectName } : {}), ...(script.episode ? { episode: script.episode } : {}) }
        : undefined;

    // 3. Build HTML files for Hook + all content scenes up-front, then render them in ONE Chromium batch (086-review M5)
    interface PendingVisual {
      kind: "hook" | "scene";
      sIdx: number;
      workDir: string;
      htmlPath: string;
      rawMp4: string;
      duration: number;
      staticAfter?: number;
      isNewSection?: boolean;
      stampTimes?: number[];
      label: string;
    }
    const pendingVisuals: PendingVisual[] = [];

    const hookScene = buildHookSceneHtml(script.hook, {
      durationSeconds: 0.9,
      accentColor: brandAccent,
      theme,
      fontFaceCss,
      header: headerInfo,
      progress: theme === "paper" || script.format === "story" ? { sceneStartSec: 0, totalVideoSec: estTotalSec, sectionStartFractions } : undefined,
    });
    if (hookScene) {
      const hookDir = join(sessionDir, "scene-0-hook");
      mkdirSync(hookDir, { recursive: true });
      const hookHtml = join(hookDir, "index.html");
      writeFileSync(hookHtml, hookScene.html, "utf8");
      pendingVisuals.push({
        kind: "hook",
        sIdx: -1,
        workDir: hookDir,
        htmlPath: hookHtml,
        rawMp4: join(hookDir, "hook-raw.mp4"),
        duration: hookScene.durationSeconds,
        label: "hook pembuka",
      });
    }

    let activeSection: string | null = null;
    for (let sIdx = 0; sIdx < preparedScenes.length; sIdx++) {
      const { scene, audioDur, sceneDur, words } = preparedScenes[sIdx]!;
      const sceneSubDir = join(sessionDir, `scene-${sIdx + 1}`);
      mkdirSync(sceneSubDir, { recursive: true });

      const trimmedSec = scene.section?.trim() || "";
      const hasNewSection = Boolean(trimmedSec) && trimmedSec !== activeSection;
      const sectionCarryOver = !hasNewSection && Boolean(activeSection);
      if (hasNewSection) activeSection = trimmedSec;

      const minBeatGap = script.format === "story" ? 1.5 : 0.15;
      const beatTimes = scene.beats?.length ? resolveBeatTimes(scene.beats, words, sceneDur, minBeatGap) : [];
      const timedBeats = (scene.beats ?? []).map((b, i) => ({
        time: beatTimes[i] ?? 0,
        action: b.show,
        section: b.section,
      }));
      const stampTimes = timedBeats.filter((b) => b.action.kind === "stamp").map((b) => b.time);
      const offsetIdx = hookDuration > 0 ? sIdx + 1 : sIdx;

      ctx.emit({
        type: "agent.thinking",
        payload: {
          summary: `Babak ${sIdx + 1}/${script.scenes.length} [${scene.visual.template}]: ${sceneDur}s ${audioDur > 0 ? "(ada suara)" : "(tanpa suara)"}`,
        },
      });

      // A frozen tail would also freeze the progress bar (paper theme / story format), so only freeze without one.
      const hasProgressBar = theme === "paper" || script.format === "story";
      const html = renderInfographicHtml(scene.visual, {
        durationSeconds: sceneDur,
        accentColor: brandAccent,
        theme,
        section: activeSection,
        sectionCarryOver,
        beats: timedBeats,
        factSheet: script.fact_sheet,
        sceneId: scene.id,
        header: headerInfo,
        progress: hasProgressBar
            ? { sceneStartSec: estOffsets[offsetIdx] ?? 0, totalVideoSec: estTotalSec, sectionStartFractions }
            : undefined,
        fontFaceCss,
      });

      const htmlPath = join(sceneSubDir, "index.html");
      writeFileSync(htmlPath, html, "utf8");
      const lastBeatT = timedBeats.length ? Math.max(...timedBeats.map((b) => b.time)) : 0;
      const staticAfter =
        theme === "glow" || hasProgressBar
          ? undefined
          : timedBeats.length
            ? round2(Math.min(sceneDur, Math.max(sceneDur * 0.76, lastBeatT + 0.85)))
            : round2(sceneDur * 0.76);
      pendingVisuals.push({
        kind: "scene",
        sIdx,
        workDir: sceneSubDir,
        htmlPath,
        rawMp4: join(sceneSubDir, `scene-${sIdx + 1}-raw.mp4`),
        duration: sceneDur,
        ...(staticAfter && staticAfter < sceneDur ? { staticAfter } : {}),
        isNewSection: hasNewSection,
        stampTimes,
        label: `babak ${sIdx + 1}`,
      });
    }

    const hfInstalled = Boolean(hyperframesBinary());
    let batchOk = false;
    if (!hfInstalled && pendingVisuals.length > 0) {
      batchOk = await renderScenesBatch({
        scenes: pendingVisuals.map((pv) => ({
          htmlPath: pv.htmlPath,
          outMp4: pv.rawMp4,
          duration: pv.duration,
          ...(typeof pv.staticAfter === "number" ? { staticAfter: pv.staticAfter } : {}),
        })),
        workDir: sessionDir,
        ffmpeg,
        signal: ctx.signal,
      });
      if (batchOk) modesUsed.add("frames");
    }

    if (!batchOk) {
      for (const pv of pendingVisuals) {
        if (ctx.signal.aborted) throw ctx.signal.reason ?? new Error("aborted");
        if (existsSync(pv.rawMp4)) {
          // The batch may have died while writing this file: keep it only if it is (nearly) full length.
          const got = await probe(ctx, pv.rawMp4).catch(() => ({ duration: 0 }));
          if ((got.duration ?? 0) >= pv.duration - 0.25) {
            modesUsed.add("frames");
            continue;
          }
          rmSync(pv.rawMp4, { force: true });
        }
        const mode = await renderSceneVisual({
          htmlPath: pv.htmlPath,
          outMp4: pv.rawMp4,
          workDir: pv.workDir,
          duration: pv.duration,
          ffmpeg,
          signal: ctx.signal,
          emit: ctx.emit,
          label: pv.label,
        });
        modesUsed.add(mode);
      }
    }

    // 3b. Mux audio (TTS or silent track) for hook + each scene
    for (const pv of pendingVisuals) {
      if (pv.kind === "hook") {
        const hookMuxedMp4 = join(sessionDir, "scene-0-hook-muxed.mp4");
        const muxHook = await spawn(
          [
            ffmpeg,
            "-hide_banner",
            "-nostdin",
            "-y",
            "-i",
            pv.rawMp4,
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=48000:cl=stereo",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-t",
            String(pv.duration),
            hookMuxedMp4,
          ],
          sessionDir,
          ctx.signal,
          undefined,
          60_000,
          true,
        );
        if (muxHook.code === 0 && existsSync(hookMuxedMp4)) {
          const hp = await probe(ctx, hookMuxedMp4);
          sceneClips.push({
            videoPath: hookMuxedMp4,
            audioPath: null,
            duration: hp.duration || pv.duration,
            transcript: { language: script.language ?? "ms", duration: hp.duration || pv.duration, model: "hook", words: [] },
            template: "hook",
            onScreen: script.hook,
          });
        }
        continue;
      }

      const sIdx = pv.sIdx;
      const { scene, audioFile, sceneDur, words } = preparedScenes[sIdx]!;
      const sceneMuxedMp4 = join(sessionDir, `scene-${sIdx + 1}-muxed.mp4`);
      if (audioFile && existsSync(audioFile)) {
        const muxRes = await spawn(
          [
            ffmpeg,
            "-hide_banner",
            "-nostdin",
            "-y",
            "-i",
            pv.rawMp4,
            "-i",
            audioFile,
            "-filter_complex",
            `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_dur=${sceneDur}[a]`,
            "-map",
            "0:v",
            "-map",
            "[a]",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-t",
            String(sceneDur),
            sceneMuxedMp4,
          ],
          sessionDir,
          ctx.signal,
          undefined,
          60_000,
          true,
        );
        if (muxRes.code !== 0 || !existsSync(sceneMuxedMp4)) {
          throw new ToolDenied(`Gagal menggabungkan audio babak ${sIdx + 1}: ${muxRes.stderr.slice(-400)}`);
        }
      } else {
        const muxRes = await spawn(
          [
            ffmpeg,
            "-hide_banner",
            "-nostdin",
            "-y",
            "-i",
            pv.rawMp4,
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=48000:cl=stereo",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-t",
            String(sceneDur),
            sceneMuxedMp4,
          ],
          sessionDir,
          ctx.signal,
          undefined,
          60_000,
          true,
        );
        if (muxRes.code !== 0 || !existsSync(sceneMuxedMp4)) {
          throw new ToolDenied(`Gagal menambah trek audio senyap babak ${sIdx + 1}: ${muxRes.stderr.slice(-400)}`);
        }
      }

      const sceneProbe = await probe(ctx, sceneMuxedMp4);
      sceneClips.push({
        videoPath: sceneMuxedMp4,
        audioPath: audioFile,
        duration: sceneProbe.duration || sceneDur,
        transcript: { language: script.language ?? "ms", duration: sceneProbe.duration || sceneDur, model: "whisper", words },
        template: scene.visual.template,
        onScreen: scene.on_screen,
        isNewSection: pv.isNewSection,
        stampTimes: pv.stampTimes,
      });
    }

    // Resolve overall render mode: hyperframes > frames > static (if any scene fell back to static, report static)
    if (modesUsed.has("static")) overallRenderMode = "static";
    else if (modesUsed.has("frames")) overallRenderMode = "frames";
    else if (modesUsed.has("hyperframes")) overallRenderMode = "hyperframes";

    // 4. Assemble with Part E rotating xfade + Part C kinetic captions + Part G optional music/SFX
    const safeTopic = script.topic.replace(/[^\p{L}\p{N}]+/gu, "_").slice(0, 40) || "explainer";
    const finalMp4Name = `explainer-${safeTopic}.mp4`;
    const finalMp4Path = join(dir, finalMp4Name);

    const clipDurations = sceneClips.map((sc) => sc.duration);
    const sectionBreaks =
      script.format === "story"
        ? sceneClips.slice(1).map((sc) => Boolean(sc.isNewSection))
        : undefined;
    const xfade = buildXfadeTransitions(clipDurations, 0.3, sectionBreaks ? { sectionBreaks } : {});

    // Compute exact global start offset of each clip after xfade overlaps
    const clipStartOffsets: number[] = [0];
    for (let i = 1; i < sceneClips.length; i++) {
      clipStartOffsets.push(xfade.steps[i - 1]!.offset);
    }

    // Global word timings + keywords for Part C kinetic captions
    const globalWords: TranscriptWord[] = [];
    const keywords: string[] = [];
    sceneClips.forEach((sc, idx) => {
      const off = clipStartOffsets[idx] ?? 0;
      if (sc.onScreen) keywords.push(sc.onScreen);
      for (const w of sc.transcript.words) {
        globalWords.push({ w: w.w, s: round2(off + w.s), e: round2(off + w.e) });
      }
    });

    const captionMode = script.captions ?? (theme === "paper" ? "reveal" : "kinetic");
    const assName = `${safeTopic}-subtitles.ass`;
    let hasAss = false;
    if (captionMode !== "off" && globalWords.length > 0) {
      if (captionMode === "reveal") {
        writeFileSync(
          join(dir, assName),
          revealCaptionsAss(globalWords, VIDEO_PRESETS.tiktok_fhd, { accentHex, keywords, theme }),
          "utf8",
        );
        hasAss = true;
      } else if (captionMode === "kinetic") {
        writeFileSync(
          join(dir, assName),
          kineticCaptionsAss(globalWords, VIDEO_PRESETS.tiktok_fhd, { accentHex, keywords }),
          "utf8",
        );
        hasAss = true;
      } else {
        const plainPlan = EditPlan.parse({
          preset: "tiktok_fhd",
          name: safeTopic,
          fit: "crop",
          fps: 30,
          transition: sceneClips.length > 1 ? { type: "fade", seconds: 0.3 } : { type: "none", seconds: 0 },
          subtitles: { style: "pop", position: "bottom", max_words: 3 },
          clips: sceneClips.map((_, idx) => ({ video: idx + 1, start: 0, speed: 1, zoom: "none" as const })),
        });
        const transcripts: Record<number, Transcript> = {};
        const durs: Record<number, number> = {};
        sceneClips.forEach((sc, idx) => {
          transcripts[idx + 1] = sc.transcript;
          durs[idx + 1] = sc.duration;
        });
        const cues = subtitleCues(plainPlan, transcripts, durs).map((c) => ({
          text: c.text,
          start: c.start,
          end: c.end,
          position: "bottom" as const,
          animation: "pop" as const,
        }));
        if (cues.length > 0) {
          writeFileSync(join(dir, assName), captionsAss(cues, VIDEO_PRESETS.tiktok_fhd, cues.length), "utf8");
          hasAss = true;
        }
      }
    }

    // Part G: Discover optional music & SFX from owner's audio folder
    const audioAssets = script.music !== false ? discoverExplainerAudio() : { musicPath: null, whooshPath: null, popPath: null };

    const assembleVideo = async (useAudioExtras: boolean) => {
      const inputs: string[] = [];
      for (const sc of sceneClips) {
        inputs.push("-i", sc.videoPath);
      }

      let nextInputIdx = sceneClips.length;
      let musicInputIdx: number | null = null;
      const sfxCues: SfxCue[] = [];

      if (useAudioExtras && audioAssets.musicPath && existsSync(audioAssets.musicPath)) {
        inputs.push("-stream_loop", "-1", "-i", audioAssets.musicPath);
        musicInputIdx = nextInputIdx++;
      }
      if (useAudioExtras && audioAssets.whooshPath && existsSync(audioAssets.whooshPath)) {
        for (const step of xfade.steps) {
          inputs.push("-i", audioAssets.whooshPath);
          sfxCues.push({ inputIdx: nextInputIdx++, atSec: step.offset, kind: "whoosh" });
        }
      }
      if (useAudioExtras && audioAssets.popPath && existsSync(audioAssets.popPath)) {
        sceneClips.forEach((sc, idx) => {
          const baseOff = clipStartOffsets[idx] ?? 0;
          if (sc.template === "big_stat" || sc.template === "punch") {
            const landSec = baseOff + (sc.template === "punch" ? 0.22 : Math.min(1.4, sc.duration * 0.7 * 0.65));
            inputs.push("-i", audioAssets.popPath!);
            sfxCues.push({ inputIdx: nextInputIdx++, atSec: landSec, kind: "pop" });
          }
          for (const st of sc.stampTimes ?? []) {
            inputs.push("-i", audioAssets.popPath!);
            sfxCues.push({ inputIdx: nextInputIdx++, atSec: baseOff + st, kind: "pop" });
          }
        });
      }

      const filters: string[] = [];
      if (xfade.videoFilter) filters.push(xfade.videoFilter);
      if (xfade.audioFilter) filters.push(xfade.audioFilter);

      let finalVideoOut = xfade.videoOut;
      if (hasAss) {
        const escapedAss = assName.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
        const paperFontDir = fileURLToPath(new URL("../../../assets/fonts/dm-serif-display", import.meta.url));
        const fontsDirArg =
          theme === "paper" && existsSync(paperFontDir)
            ? `:fontsdir='${paperFontDir.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'")}'`
            : "";
        filters.push(`${finalVideoOut}ass='${escapedAss}'${fontsDirArg}[vsub]`);
        finalVideoOut = "[vsub]";
      }

      let finalAudioOut = xfade.audioOut;
      const audioMix = buildExplainerAudioFilter({
        voiceLabel: finalAudioOut,
        totalDuration: xfade.totalDuration,
        musicInputIdx,
        musicVolumeDb,
        sfxCues,
      });
      if (audioMix) {
        filters.push(audioMix.filter);
        finalAudioOut = audioMix.outLabel;
      }

      const buildArgs = (enc: Encoder): string[] => [
        "-hide_banner",
        "-nostdin",
        "-y",
        ...inputs,
        "-filter_complex",
        filters.join(";"),
        "-map",
        finalVideoOut,
        "-map",
        finalAudioOut,
        ...(enc === "nvenc"
          ? ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "22", "-pix_fmt", "yuv420p"]
          : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]),
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        finalMp4Name,
      ];

      let enc: Encoder = (await spawn([ffmpeg, "-hide_banner", "-encoders"], dir, ctx.signal, undefined, 30_000, true)).stdout.includes("h264_nvenc")
        ? "nvenc"
        : "x264";
      const runEncode = (e: Encoder) => spawn([ffmpeg, ...buildArgs(e)], dir, ctx.signal, undefined, 5 * 60_000, true);
      let res = enc === "nvenc" ? await withGpuLock("explainer:nvenc", () => runEncode("nvenc")) : await runEncode("x264");
      if (res.code !== 0 && enc === "nvenc" && !ctx.signal.aborted) {
        res = await runEncode("x264");
      }
      if (res.code !== 0 || !existsSync(finalMp4Path)) {
        throw new ToolDenied(`Gagal menyusun video penerangan: ${res.stderr.slice(-500)}`);
      }
    };

    await assembleVideo(true);

    // 5. Run video_review; if score < 0.7, retry once without optional audio extras
    let reviewOut: { score: number; passed: boolean; problems: string[] } | null = null;
    try {
      const rv1 = await videoReviewTool.execute({ file: finalMp4Name, expect_hook: true, request_summary: script.topic }, ctx);
      reviewOut = rv1.output as { score: number; passed: boolean; problems: string[] };
      if (reviewOut && reviewOut.score < 0.7) {
        ctx.emit({
          type: "agent.thinking",
          payload: { summary: `video_review skor ${reviewOut.score} (< 0.7): membaiki sekali (${reviewOut.problems.join("; ")})` },
        });
        await assembleVideo(false);
        const rv2 = await videoReviewTool.execute({ file: finalMp4Name, expect_hook: true, request_summary: script.topic }, ctx);
        reviewOut = rv2.output as { score: number; passed: boolean; problems: string[] };
      }
    } catch {
      // video_review failure should not mask a valid render if vision model is unavailable
    }

    const prFinal = await probe(ctx, finalMp4Path);
    const totalDuration = prFinal.duration || xfade.totalDuration || finishedSeconds(
      EditPlan.parse({ preset: "tiktok_fhd", name: safeTopic, clips: [{ video: 1, start: 0, speed: 1, zoom: "none" }] }),
      clipDurations,
    );

    // 6. Upload final video to Hub (EditPlan caps clip index at 10; story videos can have up to 16 scenes + hook)
    const plan = EditPlan.parse({
      preset: "tiktok_fhd",
      name: safeTopic,
      fit: "crop",
      fps: 30,
      transition: sceneClips.length > 1 ? { type: "fade", seconds: 0.3 } : { type: "none", seconds: 0 },
      clips: sceneClips.slice(0, 10).map((_, idx) => ({ video: idx + 1, start: 0, speed: 1, zoom: "none" as const })),
    });
    const renderInfo: RenderInfo = { plan, attachments: [] };

    const upload = await ctx.uploadVideo(finalMp4Path, finalMp4Name, renderInfo);
    ctx.renders.push({
      id: upload.id,
      name: finalMp4Name,
      content_type: "video/mp4",
      fact_sheet: script.fact_sheet,
      pillar: script.pillar,
      unverified: factCheck.unverified,
      render_mode: overallRenderMode,
    });

    const modeLabel = overallRenderMode === "static" ? "tanpa animasi" : `animasi penuh (${overallRenderMode})`;
    const ttsNote = voiceSynthesized ? "" : " (NOTA: TTS tidak tersedia — dirender tanpa suara dengan teks atas skrin; catat dalam self_check.notes.)";
    const summary = `Berjaya bina video penerangan "${script.topic}" (${round2(totalDuration)}s, ${script.scenes.length} babak, ${modeLabel})${ttsNote}. Guna save_draft(video: "${upload.id}") untuk simpan draf.`;

    return {
      ok: true,
      summary,
      output: {
        video_id: upload.id,
        upload_id: upload.id,
        video_path: finalMp4Path,
        duration: round2(totalDuration),
        voice_synthesized: voiceSynthesized,
        scene_count: script.scenes.length,
        render_mode: overallRenderMode,
        fact_sheet: script.fact_sheet,
        unverified: factCheck.unverified,
        unverified_numbers: factCheck.unverifiedNumbers,
        review: reviewOut,
      },
    };
  },
});

/**
 * Give each script word the timing of the Whisper word it matches (same letters/digits, looking a few words ahead),
 * and spread unmatched words evenly between their matched neighbours. Captions then show what the script says
 * instead of Whisper's spelling (seen 2026-12-06: "RM89.64" captioned as "89.64 RM"). Pure; exported for tests.
 */
export function alignScriptWords(script: string[], heard: { w: string; s: number; e: number }[]): { w: string; s: number; e: number }[] {
  if (!script.length) return [];
  if (!heard.length) return [];
  const norm = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");
  const digits = (t: string) => t.replace(/\D/g, "");
  const same = (a: string, b: string) => {
    const na = norm(a);
    const nb = norm(b);
    if (na && na === nb) return true;
    const da = digits(a);
    return da.length > 0 && da === digits(b);
  };
  const times: ({ s: number; e: number } | null)[] = script.map(() => null);
  let j = 0;
  for (let i = 0; i < script.length; i++) {
    for (let k = j; k < Math.min(heard.length, j + 6); k++) {
      if (same(script[i]!, heard[k]!.w)) {
        times[i] = { s: heard[k]!.s, e: heard[k]!.e };
        j = k + 1;
        break;
      }
    }
  }
  const start = heard[0]!.s;
  const end = heard[heard.length - 1]!.e;
  for (let i = 0; i < script.length; ) {
    if (times[i]) {
      i++;
      continue;
    }
    let k = i;
    while (k < script.length && !times[k]) k++;
    const from = i > 0 ? times[i - 1]!.e : start;
    const to = k < script.length ? times[k]!.s : end;
    const step = Math.max(0, to - from) / (k - i);
    for (let n = i; n < k; n++) times[n] = { s: from + (n - i) * step, e: from + (n - i + 1) * step };
    i = k;
  }
  // Keep words in order and never sharing an instant: a squeezed gap (a match found a few words ahead) used to give
  // several words the same start, and libass then stacked their caption lines (seen 2026-12-06, video 04).
  const MIN_WORD_S = 0.08;
  const out: { w: string; s: number; e: number }[] = [];
  let prevEnd = -Infinity;
  for (let i = 0; i < script.length; i++) {
    const s = Math.max(times[i]!.s, prevEnd);
    const e = Math.max(times[i]!.e, s + MIN_WORD_S);
    out.push({ w: script[i]!, s, e });
    prevEnd = e;
  }
  return out;
}

/** Transcribe TTS audio with Whisper or evenly distribute words if Whisper is unavailable. */
async function extractWords(
  ctx: ToolContext,
  audioFile: string | null,
  narration: string,
  startOffset: number,
  duration: number,
): Promise<TranscriptWord[]> {
  const wordsRaw = narration.trim().split(/\s+/).filter(Boolean);
  if (wordsRaw.length === 0) return [];

  const bin = whisperBinary();
  const model = whisperModel();
  const dir = mediaDir(ctx);

  if (bin && model && audioFile && existsSync(audioFile)) {
    try {
      const ffmpeg = ffmpegBin()!;
      const wav = join(dir, `in-explainer-${Date.now()}.wav`);
      await spawn([ffmpeg, "-hide_banner", "-nostdin", "-y", "-i", audioFile, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav], dir, ctx.signal, undefined, 30_000, true);

      const out = `whisper-${Date.now()}`;
      const r = await spawn([bin, "-m", model, "-f", wav, "-l", "ms", "-ojf", "-of", out, "-ml", "1", "-sow", "-np"], dir, ctx.signal, undefined, 60_000, true);
      const jsonPath = join(dir, `${out}.json`);

      if (r.code === 0 && existsSync(jsonPath)) {
        const transcript = parseWhisperJson(JSON.parse(readFileSync(jsonPath, "utf8")), duration, "whisper");
        try { rmSync(jsonPath, { force: true }); rmSync(wav, { force: true }); } catch {}
        if (transcript.words.length > 0) {
          // Show the script's own words (its spelling, "RM89.64"), timed by what Whisper heard ("89.64 RM").
          return alignScriptWords(wordsRaw, transcript.words).map((w) => ({
            w: w.w,
            s: round2(startOffset + w.s),
            e: round2(startOffset + w.e),
          }));
        }
      }
    } catch {
      // fallback to uniform distribution
    }
  }

  // Uniform distribution fallback
  const step = duration / wordsRaw.length;
  return wordsRaw.map((word, i) => ({
    w: word,
    s: round2(startOffset + i * step),
    e: round2(startOffset + (i + 1) * step),
  }));
}
