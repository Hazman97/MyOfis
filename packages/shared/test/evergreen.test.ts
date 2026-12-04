import { describe, expect, test } from "bun:test";
import {
  DEFAULT_EVERGREEN_CONFIG,
  captionsTooSimilar,
  pickEvergreen,
  repostVsOriginalSummary,
  type PostPerfRow,
} from "../src/evergreen.ts";

const NOW = new Date("2026-11-27T21:30:00+08:00");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

describe("Task 050 Step 1: pickEvergreen, captionsTooSimilar & repostVsOriginalSummary", () => {
  test("empty stats or disabled config returns []", () => {
    expect(pickEvergreen([], [], { ...DEFAULT_EVERGREEN_CONFIG, enabled: true }, NOW)).toEqual([]);
    const row: PostPerfRow = { draft_id: "d1", account_id: "acc1", platform: "tiktok", published_at: daysAgo(60), views: 5000, shares: 100, saves: 50, comments: 20 };
    expect(pickEvergreen([row], [], { ...DEFAULT_EVERGREEN_CONFIG, enabled: false }, NOW)).toEqual([]);
  });

  test("filters too young, taken down, already reposted recently, max 3 ever, and enforces top % cut", () => {
    const stats: PostPerfRow[] = [
      // 10 posts: top 20% = top 2
      { draft_id: "best_ok", account_id: "a1", platform: "tiktok", published_at: daysAgo(60), views: 10_000, shares: 200, saves: 100, comments: 50 },
      { draft_id: "too_young", account_id: "a1", platform: "tiktok", published_at: daysAgo(20), views: 12_000, shares: 300, saves: 100, comments: 40 },
      { draft_id: "taken_down", account_id: "a1", platform: "tiktok", published_at: daysAgo(70), views: 20_000, shares: 500, saves: 100, comments: 50, taken_down: true },
      { draft_id: "reposted_recent", account_id: "a1", platform: "tiktok", published_at: daysAgo(90), views: 9_500, shares: 150, saves: 80, comments: 30 },
      { draft_id: "reposted_3x", account_id: "a1", platform: "tiktok", published_at: daysAgo(200), views: 9_800, shares: 180, saves: 90, comments: 35 },
      { draft_id: "low_1", account_id: "a1", platform: "tiktok", published_at: daysAgo(60), views: 400, shares: 2, saves: 1, comments: 0 },
      { draft_id: "low_2", account_id: "a1", platform: "tiktok", published_at: daysAgo(65), views: 350, shares: 1, saves: 1, comments: 0 },
      { draft_id: "low_3", account_id: "a1", platform: "tiktok", published_at: daysAgo(70), views: 300, shares: 0, saves: 0, comments: 0 },
      { draft_id: "low_4", account_id: "a1", platform: "tiktok", published_at: daysAgo(75), views: 250, shares: 0, saves: 0, comments: 0 },
      { draft_id: "low_5", account_id: "a1", platform: "tiktok", published_at: daysAgo(80), views: 200, shares: 0, saves: 0, comments: 0 },
      { draft_id: "low_6", account_id: "a1", platform: "tiktok", published_at: daysAgo(85), views: 150, shares: 0, saves: 0, comments: 0 },
    ];
    const history = [
      { original_draft_id: "reposted_recent", repost_draft_id: "r1", reposted_at: daysAgo(10) },
      { original_draft_id: "reposted_3x", repost_draft_id: "r2", reposted_at: daysAgo(180) },
      { original_draft_id: "reposted_3x", repost_draft_id: "r3", reposted_at: daysAgo(120) },
      { original_draft_id: "reposted_3x", repost_draft_id: "r4", reposted_at: daysAgo(60) },
    ];

    // With top_percent = 40% across 10 active posts -> top 4 are too_young, best_ok, reposted_3x, reposted_recent.
    // Only best_ok passes age >= 45, not taken_down, not recently reposted, and < 3 reposts ever.
    const picks = pickEvergreen(
      stats,
      history,
      { enabled: true, min_age_days: 45, top_percent: 40, max_per_week: 2, require_approval: true },
      NOW,
    );
    expect(picks.map((p) => p.draft_id)).toEqual(["best_ok"]);
    expect(picks[0]!.normalized_score).toBeGreaterThan(1);
  });

  test("captionsTooSimilar detects identical and near-duplicate captions, allows fresh angle", () => {
    expect(captionsTooSimilar("Kopi ais RM5 hujung minggu ni!", "Kopi ais RM5 hujung minggu ni!")).toBe(true);
    expect(captionsTooSimilar("Kopi ais RM5 hujung minggu ni!", "kopi ais rm5 hujung minggu ni")).toBe(true);
    expect(captionsTooSimilar("Kopi ais RM5 hujung minggu ni!", "")).toBe(true);
    expect(captionsTooSimilar("Kopi ais RM5 hujung minggu ni!", "Panas terik? Cuba resepi bru sejuk baru kami hari ini! #kopikl")).toBe(false);
  });

  test("repostVsOriginalSummary computes repost vs asal ratio", () => {
    const summary = repostVsOriginalSummary([
      { draft_id: "orig_1", account_id: "a1", platform: "tiktok", published_at: daysAgo(90), views: 1000, shares: 0, saves: 0, comments: 0 },
      { draft_id: "rep_1", account_id: "a1", platform: "tiktok", published_at: daysAgo(5), views: 1500, shares: 0, saves: 0, comments: 0, repost_of: "orig_1" },
    ]);
    expect(summary.pairs).toHaveLength(1);
    expect(summary.pairs[0]!.ratio).toBe(1.5);
    expect(summary.avg_ratio).toBe(1.5);
  });
});
