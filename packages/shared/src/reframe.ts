/**
 * Pure speaker-tracking crop path generator for Task 053 (landscape -> 9:16 auto reframe).
 */

export interface FaceBox {
  /** Pixel coordinates in source video space. */
  x: number;
  y: number;
  w: number;
  h: number;
  score?: number;
}

export interface FaceFrame {
  t: number;
  faces: FaceBox[];
}

export interface ReframeKeyframe {
  t: number;
  /** Left edge (px) of the crop window in source coordinates. */
  x: number;
}

export interface SpeakerTurn {
  start: number;
  end: number;
  /** Optional hint: "left" | "right" | "center" or speaker index 0/1. */
  side?: "left" | "right" | "center";
}

export interface CropPathOptions {
  /** Fraction of crop width where face movement is ignored (default 0.40 = middle 40%). */
  deadZone?: number;
  /** Max horizontal pan speed in source pixels per second (default 260). */
  maxPanPxPerSec?: number;
  /** Scene change timestamps (seconds): cut immediately instead of panning across cuts. */
  sceneChanges?: number[];
  /** Optional speaker turns to disambiguate multiple faces. */
  speakerTurns?: SpeakerTurn[];
  /** Maximum keyframes emitted (ffmpeg expression budget, default 120). */
  maxKeyframes?: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Compute smoothed crop X keyframes `{t, x}` to follow the main speaker when reframing
 * `srcW × srcH` to `outAspect` (default 9/16).
 */
export function cropPath(
  frames: readonly FaceFrame[],
  srcW: number,
  srcH: number,
  outAspect = 9 / 16,
  opts: CropPathOptions = {},
): { cropW: number; cropH: number; keyframes: ReframeKeyframe[] } {
  const cropH = Math.max(2, Math.floor(srcH / 2) * 2);
  const cropW = Math.max(2, Math.min(srcW, Math.floor((cropH * outAspect) / 2) * 2));
  const maxX = Math.max(0, srcW - cropW);
  const centerX = Math.round(maxX / 2);

  if (maxX === 0 || !frames.length) {
    return { cropW, cropH, keyframes: [{ t: 0, x: centerX }] };
  }

  const deadZone = opts.deadZone ?? 0.4;
  const maxPan = opts.maxPanPxPerSec ?? 260;
  const maxKf = Math.max(2, Math.min(120, opts.maxKeyframes ?? 120));
  const scenes = [...(opts.sceneChanges ?? [])].sort((a, b) => a - b);
  const turns = opts.speakerTurns ?? [];

  const sorted = [...frames].sort((a, b) => a.t - b.t);
  const clampX = (v: number) => Math.max(0, Math.min(maxX, Math.round(v)));

  const pickFaceCenter = (f: FaceFrame): number | null => {
    if (!f.faces.length) return null;
    if (f.faces.length === 1) {
      const b = f.faces[0]!;
      return b.x + b.w / 2;
    }
    const turn = turns.find((tr) => f.t >= tr.start && f.t <= tr.end);
    if (turn?.side === "left") {
      const left = [...f.faces].sort((a, b) => a.x - b.x)[0]!;
      return left.x + left.w / 2;
    }
    if (turn?.side === "right") {
      const right = [...f.faces].sort((a, b) => b.x - a.x)[0]!;
      return right.x + right.w / 2;
    }
    // Default: largest face area (weighted by confidence score)
    const best = [...f.faces].sort((a, b) => b.w * b.h * (b.score ?? 1) - a.w * a.h * (a.score ?? 1))[0]!;
    return best.x + best.w / 2;
  };

  let curX = centerX;
  let lastT = sorted[0]!.t;
  const firstFace = pickFaceCenter(sorted[0]!);
  if (firstFace !== null) curX = clampX(firstFace - cropW / 2);

  const rawKf: ReframeKeyframe[] = [{ t: r2(sorted[0]!.t), x: curX }];

  for (let i = 1; i < sorted.length; i++) {
    const f = sorted[i]!;
    const dt = Math.max(0.01, f.t - lastT);
    const faceCx = pickFaceCenter(f);
    const hasSceneCut = scenes.some((sc) => sc > lastT && sc <= f.t);

    if (faceCx === null) {
      // Gap: hold current X
      lastT = f.t;
      continue;
    }

    const desiredX = clampX(faceCx - cropW / 2);

    if (hasSceneCut) {
      // Hard cut on scene change (no slow pan across cut)
      if (desiredX !== curX) {
        rawKf.push({ t: r2(Math.max(lastT, f.t - 0.02)), x: curX });
        curX = desiredX;
        rawKf.push({ t: r2(f.t), x: curX });
      }
      lastT = f.t;
      continue;
    }

    // Dead-zone check: ignore small jitter while face stays inside middle `deadZone` of current crop
    const curCenter = curX + cropW / 2;
    const halfDead = (cropW * deadZone) / 2;
    if (Math.abs(faceCx - curCenter) <= halfDead) {
      lastT = f.t;
      continue;
    }

    // Smooth pan capped by maxPanPxPerSec
    const delta = desiredX - curX;
    const maxStep = maxPan * dt;
    const step = Math.abs(delta) <= maxStep ? delta : Math.sign(delta) * maxStep;
    const nextX = clampX(curX + step);
    if (nextX !== curX) {
      curX = nextX;
      rawKf.push({ t: r2(f.t), x: curX });
    }
    lastT = f.t;
  }

  // Downsample uniformly if over maxKeyframes
  if (rawKf.length <= maxKf) return { cropW, cropH, keyframes: rawKf };
  const out: ReframeKeyframe[] = [];
  for (let i = 0; i < maxKf; i++) {
    const idx = Math.round((i * (rawKf.length - 1)) / (maxKf - 1));
    out.push(rawKf[idx]!);
  }
  return { cropW, cropH, keyframes: out };
}

/**
 * Build a piecewise-linear ffmpeg `crop` X expression from sorted keyframes.
 * Returns a single constant when 0 or 1 keyframe, or nested `if(between(t,...),...)`.
 */
export function buildCropXExpr(keyframes: readonly ReframeKeyframe[], fallbackX = 0): string {
  if (!keyframes.length) return String(Math.round(fallbackX));
  if (keyframes.length === 1) return String(Math.round(keyframes[0]!.x));
  const kf = keyframes.slice(0, 120);
  // Start from the end (hold last x) and fold backwards
  let expr = String(Math.round(kf.at(-1)!.x));
  for (let i = kf.length - 2; i >= 0; i--) {
    const a = kf[i]!;
    const b = kf[i + 1]!;
    const dt = r2(Math.max(0.01, b.t - a.t));
    const dx = Math.round(b.x) - Math.round(a.x);
    const seg = dx === 0 ? String(Math.round(a.x)) : `${Math.round(a.x)}+(${dx})*(t-${r2(a.t)})/${dt}`;
    expr = `if(between(t,${r2(a.t)},${r2(b.t)}),${seg},${expr})`;
  }
  if (kf[0]!.t > 0) {
    expr = `if(lt(t,${r2(kf[0]!.t)}),${Math.round(kf[0]!.x)},${expr})`;
  }
  return expr;
}
