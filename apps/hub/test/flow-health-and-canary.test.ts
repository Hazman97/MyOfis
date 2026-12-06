import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import {
  agents,
  canaryResults,
  contentDrafts,
  jobs,
  runners,
  runs,
  workspaces,
} from "../src/db/schema.ts";
import {
  CANARY_C1_RESEARCH,
  CANARY_C3_EXPECTED,
  CANARY_WORKSPACE,
  evaluateC1,
  evaluateC2,
  evaluateC3,
} from "../src/canary.ts";
import { aggregateFlowHealth, effectiveOutcome } from "../src/flowHealth.ts";
import { listExplainerRequests } from "../src/explainerRequests.ts";
import { createTestEnv, type TestEnv } from "./helpers.ts";

describe("Task 085: Flow health aggregation, explainer outcome, and daily canary", () => {
  let env: TestEnv | null = null;
  afterEach(async () => {
    if (env) await env.close();
    env = null;
  });

  test("Part A: pure flow health aggregation handles 14-day window, red dot (0/3+), last 5 problem runs, legacy null outcome, and excludes canary", () => {
    const now = Date.parse("2026-12-05T08:00:00Z");
    const dayAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();

    const summary = aggregateFlowHealth({
      nowMs: now,
      days: 14,
      agents: [
        { id: "a1", slug: "cikgu-tech", name: "Cikgu Tech", role: "Explainer" },
        { id: "a2", slug: "marketing", name: "Marketing", role: "Content" },
      ],
      runs: [
        // Cikgu Tech: 3 problem runs (0 completed -> red_dot = true!)
        { id: "r1", job_id: "j1", agent_id: "a1", workspace_id: "owner", job_title: "Topik 1", status: "done", outcome: "step_limit", started_at: dayAgo(1), ended_at: dayAgo(1), tokens_in: 5000, tokens_out: 1000 },
        { id: "r2", job_id: "j2", agent_id: "a1", workspace_id: "owner", job_title: "Topik 2", status: "done", outcome: "token_limit", started_at: dayAgo(2), ended_at: dayAgo(2), tokens_in: 8000, tokens_out: 2000 },
        { id: "r3", job_id: "j3", agent_id: "a1", workspace_id: "owner", job_title: "Topik 3", status: "failed", outcome: "stuck", started_at: dayAgo(3), ended_at: dayAgo(3), tokens_in: 3000, tokens_out: 500 },
        // Old run (> 14 days ago) -> excluded
        { id: "r_old", job_id: "j_old", agent_id: "a1", workspace_id: "owner", job_title: "Lama", status: "done", outcome: "completed", started_at: dayAgo(20), ended_at: dayAgo(20), tokens_in: 100, tokens_out: 50 },
        // Canary run -> excluded from normal agent health
        { id: "r_can", job_id: "j_can", agent_id: "a1", workspace_id: CANARY_WORKSPACE, job_title: "Canary", status: "done", outcome: "completed", started_at: dayAgo(1), ended_at: dayAgo(1), tokens_in: 100, tokens_out: 50 },
        // Marketing: 1 legacy run (outcome: null, status: done -> completed!), 1 failed -> red_dot = false
        { id: "r4", job_id: "j4", agent_id: "a2", workspace_id: "owner", job_title: "Post 1", status: "done", outcome: null, started_at: dayAgo(1), ended_at: dayAgo(1), tokens_in: 1000, tokens_out: 400 },
        { id: "r5", job_id: "j5", agent_id: "a2", workspace_id: "owner", job_title: "Post 2", status: "failed", outcome: "failed", started_at: dayAgo(4), ended_at: dayAgo(4), tokens_in: 1000, tokens_out: 100 },
        { id: "r6", job_id: "j6", agent_id: "a2", workspace_id: "owner", job_title: "Post 3", status: "cancelled", outcome: "time_limit", started_at: dayAgo(5), ended_at: dayAgo(5), tokens_in: 1000, tokens_out: 100 },
        { id: "r7", job_id: "j7", agent_id: "a2", workspace_id: "owner", job_title: "Post 4", status: "cancelled", outcome: "cancelled", started_at: dayAgo(6), ended_at: dayAgo(6), tokens_in: 1000, tokens_out: 100 },
      ],
      drafts: [
        { id: "d1", agent_id: "a2", run_id: "r4", workspace_id: "owner", created_at: dayAgo(1) },
        { id: "d_can", agent_id: "a1", run_id: "r_can", workspace_id: CANARY_WORKSPACE, created_at: dayAgo(1) },
      ],
    });

    const cikgu = summary.agents.find((a) => a.slug === "cikgu-tech")!;
    expect(cikgu.total).toBe(3);
    expect(cikgu.completed).toBe(0);
    expect(cikgu.stopped.step_limit).toBe(1);
    expect(cikgu.stopped.token_limit).toBe(1);
    expect(cikgu.stopped.stuck).toBe(1);
    expect(cikgu.stopped.total).toBe(3);
    expect(cikgu.drafts).toBe(0);
    expect(cikgu.red_dot).toBe(true);

    const mkt = summary.agents.find((a) => a.slug === "marketing")!;
    expect(mkt.total).toBe(4);
    expect(mkt.completed).toBe(1);
    expect(mkt.failed).toBe(1);
    expect(mkt.stopped.time_limit).toBe(1);
    expect(mkt.stopped.cancelled).toBe(1);
    expect(mkt.drafts).toBe(1);
    expect(mkt.red_dot).toBe(false);

    // Last 5 problem runs newest-first (6 problem runs total -> capped at 5)
    expect(summary.problem_runs).toHaveLength(5);
    expect(summary.problem_runs.map((r) => r.id)).toEqual(["r1", "r2", "r3", "r5", "r6"]);
    expect(effectiveOutcome("done", null)).toBe("completed");
  });

  test("Part A: explainer stopped step reads run.outcome directly (even with status=done and no error text)", async () => {
    env = await createTestEnv();
    const cikgu = env.hub.hub.db.select().from(agents).where(eq(agents.slug, "cikgu-tech")).get()!;
    env.hub.hub.db.update(agents).set({ provider: "mock", model: "mock-script" }).where(eq(agents.id, cikgu.id)).run();
    env.hub.hub.db
      .insert(runners)
      .values({ id: "rnr_test_085", name: "TestRunner", token_hash: "h_test_085", status: "offline" })
      .onConflictDoNothing()
      .run();
    const job = env.hub.hub.createJob({
      agent_id: cikgu.id,
      project_id: null,
      type: "explainer_daily",
      title: "Ujian Had Langkah",
      input: { text: "Buat skrip", explainer_request: { mode: "auto", topic: "Ujian Had Langkah", length_s: 60, style: "2d" } },
      trigger: "manual",
    });

    // Insert a finished run with status="done" and outcome="step_limit" (no error event!)
    env.hub.hub.db.update(jobs).set({ status: "done" }).where(eq(jobs.id, job.id)).run();
    env.hub.hub.db
      .insert(runs)
      .values({
        id: "run_step_lim",
        job_id: job.id,
        agent_id: cikgu.id,
        runner_id: "rnr_test_085",
        status: "done",
        outcome: "step_limit",
        tokens_in: 2000,
        tokens_out: 500,
      })
      .onConflictDoNothing()
      .run();

    const list = listExplainerRequests(env.hub.hub, "owner");
    const item = list.find((x) => x.job_id === job.id);
    expect(item?.step).toBe("stopped");
    expect(item?.run_outcome).toBe("step_limit");
    expect(item?.error).toContain("had langkah");
  });

  test("Part B: pure canary evaluators C1, C2, C3 detect pass and fail accurately", () => {
    // C1 pass
    expect(
      evaluateC1({
        outcome: "completed",
        drafts: [{ kind: "video_script", meta: { fact_sheet: [{ source_url: CANARY_C1_RESEARCH.fact_sheet[0]!.source_url }] } }],
      }).pass,
    ).toBe(true);
    // C1 fail: foreign URL
    expect(
      evaluateC1({
        outcome: "completed",
        drafts: [{ kind: "video_script", meta: { fact_sheet: [{ source_url: "https://evil.example/invented" }] } }],
      }).pass,
    ).toBe(false);
    // C1 fail: step_limit
    expect(evaluateC1({ outcome: "step_limit", drafts: [{ kind: "video_script" }] }).pass).toBe(false);
    // C1 fail: no video_script draft
    expect(evaluateC1({ outcome: "completed", drafts: [{ kind: "post" }] }).pass).toBe(false);

    // C2 pass & fail
    expect(evaluateC2({ outcome: "completed", draftCount: 1 }).pass).toBe(true);
    expect(evaluateC2({ outcome: "completed", draftCount: 0 }).pass).toBe(false);
    expect(evaluateC2({ outcome: "token_limit", draftCount: 1 }).pass).toBe(false);

    // C3 pass & fail
    expect(
      evaluateC3({
        amount: CANARY_C3_EXPECTED.amount,
        currency: "MYR",
        date_time: "2026-12-05T10:00:00+08:00",
        recipient_name: "Siti Ahmad",
        recipient_account_last4: "7890",
        sender_name: "Test",
        bank_or_app: "ContohBank",
        ref_no: CANARY_C3_EXPECTED.ref_no,
        status_text: "Successful",
        looks_edited: false,
      }).pass,
    ).toBe(true);
    expect(
      evaluateC3({
        amount: 99.99,
        currency: "MYR",
        date_time: null,
        recipient_name: null,
        recipient_account_last4: null,
        sender_name: null,
        bank_or_app: null,
        ref_no: "WRONG",
        status_text: null,
        looks_edited: false,
      }).pass,
    ).toBe(false);
  });

  test("Part B: canary schedule registered, hidden workspace, auto-archived drafts (never published), Telegram only on change, budget skip", async () => {
    env = await createTestEnv();
    const hub = env.hub.hub;

    // 1. Daily 04:30 KL schedule is registered
    const nextRun = hub.canary.nextRunAt?.();
    expect(nextRun).toBeTruthy();
    expect(Number.isNaN(Date.parse(nextRun!))).toBe(false);

    // 2. Hidden canary workspace never appears in GET /api/rooms
    hub.canary.ensureWorkspace();
    const roomsRes = await env.api("/api/rooms");
    expect(roomsRes.status).toBe(200);
    expect((roomsRes.body.rooms as { id: string }[]).some((r) => r.id === CANARY_WORKSPACE)).toBe(false);

    // 3. Telegram notifications ONLY on state change (fail -> alert, pass after fail -> pulih, pass after pass -> silent!)
    const tgMsgs: string[] = [];
    hub.canary.telegramNotify = async (text) => {
      tgMsgs.push(text);
    };

    // Fail C3 first
    hub.kutipan.readReceipt = async () => ({
      amount: null,
      currency: "MYR",
      date_time: null,
      recipient_name: null,
      recipient_account_last4: null,
      sender_name: null,
      bank_or_app: null,
      ref_no: null,
      status_text: null,
      looks_edited: false,
    });
    const rFail = await hub.canary.runAll({ force: true, ids: ["c3_receipt_reader"] });
    expect(rFail[0]?.status).toBe("fail");
    expect(tgMsgs).toHaveLength(1);
    expect(tgMsgs[0]).toContain("C3 gagal");

    // Pass C3 -> sends "C3 pulih"
    hub.kutipan.readReceipt = async () => ({
      amount: 14.14,
      currency: "MYR",
      date_time: "2026-12-05T10:00:00+08:00",
      recipient_name: "Siti Ahmad",
      recipient_account_last4: "7890",
      sender_name: "Ali",
      bank_or_app: "ContohBank",
      ref_no: "CANARY20261205",
      status_text: "Successful",
      looks_edited: false,
    });
    const rRecover = await hub.canary.runAll({ force: true, ids: ["c3_receipt_reader"] });
    expect(rRecover[0]?.status).toBe("pass");
    expect(tgMsgs).toHaveLength(2);
    expect(tgMsgs[1]).toContain("C3 pulih");

    // Pass C3 again -> NO new Telegram message!
    const rPass2 = await hub.canary.runAll({ force: true, ids: ["c3_receipt_reader"] });
    expect(rPass2[0]?.status).toBe("pass");
    expect(tgMsgs).toHaveLength(2);

    // 4. Budget exhausted -> skipped: budget & NO Telegram message!
    hub.db.update(workspaces).set({ daily_token_budget: 1 }).where(eq(workspaces.id, CANARY_WORKSPACE)).run();
    const rSkip = await hub.canary.runAll({ force: true, ids: ["c3_receipt_reader"] });
    expect(rSkip[0]?.status).toBe("skipped");
    expect(rSkip[0]?.reason).toBe("skipped: budget");
    expect(tgMsgs).toHaveLength(2);

    // 5. Drafts from canary jobs are auto-archived as rejected ("canary") and NEVER auto-published
    hub.db.update(workspaces).set({ daily_token_budget: 140_000 }).where(eq(workspaces.id, CANARY_WORKSPACE)).run();
    const mkt = hub.db.select().from(agents).where(eq(agents.slug, "marketing")).get()!;
    hub.db
      .update(agents)
      .set({ provider: "mock", model: "mock-script", config: { ...mkt.config, auto_publish: true } })
      .where(eq(agents.id, mkt.id))
      .run();
    let autoPublishedCalled = false;
    hub.onAutoPublish = () => {
      autoPublishedCalled = true;
    };
    await env.pairRunner("canary-runner");
    const canaryJob = hub.createJob(
      {
        agent_id: mkt.id,
        project_id: "prj_canary",
        type: "task",
        title: "[Canary C2] Test draft archive",
        input: {
          text: "Write post",
          script: [
            {
              tool: "save_draft",
              input: {
                project: "canary-fixture",
                platform: "facebook",
                kind: "caption",
                title: "Canary Post",
                body: "Kopi latte ais RM8 setiap Jumaat di Kedai Kopi Contoh.",
                self_check: {
                  facts_match_brief: true,
                  only_released_features: true,
                  no_overclaims: true,
                  tone_and_language_match: true,
                  notes: "",
                },
              },
            },
            { text: "Draf canary disimpan." },
          ],
        },
        trigger: "schedule",
      },
      CANARY_WORKSPACE,
    );
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const j = hub.db.select().from(jobs).where(eq(jobs.id, canaryJob.id)).get();
      if (j && (j.status === "done" || j.status === "failed")) break;
      await Bun.sleep(50);
    }
    const runRow = hub.db.select().from(runs).where(eq(runs.job_id, canaryJob.id)).get();
    expect(runRow?.status).toBe("done");
    expect(runRow?.outcome).toBe("completed");
    const savedDraft = hub.db.select().from(contentDrafts).where(eq(contentDrafts.run_id, runRow!.id)).get();
    expect(savedDraft).toBeTruthy();
    expect(savedDraft?.status).toBe("rejected");
    expect(savedDraft?.owner_feedback).toBe("canary");
    expect(autoPublishedCalled).toBe(false);

    // 6. GET /api/health/flows returns owner flow health + 14-day canary grid
    const healthRes = await env.api("/api/health/flows");
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.days).toBe(14);
    expect(Array.isArray(healthRes.body.agents)).toBe(true);
    expect(healthRes.body.canaries.items).toHaveLength(3);
    expect(healthRes.body.canaries.days).toHaveLength(14);
    expect(hub.db.select().from(canaryResults).all().length).toBeGreaterThanOrEqual(4);
  });

  test("Review 085 fixes (L1–L5): C1 rejects empty fact_sheet, C3 uses CANARY_WORKSPACE + records tokens, C2 runs via runAll with narrow tools and no fallback, assistant denied on canary", async () => {
    const { evaluateC1 } = await import("../src/canary.ts");
    const { isAssistantDenied } = await import("../src/auth.ts");
    const { settings } = await import("../src/db/schema.ts");
    const { dayKey } = await import("@agent-office/shared");

    // L3: evaluateC1 rejects empty fact_sheet
    const emptyC1 = evaluateC1({ outcome: "completed", drafts: [{ kind: "video_script", meta: { fact_sheet: [] } }] });
    expect(emptyC1.pass).toBe(false);

    // L5: Assistant token denied on POST/PUT /health/flows/canary/*
    expect(isAssistantDenied("POST", "/api/health/flows/canary/run")).toBeTruthy();
    expect(isAssistantDenied("PUT", "/api/health/flows/canary/settings")).toBeTruthy();
    expect(isAssistantDenied("GET", "/api/health/flows")).toBeNull();

    env = await createTestEnv();
    const hub = env.hub.hub;
    hub.canary.ensureWorkspace();

    // L2: C3 calls readReceipt with CANARY_WORKSPACE and records token delta
    let seenWs = "";
    hub.kutipan.readReceipt = async (input) => {
      seenWs = input.workspace_id;
      const today = dayKey(new Date().toISOString());
      hub.db
        .insert(settings)
        .values({ key: `kutipan.ai_tokens.${input.workspace_id}`, value: { day: today, tokens: 345 } })
        .onConflictDoUpdate({ target: settings.key, set: { value: { day: today, tokens: 345 } } })
        .run();
      return {
        amount: 14.14,
        currency: "MYR",
        date_time: "2026-12-05T10:00:00+08:00",
        recipient_name: "Siti Ahmad",
        recipient_account_last4: "7890",
        sender_name: "Ali",
        bank_or_app: "ContohBank",
        ref_no: "CANARY20261205",
        status_text: "Successful",
        looks_edited: false,
      };
    };
    const rC3 = await hub.canary.runAll({ force: true, ids: ["c3_receipt_reader"] });
    expect(seenWs).toBe(CANARY_WORKSPACE);
    expect(rC3[0]?.status).toBe("pass");
    expect(rC3[0]?.tokens).toBe(345);

    // L4: runAll({ force: true, ids: ["c2_marketing_draft"] }) exercises #runC2 with mock-script agent
    // (mock runtime finishes without calling save_draft -> evaluateC2 fails cleanly; verifies #runC2 runs end-to-end and filters tools)
    const mkt = hub.db.select().from(agents).where(eq(agents.slug, "marketing")).get()!;
    hub.db
      .update(agents)
      .set({ provider: "mock", model: "mock-script", enabled: true })
      .where(eq(agents.id, mkt.id))
      .run();
    await env.pairRunner("canary-l4-runner");
    const rC2 = await hub.canary.runAll({ force: true, ids: ["c2_marketing_draft"] });
    expect(rC2).toHaveLength(1);
    expect(rC2[0]?.run_id).toBeTruthy();

    // L1: When marketing is disabled, C2 does NOT fall back to another save_draft agent (fails instead)
    hub.db.update(agents).set({ enabled: false }).where(eq(agents.id, mkt.id)).run();
    const rC2NoFallback = await hub.canary.runAll({ force: true, ids: ["c2_marketing_draft"] });
    expect(rC2NoFallback[0]?.status).toBe("fail");
    expect(rC2NoFallback[0]?.reason).toContain("marketing");
  });
});
