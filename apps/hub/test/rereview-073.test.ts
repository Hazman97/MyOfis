import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { AgentConfig, HD_TARGETS, type RunAssignment } from "@agent-office/shared";
import { signWebhookHmac, verifyWebhookHmac } from "@agent-office/shared/node/triggers";
import { agents, contentDrafts, jobs, uploads, workspaces } from "../src/db/schema.ts";
import { estimateOutputBytes } from "../src/publicHd.ts";
import { createTestEnv, waitFor, type TestEnv } from "./helpers.ts";

const KEY_073 = "zk_073_rereview_key_123456";
const fz = { posts: [] as Record<string, unknown>[] };
let fakeZernio: ReturnType<typeof Bun.serve>;
let env: TestEnv;

function addVideo(filesDir: string, id: string, name: string, byteVal: number, ws = "owner") {
  const rel = `uploads/${id}.mp4`;
  mkdirSync(join(filesDir, "uploads"), { recursive: true });
  const bytes = new Uint8Array(256).fill(byteVal);
  writeFileSync(join(filesDir, rel), bytes);
  env.hub.hub.db
    .insert(uploads)
    .values({ id, workspace_id: ws, name, content_type: "video/mp4", size: bytes.length, path: rel })
    .run();
}

beforeAll(() => {
  fakeZernio = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname.startsWith("/upload/")) {
        await req.arrayBuffer();
        return new Response(null, { status: 200 });
      }
      if (req.headers.get("authorization") !== `Bearer ${KEY_073}`) {
        return Response.json({ error: "Invalid API key" }, { status: 401 });
      }
      if (url.pathname === "/api/v1/profiles") {
        return Response.json({ profiles: [{ _id: "prof_073", name: "MyOfis – HQ", isDefault: true }] });
      }
      if (url.pathname === "/api/v1/accounts") {
        return Response.json({
          accounts: [
            { _id: "acc_tt_073", platform: "tiktok", username: "shop.073", displayName: "Shop 073", followersCount: 1000, needsReconnection: false, isActive: true },
          ],
        });
      }
      if (url.pathname === "/api/v1/media/presign" && req.method === "POST") {
        const b = (await req.json()) as { filename: string };
        return Response.json({ uploadUrl: `http://127.0.0.1:${fakeZernio.port}/upload/${b.filename}`, publicUrl: `http://127.0.0.1:${fakeZernio.port}/public/${b.filename}`, key: b.filename, expiresIn: 3600 });
      }
      if (url.pathname.endsWith("/tiktok/creator-info")) {
        return Response.json({ privacyLevels: [{ value: "PUBLIC_TO_EVERYONE" }] });
      }
      if (url.pathname === "/api/v1/posts" && req.method === "POST") {
        fz.posts.push((await req.json()) as Record<string, unknown>);
        return Response.json({ post: { _id: `post_${fz.posts.length}`, status: "published", platforms: [{ platform: "tiktok", status: "published", platformPostUrl: "https://www.tiktok.com/@shop.073/video/1" }] } }, { status: 201 });
      }
      return Response.json({ error: "not found" }, { status: 404 });
    },
  });
});

afterAll(() => {
  fakeZernio.stop(true);
});

afterEach(async () => {
  await env?.close();
});

