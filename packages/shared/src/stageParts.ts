import type { ExplainerBeat, StageLayout } from "./explainer.ts";
import { renderLucideIcon } from "./icons.ts";
import type { TranscriptWord } from "./transcript.ts";

/**
 * Task 087: Pure SVG flat-shape library (23 original two-colour silhouettes drawn in code + Lucide fallback),
 * deterministic safe-zone layout geometry for 1080×1920, and narration-synced beat timing matcher.
 */

export const STAGE_SAFE_ZONE = {
  minX: 72,
  maxX: 1008,
  minY: 260,
  maxY: 1460,
} as const;

export interface StageSlotBox {
  x: number; // left
  y: number; // top
  w: number;
  h: number;
}

export interface StageConnector {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  symbol?: "arrow" | "plus" | "line";
}

export interface StageLayoutGeometry {
  slots: StageSlotBox[];
  connectors: StageConnector[];
  groundLineY?: number;
}

/**
 * Pure layout calculator for `stage` scenes.
 * Guarantees every slot box stays strictly inside `STAGE_SAFE_ZONE` (1080×1920 safe area).
 */
export function computeStageLayout(layout: StageLayout, slotCount: number): StageLayoutGeometry {
  const n = Math.max(1, Math.min(7, slotCount));
  const cx = 540;

  switch (layout) {
    case "center": {
      const w = 420;
      const h = 420;
      return {
        slots: [{ x: cx - w / 2, y: 620, w, h }],
        connectors: [],
      };
    }

    case "split":
    case "metaphor_arrow":
    case "metaphor_plus": {
      const w = 340;
      const h = 360;
      const y = 650;
      const leftX = 110;
      const rightX = 1080 - 110 - w; // 630
      const symbol = layout === "metaphor_arrow" ? "arrow" : layout === "metaphor_plus" ? "plus" : "line";
      const slots: StageSlotBox[] =
        n === 1
          ? [{ x: cx - w / 2, y, w, h }]
          : [
              { x: leftX, y, w, h },
              { x: rightX, y, w, h },
            ];
      const connectors: StageConnector[] =
        slots.length >= 2
          ? [{ x1: leftX + w + 18, y1: y + h / 2, x2: rightX - 18, y2: y + h / 2, symbol }]
          : [];
      return { slots, connectors };
    }

    case "line_3": {
      const count = Math.min(3, n);
      const w = count === 3 ? 250 : 320;
      const h = 290;
      const y = 680;
      const gap = count === 3 ? 65 : 140;
      const totalW = count * w + (count - 1) * gap;
      const startX = Math.round(cx - totalW / 2);
      const slots: StageSlotBox[] = [];
      const connectors: StageConnector[] = [];
      for (let i = 0; i < count; i++) {
        const x = startX + i * (w + gap);
        slots.push({ x, y, w, h });
        if (i > 0) {
          connectors.push({ x1: x - gap + 8, y1: y + h / 2, x2: x - 8, y2: y + h / 2, symbol: "line" });
        }
      }
      return { slots, connectors };
    }

    case "stack_7": {
      const count = Math.max(1, Math.min(7, n));
      const w = 820;
      const availH = 980;
      const gap = 18;
      const h = Math.min(130, Math.floor((availH - (count - 1) * gap) / count));
      const totalH = count * h + (count - 1) * gap;
      const startY = Math.round(380 + (availH - totalH) / 2);
      const slots: StageSlotBox[] = [];
      for (let i = 0; i < count; i++) {
        slots.push({ x: cx - w / 2, y: startY + i * (h + gap), w, h });
      }
      return { slots, connectors: [] };
    }

    case "ground": {
      const groundLineY = 1080;
      const count = Math.min(3, n);
      const w = count === 1 ? 360 : count === 2 ? 320 : 250;
      const h = 300;
      const y = groundLineY - h - 16;
      const gap = count === 3 ? 55 : 100;
      const totalW = count * w + (count - 1) * gap;
      const startX = Math.round(cx - totalW / 2);
      const slots: StageSlotBox[] = [];
      for (let i = 0; i < count; i++) {
        slots.push({ x: startX + i * (w + gap), y, w, h });
      }
      return { slots, connectors: [], groundLineY };
    }
  }
}

export interface StagePartStyle {
  primary: string;
  accent: string;
  glow?: boolean;
  value?: string;
}

/** 23 original flat two-colour SVG stage parts drawn in code (zero external assets). */
export const STAGE_PART_NAMES = [
  "person",
  "gate",
  "orb",
  "door",
  "phone",
  "chip",
  "server",
  "building",
  "card",
  "coin",
  "shield",
  "cloud",
  "book",
  "clock",
  "engine",
  "steering_wheel",
  "car",
  "brain",
  "scale",
  "monitor",
  "document",
  "chat_bubble",
  "bell_curve",
] as const;

