import { and, desc, eq, gte, inArray, ne } from "drizzle-orm";
import type { RunOutcome, RunStatus } from "@agent-office/shared";
import type { Hub } from "./core.ts";
import { agents, contentDrafts, jobs, runs } from "./db/schema.ts";
import { CANARY_WORKSPACE } from "./canary.ts";
import { OWNER_WORKSPACE } from "./scope.ts";

export interface FlowHealthAgentInput {
  id: string;
  slug: string;
  name: string;
  role: string;
}

export interface FlowHealthRunInput {
  id: string;
  job_id: string;
  agent_id: string;
  workspace_id: string;
  job_title: string;
  status: RunStatus;
  outcome: RunOutcome | null;
  started_at: string;
  ended_at: string | null;
  tokens_in: number;
  tokens_out: number;
}

export interface FlowHealthDraftInput {
  id: string;
  agent_id: string | null;
  run_id: string | null;
  workspace_id: string;
  created_at: string;
}

export interface AgentFlowHealth {
  agent_id: string;
  slug: string;
  name: string;
  role: string;
  total: number;
  completed: number;
  stopped: {
    step_limit: number;
    token_limit: number;
    time_limit: number;
    stuck: number;
    cancelled: number;
    total: number;
  };
  failed: number;
  drafts: number;
  /** Red dot when 0 completed runs out of >= 3 in the window. */
  red_dot: boolean;
}

export interface ProblemRunItem {
  id: string;
  job_id: string;
  agent_id: string;
  agent_name: string;
  title: string;
  status: RunStatus;
  outcome: RunOutcome | null;
  started_at: string;
  ended_at: string | null;
  tokens: number;
}

export interface FlowHealthSummary {
  days: number;
  agents: AgentFlowHealth[];
  problem_runs: ProblemRunItem[];
}

/** Resolve the effective outcome of a finished run (handles legacy pre-085 runs with null outcome). */
export function effectiveOutcome(status: RunStatus, outcome: RunOutcome | null | undefined): RunOutcome | null {
  if (outcome) return outcome;
  if (status === "done") return "completed";
  if (status === "failed") return "failed";
  if (status === "cancelled") return "cancelled";
  return null;
}

/**
 * Task 085: Pure 14-day per-agent flow health aggregation.
 * Excludes internal canary workspace runs/drafts so real agent metrics stay clean.
 */
export function aggregateFlowHealth(input: {
  agents: readonly FlowHealthAgentInput[];
  runs: readonly FlowHealthRunInput[];
  drafts: readonly FlowHealthDraftInput[];
  nowMs?: number;
  days?: number;
}): FlowHealthSummary {
  const days = input.days ?? 14;
  const nowMs = input.nowMs ?? Date.now();
  const cutoffMs = nowMs - days * 86_400_000;

  const agentMap = new Map<string, AgentFlowHealth>();
  for (const a of input.agents) {
    agentMap.set(a.id, {
      agent_id: a.id,
      slug: a.slug,
      name: a.name,
      role: a.role,
      total: 0,
      completed: 0,
      stopped: { step_limit: 0, token_limit: 0, time_limit: 0, stuck: 0, cancelled: 0, total: 0 },
      failed: 0,
      drafts: 0,
      red_dot: false,
    });
  }

  const validRuns = input.runs.filter((r) => {
    if (r.workspace_id === CANARY_WORKSPACE) return false;
    const ts = Date.parse(r.started_at);
    return !Number.isNaN(ts) && ts >= cutoffMs;
  });

  const problemCandidates: ProblemRunItem[] = [];

  for (const r of validRuns) {
    const row = agentMap.get(r.agent_id);
    if (!row) continue;
    row.total++;
    const eff = effectiveOutcome(r.status, r.outcome);
    if (eff === "completed") {
      row.completed++;
    } else if (eff === "failed") {
      row.failed++;
    } else if (eff === "step_limit" || eff === "token_limit" || eff === "time_limit" || eff === "stuck" || eff === "cancelled") {
      row.stopped[eff]++;
      row.stopped.total++;
    }

    if (r.status !== "running" && eff !== "completed") {
      problemCandidates.push({
        id: r.id,
        job_id: r.job_id,
        agent_id: r.agent_id,
        agent_name: row.name,
        title: r.job_title,
        status: r.status,
        outcome: r.outcome ?? eff,
        started_at: r.started_at,
        ended_at: r.ended_at,
        tokens: (r.tokens_in ?? 0) + (r.tokens_out ?? 0),
      });
    }
  }

  for (const d of input.drafts) {
    if (d.workspace_id === CANARY_WORKSPACE) continue;
    if (!d.agent_id) continue;
    const ts = Date.parse(d.created_at);
    if (Number.isNaN(ts) || ts < cutoffMs) continue;
    const row = agentMap.get(d.agent_id);
    if (row) row.drafts++;
  }

  const agentList = [...agentMap.values()].map((a) => ({
    ...a,
    red_dot: a.total >= 3 && a.completed === 0,
  }));

  problemCandidates.sort((a, b) => b.started_at.localeCompare(a.started_at));

  return {
    days,
    agents: agentList,
    problem_runs: problemCandidates.slice(0, 5),
  };
}

/** Load 14-day flow health for owner workspace from SQLite. */
export function loadFlowHealth(hub: Hub, now = new Date(), days = 14): FlowHealthSummary {
  const cutoffIso = new Date(now.getTime() - days * 86_400_000).toISOString();
  const agentRows = hub.db
    .select({ id: agents.id, slug: agents.slug, name: agents.name, role: agents.role })
    .from(agents)
    .where(eq(agents.workspace_id, OWNER_WORKSPACE))
    .all();

  const agentIds = agentRows.map((a) => a.id);
  const runRows = agentIds.length
    ? hub.db
        .select({
          id: runs.id,
          job_id: runs.job_id,
          agent_id: runs.agent_id,
          workspace_id: jobs.workspace_id,
          job_title: jobs.title,
          status: runs.status,
          outcome: runs.outcome,
          started_at: runs.started_at,
          ended_at: runs.ended_at,
          tokens_in: runs.tokens_in,
          tokens_out: runs.tokens_out,
        })
        .from(runs)
        .innerJoin(jobs, eq(runs.job_id, jobs.id))
        .where(and(inArray(runs.agent_id, agentIds), ne(jobs.workspace_id, CANARY_WORKSPACE), gte(runs.started_at, cutoffIso)))
        .orderBy(desc(runs.started_at))
        .all()
    : [];

  const draftRows = agentIds.length
    ? hub.db
        .select({
          id: contentDrafts.id,
          agent_id: contentDrafts.agent_id,
          run_id: contentDrafts.run_id,
          workspace_id: contentDrafts.workspace_id,
          created_at: contentDrafts.created_at,
        })
        .from(contentDrafts)
        .where(and(ne(contentDrafts.workspace_id, CANARY_WORKSPACE), gte(contentDrafts.created_at, cutoffIso)))
        .all()
    : [];

  return aggregateFlowHealth({
    agents: agentRows,
    runs: runRows,
    drafts: draftRows,
    nowMs: now.getTime(),
    days,
  });
}
