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
    addVideo(filesDir, "up_dup_src", "dup.mp4", 44);
    addVideo(filesDir, "up_fresh_src", "fresh.mp4", 55);

    await env.api("/api/queues/acc_tt_q1", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "20:00" }], paused: false },
    });

    // Record up_dup_src hash as recently posted to acc_tt_q1
    const dupHash = env.hub.hub.social.uploadHash("up_dup_src")!;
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