function escSvg(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Render a stage part as an inline SVG string (uses original flat shape if known, else Lucide fallback). */
export function renderStagePartSvg(part: string, size: number, style: StagePartStyle): string {
  const { primary: p, accent: a, value } = style;
  const key = part.trim().toLowerCase();

  let body = "";
  switch (key) {
    case "person":
      body = `<circle cx="50" cy="24" r="14" fill="${p}"/><path d="M22 86c0-18 12-30 28-30s28 12 28 30z" fill="${p}"/><circle cx="50" cy="24" r="14" fill="none" stroke="${a}" stroke-width="3"/>`;
      break;
    case "gate":
      body = `<path d="M16 90V44a34 34 0 0 1 68 0v46h-14V46a20 20 0 0 0-40 0v44z" fill="${p}"/><path d="M36 90V50a14 14 0 0 1 28 0v40z" fill="${a}" opacity="0.28"/><line x1="10" y1="90" x2="90" y2="90" stroke="${a}" stroke-width="4" stroke-linecap="round"/>`;
      break;
    case "orb":
      body = `<circle cx="50" cy="50" r="34" fill="${a}" opacity="0.22"/><circle cx="50" cy="50" r="24" fill="${a}" opacity="0.55"/><circle cx="50" cy="50" r="14" fill="${p}"/>`;
      break;
    case "door":
      body = `<rect x="24" y="12" width="52" height="78" rx="4" fill="${p}" stroke="${a}" stroke-width="3"/><circle cx="66" cy="52" r="4.5" fill="${a}"/><line x1="16" y1="90" x2="84" y2="90" stroke="${a}" stroke-width="4"/>`;
      break;
    case "phone":
      body = `<rect x="26" y="10" width="48" height="80" rx="10" fill="${p}" stroke="${a}" stroke-width="3"/><rect x="32" y="20" width="36" height="54" rx="4" fill="${a}" opacity="0.22"/><circle cx="50" cy="81" r="3" fill="${a}"/>`;
      break;
    case "chip":
      body = `<rect x="26" y="26" width="48" height="48" rx="6" fill="${p}" stroke="${a}" stroke-width="3"/><rect x="38" y="38" width="24" height="24" rx="3" fill="${a}"/><path d="M38 14v12M50 14v12M62 14v12M38 74v12M50 74v12M62 74v12M14 38h12M14 50h12M14 62h12M74 38h12M74 50h12M74 62h12" stroke="${a}" stroke-width="3" stroke-linecap="round"/>`;
      break;
    case "server":
      body = `<rect x="16" y="16" width="68" height="28" rx="6" fill="${p}" stroke="${a}" stroke-width="3"/><rect x="16" y="54" width="68" height="28" rx="6" fill="${p}" stroke="${a}" stroke-width="3"/><circle cx="28" cy="30" r="4" fill="${a}"/><circle cx="28" cy="68" r="4" fill="${a}"/><line x1="42" y1="30" x2="72" y2="30" stroke="${a}" stroke-width="3"/><line x1="42" y1="68" x2="72" y2="68" stroke="${a}" stroke-width="3"/>`;
      break;
    case "building":
      body = `<rect x="22" y="14" width="56" height="76" rx="4" fill="${p}" stroke="${a}" stroke-width="3"/><rect x="32" y="24" width="12" height="12" fill="${a}"/><rect x="56" y="24" width="12" height="12" fill="${a}"/><rect x="32" y="44" width="12" height="12" fill="${a}"/><rect x="56" y="44" width="12" height="12" fill="${a}"/><rect x="43" y="68" width="14" height="22" fill="${a}"/>`;
      break;
    case "card":
      body = `<rect x="12" y="24" width="76" height="52" rx="8" fill="${p}" stroke="${a}" stroke-width="3"/><rect x="12" y="36" width="76" height="10" fill="${a}"/><rect x="22" y="56" width="22" height="8" rx="2" fill="${a}" opacity="0.6"/>`;
      break;
    case "coin":
      body = `<circle cx="50" cy="50" r="34" fill="${p}" stroke="${a}" stroke-width="4"/><circle cx="50" cy="50" r="24" fill="none" stroke="${a}" stroke-width="2" stroke-dasharray="6 4"/><text x="50" y="59" text-anchor="middle" font-size="28" font-weight="900" fill="${a}">RM</text>`;
      break;
    case "shield":
      body = `<path d="M50 10 L84 22 V50 C84 72 68 84 50 92 C32 84 16 72 16 50 V22 Z" fill="${p}" stroke="${a}" stroke-width="4"/><path d="M36 52 L46 62 L66 40" fill="none" stroke="${a}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`;
      break;
    case "cloud":
      body = `<path d="M28 74h46a16 16 0 0 0 2-32 22 22 0 0 0-42-6 18 18 0 0 0-6 38z" fill="${p}" stroke="${a}" stroke-width="3.5"/>`;
      break;
    case "book":
      body = `<path d="M14 22c14-4 28-2 36 6 8-8 22-10 36-6v56c-14-4-28-2-36 6-8-8-22-10-36-6z" fill="${p}" stroke="${a}" stroke-width="3"/><line x1="50" y1="28" x2="50" y2="84" stroke="${a}" stroke-width="3"/>`;
      break;
    case "clock":
      body = `<circle cx="50" cy="50" r="36" fill="${p}" stroke="${a}" stroke-width="4"/><path d="M50 26v24l16 10" fill="none" stroke="${a}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`;
      break;
    case "engine":
      body = `<rect x="20" y="32" width="58" height="42" rx="6" fill="${p}" stroke="${a}" stroke-width="3"/><rect x="34" y="20" width="30" height="12" rx="3" fill="${a}"/><rect x="10" y="44" width="10" height="18" rx="2" fill="${a}"/><rect x="78" y="42" width="12" height="22" rx="2" fill="${a}"/><circle cx="49" cy="53" r="10" fill="none" stroke="${a}" stroke-width="3.5"/>`;
      break;
    case "steering_wheel":
      body = `<circle cx="50" cy="50" r="36" fill="none" stroke="${p}" stroke-width="9"/><circle cx="50" cy="50" r="10" fill="${a}"/><line x1="16" y1="50" x2="40" y2="50" stroke="${p}" stroke-width="6"/><line x1="60" y1="50" x2="84" y2="50" stroke="${p}" stroke-width="6"/><line x1="50" y1="60" x2="50" y2="84" stroke="${p}" stroke-width="6"/>`;
      break;
    case "car":
      body = `<path d="M16 62l10-22h48l10 22v16H16z" fill="${p}" stroke="${a}" stroke-width="3"/><rect x="28" y="44" width="44" height="14" rx="3" fill="${a}" opacity="0.28"/><circle cx="30" cy="78" r="9" fill="${a}"/><circle cx="70" cy="78" r="9" fill="${a}"/>`;
      break;
    case "brain":
      body = `<path d="M48 20c-14 0-24 10-24 24 0 6 2 11 6 15-4 4-4 12 2 17 5 4 12 4 16 1V20z" fill="${p}" stroke="${a}" stroke-width="3"/><path d="M52 20c14 0 24 10 24 24 0 6-2 11-6 15 4 4 4 12-2 17-5 4-12 4-16 1V20z" fill="${p}" stroke="${a}" stroke-width="3"/><path d="M34 40c6 0 8 6 14 6M66 40c-6 0-8 6-14 6" stroke="${a}" stroke-width="3" fill="none"/>`;
      break;
    case "scale":
      body = `<line x1="50" y1="18" x2="50" y2="84" stroke="${p}" stroke-width="5"/><line x1="20" y1="30" x2="80" y2="30" stroke="${a}" stroke-width="4"/><path d="M20 30 L10 56 H30 Z" fill="${p}" stroke="${a}" stroke-width="2.5"/><path d="M80 30 L70 56 H90 Z" fill="${p}" stroke="${a}" stroke-width="2.5"/><rect x="32" y="82" width="36" height="8" rx="3" fill="${a}"/>`;
      break;
    case "monitor":
      body = `<rect x="12" y="18" width="76" height="50" rx="6" fill="${p}" stroke="${a}" stroke-width="3.5"/><rect x="20" y="26" width="60" height="34" rx="3" fill="${a}" opacity="0.2"/><rect x="44" y="68" width="12" height="12" fill="${p}"/><rect x="30" y="80" width="40" height="6" rx="3" fill="${a}"/>`;
      break;
    case "document":
      body = `<path d="M24 12h36l16 16v60H24z" fill="${p}" stroke="${a}" stroke-width="3"/><path d="M60 12v16h16" fill="none" stroke="${a}" stroke-width="3"/><line x1="34" y1="44" x2="66" y2="44" stroke="${a}" stroke-width="3.5"/><line x1="34" y1="58" x2="66" y2="58" stroke="${a}" stroke-width="3.5"/><line x1="34" y1="72" x2="54" y2="72" stroke="${a}" stroke-width="3.5"/>`;
      break;
    case "chat_bubble":
      body = `<path d="M16 20h68a6 6 0 0 1 6 6v38a6 6 0 0 1-6 6H42l-18 16V70h-8a6 6 0 0 1-6-6V26a6 6 0 0 1 6-6z" fill="${p}" stroke="${a}" stroke-width="3.5"/><circle cx="38" cy="45" r="4" fill="${a}"/><circle cx="50" cy="45" r="4" fill="${a}"/><circle cx="62" cy="45" r="4" fill="${a}"/>`;
      break;
    case "bell_curve": {
      const markerText = value?.trim() ? escSvg(value.trim()) : "";
      body = `<path d="M8 80 C26 80 34 22 50 22 C66 22 74 80 92 80 Z" fill="${a}" opacity="0.24"/><path d="M8 80 C26 80 34 22 50 22 C66 22 74 80 92 80" fill="none" stroke="${p}" stroke-width="4"/><line x1="50" y1="18" x2="50" y2="82" stroke="${a}" stroke-width="3" stroke-dasharray="5 4"/><circle cx="50" cy="22" r="5" fill="${a}"/>${
        markerText ? `<text x="50" y="96" text-anchor="middle" font-size="14" font-weight="800" fill="${a}">${markerText}</text>` : ""
      }`;
      break;
    }
    default:
      return renderLucideIcon(part, size, a, 2.2);
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100" fill="none">${body}</svg>`;
}

// ---------------------------------------------------------------- Pure Beat Timing Matcher

function normTokens(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 2);
}

/**
 * Pure beat timing resolver: matches each `beat.text` against narration word timings (`words`).
 * When a beat does not match (or `words` is empty), spreads unmatched beats evenly across the scene
 * while preserving monotonic order and keeping beats >= 0.2s apart.
 */
export function resolveBeatTimes(
  beats: readonly ExplainerBeat[],
  words: readonly TranscriptWord[],
  sceneDuration: number,
  minGapSec = 0.15,
): number[] {
  if (!beats.length) return [];
  const dur = Math.max(1, sceneDuration);
  const wordNorms = words.map((w) => normTokens(w.w)[0] ?? "");

  const matched: (number | null)[] = beats.map(() => null);
  let searchFrom = 0;

  for (let bIdx = 0; bIdx < beats.length; bIdx++) {
    const bTokens = normTokens(beats[bIdx]!.text);
    if (!bTokens.length || !words.length) continue;

    // Look for a contiguous 2-word match first, then single distinctive token match
    let hitIdx = -1;
    if (bTokens.length >= 2) {
      for (let i = searchFrom; i < wordNorms.length - 1; i++) {
        if (wordNorms[i] === bTokens[0] && wordNorms[i + 1] === bTokens[1]) {
          hitIdx = i;
          break;
        }
      }
    }
    if (hitIdx < 0) {
      const needle = bTokens.find((t) => t.length >= 4) ?? bTokens[0]!;
      for (let i = searchFrom; i < wordNorms.length; i++) {
        if (wordNorms[i] === needle) {
          hitIdx = i;
          break;
        }
      }
    }
    if (hitIdx >= 0) {
      matched[bIdx] = Math.max(0, Math.min(dur * 0.88, words[hitIdx]!.s));
      searchFrom = hitIdx + 1;
    }
  }

  // Spread any unmatched beats evenly across the scene (respecting surrounding matched anchors)
  const startFloor = Math.min(0.4, dur * 0.1);
  const endCeil = dur * 0.78;
  const out = matched.map((v) => v ?? -1);

  for (let i = 0; i < out.length; i++) {
    if (out[i]! >= 0) continue;
    // Find nearest previous and next matched anchors
    let prevIdx = -1;
    for (let j = i - 1; j >= 0; j--) if (out[j]! >= 0) { prevIdx = j; break; }
    let nextIdx = -1;
    for (let j = i + 1; j < out.length; j++) if (out[j]! >= 0) { nextIdx = j; break; }

    const tStart = prevIdx >= 0 ? out[prevIdx]! : startFloor;
    const tEnd = nextIdx >= 0 ? out[nextIdx]! : endCeil;
    const gapCount = (nextIdx >= 0 ? nextIdx : out.length) - (prevIdx >= 0 ? prevIdx : -1);
    const stepPos = i - (prevIdx >= 0 ? prevIdx : -1);
    const est = tStart + ((tEnd - tStart) * stepPos) / Math.max(1, gapCount);
    out[i] = Math.round(Math.max(0, Math.min(dur * 0.9, est)) * 100) / 100;
  }

  // Ensure monotonic order with configurable minimum spacing (e.g. >= 1.5s in story format when scene duration allows)
  const effectiveGap =
    out.length > 1
      ? Math.min(minGapSec, Math.max(0.15, (dur * 0.9) / out.length))
      : minGapSec;
  for (let i = 1; i < out.length; i++) {
    if (out[i]! < out[i - 1]! + effectiveGap) {
      out[i] = Math.round(Math.min(dur * 0.95, out[i - 1]! + effectiveGap) * 100) / 100;
    }
  }
  return out;
}