async function setupBase() {
  fz.posts = [];
  env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1` });
  const db = env.hub.hub.db;

  await env.api("/api/social-accounts/zernio", { body: { label: "073", api_key: KEY_073 } });
  await env.api("/api/queues/acc_tt_073", {
    method: "PUT",
    body: {
      slots: [
        { day: "daily", time: "10:00" },
        { day: "daily", time: "15:00" },
        { day: "daily", time: "20:00" },
      ],
      paused: false,
    },
  });
  const proj = (await env.api("/api/projects", { body: { slug: "shop-073", name: "Shop 073" } })).body.project;
  await env.api(`/api/projects/${proj.id}/social-accounts`, { method: "PUT", body: { accounts: { tiktok: "acc_tt_073" } } });

  const tt = db.select().from(agents).where(eq(agents.slug, "tiktok-poster")).get()!;
  db.update(agents).set({ provider: "mock", model: "mock-cap", enabled: true }).where(eq(agents.id, tt.id)).run();
  return { db, proj, tt, filesDir: env.hub.hub.config.filesDir };
}

describe("Task 073: CHECKPOINT A re-review fixes (H1, M1-M5, L1, L3-L6)", () => {
  test("H1: Bulk of 3 with AI captions + when=queue -> Lulus semua queues 3 drafts in 3 distinct slots with 0 Zernio posts", async () => {
    const { db, filesDir } = await setupBase();
    // Skip real ffprobe on dummy 256-byte MP4s by using compress: false with a quick fit stub
    addVideo(filesDir, "up_h1_1", "v1.mp4", 11);
    addVideo(filesDir, "up_h1_2", "v2.mp4", 12);
    addVideo(filesDir, "up_h1_3", "v3.mp4", 13);

    // Pause dispatcher so we simulate caption_only completions deterministically
    await env.api("/api/settings/pause", { body: { paused: true } });
    // Use compress: true so bulkQuickPost doesn't call ffprobe on dummy bytes, then simulate HD + caption completions
    const res = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_h1_1", "up_h1_2", "up_h1_3"],
        accounts: ["acc_tt_073"],
        compress: true,
        ai_caption: true,
        when: "queue",
      },
    });
    expect(res.status).toBe(201);
    const batchId = res.body.batch.id as string;
    const setId = res.body.batch.set_id as string;

    // Complete HD + caption for all 3 items (batch advances max 2 HD at a time -> 3rd starts after 1st finishes)
    for (let i = 0; i < 3; i++) {
      const st = (await env.api(`/api/quick-post/bulk/${batchId}`)).body.batch;
      const item = st.items[i];
      expect(item.hd_job_id).toBeTruthy();
      const hdJob = db.select().from(jobs).where(eq(jobs.id, item.hd_job_id)).get()!;
      db.update(uploads).set({ run_id: `run_hd_${i}` }).where(eq(uploads.id, item.upload_id)).run();
      env.hub.hub.studio!.afterHd(`run_hd_${i}`, hdJob);

      const stAfterHd = (await env.api(`/api/quick-post/bulk/${batchId}`)).body.batch;
      const capJobId = stAfterHd.items[i].caption_job_id as string;
      expect(capJobId).toBeTruthy();
      const capJob = db.select().from(jobs).where(eq(jobs.id, capJobId)).get()!;
      (env.hub.hub.store.state.runs as Record<string, unknown>)[`run_cap_${i}`] = {
        id: `run_cap_${i}`,
        output: `Kapsyen AI video ${i + 1} #fyp`,
      };
      env.hub.hub.studio!.afterCaption(`run_cap_${i}`, capJob, "done");
    }

    const draftsBefore = env.hub.hub.content.listDraftsBySet("owner", setId);
    expect(draftsBefore).toHaveLength(3);
    for (const d of draftsBefore) {
      expect(d.status).toBe("draft");
      expect(d.meta?.bulk_when).toBe("queue");
    }

    // Approve entire set ("Lulus semua") -> 0 Zernio posts, 3 drafts queued in 3 distinct slots!
    const decided = await env.api(`/api/drafts/sets/${encodeURIComponent(setId)}/decide`, {
      body: { decision: "approve" },
    });
    expect(decided.status).toBe(200);
    expect(decided.body.decided_count).toBe(3);
    expect(fz.posts).toHaveLength(0);

    const draftsAfter = env.hub.hub.content.listDraftsBySet("owner", setId);
    const times = draftsAfter.map((d) => d.publish_at).filter(Boolean);
    expect(times).toHaveLength(3);
    expect(new Set(times).size).toBe(3);
    for (const d of draftsAfter) {
      expect(d.status).toBe("approved");
      expect(d.meta?.queued).toBe(true);
    }
  });

  test("M1: Empty-body draft does not break decideDraftSet / scheduleDraftSet; returns empty_body_count", async () => {
    const { db, proj, tt } = await setupBase();
    const setId = "set_m1_mixed";
    const mk = (id: string, body: string) =>
      db
        .insert(contentDrafts)
        .values({
          id,
          workspace_id: "owner",
          project_id: proj.id,
          agent_id: tt.id,
          run_id: "",
          platform: "tiktok",
          kind: "video",
          title: id,
          body,
          original_body: body,
          status: "draft",
          self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "" },
          meta: {
            post_type: "social",
            excerpt: "",
            tags: [],
            event_date: "",
            event_time: "",
            location: "",
            video_url: "",
            cover_upload_id: null,
            video_upload_id: null,
            social_account: "acc_tt_073",
            images: [],
            set_id: setId,
            bulk_when: "queue",
          },
        })
        .run();

    mk("drf_m1_ok1", "Kapsyen satu #fyp");
    mk("drf_m1_empty", "   ");
    mk("drf_m1_ok2", "Kapsyen dua #fyp");

    const res = await env.api(`/api/drafts/sets/${setId}/decide`, { body: { decision: "approve" } });
    expect(res.status).toBe(200);
    expect(res.body.decided_count).toBe(2);
    expect(res.body.empty_body_count).toBe(1);
    expect(env.hub.hub.content.draft("drf_m1_ok1")?.status).toBe("approved");
    expect(env.hub.hub.content.draft("drf_m1_ok2")?.status).toBe("approved");
    expect(env.hub.hub.content.draft("drf_m1_empty")?.status).toBe("draft");

    // scheduleDraftSet also skips empty-body draft without throwing
    const futureIso = new Date(Date.now() + 3_600_000).toISOString();
    const schedRes = await env.api(`/api/drafts/sets/${setId}/schedule`, { body: { publish_at: futureIso } });
    expect(schedRes.status).toBe(200);
    expect(env.hub.hub.content.draft("drf_m1_empty")?.status).toBe("draft");
  });

  test("M2: retryBulkItem re-reads batch after slow async probe so concurrent updates to other items are not wiped", async () => {
    const { db, filesDir } = await setupBase();
    addVideo(filesDir, "up_m2_0", "m2_0.mp4", 21);
    addVideo(filesDir, "up_m2_1", "m2_1.mp4", 22);

    await env.api("/api/settings/pause", { body: { paused: true } });
    const created = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_m2_0", "up_m2_1"],
        accounts: ["acc_tt_073"],
        compress: true,
        ai_caption: true,
        when: "draft",
      },
    });
    const batchId = created.body.batch.id as string;

    // Make batch compress=false and item 0 failed so retryBulkItem awaits #checkOriginalFit
    const key = `bulk.batch.${batchId}`;
    const raw = (await env.api(`/api/quick-post/bulk/${batchId}`)).body.batch;
    raw.compress = false;
    raw.items[0].status = "failed";
    raw.items[0].error = "probe timeout";
    raw.items[1].status = "caption";
    raw.items[1].caption = "";
    const { settings } = await import("../src/db/schema.ts");
    db.update(settings).set({ value: raw }).where(eq(settings.key, key)).run();

    // Intercept Bun.spawn for ffprobe with a slow fake probe (80ms) while item 1 gets updated mid-flight!
    const origSpawn = Bun.spawn;
    let probeStarted!: () => void;
    const startedPromise = new Promise<void>((r) => {
      probeStarted = r;
    });
    (Bun as unknown as { spawn: typeof Bun.spawn }).spawn = ((args: unknown, opts?: unknown) => {
      const arr = Array.isArray(args) ? args : [];
      if (String(arr[0] ?? "").toLowerCase().includes("ffprobe")) {
        probeStarted();
        const json = JSON.stringify({
          format: { duration: "10.0" },
          streams: [{ codec_type: "video", codec_name: "h264", width: 1080, height: 1920, r_frame_rate: "30/1" }],
        });
        return {
          stdout: new ReadableStream({
            async start(ctrl) {
              await Bun.sleep(80);
              ctrl.enqueue(new TextEncoder().encode(json));
              ctrl.close();
            },
          }),
          stderr: new ReadableStream({ start(c) { c.close(); } }),
          exited: Bun.sleep(80).then(() => 0),
        } as unknown as ReturnType<typeof Bun.spawn>;
      }
      return origSpawn(args as never, opts as never);
    }) as typeof Bun.spawn;

    try {
      const retryPromise = env.hub.hub.studio!.retryBulkItem(batchId, 0, "owner");
      await startedPromise;
      // Concurrent update to item 1 lands while item 0 is awaiting ffprobe
      const mid = (db.select().from(settings).where(eq(settings.key, key)).get()!.value as typeof raw);
      mid.items[1].status = "ready";
      mid.items[1].caption = "Concurrent AI caption preserved!";
      db.update(settings).set({ value: mid }).where(eq(settings.key, key)).run();

      const after = await retryPromise;
      expect(after.batch.items[1]!.status).toBe("ready");
      expect(after.batch.items[1]!.caption).toBe("Concurrent AI caption preserved!");
    } finally {
      (Bun as unknown as { spawn: typeof Bun.spawn }).spawn = origSpawn;
    }
  });

  test("M3: Quick Post falls back in rooms without tiktok-poster/pengurus-sosial; caption_only uses pengurus-sosial, no MCP servers, only skills tools", async () => {
    const { db, filesDir } = await setupBase();
    await env.pairRunner();

    // Create a member workspace with only a custom enabled agent (no tiktok-poster, no pengurus-sosial)
    db.insert(workspaces).values({ id: "ws_room_m3", name: "Room M3", kind: "personal", daily_token_budget: 0 }).run();
    const roomProj = (await env.api("/api/projects", { body: { slug: "rm3", name: "RM3" } })).body.project;
    db.update(workspaces).set({ name: "Room M3" }).where(eq(workspaces.id, "ws_room_m3")).run();
    const { projects } = await import("../src/db/schema.ts");
    db.update(projects).set({ workspace_id: "ws_room_m3" }).where(eq(projects.id, roomProj.id)).run();
    db.insert(agents)
      .values({
        id: "agt_room_only",
        workspace_id: "ws_room_m3",
        slug: "custom-helper",
        name: "Custom Helper",
        role: "helper",
        sprite: "person-1",
        provider: "mock",
        model: "mock-cap",
        system_prompt: "help",
        tools: ["save_draft"],
        permission_level: "review",
        daily_token_budget: 0,
        enabled: true,
        config: AgentConfig.parse({ runtime: "ai-sdk" }),
      })
      .run();
    addVideo(filesDir, "up_m3_room", "rm3.mp4", 31, "ws_room_m3");

    // captionOnly is STRICT -> throws 409 in room without tiktok-poster / pengurus-sosial
    expect(() => env.hub.hub.studio!.captionOnly("up_m3_room", "", "ws_room_m3")).toThrow(/TikTok Poster|Pengurus Sosial/i);

    // Owner-typed createOwnerDraft uses non-strict fallback -> succeeds using agt_room_only!
    const ownerDraft = env.hub.hub.studio!.createOwnerDraft("ws_room_m3", "up_m3_room", "acc_tt_073", "Owner caption in room");
    expect(ownerDraft.agent_id).toBe("agt_room_only");

    // Disable tiktok-poster in owner workspace -> pengurus-sosial (real slug!) is picked for caption_only
    db.update(agents).set({ enabled: false }).where(eq(agents.slug, "tiktok-poster")).run();
    const ps = db.select().from(agents).where(eq(agents.slug, "pengurus-sosial")).get()!;
    expect(ps).toBeTruthy();
    db.update(agents)
      .set({ enabled: true, provider: "mock", model: "mock-cap", tools: ["save_draft", "skills_list", "skill_view", "web_search"] })
      .where(eq(agents.id, ps.id))
      .run();

    // Configure an MCP server in owner workspace to prove caption_only does NOT receive it
    env.hub.hub.mcp.upsert("owner", {
      id: "mcp_m3",
      name: "Test MCP",
      transport: "http",
      url: "http://127.0.0.1:9999/mcp",
      enabled: true,
    });

    // Capture the dispatched RunAssignment
    let captured: RunAssignment | null = null;
    for (const conn of (env.hub.hub as unknown as { conns: Map<string, { send: (m: unknown) => void }> }).conns.values()) {
      const origSend = conn.send.bind(conn);
      conn.send = (m: unknown) => {
        const msg = m as { type?: string; assignment?: RunAssignment };
        if (msg.type === "run.assign" && msg.assignment?.job.type === "caption_only") {
          captured = msg.assignment;
        }
        return origSend(m);
      };
    }

    addVideo(filesDir, "up_m3_cap", "cap.mp4", 32, "owner");
    const capJob = env.hub.hub.studio!.captionOnly("up_m3_cap", "nota santai", "owner");
    expect(capJob.agent_id).toBe(ps.id);
    await waitFor(() => captured !== null, 10_000, "caption_only dispatched");
    expect(captured!.mcp_servers).toEqual([]);
    expect([...captured!.agent.tools].sort()).toEqual(["skill_view", "skills_list"]);
  });

  test("M4: Forced queue failure rolls back via decideDraft(reject) so reducer has 0 ghost pending drafts", async () => {
    const { db, filesDir } = await setupBase();
    addVideo(filesDir, "up_m4", "m4.mp4", 41);

    await env.api("/api/settings/pause", { body: { paused: true } });
    const created = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_m4"],
        accounts: ["acc_tt_073"],
        compress: true,
        ai_caption: false,
        captions: { up_m4: "Kapsyen M4" },
        when: "queue",
      },
    });
    const batchId = created.body.batch.id as string;
    const hdJobId = created.body.batch.items[0].hd_job_id as string;
    const hdJob = db.select().from(jobs).where(eq(jobs.id, hdJobId)).get()!;

    // Pause the queue right before HD completes so queueDraft throws inside #finalizeBulkDrafts
    await env.api("/api/queues/acc_tt_073", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "10:00" }], paused: true },
    });
    db.update(uploads).set({ run_id: "run_m4_hd" }).where(eq(uploads.id, "up_m4")).run();
    env.hub.hub.studio!.afterHd("run_m4_hd", hdJob);

    // Item failed, and the reducer has 0 pending drafts (atomic insert+queue rollback -> 0 orphan rows, 0 ghost pending drafts!)
    const st = (await env.api(`/api/quick-post/bulk/${batchId}`)).body.batch;
    expect(st.items[0].status).toBe("failed");
    const pendingInReducer = Object.values(env.hub.hub.store.state.pending_drafts);
    expect(pendingInReducer).toHaveLength(0);
    expect(db.select().from(contentDrafts).all()).toHaveLength(0);
  });

  test("M5: Cancelling a queued HD job triggers afterHdFailed and advances the next queued bulk item", async () => {
    const { filesDir } = await setupBase();
    addVideo(filesDir, "up_m5_1", "m5_1.mp4", 51);
    addVideo(filesDir, "up_m5_2", "m5_2.mp4", 52);
    addVideo(filesDir, "up_m5_3", "m5_3.mp4", 53);

    await env.api("/api/settings/pause", { body: { paused: true } });
    const created = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_m5_1", "up_m5_2", "up_m5_3"],
        accounts: ["acc_tt_073"],
        compress: true,
        ai_caption: false,
        captions: { up_m5_1: "c1", up_m5_2: "c2", up_m5_3: "c3" },
        when: "draft",
      },
    });
    const batchId = created.body.batch.id as string;
    const b0 = created.body.batch;
    expect(b0.items[0].status).toBe("compressing");
    expect(b0.items[1].status).toBe("compressing");
    expect(b0.items[2].status).toBe("queued");

    // Cancel item 0's HD job while it is still queued (no run yet)
    env.hub.hub.cancelJob(b0.items[0].hd_job_id, "owner cancelled");

    const b1 = (await env.api(`/api/quick-post/bulk/${batchId}`)).body.batch;
    expect(b1.items[0].status).toBe("failed");
    expect(b1.items[0].error).toContain("owner cancelled");
    // Item 2 automatically took the freed HD slot!
    expect(b1.items[2].status).toBe("compressing");
    expect(b1.items[2].hd_job_id).toBeTruthy();
  });

  test("L1: scheduleDraft and swapDraftSchedule clear meta.queued so compactQueue does not move hand-moved drafts back", async () => {
    const { db, proj, tt } = await setupBase();
    const mkDraft = (id: string) =>
      db
        .insert(contentDrafts)
        .values({
          id,
          workspace_id: "owner",
          project_id: proj.id,
          agent_id: tt.id,
          run_id: "",
          platform: "tiktok",
          kind: "video",
          title: id,
          body: `Body ${id}`,
          original_body: `Body ${id}`,
          status: "draft",
          self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "" },
          meta: {
            post_type: "social",
            excerpt: "",
            tags: [],
            event_date: "",
            event_time: "",
            location: "",
            video_url: "",
            cover_upload_id: null,
            video_upload_id: null,
            social_account: "acc_tt_073",
            images: [],
          },
        })
        .run();

    mkDraft("drf_l1_a");
    mkDraft("drf_l1_b");
    mkDraft("drf_l1_c");
    const qa = env.hub.hub.queueDraft("drf_l1_a", "owner");
    const qb = env.hub.hub.queueDraft("drf_l1_b", "owner");
    const qc = env.hub.hub.queueDraft("drf_l1_c", "owner");
    expect(qa.meta?.queued).toBe(true);
    expect(qb.meta?.queued).toBe(true);
    expect(qc.meta?.queued).toBe(true);

    // Hand-move draft A via scheduleDraft -> clears meta.queued
    const manualIso = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const movedA = env.hub.hub.content.scheduleDraft("drf_l1_a", manualIso);
    expect(movedA.meta?.queued).toBeUndefined();

    // Swap drafts B and C -> clears meta.queued on both
    const swapped = env.hub.hub.content.swapDraftSchedule("drf_l1_b", "drf_l1_c", "owner");
    expect(swapped.a.meta?.queued).toBeUndefined();
    expect(swapped.b.meta?.queued).toBeUndefined();

    // compactQueue moves 0 drafts (none of the hand-moved drafts are pulled back)
    const compacted = env.hub.hub.social.compactQueue("owner", "acc_tt_073");
    expect(compacted.moved).toBe(0);
    expect(env.hub.hub.content.draft("drf_l1_a")?.publish_at).toBe(manualIso);
  });

  test("L3 & L4: Duplicate bulk batch with same file set within 10 min is refused (409); owner-typed bulk fires onBulkSetReady", async () => {
    const { filesDir } = await setupBase();
    addVideo(filesDir, "up_l3_1", "l3_1.mp4", 61);
    addVideo(filesDir, "up_l3_2", "l3_2.mp4", 62);

    const notifiedSets: string[] = [];
    env.hub.hub.studio!.onBulkSetReady = (setId) => {
      notifiedSets.push(setId);
    };

    await env.api("/api/settings/pause", { body: { paused: true } });
    const first = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_l3_1", "up_l3_2"],
        accounts: ["acc_tt_073"],
        compress: true,
        ai_caption: false,
        captions: { up_l3_1: "Cap 1", up_l3_2: "Cap 2" },
        when: "draft",
      },
    });
    expect(first.status).toBe(201);

    // L3: Second batch with the exact same file set within 10 minutes -> 409
    const dup = await env.api("/api/quick-post/bulk", {
      body: {
        upload_ids: ["up_l3_2", "up_l3_1"],
        accounts: ["acc_tt_073"],
        compress: true,
        ai_caption: false,
        captions: { up_l3_1: "Cap 1", up_l3_2: "Cap 2" },
        when: "draft",
      },
    });
    expect(dup.status).toBe(409);

    // L4: Complete HD on both owner-typed items -> onBulkSetReady fires!
    const batchId = first.body.batch.id as string;
    for (let i = 0; i < 2; i++) {
      const item = first.body.batch.items[i];
      const hdJob = env.hub.hub.db.select().from(jobs).where(eq(jobs.id, item.hd_job_id)).get()!;
      env.hub.hub.db.update(uploads).set({ run_id: `run_l4_${i}` }).where(eq(uploads.id, item.upload_id)).run();
      env.hub.hub.studio!.afterHd(`run_l4_${i}`, hdJob);
    }
    expect(notifiedSets).toContain(first.body.batch.set_id);
  });

  test("L5 & L6: Public HD output reserve uses target max_mbps (30/25/2.5); shared triggers.ts has no node:crypto and node/triggers HMAC works", () => {
    // L5
    const dur = 10;
    expect(estimateOutputBytes("tiktok", dur)).toBe(Math.ceil(((HD_TARGETS.tiktok.max_mbps * 1_000_000) / 8) * dur * 1.1));
    expect(estimateOutputBytes("story", dur)).toBe(Math.ceil(((HD_TARGETS.story.max_mbps * 1_000_000) / 8) * dur * 1.1));
    expect(estimateOutputBytes("feed_4x5", dur)).toBe(Math.ceil(((HD_TARGETS.feed_4x5.max_mbps * 1_000_000) / 8) * dur * 1.1));
    expect(estimateOutputBytes("whatsapp", dur)).toBe(Math.ceil(((HD_TARGETS.whatsapp.max_mbps * 1_000_000) / 8) * dur * 1.1));
    expect(estimateOutputBytes("tiktok", dur)).toBeGreaterThan(estimateOutputBytes("story", dur));
    expect(estimateOutputBytes("story", dur)).toBeGreaterThan(estimateOutputBytes("whatsapp", dur));

    // L6
    const triggersSrc = readFileSync(join(import.meta.dir, "../../../packages/shared/src/triggers.ts"), "utf8");
    expect(triggersSrc).not.toContain("node:crypto");
    const ts = Math.floor(Date.now() / 1000);
    const sig = signWebhookHmac("sec_073", ts, '{"ok":true}');
    expect(verifyWebhookHmac("sec_073", ts, '{"ok":true}', sig).ok).toBe(true);
    expect(verifyWebhookHmac("sec_073", ts, '{"ok":false}', sig).ok).toBe(false);
  });

  test("Leftover 073/074 #1: decideDraftSet catches queueDraft failure per draft, leaves it pending, and returns queue_failed_count + reason", async () => {
    const { db, proj, tt } = await setupBase();
    // Pause the queue for acc_tt_073 so queueDraft throws for the queued draft, while a non-queued draft in the same set still succeeds!
    await env.api("/api/queues/acc_tt_073", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "10:00" }], paused: true },
    });
    const setId = "set_leftover_qfail";
    const mk = (id: string, bulkWhen?: "queue") =>
      db
        .insert(contentDrafts)
        .values({
          id,
          workspace_id: "owner",
          project_id: proj.id,
          agent_id: tt.id,
          run_id: "",
          platform: "tiktok",
          kind: "video",
          title: id,
          body: `Kapsyen ${id}`,
          original_body: `Kapsyen ${id}`,
          status: "draft",
          self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "" },
          meta: {
            post_type: "social",
            excerpt: "",
            tags: [],
            event_date: "",
            event_time: "",
            location: "",
            video_url: "",
            cover_upload_id: null,
            video_upload_id: null,
            social_account: "acc_tt_073",
            images: [],
            set_id: setId,
            ...(bulkWhen ? { bulk_when: bulkWhen } : { proposed_publish_at: new Date(Date.now() + 7_200_000).toISOString() }),
          },
        })
        .run();

    mk("drf_qf_1", "queue");
    mk("drf_qf_2"); // scheduled future time -> succeeds even though queue is paused

    const res = await env.api(`/api/drafts/sets/${setId}/decide`, { body: { decision: "approve" } });
    expect(res.status).toBe(200);
    expect(res.body.decided_count).toBe(1);
    expect(res.body.queue_failed_count).toBe(1);
    expect(res.body.queue_failed_reason).toContain("paused");
    expect(env.hub.hub.content.draft("drf_qf_1")?.status).toBe("draft"); // left pending
    expect(env.hub.hub.content.draft("drf_qf_2")?.status).toBe("approved"); // rest of set still succeeded
  });
});
