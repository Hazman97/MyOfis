import { z } from "zod";
import { speechWords, type Transcript } from "./transcript.ts";

/**
 * Pure highlight windowing, snapping, and selection for Task 053 (Long video -> many shorts).
 */

export const HighlightCandidate = z.object({
  id: z.string(),
  start: z.number().min(0),
  end: z.number().positive(),
  duration: z.number().positive(),
  text: z.string(),
});
export type HighlightCandidate = z.infer<typeof HighlightCandidate>;

export const ScoredHighlight = z.object({
  id: z.string(),
  start: z.number().min(0),
  end: z.number().positive(),
  score: z.number().min(0).max(100),
  title: z.string().trim().min(1).max(120),
  hook_text: z.string().trim().max(160).default(""),
  reason: z.string().trim().max(300).default(""),
});
export type ScoredHighlight = z.infer<typeof ScoredHighlight>;

export const StoredHighlights = z.object({
  generated_at: z.string(),
  language: z.string().default("auto"),
  items: z.array(ScoredHighlight).max(20),
});
export type StoredHighlights = z.infer<typeof StoredHighlights>;

const r2 = (n: number) => Math.round(n * 100) / 100;

interface SentenceSpan {
  start: number;
  end: number;
  text: string;
}

/** Group transcript words into sentence/silence-bounded spans. */
function splitSentences(t: Transcript): SentenceSpan[] {
  const words = speechWords(t.words);
  if (!words.length) return [];
  const silences = (t.silences ?? []).filter((p) => p.e - p.s >= 0.45);
  const spans: SentenceSpan[] = [];
  let cur: typeof words = [];
  const flush = () => {
    if (!cur.length) return;
    spans.push({
      start: r2(cur[0]!.s),
      end: r2(cur.at(-1)!.e),
      text: cur.map((w) => w.w).join(" ").trim(),
    });
    cur = [];
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const prev = words[i - 1];
    if (prev) {
      const quiet = silences.find((p) => p.s >= prev.s && (p.s + p.e) / 2 <= w.s);
      const gap = quiet ? quiet.e - quiet.s : w.s - prev.e;
      if (gap >= 0.6 || /[.?!]$/.test(prev.w)) flush();
    }
    cur.push(w);
  }
  flush();
  return spans;
}

function overlapRatio(a: { start: number; end: number }, b: { start: number; end: number }): number {
  const inter = Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
  if (inter <= 0) return 0;
  const minDur = Math.min(a.end - a.start, b.end - b.start);
  return minDur > 0 ? inter / minDur : 0;
}

/**
 * Generate candidate highlight windows from a transcript.
 * - Starts and ends on sentence boundaries / silences.
 * - Duration within [min_s, max_s].
 * - Pairwise overlap <= 30% (0.30).
 * - At most 200 candidates.
 */
export function candidateWindows(transcript: Transcript, min_s = 15, max_s = 60): HighlightCandidate[] {
  const minSec = Math.max(5, min_s);
  const maxSec = Math.max(minSec, max_s);
  const spans = splitSentences(transcript);
  if (!spans.length) return [];

  const raw: HighlightCandidate[] = [];
  for (let i = 0; i < spans.length; i++) {
    const start = spans[i]!.start;
    let textParts: string[] = [];
    let bestEnd = -1;
    let bestText = "";
    const targetSec = (minSec + maxSec) / 2;

    for (let j = i; j < spans.length; j++) {
      const sp = spans[j]!;
      const dur = sp.end - start;
      if (dur > maxSec) break;
      textParts.push(sp.text);
      if (dur >= minSec) {
        if (bestEnd < 0 || Math.abs(dur - targetSec) < Math.abs(bestEnd - start - targetSec)) {
          bestEnd = sp.end;
          bestText = textParts.join(" ");
        }
      }
    }
    if (bestEnd > start) {
      raw.push({
        id: `hl_${raw.length + 1}`,
        start: r2(start),
        end: r2(bestEnd),
        duration: r2(bestEnd - start),
        text: bestText.slice(0, 800),
      });
    }
  }

  // Filter so no two kept candidates overlap by > 30%
  const kept: HighlightCandidate[] = [];
  for (const c of raw) {
    if (kept.length >= 200) break;
    if (kept.some((k) => overlapRatio(k, c) > 0.3)) continue;
    kept.push({ ...c, id: `hl_${kept.length + 1}` });
  }
  return kept;
}

export interface RawModelHighlight {
  start: number;
  end: number;
  score: number;
  title?: string;
  hook_text?: string;
  reason?: string;
}

/**
 * Never trust raw LLM timestamps: drop anything outside [0, videoDuration],
 * and snap valid items to the nearest candidate window.
 */
export function snapModelHighlights(
  raw: readonly RawModelHighlight[],
  candidates: readonly HighlightCandidate[],
  videoDuration: number,
): ScoredHighlight[] {
  if (!candidates.length || videoDuration <= 0) return [];
  const out: ScoredHighlight[] = [];
  for (const item of raw) {
    if (
      !Number.isFinite(item.start) ||
      !Number.isFinite(item.end) ||
      item.start < 0 ||
      item.end <= item.start ||
      item.end > videoDuration + 0.5
    ) {
      continue;
    }
    // Find nearest candidate by midpoint distance
    const mid = (item.start + item.end) / 2;
    let nearest = candidates[0]!;
    let bestDist = Infinity;
    for (const c of candidates) {
      const d = Math.abs((c.start + c.end) / 2 - mid);
      if (d < bestDist) {
        bestDist = d;
        nearest = c;
      }
    }
    // Reject if the model's window doesn't overlap or sit reasonably near any candidate
    const maxSnap = Math.max(15, nearest.duration);
    if (bestDist > maxSnap) continue;

    const score = Math.max(0, Math.min(100, Math.round(Number(item.score) || 0)));
    out.push({
      id: nearest.id,
      start: nearest.start,
      end: nearest.end,
      score,
      title: (item.title?.trim() || nearest.text.slice(0, 60).trim() || `Short ${nearest.id}`).slice(0, 120),
      hook_text: (item.hook_text?.trim() || "").slice(0, 160),
      reason: (item.reason?.trim() || "").slice(0, 300),
    });
  }
  return out;
}

/**
 * Pick the top `count` non-overlapping highlights sorted by score descending.
 */
export function pickHighlights(scored: readonly ScoredHighlight[], count = 5): ScoredHighlight[] {
  const limit = Math.max(1, Math.min(10, Math.round(count)));
  const sorted = [...scored].sort((a, b) => b.score - a.score || a.start - b.start);
  const picked: ScoredHighlight[] = [];
  for (const item of sorted) {
    if (picked.length >= limit) break;
    const overlaps = picked.some((p) => Math.max(p.start, item.start) < Math.min(p.end, item.end));
    if (overlaps) continue;
    picked.push(item);
  }
  return picked;
}
