import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { agents, contentDrafts, events, jobs, projects, runners, runs, uploads } from "../src/db/schema.ts";
import { createTestEnv, type TestEnv } from "./helpers.ts";

function makeMp4(dest: string, seconds: number, color = "blue"): number {
  const proc = Bun.spawnSync(
    ["ffmpeg", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=320x240:r=25`, "-t", String(seconds), "-c:v", "libx264", "-pix_fmt", "yuv420p", dest],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0) throw new Error(`ffmpeg failed: ${proc.stderr.toString()}`);
  return statSync(dest).size;
}

let env: TestEnv;
afterEach(async () => {
  await env?.close();
});

const KEY_Q = "zk_048_queue_key_123456789";

const fz = {
  posts: [] as Record<string, unknown>[],
  presigned: [] as string[],
};

let fakeZernio: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  fakeZernio = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const base = `http://127.0.0.1:${fakeZernio.port}`;
      if (url.pathname.startsWith("/upload/")) {
        await req.arrayBuffer();
        return new Response(null, { status: 200 });
      }
      if (req.headers.get("authorization") !== `Bearer ${KEY_Q}`) {
        return Response.json({ error: "Invalid API key" }, { status: 401 });
      }
      if (url.pathname === "/api/v1/profiles") {
        return Response.json({ profiles: [{ _id: "prof_q", name: "MyOfis – HQ", isDefault: true }] });
      }
      if (url.pathname === "/api/v1/accounts") {
        return Response.json({
          accounts: [
            { _id: "acc_tt_q1", platform: "tiktok", username: "kedai.q1", displayName: "Kedai Q1", followersCount: 100, needsReconnection: false, isActive: true },
            { _id: "acc_tt_q2", platform: "tiktok", username: "kedai.q2", displayName: "Kedai Q2", followersCount: 50, needsReconnection: false, isActive: true },
          ],
        });
      }
      if (url.pathname === "/api/v1/media/presign" && req.method === "POST") {
        const b = (await req.json()) as { filename: string };
        fz.presigned.push(b.filename);
        const key = `${fz.presigned.length}_${b.filename}`;
        return Response.json({ uploadUrl: `${base}/upload/${key}`, publicUrl: `${base}/public/${key}`, key, expiresIn: 3600 });
      }
      if (url.pathname.endsWith("/tiktok/creator-info")) {
        return Response.json({ privacyLevels: [{ value: "PUBLIC_TO_EVERYONE" }] });
      }
      if (url.pathname === "/api/v1/posts" && req.method === "POST") {
        const body = (await req.json()) as Record<string, unknown>;
        fz.posts.push(body);
        return Response.json(
          {
            post: {
              _id: `post_${fz.posts.length}`,
              status: "published",
              platforms: [{ platform: "tiktok", status: "published", platformPostUrl: `https://www.tiktok.com/@kedai.q1/video/${fz.posts.length}` }],
            },
          },
          { status: 201 },
        );
      }
      return Response.json({ error: "not found" }, { status: 404 });
    },
  });
});

afterAll(() => {
  fakeZernio.stop(true);
});

