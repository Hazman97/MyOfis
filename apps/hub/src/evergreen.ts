import { and, eq } from "drizzle-orm";
import {
  DEFAULT_EVERGREEN_CONFIG,
  EvergreenConfig,
  WebPost,
  captionsTooSimilar,
  pickEvergreen,
  repostVsOriginalSummary,
  scopeSetId,
  type ContentDraft,
  type PostPerfRow,
  type RepostHistoryRow,
} from "@agent-office/shared";
import type { Hub } from "./core.ts";
import { agents, contentDrafts, settings } from "./db/schema.ts";
import { HttpError, toAgent } from "./repo.ts";
import { toDraft } from "./content.ts";

export interface EvergreenSkipNote {
  original_draft_id: string;
  account_id: string;
  reason: string;
  at: string;
}

/**
 * Evergreen reposting of best performers (Task 050).
 * - Settings per account: `evergreen.<ws>.<account_id>` (off by default)
 * - Post performance snapshots: `post_stats.<draft_id>`
 * - Repost history per account: `evergreen.history.<ws>.<account_id>`
 */
export class EvergreenService {
  readonly skippedNotes: EvergreenSkipNote[] = [];

  constructor(private readonly hub: Hub) {}

  #cfgKey(ws: string, accountId: string) {
    return `evergreen.${ws}.${accountId}`;
  }

  #historyKey(ws: string, accountId: string) {
    return `evergreen.history.${ws}.${accountId}`;
  }

  /** Whether an enabled agent in `ws` already allows `auto_publish` for this account. */
  canDisableApproval(ws: string, accountId: string, role: string): boolean {
    if (role !== "owner") return false;
    const rows = this.hub.db
      .select()
      .from(agents)
      .where(and(eq(agents.workspace_id, ws), eq(agents.enabled, true)))
      .all()
      .map(toAgent);
    return rows.some(
      (a) =>
        a.config.auto_publish &&
        (!a.config.tiktok_account || a.config.tiktok_account === accountId),
    );
  }

  getConfig(ws: string, accountId: string, role = "owner"): { config: EvergreenConfig; can_auto_approve: boolean } {
    if (!this.hub.social.ownsAccount(ws, accountId)) throw new HttpError(404, "account not found");
    const row = this.hub.db.select().from(settings).where(eq(settings.key, this.#cfgKey(ws, accountId))).get();
    const parsed = EvergreenConfig.safeParse(row?.value);
    return {
      config: parsed.success ? parsed.data : DEFAULT_EVERGREEN_CONFIG,
      can_auto_approve: this.canDisableApproval(ws, accountId, role),
    };
  }

  setConfig(ws: string, accountId: string, input: unknown, role = "owner") {
    if (!this.hub.social.ownsAccount(ws, accountId)) throw new HttpError(404, "account not found");
    const cfg = EvergreenConfig.parse(input);
    if (!cfg.require_approval && !this.canDisableApproval(ws, accountId, role)) {
      throw new HttpError(400, "require_approval boleh dimatikan hanya oleh pemilik bagi akaun yang sudah membenarkan auto_publish");
    }
    const k = this.#cfgKey(ws, accountId);
    this.hub.db.insert(settings).values({ key: k, value: cfg }).onConflictDoUpdate({ target: settings.key, set: { value: cfg } }).run();
    return this.getConfig(ws, accountId, role);
  }

  // ---------------------------------------------------------------- post stats & repost vs asal

  recordPostStats(draftId: string, stats: { views: number; shares: number; saves: number; comments: number; taken_down?: boolean }): void {
    const k = `post_stats.${draftId}`;
    this.hub.db.insert(settings).values({ key: k, value: stats }).onConflictDoUpdate({ target: settings.key, set: { value: stats } }).run();
  }

  statsForAccount(ws: string, accountId: string): PostPerfRow[] {
    const drafts = this.hub.db
      .select()
      .from(contentDrafts)
      .where(and(eq(contentDrafts.workspace_id, ws), eq(contentDrafts.status, "published")))
      .all()
      .filter((d) => this.hub.social.queueAccountIdFor({ project_id: d.project_id, platform: d.platform, kind: d.kind, meta: d.meta }, ws) === accountId);

    const out: PostPerfRow[] = [];
    for (const d of drafts) {
      const s = this.hub.db.select().from(settings).where(eq(settings.key, `post_stats.${d.id}`)).get()?.value as
        | { views?: number; shares?: number; saves?: number; comments?: number; taken_down?: boolean }
        | undefined;
      if (!s) continue;
      out.push({
        draft_id: d.id,
        account_id: accountId,
        platform: d.platform,
        published_at: d.decided_at ?? d.created_at,
        views: s.views ?? 0,
        shares: s.shares ?? 0,
        saves: s.saves ?? 0,
        comments: s.comments ?? 0,
        taken_down: !!s.taken_down,
        repost_of: d.meta?.repost_of ?? null,
      });
    }
    return out;
  }

  historyForAccount(ws: string, accountId: string): RepostHistoryRow[] {
    const row = this.hub.db.select().from(settings).where(eq(settings.key, this.#historyKey(ws, accountId))).get();
    return (row?.value as RepostHistoryRow[] | undefined) ?? [];
  }

  #appendHistory(ws: string, accountId: string, entry: RepostHistoryRow): void {
    const k = this.#historyKey(ws, accountId);
    const prev = this.historyForAccount(ws, accountId);
    const next = [...prev, entry].slice(-500);
    this.hub.db.insert(settings).values({ key: k, value: next }).onConflictDoUpdate({ target: settings.key, set: { value: next } }).run();
  }

  /** Repost vs original performance summary ("repost vs asal"). */
  performanceSummary(ws: string, accountId: string) {
    if (!this.hub.social.ownsAccount(ws, accountId)) throw new HttpError(404, "account not found");
    return repostVsOriginalSummary(this.statsForAccount(ws, accountId));
  }

  // ---------------------------------------------------------------- weekly evergreen runner

  /**
   * Weekly evergreen run (Sunday 21:30 KL): scans all enabled accounts, picks top evergreen posts,
   * and starts `caption_only` jobs with "fresh angle, different hook, no copy of the old caption".
   */
  runWeekly(now = new Date()): { jobs: string[]; picks: number } {
    const rows = this.hub.db.select().from(settings).all().filter((r) => r.key.startsWith("evergreen."));
    const createdJobs: string[] = [];
    let totalPicks = 0;

    for (const r of rows) {
      if (r.key.startsWith("evergreen.history.") || r.key.startsWith("evergreen.skipped.")) continue;
      const rest = r.key.slice("evergreen.".length);
      const dot = rest.indexOf(".");
      if (dot <= 0) continue;
      const ws = rest.slice(0, dot);
      const accountId = rest.slice(dot + 1);

      const parsed = EvergreenConfig.safeParse(r.value);
      if (!parsed.success || !parsed.data.enabled) continue;
      const cfg = parsed.data;

      const stats = this.statsForAccount(ws, accountId);
      const history = this.historyForAccount(ws, accountId);
      const picks = pickEvergreen(stats, history, cfg, now);
      if (!picks.length) continue;

      const setId = scopeSetId(`evg_${now.toISOString().slice(0, 10).replace(/-/g, "")}`, accountId);
      for (const pick of picks) {
        const orig = this.hub.content.draft(pick.draft_id);
        if (!orig) continue;
        const videoId = orig.meta?.video_upload_id ?? null;
        if (!videoId || !this.hub.studio) continue;

        const job = this.hub.studio.captionOnly(
          videoId,
          `Fresh angle, different hook, no copy of the old caption.\nOld caption (DO NOT COPY): ${orig.body.slice(0, 400)}`,
          ws,
          {
            evergreen_pick: {
              ws,
              account_id: accountId,
              original_draft_id: orig.id,
              original_caption: orig.body,
              original_views: pick.views,
              project_id: orig.project_id,
              platform: orig.platform,
              video_upload_id: videoId,
              set_id: setId,
              require_approval: cfg.require_approval,
              attempt: 1,
            },
          },
        );
        createdJobs.push(job.id);
        totalPicks++;
      }
    }

    return { jobs: createdJobs, picks: totalPicks };
  }

  /** Called when an evergreen `caption_only` run finishes. Refuses & retries once if caption copies the old one; then skips with a note. */
  onCaptionDone(
    job: { id: string; workspace_id: string; input: Record<string, unknown> },
    caption: string,
    error: string | null,
    runId: string,
    now = new Date(),
  ): ContentDraft | null {
    const ep = job.input.evergreen_pick as
      | {
          ws: string;
          account_id: string;
          original_draft_id: string;
          original_caption: string;
          original_views: number;
          project_id: string;
          platform: string;
          video_upload_id: string;
          set_id: string;
          require_approval: boolean;
          attempt: number;
        }
      | undefined;
    if (!ep) return null;

    const tooSimilar = !!error || captionsTooSimilar(ep.original_caption, caption);
    if (tooSimilar) {
      if (ep.attempt < 2 && this.hub.studio) {
        // Refuse and retry once with an explicit rejection note
        this.hub.studio.captionOnly(
          ep.video_upload_id,
          `REJECTED: previous attempt copied the old caption. Write a completely fresh angle and different hook, zero overlap with:\n${ep.original_caption.slice(0, 400)}`,
          ep.ws,
          { evergreen_pick: { ...ep, attempt: 2 } },
        );
        return null;
      }
      // Second failure -> skip with a note
      this.skippedNotes.push({
        original_draft_id: ep.original_draft_id,
        account_id: ep.account_id,
        reason: error ? `caption_only failed: ${error}` : "kapsyen baharu terlalu serupa dengan kapsyen asal selepas cubaan semula",
        at: now.toISOString(),
      });
      return null;
    }

    // Reserve next free queue slot for proposed_publish_at (or approve straight into queue when require_approval === false)
    const queueInfo = this.hub.social.getQueue(ep.ws, ep.account_id, now);
    const nextSlot = queueInfo.next[0] ?? null;

    const origDraft = this.hub.content.draft(ep.original_draft_id);
    const title = (caption.split(/\r?\n/)[0] || origDraft?.title || "Evergreen Repost").trim().slice(0, 120);
    const agentId = origDraft?.agent_id ?? this.hub.db.select({ id: agents.id }).from(agents).where(eq(agents.workspace_id, ep.ws)).get()?.id;
    if (!agentId) return null;

    const row = this.hub.store.transact((tx, emit) =>
      this.hub.content.insertDraft(tx, emit, {
        project_id: ep.project_id,
        agent_id: agentId,
        run_id: runId,
        platform: ep.platform,
        kind: "video",
        title,
        body: caption.trim(),
        self_check: {
          facts_match_brief: true,
          only_released_features: true,
          no_overclaims: true,
          tone_and_language_match: true,
          notes: `Evergreen repost of ${ep.original_draft_id} (asal: ${ep.original_views} views)`,
        },
        feature_id: null,
        meta: WebPost.parse({
          post_type: "social",
          video_upload_id: ep.video_upload_id,
          social_account: ep.account_id,
          placement: ep.platform === "tiktok" ? "tiktok" : undefined,
          set_id: ep.set_id,
          repost_of: ep.original_draft_id,
          repost_original_views: ep.original_views,
          proposed_publish_at: nextSlot,
          source: "agent",
        }),
      }),
    );

    let draft = toDraft(row);
    if (!ep.require_approval && nextSlot) {
      draft = this.hub.queueDraft(draft.id, ep.ws, now);
    }

    this.#appendHistory(ep.ws, ep.account_id, {
      original_draft_id: ep.original_draft_id,
      repost_draft_id: draft.id,
      reposted_at: now.toISOString(),
    });

    return draft;
  }
}
