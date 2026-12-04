import { z } from "zod";

/**
 * Evergreen reposting of best performers (Task 050).
 * Off by default per account. Picks top-performing older posts for fresh-caption reposting.
 */

export const EVERGREEN_MAX_REPOSTS_EVER = 3;

export const EvergreenConfig = z.object({
  enabled: z.boolean().default(false),
  min_age_days: z.number().int().min(30).max(365).default(45),
  top_percent: z.number().min(1).max(100).default(20),
  max_per_week: z.number().int().min(1).max(14).default(2),
  require_approval: z.boolean().default(true),
});
export type EvergreenConfig = z.infer<typeof EvergreenConfig>;

export const DEFAULT_EVERGREEN_CONFIG: EvergreenConfig = {
  enabled: false,
  min_age_days: 45,
  top_percent: 20,
  max_per_week: 2,
  require_approval: true,
};

export interface PostPerfRow {
  draft_id: string;
  account_id: string;
  platform: string;
  published_at: string;
  views: number;
  shares: number;
  saves: number;
  comments: number;
  taken_down?: boolean;
  repost_of?: string | null;
}

export interface RepostHistoryRow {
  original_draft_id: string;
  repost_draft_id: string;
  reposted_at: string;
}

export interface EvergreenPick extends PostPerfRow {
  score: number;
  normalized_score: number;
}

/** Raw engagement score: views + 5×shares + 3×saves + 2×comments. */
export function rawEvergreenScore(p: Pick<PostPerfRow, "views" | "shares" | "saves" | "comments">): number {
  return Math.max(0, p.views) + 5 * Math.max(0, p.shares) + 3 * Math.max(0, p.saves) + 2 * Math.max(0, p.comments);
}

function medianOf(nums: number[]): number {
  if (!nums.length) return 1;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const med = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return med > 0 ? med : 1;
}

/**
 * Pure evergreen selector (Task 050):
 * - Candidates are non-taken-down original posts older than `min_age_days`
 * - In the top `top_percent` by normalized score (score / account median)
 * - Never reposted within the last `min_age_days`
 * - Reposted fewer than 3 times ever
 * - Returns up to `max_per_week` ordered by normalized_score descending.
 */
export function pickEvergreen(
  stats: PostPerfRow[],
  history: RepostHistoryRow[],
  cfg: EvergreenConfig,
  now = new Date(),
): EvergreenPick[] {
  if (!cfg.enabled || !stats.length) return [];

  const active = stats.filter((p) => !p.taken_down);
  if (!active.length) return [];

  const rawScores = active.map((p) => rawEvergreenScore(p));
  const median = medianOf(rawScores);

  const scored: EvergreenPick[] = active.map((p, i) => {
    const score = rawScores[i]!;
    return { ...p, score, normalized_score: Number((score / median).toFixed(4)) };
  });

  // Top `top_percent` threshold across all active posts on the account
  const byScoreDesc = [...scored].sort((a, b) => b.normalized_score - a.normalized_score || b.score - a.score);
  const topCount = Math.max(1, Math.ceil(byScoreDesc.length * (cfg.top_percent / 100)));
  const cutoffScore = byScoreDesc[topCount - 1]!.normalized_score;

  const nowMs = now.getTime();
  const minAgeMs = cfg.min_age_days * 86_400_000;

  const historyByOrig = new Map<string, RepostHistoryRow[]>();
  for (const h of history) {
    const arr = historyByOrig.get(h.original_draft_id);
    if (arr) arr.push(h);
    else historyByOrig.set(h.original_draft_id, [h]);
  }

  const eligible = byScoreDesc.filter((p) => {
    if (p.repost_of) return false;
    if (p.normalized_score < cutoffScore) return false;
    const pubMs = Date.parse(p.published_at);
    if (Number.isNaN(pubMs) || nowMs - pubMs < minAgeMs) return false;

    const past = historyByOrig.get(p.draft_id) ?? [];
    if (past.length >= EVERGREEN_MAX_REPOSTS_EVER) return false;
    if (past.some((h) => nowMs - Date.parse(h.reposted_at) < minAgeMs)) return false;
    return true;
  });

  return eligible.slice(0, cfg.max_per_week);
}

function normWords(text: string): Set<string> {
  return new Set(
    (text ?? "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1),
  );
}

/** True when a new evergreen caption is empty or too close to the original caption (exact or >= 75% word overlap). */
export function captionsTooSimilar(oldCaption: string, newCaption: string): boolean {
  const a = (oldCaption ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const b = (newCaption ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!b) return true;
  if (a === b) return true;
  const wa = normWords(a);
  const wb = normWords(b);
  if (!wa.size || !wb.size) return false;
  let inter = 0;
  for (const w of wb) if (wa.has(w)) inter++;
  const union = wa.size + wb.size - inter;
  return union > 0 && inter / union >= 0.75;
}

export interface RepostComparison {
  repost_draft_id: string;
  original_draft_id: string;
  repost_views: number;
  original_views: number;
  repost_score: number;
  original_score: number;
  ratio: number;
}

/** Pure "repost vs asal" summary for performance reports. */
export function repostVsOriginalSummary(stats: PostPerfRow[]): {
  pairs: RepostComparison[];
  avg_ratio: number | null;
} {
  const byId = new Map(stats.map((s) => [s.draft_id, s]));
  const pairs: RepostComparison[] = [];
  for (const s of stats) {
    if (!s.repost_of) continue;
    const orig = byId.get(s.repost_of);
    if (!orig) continue;
    const repost_score = rawEvergreenScore(s);
    const original_score = rawEvergreenScore(orig);
    const ratio = original_score > 0 ? Number((repost_score / original_score).toFixed(2)) : 0;
    pairs.push({
      repost_draft_id: s.draft_id,
      original_draft_id: orig.draft_id,
      repost_views: s.views,
      original_views: orig.views,
      repost_score,
      original_score,
      ratio,
    });
  }
  const avg_ratio = pairs.length ? Number((pairs.reduce((acc, p) => acc + p.ratio, 0) / pairs.length).toFixed(2)) : null;
  return { pairs, avg_ratio };
}
