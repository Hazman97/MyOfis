import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { agents, contentDrafts, jobs, projects, runners, runs, uploads } from "../src/db/schema.ts";
import { createTestEnv, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(async () => {
  await env?.close();
});

const KEY_EG = "zk_050_evergreen_key_123456789";
let fakeZernio: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  fakeZernio = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (req.headers.get("authorization") !== `Bearer ${KEY_EG}`) {
        return Response.json({ error: "Invalid API key" }, { status: 401 });
      }
      if (url.pathname === "/api/v1/profiles") {
        return Response.json({ profiles: [{ _id: "prof_eg", name: "MyOfis – HQ", isDefault: true }] });
      }
      if (url.pathname === "/api/v1/accounts") {
        return Response.json({
          accounts: [
            { _id: "acc_tt_eg", platform: "tiktok", username: "kedai.eg", displayName: "Kedai EG", followersCount: 500, needsReconnection: false, isActive: true },
          ],
        });
      }
      return Response.json({ error: "not found" }, { status: 404 });
    },
  });
});

afterAll(() => {
  fakeZernio.stop(true);
});

describe("Task 050: Evergreen reposts (weekly job, caption-copy retry/skip, require_approval guard, repost vs asal)", () => {
  test("require_approval=false refused when no auto_publish agent; weekly job creates pending drafts with repost_of; copied caption retried once then skipped", async () => {
    env = await createTestEnv(
      {},
      {
        zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1`,
        publicBaseUrl: "https://office.example.com",
      },
    );

    env.hub.hub.db
      .insert(projects)
      .values({ id: "prj_eg", workspace_id: "owner", slug: "kedai-eg", name: "Kedai EG", enabled: true })
      .run();
    env.hub.hub.db
      .insert(runners)
      .values({ id: "rnr_eg", name: "sim", token_hash: "eg_hash", status: "online" })
      .run();
    await env.api("/api/social-accounts/zernio", { body: { label: "EG", api_key: KEY_EG } });

    // Set posting queue slots so evergreen drafts know their next slot
    await env.api("/api/queues/acc_tt_eg", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "20:00" }], paused: false },
    });

    // 1) require_approval: false must be REFUSED when no agent has auto_publish enabled
    const refused = await env.api("/api/evergreen/acc_tt_eg", {
      method: "PUT",
      body: { enabled: true, min_age_days: 45, top_percent: 50, max_per_week: 2, require_approval: false },
    });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain("auto_publish");

    // Save valid evergreen config (require_approval: true)
    const saved = await env.api("/api/evergreen/acc_tt_eg", {
      method: "PUT",
      body: { enabled: true, min_age_days: 45, top_percent: 100, max_per_week: 2, require_approval: true },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.config.enabled).toBe(true);

    // Seed 2 old published drafts with high stats
    const filesDir = join(env.dir, "files");
    mkdirSync(filesDir, { recursive: true });
    writeFileSync(join(filesDir, "eg1.mp4"), new Uint8Array(128).fill(1));
    writeFileSync(join(filesDir, "eg2.mp4"), new Uint8Array(128).fill(2));
    env.hub.hub.db
      .insert(uploads)
      .values([
        { id: "up_eg1", workspace_id: "owner", name: "eg1.mp4", content_type: "video/mp4", size: 128, path: "eg1.mp4" },
        { id: "up_eg2", workspace_id: "owner", name: "eg2.mp4", content_type: "video/mp4", size: 128, path: "eg2.mp4" },
      ])
      .run();

    const ag = env.hub.hub.db.select({ id: agents.id }).from(agents).get()!;
    const oldDate = new Date(Date.now() - 60 * 86_400_000).toISOString();
    env.hub.hub.db
      .insert(contentDrafts)
      .values([
        {
          id: "drf_orig_1",
          workspace_id: "owner",
          project_id: "prj_eg",
          agent_id: ag.id,
          platform: "tiktok",
          kind: "video",
          title: "Kopi Ais Viral",
          body: "Kopi ais paling padu di KL, cuba hari ini!",
          original_body: "Kopi ais paling padu di KL, cuba hari ini!",
          status: "published",
          decided_at: oldDate,
          created_at: oldDate,
          meta: { post_type: "social", excerpt: "", tags: [], event_date: "", event_time: "", location: "", video_url: "", cover_upload_id: null, video_upload_id: "up_eg1", social_account: "acc_tt_eg", images: [] },
        },
        {
          id: "drf_orig_2",
          workspace_id: "owner",
          project_id: "prj_eg",
          agent_id: ag.id,
          platform: "tiktok",
          kind: "video",
          title: "Croissant Rangup",
          body: "Croissant mentega baru keluar oven setiap pagi!",
          original_body: "Croissant mentega baru keluar oven setiap pagi!",
          status: "published",
          decided_at: oldDate,
          created_at: oldDate,
          meta: { post_type: "social", excerpt: "", tags: [], event_date: "", event_time: "", location: "", video_url: "", cover_upload_id: null, video_upload_id: "up_eg2", social_account: "acc_tt_eg", images: [] },
        },
      ])
      .run();

    env.hub.hub.evergreen.recordPostStats("drf_orig_1", { views: 15_000, shares: 300, saves: 200, comments: 80 });
    env.hub.hub.evergreen.recordPostStats("drf_orig_2", { views: 12_000, shares: 200, saves: 150, comments: 40 });

    // 2) Run weekly job -> creates 2 caption_only jobs
    const weekly = env.hub.hub.evergreen.runWeekly();
    expect(weekly.picks).toBe(2);
    expect(weekly.jobs).toHaveLength(2);

    // Job 0: returns a FRESH caption -> creates pending draft with repost_of = drf_orig_1
    const j0 = env.hub.hub.db.select().from(jobs).where(eq(jobs.id, weekly.jobs[0]!)).get()!;
    const created = env.hub.hub.evergreen.onCaptionDone(
      j0 as { id: string; workspace_id: string; input: Record<string, unknown> },
      "Cuaca panas? Ini sebab ramai repeat order kopi sejuk kami setiap petang! #kopikl",
      null,
      "run_cap_0",
    );
    expect(created).toBeTruthy();
    expect(created!.status).toBe("draft");
    expect(created!.meta?.repost_of).toBe("drf_orig_1");
    expect(created!.meta?.repost_original_views).toBe(15_000);
    expect(created!.meta?.proposed_publish_at).toBeTruthy();

    // Job 1: attempt 1 returns the OLD caption -> refused & retried once (creates attempt 2 job)
    const j1 = env.hub.hub.db.select().from(jobs).where(eq(jobs.id, weekly.jobs[1]!)).get()!;
    const beforeRetryCount = env.hub.hub.db.select().from(jobs).all().length;
    const dup1 = env.hub.hub.evergreen.onCaptionDone(
      j1 as { id: string; workspace_id: string; input: Record<string, unknown> },
      "Croissant mentega baru keluar oven setiap pagi!",
      null,
      "run_cap_1",
    );
    expect(dup1).toBeNull();
    const afterRetryJobs = env.hub.hub.db.select().from(jobs).all();
    expect(afterRetryJobs.length).toBe(beforeRetryCount + 1);
    const retryJob = afterRetryJobs[afterRetryJobs.length - 1]!;
    expect((retryJob.input as { evergreen_pick?: { attempt?: number } }).evergreen_pick?.attempt).toBe(2);

    // Attempt 2 ALSO copies old caption -> skipped with a note (no draft created)
    const dup2 = env.hub.hub.evergreen.onCaptionDone(
      retryJob as { id: string; workspace_id: string; input: Record<string, unknown> },
      "Croissant mentega baru keluar oven setiap pagi!",
      null,
      "run_cap_2",
    );
    expect(dup2).toBeNull();
    expect(env.hub.hub.evergreen.skippedNotes).toHaveLength(1);
    expect(env.hub.hub.evergreen.skippedNotes[0]!.original_draft_id).toBe("drf_orig_2");

    // 3) Record stats for repost & check repost vs asal summary API
    env.hub.hub.db.update(contentDrafts).set({ status: "published" }).where(eq(contentDrafts.id, created!.id)).run();
    env.hub.hub.evergreen.recordPostStats(created!.id, { views: 18_000, shares: 350, saves: 220, comments: 90 });
    const summary = await env.api("/api/evergreen/acc_tt_eg/summary");
    expect(summary.status).toBe(200);
    expect(summary.body.pairs).toHaveLength(1);
    expect(summary.body.pairs[0].original_draft_id).toBe("drf_orig_1");
    expect(summary.body.pairs[0].repost_draft_id).toBe(created!.id);
    expect(summary.body.avg_ratio).toBeGreaterThan(1);
  });
});