async function setupEnv() {
  fz.posts = [];
  fz.presigned = [];
  env = await createTestEnv(
    {},
    {
      zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1`,
      publicBaseUrl: "https://office.example.com",
    },
  );
  env.hub.hub.db
    .insert(projects)
    .values({ id: "prj_q1", workspace_id: "owner", slug: "kedai-q1", name: "Kedai Q1", enabled: true })
    .run();
  env.hub.hub.db
    .insert(runners)
    .values({ id: "rnr_q1", name: "sim", token_hash: "q1_hash", status: "online" })
    .run();
  const conn = await env.api("/api/social-accounts/zernio", { body: { label: "Q1", api_key: KEY_Q } });
  expect(conn.status).toBe(201);

  const filesDir = join(env.dir, "files");
  mkdirSync(filesDir, { recursive: true });
  return { filesDir };
}

function addVideo(filesDir: string, id: string, name: string, fillByte: number, ws = "owner") {
  const rel = `${id}.mp4`;
  writeFileSync(join(filesDir, rel), new Uint8Array(256).fill(fillByte));
  env.hub.hub.db
    .insert(uploads)
    .values({ id, workspace_id: ws, name, content_type: "video/mp4", size: 256, path: rel })
    .run();
}

describe("Task 048 Part A: Queue slots, room scoping, atomic no-double-book, compact, publishDue fake clock", () => {
  test("room scoping (404), empty queue (400), concurrent queue never double-books, compact fills gaps, publishDue respects clock", async () => {
    const { filesDir } = await setupEnv();
    addVideo(filesDir, "up_q1", "v1.mp4", 11);
    addVideo(filesDir, "up_q2", "v2.mp4", 12);
    addVideo(filesDir, "up_q3", "v3.mp4", 13);

    // 1) Unknown / other room's account -> 404
    const foreign = await env.api("/api/queues/acc_other_room");
    expect(foreign.status).toBe(404);

    // 2) Empty queue -> /drafts/:id/queue returns 400 "set posting times first"
    const d1 = env.hub.hub.studio!.createOwnerDraft("owner", "up_q1", "acc_tt_q1", "Video 1");
    const emptyErr = await env.api(`/api/drafts/${d1.id}/queue`, { method: "POST" });
    expect(emptyErr.status).toBe(400);
    expect(emptyErr.body.error).toContain("set posting times first");

    // 3) Save queue slots: 12:00 and 20:00 daily
    const put = await env.api("/api/queues/acc_tt_q1", {
      method: "PUT",
      body: {
        slots: [
          { day: "daily", time: "12:00" },
          { day: "daily", time: "20:00" },
        ],
        timezone: "Asia/Kuala_Lumpur",
        paused: false,
      },
    });
    expect(put.status).toBe(200);
    expect(put.body.next.length).toBeGreaterThanOrEqual(3);

    // 4) Queue two drafts concurrently -> NEVER double-booked (two distinct publish_at slots)
    const d2 = env.hub.hub.studio!.createOwnerDraft("owner", "up_q2", "acc_tt_q1", "Video 2");
    const d3 = env.hub.hub.studio!.createOwnerDraft("owner", "up_q3", "acc_tt_q1", "Video 3");
    const [q1, q2] = await Promise.all([
      env.api(`/api/drafts/${d1.id}/queue`, { method: "POST" }),
      env.api(`/api/drafts/${d2.id}/queue`, { method: "POST" }),
    ]);
    expect(q1.status).toBe(200);
    expect(q2.status).toBe(200);
    expect(q1.body.draft.publish_at).toBeTruthy();
    expect(q2.body.draft.publish_at).toBeTruthy();
    expect(q1.body.draft.publish_at).not.toBe(q2.body.draft.publish_at);

    const q3 = await env.api(`/api/drafts/${d3.id}/queue`, { method: "POST" });
    expect(q3.status).toBe(200);
    const slot1 = q1.body.draft.publish_at as string;
    const slot2 = q2.body.draft.publish_at as string;
    const slot3 = q3.body.draft.publish_at as string;
    expect(new Set([slot1, slot2, slot3]).size).toBe(3);

    // 5) Nothing posts before publishDue time (fake clock)
    const beforeAllSlots = new Date(Date.parse(slot1) - 60_000);
    await env.hub.hub.publishDue(beforeAllSlots);
    expect(fz.posts).toHaveLength(0);

    // 6) Cancel/delete draft 1 -> draft 2 & 3 do NOT move automatically; compact moves them up!
    env.hub.hub.db.delete(contentDrafts).where(eq(contentDrafts.id, d1.id)).run();
    expect(env.hub.hub.content.draft(d2.id)?.publish_at).toBe(slot2);
    expect(env.hub.hub.content.draft(d3.id)?.publish_at).toBe(slot3);

    const compacted = await env.api("/api/queues/acc_tt_q1/compact", { method: "POST" });
    expect(compacted.status).toBe(200);
    expect(compacted.body.moved).toBe(2);
    expect(env.hub.hub.content.draft(d2.id)?.publish_at).toBe(slot1);
    expect(env.hub.hub.content.draft(d3.id)?.publish_at).toBe(slot2);

    // 7) Advance fake clock past slot1 -> draft 2 posts once via fake Zernio!
    const afterSlot1 = new Date(Date.parse(slot1) + 5_000);
    await env.hub.hub.publishDue(afterSlot1);
    expect(fz.posts).toHaveLength(1);
    expect(env.hub.hub.content.draft(d2.id)?.status).toBe("published");
    expect(env.hub.hub.content.draft(d3.id)?.status).toBe("approved"); // still waiting for slot2
  });
});

describe("Task 048 Part B: Bulk upload (3 videos -> set_id & 3 slots, max 2 HD, budget-out, duplicate guard) + Telegram Queue button", () => {
  test("bulk with 3 videos runs max 2 HD at a time, creates 3 drafts with bulk:<batch> set_id and 3 distinct slots", async () => {
    const { filesDir } = await setupEnv();
    addVideo(filesDir, "up_b1", "b1.mp4", 21);
    addVideo(filesDir, "up_b2", "b2.mp4", 22);
    addVideo(filesDir, "up_b3", "b3.mp4", 23);

    await env.api("/api/queues/acc_tt_q1", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "12:00" }, { day: "daily", time: "20:00" }], paused: false },
    });

    const bulkRes = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_b1", "up_b2", "up_b3"],
        accounts: ["acc_tt_q1"],
        compress: true,
        ai_caption: false,
        captions: { up_b1: "Cap 1", up_b2: "Cap 2", up_b3: "Cap 3" },
        when: "queue",
      },
    });
    expect(bulkRes.status).toBe(201);
    const batch = bulkRes.body.batch;
    expect(batch.set_id).toBe(`bulk:${batch.id}`);
    // Max 2 concurrent HD jobs at a time
    expect(batch.items.filter((i: any) => i.status === "compressing")).toHaveLength(2);
    expect(batch.items.filter((i: any) => i.status === "queued")).toHaveLength(1);

    // Finish HD jobs 0, 1, then 2
    for (const idx of [0, 1, 2]) {
      const st = (await env.api(`/api/quick-post/bulk/${batch.id}`)).body;
      const item = st.batch.items[idx];
      expect(item.hd_job_id).toBeTruthy();
      const jobRow = env.hub.hub.db.select({ agent_id: jobs.agent_id }).from(jobs).where(eq(jobs.id, item.hd_job_id)).get()!;
      const runId = `run_bulk_${idx}`;
      env.hub.hub.db
        .insert(runs)
        .values({ id: runId, job_id: item.hd_job_id, agent_id: jobRow.agent_id, runner_id: "rnr_q1", status: "running", log_path: `runs/b${idx}.ndjson` })
        .run();
      const hdId = `up_hd_b${idx}`;
      writeFileSync(join(filesDir, `${hdId}.mp4`), new Uint8Array(256).fill(30 + idx));
      env.hub.hub.db
        .insert(uploads)
        .values({ id: hdId, workspace_id: "owner", run_id: runId, name: `b${idx}-hd.mp4`, content_type: "video/mp4", size: 256, path: `${hdId}.mp4` })
        .run();
      env.hub.hub.finishRun(runId, { status: "done", tokens_in: 0, tokens_out: 0 });
    }

    const done = (await env.api(`/api/quick-post/bulk/${batch.id}`)).body;
    expect(done.drafts).toHaveLength(3);
    expect(done.drafts.every((d: any) => d.meta.set_id === `bulk:${batch.id}`)).toBe(true);
    const slotSet = new Set(done.drafts.map((d: any) => d.publish_at));
    expect(slotSet.size).toBe(3);
    expect(fz.posts).toHaveLength(0); // queued for future, nothing posted yet
  });

  test("budget-out leaves bulk drafts pending with empty caption + note; duplicate guard skips unless post_anyway", async () => {
    const { filesDir } = await setupEnv();
    const s1 = makeMp4(join(filesDir, "up_dup_src.mp4"), 4, "red");
    const s2 = makeMp4(join(filesDir, "up_fresh_src.mp4"), 4, "green");
    env.hub.hub.db
      .insert(uploads)
      .values([
        { id: "up_dup_src", workspace_id: "owner", name: "dup.mp4", content_type: "video/mp4", size: s1, path: "up_dup_src.mp4" },
        { id: "up_fresh_src", workspace_id: "owner", name: "fresh.mp4", content_type: "video/mp4", size: s2, path: "up_fresh_src.mp4" },
      ])
      .run();

    await env.api("/api/queues/acc_tt_q1", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "20:00" }], paused: false },
    });

    // Record up_dup_src hash as recently posted to acc_tt_q1
    const dupHash = (await env.hub.hub.social.uploadHash("up_dup_src"))!;
    env.hub.hub.social.recordPostedHash("owner", "acc_tt_q1", dupHash, "drf_prev");

    // Exhaust the daily token budget of the agent used by Quick Post
    const allAgents = env.hub.hub.db.select().from(agents).all();
    for (const a of allAgents) {
      env.hub.hub.db.update(agents).set({ daily_token_budget: 10 }).where(eq(agents.id, a.id)).run();
      env.hub.hub.db
        .insert(jobs)
        .values({ id: `job_bgt_${a.id}`, workspace_id: "owner", agent_id: a.id, type: "chat", title: "used", input: {}, trigger: "manual", status: "done" })
        .run();
      env.hub.hub.db
        .insert(runs)
        .values({ id: `run_bgt_${a.id}`, job_id: `job_bgt_${a.id}`, agent_id: a.id, runner_id: "rnr_q1", status: "done", log_path: "runs/b.ndjson", tokens_in: 100, tokens_out: 100 })
        .run();
    }

    // Bulk with compress: false, ai_caption: true -> dup is skipped_duplicate; fresh hits budget-out -> pending draft with empty caption + note
    const res = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_dup_src", "up_fresh_src"],
        accounts: ["acc_tt_q1"],
        compress: false,
        ai_caption: true,
        when: "queue",
      },
    });
    expect(res.status).toBe(201);
    const items = res.body.batch.items;
    expect(items[0].status).toBe("skipped_duplicate");
    expect(items[0].warning).toContain("30 hari");
    expect(items[1].status).toBe("ready");
    expect(items[1].warning).toContain("Bajet");
    expect(items[1].draft_ids).toHaveLength(1);
    const freshDraft = env.hub.hub.content.draft(items[1].draft_ids[0]);
    expect(freshDraft?.status).toBe("draft"); // stayed pending!
    expect(freshDraft?.body).toBe("");
    expect(freshDraft?.self_check?.notes).toContain("bajet");

    // post_anyway: true overrides duplicate guard
    const override = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_dup_src"],
        accounts: ["acc_tt_q1"],
        compress: false,
        ai_caption: false,
        captions: { up_dup_src: "Post anyway" },
        when: "draft",
        post_anyway: true,
      },
    });
    expect(override.status).toBe(201);
    expect(override.body.batch.items[0].status).toBe("ready");
  });

  test("Telegram draft card Queue button (signed d:<id>:q:<sig>) queues draft; forged is refused", async () => {
    const { filesDir } = await setupEnv();
    addVideo(filesDir, "up_tgq", "tgq.mp4", 66);

    await env.api("/api/queues/acc_tt_q1", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "20:00" }], paused: false },
    });

    const d = env.hub.hub.studio!.createOwnerDraft("owner", "up_tgq", "acc_tt_q1", "TG Queue Test");
    const bot = env.hub.telegram;
    const good = bot.draftCallbackData(d.id, "q");
    expect(bot.parseCallback(good)).toEqual({ kind: "draft", id: d.id, yes: false, queue: true });
    expect(bot.parseCallback(`${good.slice(0, -4)}XXXX`)).toBeNull();
  });
});

describe("047-048 review fixes (items 1, 2, 3, 5, 6, 7, 8)", () => {
  test("Item 1 & 8: duplicate guard works end-to-end with compress ON (source + HD hash cached on uploads.sha256) and skips partial duplicate accounts one by one", async () => {
    const { filesDir } = await setupEnv();
    addVideo(filesDir, "up_orig_cmp", "orig.mp4", 11);
    addVideo(filesDir, "up_hd_cmp", "orig-hd.mp4", 99); // different bytes than orig.mp4!

    for (const acc of ["acc_tt_q1", "acc_tt_q2"]) {
      await env.api(`/api/queues/${acc}`, {
        method: "PUT",
        body: { slots: [{ day: "daily", time: "20:00" }], paused: false },
      });
    }

    // Step 1: Bulk with compress: true -> HD produces up_hd_cmp (different bytes!) -> post via Zernio to acc_tt_q1
    const first = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_orig_cmp"],
        accounts: ["acc_tt_q1"],
        compress: true,
        ai_caption: false,
        captions: { up_orig_cmp: "First compressed post" },
        when: "draft",
      },
    });
    expect(first.status).toBe(201);
    const hdJobId = first.body.batch.items[0].hd_job_id as string;
    const hdJob = env.hub.hub.db.select().from(jobs).where(eq(jobs.id, hdJobId)).get()!;
    const runId = "run_cmp_dup_1";
    env.hub.hub.db
      .insert(runs)
      .values({ id: runId, job_id: hdJobId, agent_id: hdJob.agent_id, runner_id: "rnr_q1", status: "running", log_path: "runs/c.ndjson" })
      .run();
    env.hub.hub.db.update(uploads).set({ run_id: runId }).where(eq(uploads.id, "up_hd_cmp")).run();
    env.hub.hub.finishRun(runId, { status: "done", tokens_in: 0, tokens_out: 0 });

    const st1 = await env.api(`/api/quick-post/bulk/${first.body.batch.id}`);
    expect(st1.body.drafts).toHaveLength(1);
    const draft1 = st1.body.drafts[0];
    expect(draft1.meta.video_upload_id).toBe("up_hd_cmp");
    expect(draft1.meta.source_upload_id).toBe("up_orig_cmp");

    // Approve & post via Zernio -> records BOTH HD and source hashes and caches uploads.sha256
    env.hub.hub.content.decideDraft(draft1.id, { decision: "approve" });
    await env.hub.hub.social.postViaZernio(draft1.id);

    const origRow = env.hub.hub.db.select().from(uploads).where(eq(uploads.id, "up_orig_cmp")).get();
    const hdRow = env.hub.hub.db.select().from(uploads).where(eq(uploads.id, "up_hd_cmp")).get();
    expect(origRow?.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(hdRow?.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(origRow?.sha256).not.toBe(hdRow?.sha256);

    // Step 2: Second bulk with compress: true to BOTH acc_tt_q1 (duplicate!) and acc_tt_q2 (fresh)
    const second = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_orig_cmp"],
        accounts: ["acc_tt_q1", "acc_tt_q2"],
        compress: true,
        ai_caption: false,
        captions: { up_orig_cmp: "Second attempt" },
        when: "draft",
      },
    });
    expect(second.status).toBe(201);
    const item2 = second.body.batch.items[0];
    expect(item2.status).toBe("compressing");
    expect(item2.target_accounts).toEqual(["acc_tt_q2"]);
    expect(item2.skipped_accounts).toEqual(["acc_tt_q1"]);

    // Finish HD for second batch -> ONLY acc_tt_q2 gets a draft, NOT acc_tt_q1
    const hdJob2 = env.hub.hub.db.select().from(jobs).where(eq(jobs.id, item2.hd_job_id)).get()!;
    const runId2 = "run_cmp_dup_2";
    env.hub.hub.db
      .insert(runs)
      .values({ id: runId2, job_id: hdJob2.id, agent_id: hdJob2.agent_id, runner_id: "rnr_q1", status: "running", log_path: "runs/c2.ndjson" })
      .run();
    addVideo(filesDir, "up_hd_cmp_2", "orig-hd2.mp4", 88);
    env.hub.hub.db.update(uploads).set({ run_id: runId2 }).where(eq(uploads.id, "up_hd_cmp_2")).run();
    env.hub.hub.finishRun(runId2, { status: "done", tokens_in: 0, tokens_out: 0 });

    const st2 = await env.api(`/api/quick-post/bulk/${second.body.batch.id}`);
    expect(st2.body.drafts).toHaveLength(1);
    expect(st2.body.drafts[0].meta.social_account).toBe("acc_tt_q2");
  });

  test("Item 2: bulk retry never creates a second draft for an account that already succeeded", async () => {
    const { filesDir } = await setupEnv();
    addVideo(filesDir, "up_retry_src", "retry.mp4", 22);
    addVideo(filesDir, "up_retry_hd", "retry-hd.mp4", 23);

    for (const acc of ["acc_tt_q1", "acc_tt_q2"]) {
      await env.api(`/api/queues/${acc}`, {
        method: "PUT",
        body: { slots: [{ day: "daily", time: "20:00" }], paused: false },
      });
    }

    const res = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_retry_src"],
        accounts: ["acc_tt_q1", "acc_tt_q2"],
        compress: true,
        ai_caption: false,
        captions: { up_retry_src: "Retry test caption" },
        when: "queue",
      },
    });
    expect(res.status).toBe(201);
    const batchId = res.body.batch.id as string;
    const hdJobId = res.body.batch.items[0].hd_job_id as string;
    const hdJob = env.hub.hub.db.select().from(jobs).where(eq(jobs.id, hdJobId)).get()!;

    // Pause acc_tt_q2 BEFORE HD finishes -> acc_tt_q1 succeeds, acc_tt_q2 throws in queueDraft
    await env.api("/api/queues/acc_tt_q2", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "20:00" }], paused: true },
    });

    const runId = "run_retry_hd_1";
    env.hub.hub.db
      .insert(runs)
      .values({ id: runId, job_id: hdJobId, agent_id: hdJob.agent_id, runner_id: "rnr_q1", status: "running", log_path: "runs/r.ndjson" })
      .run();
    env.hub.hub.db.update(uploads).set({ run_id: runId }).where(eq(uploads.id, "up_retry_hd")).run();
    env.hub.hub.finishRun(runId, { status: "done", tokens_in: 0, tokens_out: 0 });

    const afterFail = await env.api(`/api/quick-post/bulk/${batchId}`);
    expect(afterFail.body.batch.items[0].status).toBe("failed");
    expect(afterFail.body.batch.items[0].draft_ids).toHaveLength(1);
    expect(afterFail.body.drafts).toHaveLength(1);
    expect(afterFail.body.drafts[0].meta.social_account).toBe("acc_tt_q1");
    // No orphan draft left for acc_tt_q2
    const allDraftsMid = env.hub.hub.db.select().from(contentDrafts).all();
    expect(allDraftsMid).toHaveLength(1);

    // Unpause acc_tt_q2 and retry item 0 -> acc_tt_q1 is NOT duplicated; acc_tt_q2 gets 1 draft
    await env.api("/api/queues/acc_tt_q2", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "20:00" }], paused: false },
    });
    const retried = await env.api(`/api/quick-post/bulk/${batchId}/retry/0`, { method: "POST" });
    expect(retried.status).toBe(200);
    expect(retried.body.batch.items[0].status).toBe("ready");
    expect(retried.body.drafts).toHaveLength(2);
    const accs = retried.body.drafts.map((d: { meta: { social_account: string } }) => d.meta.social_account).sort();
    expect(accs).toEqual(["acc_tt_q1", "acc_tt_q2"]);
    expect(env.hub.hub.db.select().from(contentDrafts).all()).toHaveLength(2);
  });

  test("Item 3: failed/cancelled HD job marks bulk item failed and advances the 3rd queued item", async () => {
    const { filesDir } = await setupEnv();
    addVideo(filesDir, "up_f1", "f1.mp4", 31);
    addVideo(filesDir, "up_f2", "f2.mp4", 32);
    addVideo(filesDir, "up_f3", "f3.mp4", 33);

    const res = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_f1", "up_f2", "up_f3"],
        accounts: ["acc_tt_q1"],
        compress: true,
        ai_caption: false,
        captions: { up_f1: "c1", up_f2: "c2", up_f3: "c3" },
        when: "draft",
      },
    });
    expect(res.status).toBe(201);
    const batchId = res.body.batch.id as string;
    expect(res.body.batch.items.map((i: { status: string }) => i.status)).toEqual(["compressing", "compressing", "queued"]);

    // Fail item 0's HD job -> item 0 becomes failed AND item 2 advances to compressing!
    const hd0Id = res.body.batch.items[0].hd_job_id as string;
    const hd0 = env.hub.hub.db.select().from(jobs).where(eq(jobs.id, hd0Id)).get()!;
    env.hub.hub.db
      .insert(runs)
      .values({ id: "run_fail_hd_0", job_id: hd0Id, agent_id: hd0.agent_id, runner_id: "rnr_q1", status: "running", log_path: "runs/f0.ndjson" })
      .run();
    env.hub.hub.finishRun("run_fail_hd_0", { status: "failed", error: "ffmpeg crashed", tokens_in: 0, tokens_out: 0 });

    const st = await env.api(`/api/quick-post/bulk/${batchId}`);
    expect(st.body.batch.items[0].status).toBe("failed");
    expect(st.body.batch.items[0].error).toContain("ffmpeg crashed");
    expect(st.body.batch.items[2].status).toBe("compressing");
    expect(st.body.batch.items[2].hd_job_id).toBeTruthy();
  });

  test("Item 5: bulk with compress:false checks ffprobe TikTok fit per item (2s rejected, 4s accepted)", async () => {
    const { filesDir } = await setupEnv();
    const sBad = makeMp4(join(filesDir, "up_short_2s.mp4"), 2, "yellow");
    const sGood = makeMp4(join(filesDir, "up_good_4s.mp4"), 4, "blue");
    env.hub.hub.db
      .insert(uploads)
      .values([
        { id: "up_short_2s", workspace_id: "owner", name: "short.mp4", content_type: "video/mp4", size: sBad, path: "up_short_2s.mp4" },
        { id: "up_good_4s", workspace_id: "owner", name: "good.mp4", content_type: "video/mp4", size: sGood, path: "up_good_4s.mp4" },
      ])
      .run();

    const res = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_short_2s", "up_good_4s"],
        accounts: ["acc_tt_q1"],
        compress: false,
        ai_caption: false,
        captions: { up_short_2s: "Too short", up_good_4s: "Good 4s video" },
        when: "draft",
      },
    });
    expect(res.status).toBe(201);
    expect(res.body.batch.items[0].status).toBe("failed");
    expect(res.body.batch.items[0].error).toContain("minimum 3 s");
    expect(res.body.batch.items[1].status).toBe("ready");
    expect(res.body.batch.items[1].draft_ids).toHaveLength(1);
  });

  test("Item 6: bulk ai_caption stays pending (approve-first) and empty body cannot be approved or queued", async () => {
    const { filesDir } = await setupEnv();
    const s1 = makeMp4(join(filesDir, "up_aicap.mp4"), 4, "purple");
    env.hub.hub.db
      .insert(uploads)
      .values({ id: "up_aicap", workspace_id: "owner", name: "aicap.mp4", content_type: "video/mp4", size: s1, path: "up_aicap.mp4" })
      .run();

    await env.api("/api/queues/acc_tt_q1", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "20:00" }], paused: false },
    });

    const res = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_aicap"],
        accounts: ["acc_tt_q1"],
        compress: false,
        ai_caption: true,
        when: "queue",
      },
    });
    expect(res.status).toBe(201);
    const batchId = res.body.batch.id as string;
    const capJobId = res.body.batch.items[0].caption_job_id as string;
    expect(capJobId).toBeTruthy();

    // Finish caption_only job with AI caption -> draft MUST stay pending ("draft"), NOT queued/approved!
    const capJob = env.hub.hub.db.select().from(jobs).where(eq(jobs.id, capJobId)).get()!;
    const capRunId = "run_aicap_1";
    env.hub.hub.db
      .insert(runs)
      .values({ id: capRunId, job_id: capJobId, agent_id: capJob.agent_id, runner_id: "rnr_q1", status: "running", log_path: "runs/cap.ndjson" })
      .run();
    env.hub.hub.store.emit(
      { type: "run.started", payload: { run_id: capRunId, job_id: capJobId, agent_id: capJob.agent_id, runner_id: "rnr_q1" } },
      { run_id: capRunId, agent_id: capJob.agent_id },
    );
    env.hub.hub.store.emit(
      { type: "agent.message", payload: { message_id: "msg_cap_1", text: "Kapsyen AI siap #kopi", final: true } },
      { run_id: capRunId, agent_id: capJob.agent_id },
    );
    env.hub.hub.finishRun(capRunId, { status: "done", tokens_in: 10, tokens_out: 20 });

    const st = await env.api(`/api/quick-post/bulk/${batchId}`);
    expect(st.body.drafts).toHaveLength(1);
    expect(st.body.drafts[0].status).toBe("draft");
    expect(st.body.drafts[0].publish_at).toBeNull();
    expect(st.body.drafts[0].body).toContain("Kapsyen AI siap");

    // Empty body cannot be approved or queued
    const emptyDraft = env.hub.hub.studio!.createOwnerDraft("owner", "up_aicap", "acc_tt_q1", "temp");
    env.hub.hub.db.update(contentDrafts).set({ body: "   " }).where(eq(contentDrafts.id, emptyDraft.id)).run();
    expect(() => env.hub.hub.content.decideDraft(emptyDraft.id, { decision: "approve" })).toThrow(/empty/i);
    expect(() => env.hub.hub.queueDraft(emptyDraft.id, "owner")).toThrow(/empty/i);
  });

  test("Item 7: compactQueue moves ONLY meta.queued drafts, preserves hand-scheduled drafts, respects paused, emits draft.updated", async () => {
    const { filesDir } = await setupEnv();
    addVideo(filesDir, "up_cmpq", "cmpq.mp4", 77);

    await env.api("/api/queues/acc_tt_q1", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "20:00" }], paused: false },
    });

    const dHand = env.hub.hub.studio!.createOwnerDraft("owner", "up_cmpq", "acc_tt_q1", "Hand scheduled");
    const dQueued = env.hub.hub.studio!.createOwnerDraft("owner", "up_cmpq", "acc_tt_q1", "Queued draft");

    // Hand-scheduled draft at day +5 15:30 KL (not a queue slot)
    const handTime = new Date(Date.now() + 5 * 86_400_000).toISOString();
    env.hub.hub.content.decideDraft(dHand.id, { decision: "approve", publish_at: handTime });

    // Queue dQueued, then push it out to day +10 so compactQueue has a gap to fill
    const q1 = env.hub.hub.queueDraft(dQueued.id, "owner");
    expect(q1.meta?.queued).toBe(true);
    const farTime = new Date(Date.now() + 10 * 86_400_000).toISOString();
    env.hub.hub.db.update(contentDrafts).set({ publish_at: farTime }).where(eq(contentDrafts.id, dQueued.id)).run();

    // Paused queue -> compactQueue returns 400
    await env.api("/api/queues/acc_tt_q1", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "20:00" }], paused: true },
    });
    const pausedRes = await env.api("/api/queues/acc_tt_q1/compact", { method: "POST" });
    expect(pausedRes.status).toBe(400);

    // Unpause -> compact moves ONLY dQueued, leaves dHand untouched, emits draft.updated
    await env.api("/api/queues/acc_tt_q1", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "20:00" }], paused: false },
    });
    const compactRes = await env.api("/api/queues/acc_tt_q1/compact", { method: "POST" });
    expect(compactRes.status).toBe(200);
    expect(compactRes.body.moved).toBe(1);
    expect(env.hub.hub.content.draft(dHand.id)?.publish_at).toBe(handTime);
    expect(env.hub.hub.content.draft(dQueued.id)?.publish_at).not.toBe(farTime);
    const updatedEvs = env.hub.hub.db.select().from(events).where(eq(events.type, "draft.updated")).all();
    expect(updatedEvs.some((e) => (e.payload as { draft_id?: string }).draft_id === dQueued.id)).toBe(true);
  });
});
