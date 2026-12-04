import type { OfficeState } from "@agent-office/shared";
import { isChatJob } from "./jobs.ts";

/**
 * The work feed under/beside the 3D office:
 * mixes approvals waiting, pending drafts, running/queued/done/failed jobs, and
 * schedules fired. Chat and consult jobs are skipped. Pure, from the reducer state only.
 * (Note: `OfficeState` only keeps pending drafts, not decided/published drafts.)
 */
export type FeedKind = "needs_you" | "draft" | "working" | "queued" | "done" | "failed" | "schedule";

export interface FeedItem {
  key: string;
  kind: FeedKind;
  /** Short line, e.g. the job title or the approval's action. */
  title: string;
  agent_id: string | null;
  /** Where a tap goes. */
  to: string;
  /** ISO time used for sorting and "5 min ago". */
  at: string;
  /** True when older than 7 days (collapsed under "Lama" in the UI). */
  old?: boolean;
}

/** Finished jobs older than this drop off the feed. */
const RECENT_MS = 6 * 3600_000;
/** Items older than 7 days collapse into "Lama" behind a "Tunjuk" toggle (Task 070 #7). */
export const OLD_FEED_MS = 7 * 86_400_000;

const ORDER: FeedKind[] = ["needs_you", "draft", "working", "queued", "failed", "schedule", "done"];

function collectFeedItems(state: OfficeState, now: number): FeedItem[] {
  const items: FeedItem[] = [];
  const isOld = (iso: string) => {
    const ms = Date.parse(iso);
    return Number.isFinite(ms) && now - ms > OLD_FEED_MS;
  };
  for (const a of Object.values(state.pending_approvals)) {
    items.push({
      key: `a:${a.id}`,
      kind: "needs_you",
      title: a.action,
      agent_id: a.agent_id,
      to: "/approvals",
      at: a.requested_at,
      old: isOld(a.requested_at),
    });
  }
  for (const d of Object.values(state.pending_drafts)) {
    const at = d.updated_at ?? d.created_at;
    items.push({
      key: `d:${d.id}`,
      kind: "draft",
      title: `${d.kind.replace(/_/g, " ")} for ${d.platform}`,
      agent_id: d.agent_id,
      to: "/drafts",
      at,
      old: isOld(at),
    });
  }
  for (const j of Object.values(state.jobs)) {
    // chat lives in Chat; consults show through the agent that asked
    if (isChatJob(j) || j.type === "consult") continue;
    const runs = j.run_ids.map((id) => state.runs[id]).filter(Boolean);
    const last = runs.at(-1);
    const at = last?.ended_at ?? last?.started_at ?? j.created_at;
    const to = `/jobs/${j.id}`;
    if (j.status === "running") {
      items.push({ key: `j:${j.id}`, kind: "working", title: j.title, agent_id: j.agent_id, to, at, old: isOld(at) });
    } else if (j.status === "queued") {
      items.push({ key: `j:${j.id}`, kind: "queued", title: j.title, agent_id: j.agent_id, to, at: j.created_at, old: isOld(j.created_at) });
    } else if (now - Date.parse(at) <= RECENT_MS) {
      if (j.status === "done") {
        const kind: FeedKind = j.trigger === "schedule" ? "schedule" : "done";
        items.push({ key: `j:${j.id}`, kind, title: j.title, agent_id: j.agent_id, to, at, old: isOld(at) });
      } else if (j.status === "failed") {
        items.push({ key: `j:${j.id}`, kind: "failed", title: j.title, agent_id: j.agent_id, to, at, old: isOld(at) });
      }
    }
  }
  return items;
}

/**
 * Partition feed items into fresh (≤ 7 days) and old (> 7 days) BEFORE applying the limit.
 * Pins `needs_you` on top; otherwise sorts newest first by `at`. Used by `WorkFeed.vue`.
 */
export function workFeedPartitioned(state: OfficeState, now = Date.now(), limit = 12): { fresh: FeedItem[]; old: FeedItem[] } {
  const sorted = collectFeedItems(state, now).sort((a, b) => {
    const aPin = a.kind === "needs_you" ? 0 : 1;
    const bPin = b.kind === "needs_you" ? 0 : 1;
    if (aPin !== bPin) return aPin - bPin;
    return Date.parse(b.at) - Date.parse(a.at);
  });
  const { fresh, old } = splitWorkFeed(sorted, now);
  return { fresh: fresh.slice(0, limit), old };
}

export function workFeed(state: OfficeState, now = Date.now(), limit = 12): FeedItem[] {
  return collectFeedItems(state, now)
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || Date.parse(b.at) - Date.parse(a.at))
    .slice(0, limit);
}

/** Partition feed items into fresh (≤ 7 days) and old (> 7 days, collapsed behind "Lama · Tunjuk"). Pure. */
export function splitWorkFeed(items: FeedItem[], now = Date.now()): { fresh: FeedItem[]; old: FeedItem[] } {
  const fresh: FeedItem[] = [];
  const old: FeedItem[] = [];
  for (const item of items) {
    const ms = Date.parse(item.at);
    const isOld = item.old ?? (Number.isFinite(ms) && now - ms > OLD_FEED_MS);
    if (isOld) old.push(item);
    else fresh.push(item);
  }
  return { fresh, old };
}

/** Counts for the feed's header chips. */
export function feedCounts(state: OfficeState): { needs_you: number; working: number; queued: number } {
  const jobs = Object.values(state.jobs).filter((j) => !isChatJob(j) && j.type !== "consult");
  return {
    needs_you: Object.keys(state.pending_approvals).length + Object.keys(state.pending_drafts).length,
    working: jobs.filter((j) => j.status === "running").length,
    queued: jobs.filter((j) => j.status === "queued").length,
  };
}
