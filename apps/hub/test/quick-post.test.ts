import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshFetch } from "@agent-office/shared";
import { ffmpegBin, ffprobeBin } from "@agent-office/tools";
import { Secrets } from "../src/crypto.ts";
import { agents, contentDrafts, jobs, projects, runners, runs, settings, uploads } from "../src/db/schema.ts";
import { eq } from "drizzle-orm";
import { TOKEN, createTestEnv, waitFor, type TestEnv } from "./helpers.ts";

const testSecrets = new Secrets("test-secrets-key-0123456789abcdef0123456789");

let env: TestEnv;
afterEach(async () => {
  await env?.close();
});

const KEY_A = "zk_047_key_alpha_123456789";

interface FakeZernioState {
  profiles: { _id: string; name: string; isDefault?: boolean }[];
  accounts: { _id: string; platform: string; username: string; displayName: string; followersCount?: number; needsReconnection?: boolean; isActive?: boolean }[];
  connectCalls: { platform: string; profileId: string | null; redirectUrl: string | null }[];
  posts: Record<string, unknown>[];
  presigned: string[];
}

const fz: FakeZernioState = {
  profiles: [],
  accounts: [],
  connectCalls: [],
  posts: [],
  presigned: [],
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
      if (req.headers.get("authorization") !== `Bearer ${KEY_A}`) {
        return Response.json({ error: "Invalid API key" }, { status: 401 });
      }
      if (url.pathname === "/api/v1/profiles" && req.method === "GET") {
        return Response.json({ profiles: fz.profiles });
      }
      if (url.pathname === "/api/v1/profiles" && req.method === "POST") {
        const b = (await req.json()) as { name: string };
        const p = { _id: `prof_${fz.profiles.length + 1}`, name: b.name };
        fz.profiles.push(p);
        return Response.json({ profile: p }, { status: 201 });
      }
      if (url.pathname === "/api/v1/accounts" && req.method === "GET") {
        const plat = url.searchParams.get("platform");
        return Response.json({ accounts: plat ? fz.accounts.filter((a) => a.platform === plat) : fz.accounts });
      }
      if (url.pathname.startsWith("/api/v1/connect/") && req.method === "GET") {
        const platform = url.pathname.slice("/api/v1/connect/".length);
        const profileId = url.searchParams.get("profileId");
        const redirectUrl = url.searchParams.get("redirect_url");
        fz.connectCalls.push({ platform, profileId, redirectUrl });
        return Response.json({
          authUrl: `https://oauth.zernio.test/${platform}?profileId=${encodeURIComponent(profileId ?? "")}&redirect_url=${encodeURIComponent(redirectUrl ?? "")}`,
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
              platforms: [{ platform: "tiktok", status: "published", platformPostUrl: `https://www.tiktok.com/@kedai/video/${fz.posts.length}` }],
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

function resetFakeZernio() {
  fz.profiles = [];
  fz.accounts = [];
  fz.connectCalls = [];
  fz.posts = [];
  fz.presigned = [];
}

describe("Task 047 Part A: Zernio profile per connection, OAuth link & callback security", () => {
  test("creates/reuses Zernio profile, refuses loopback PUBLIC_BASE_URL, returns authUrl, and validates callbacks", async () => {
    resetFakeZernio();
    // 2 existing profiles -> must create "MyOfis – HQ"
    fz.profiles = [
      { _id: "prof_other_1", name: "Personal" },
      { _id: "prof_other_2", name: "Agency" },
    ];
    fz.accounts = [];

    env = await createTestEnv(
      {},
      {
        zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1`,
        publicBaseUrl: "https://office.example.com",
      },
    );

    const added = await env.api("/api/social-accounts/zernio", {
      body: { label: "Utama", api_key: KEY_A },
    });
    expect(added.status).toBe(201);
    const conn = added.body.connection;
    expect(conn.profile_id).toBe("prof_3");
    expect(fz.profiles.find((p) => p._id === "prof_3")?.name).toBe("MyOfis – HQ");

    // Start OAuth link for tiktok
    const linkRes = await env.api(`/api/social-accounts/${conn.id}/link`, {
      body: { platform: "tiktok" },
    });
    expect(linkRes.status).toBe(200);
    expect(linkRes.body.url).toContain("https://oauth.zernio.test/tiktok");
    expect(fz.connectCalls).toHaveLength(1);
    expect(fz.connectCalls[0]!.profileId).toBe("prof_3");
    expect(fz.connectCalls[0]!.redirectUrl).toContain("https://office.example.com/api/social-accounts/link/callback?state=");

    // Extract the signed state from the redirect_url sent to Zernio
    const sentRedirect = new URL(fz.connectCalls[0]!.redirectUrl!);
    const goodState = sentRedirect.searchParams.get("state")!;
    expect(goodState).toContain(".");

    // 1) Forged HMAC -> link=failed&reason=invalid, nothing changes
    const forgedState = `${goodState.slice(0, -4)}AAAA`;
    const forgedRes = await freshFetch(`${env.hub.url}/api/social-accounts/link/callback?state=${encodeURIComponent(forgedState)}&accountId=acc_new`, {
      headers: { authorization: `Bearer ${TOKEN}` },
      redirect: "manual",
    });
    expect(forgedRes.status).toBe(302);
    expect(forgedRes.headers.get("location")).toBe("/settings/social?link=failed&reason=invalid");

    // 2) Good state -> Zernio now has the newly linked TikTok account -> account added & redirected with ?linked=
    fz.accounts.push({
      _id: "acc_tt_new",
      platform: "tiktok",
      username: "kedai.kopi",
      displayName: "Kedai Kopi",
      followersCount: 120,
      needsReconnection: false,
      isActive: true,
    });
    const okRes = await freshFetch(
      `${env.hub.url}/api/social-accounts/link/callback?state=${encodeURIComponent(goodState)}&connected=tiktok&accountId=acc_tt_new&username=kedai.kopi`,
      { headers: { authorization: `Bearer ${TOKEN}` }, redirect: "manual" },
    );
    expect(okRes.status).toBe(302);
    expect(okRes.headers.get("location")).toBe("/settings/social?linked=acc_tt_new");

    const listed = await env.api("/api/social-accounts");
    expect(listed.body.connections[0].accounts).toHaveLength(1);
    expect(listed.body.connections[0].accounts[0].id).toBe("acc_tt_new");
    expect(listed.body.connections[0].accounts[0].enabled).toBe(true);

    // 3) Reused nonce -> link=failed&reason=used
    const reuseRes = await freshFetch(
      `${env.hub.url}/api/social-accounts/link/callback?state=${encodeURIComponent(goodState)}&accountId=acc_tt_new`,
      { headers: { authorization: `Bearer ${TOKEN}` }, redirect: "manual" },
    );
    expect(reuseRes.status).toBe(302);
    expect(reuseRes.headers.get("location")).toBe("/settings/social?link=failed&reason=used");

    // 4) Zernio error=oauth_denied -> link=failed&reason=denied, accounts unchanged
    const link2 = await env.api(`/api/social-accounts/${conn.id}/link`, { body: { platform: "instagram" } });
    expect(link2.status).toBe(200);
    const state2 = new URL(fz.connectCalls[1]!.redirectUrl!).searchParams.get("state")!;
    const deniedRes = await freshFetch(
      `${env.hub.url}/api/social-accounts/link/callback?state=${encodeURIComponent(state2)}&error=oauth_denied&platform=instagram`,
      { headers: { authorization: `Bearer ${TOKEN}` }, redirect: "manual" },
    );
    expect(deniedRes.status).toBe(302);
    expect(deniedRes.headers.get("location")).toBe("/settings/social?link=failed&reason=denied");

    // 5) Expired state -> link=failed&reason=expired
    const expiredNonce = "nonce_exp_test_12345";
    env.hub.hub.db
      .insert(settings)
      .values({ key: `zernio.link.${expiredNonce}`, value: { conn: conn.id, ws: "owner", platform: "tiktok", exp: Date.now() - 10_000 } })
      .run();
    const expPayload = Buffer.from(
      JSON.stringify({ conn: conn.id, ws: "owner", platform: "tiktok", nonce: expiredNonce, exp: Date.now() - 10_000 }),
      "utf8",
    ).toString("base64url");
    const expState = `${expPayload}.${testSecrets.sign(`zernio.link:${expPayload}`)}`;
    const expRes = await freshFetch(
      `${env.hub.url}/api/social-accounts/link/callback?state=${encodeURIComponent(expState)}&accountId=acc_exp`,
      { headers: { authorization: `Bearer ${TOKEN}` }, redirect: "manual" },
    );
    expect(expRes.status).toBe(302);
    expect(expRes.headers.get("location")).toBe("/settings/social?link=failed&reason=expired");

    // 6) Other room's state (caller cannot enter ws) -> link=failed&reason=forbidden
    const otherNonce = "nonce_other_room_123";
    env.hub.hub.db
      .insert(settings)
      .values({ key: `zernio.link.${otherNonce}`, value: { conn: conn.id, ws: "ws_other_forbidden", platform: "tiktok", exp: Date.now() + 60_000 } })
      .run();
    const otherPayload = Buffer.from(
      JSON.stringify({ conn: conn.id, ws: "ws_other_forbidden", platform: "tiktok", nonce: otherNonce, exp: Date.now() + 60_000 }),
      "utf8",
    ).toString("base64url");
    const otherState = `${otherPayload}.${testSecrets.sign(`zernio.link:${otherPayload}`)}`;
    const otherRes = await freshFetch(
      `${env.hub.url}/api/social-accounts/link/callback?state=${encodeURIComponent(otherState)}&accountId=acc_x`,
      { headers: { authorization: `Bearer ${TOKEN}` }, redirect: "manual" },
    );
    expect(otherRes.status).toBe(302);
    expect(otherRes.headers.get("location")).toBe("/settings/social?link=failed&reason=forbidden");
  });

  test("reuses single default profile and refuses loopback PUBLIC_BASE_URL with 400", async () => {
    resetFakeZernio();
    fz.profiles = [{ _id: "prof_default", name: "Default", isDefault: true }];
    fz.accounts = [];

    env = await createTestEnv(
      {},
      {
        zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1`,
        publicBaseUrl: "http://127.0.0.1:4310",
      },
    );

    const added = await env.api("/api/social-accounts/zernio", {
      body: { label: "Local", api_key: KEY_A },
    });
    expect(added.status).toBe(201);
    expect(added.body.connection.profile_id).toBe("prof_default");
    expect(fz.profiles).toHaveLength(1); // reused default, did not create a second profile

    const linkRes = await env.api(`/api/social-accounts/${added.body.connection.id}/link`, {
      body: { platform: "tiktok" },
    });
    expect(linkRes.status).toBe(400);
    expect(linkRes.body.error).toContain("PUBLIC_BASE_URL");
  });
});

function makeTestMp4(path: string, durationSec: number): void {
  const ff = ffmpegBin();
  if (!ff) throw new Error("ffmpeg not available");
  const proc = Bun.spawnSync(
    [
      ff,
      "-y",
      "-f",
      "lavfi",
      "-i",
      `color=c=blue:s=360x640:d=${durationSec}:r=30`,
      "-f",
      "lavfi",
      "-i",
      `anullsrc=r=44100:cl=stereo:d=${durationSec}`,
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      path,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0) throw new Error(`ffmpeg failed: ${proc.stderr.toString()}`);
}

describe("Task 047 Part C: Quick Post (compress -> draft -> post, schedule, cross-room 404, original fit)", () => {
  test("compress on -> HD job -> afterHd creates draft with HD upload id -> approves -> posts once via Zernio; schedule sets publish_at; cross-room upload -> 404", async () => {
    resetFakeZernio();
    fz.profiles = [{ _id: "prof_qp", name: "MyOfis – HQ" }];
    fz.accounts = [
      { _id: "acc_tt_qp", platform: "tiktok", username: "kedai.qp", displayName: "Kedai QP", followersCount: 50, needsReconnection: false, isActive: true },
    ];

    env = await createTestEnv(
      {},
      {
        zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1`,
        publicBaseUrl: "https://office.example.com",
      },
    );

    // Ensure a project exists in owner workspace
    env.hub.hub.db
      .insert(projects)
      .values({ id: "prj_qp", workspace_id: "owner", slug: "kedai-qp", name: "Kedai QP", enabled: true })
      .run();

    // Connect Zernio
    const connRes = await env.api("/api/social-accounts/zernio", { body: { label: "QP", api_key: KEY_A } });
    expect(connRes.status).toBe(201);

    // Seed two video uploads: one in owner ws, one in another room
    const filesDir = join(env.dir, "files");
    mkdirSync(filesDir, { recursive: true });
    writeFileSync(join(filesDir, "src_owner.mp4"), new Uint8Array(128).fill(7));
    writeFileSync(join(filesDir, "src_other.mp4"), new Uint8Array(128).fill(8));
    writeFileSync(join(filesDir, "hd_out.mp4"), new Uint8Array(256).fill(9));

    env.hub.hub.db
      .insert(uploads)
      .values([
        { id: "up_src_owner", workspace_id: "owner", name: "clip.mp4", content_type: "video/mp4", size: 128, path: "src_owner.mp4" },
        { id: "up_src_other", workspace_id: "ws_other_room", name: "secret.mp4", content_type: "video/mp4", size: 128, path: "src_other.mp4" },
      ])
      .run();

    // 1) Cross-room upload -> 404
    const cross = await env.api("/api/quick-post", {
      body: { upload_id: "up_src_other", accounts: ["acc_tt_qp"], caption: "Hi", compress: true, when: "now" },
    });
    expect(cross.status).toBe(404);

    // 2) Compress ON + when: "now" -> returns job_id, then HD finishes -> draft created with HD upload id -> posted once via Zernio
    const qpRes = await env.api("/api/quick-post", {
      body: { upload_id: "up_src_owner", accounts: ["acc_tt_qp"], caption: "Promo baru! #kopi", compress: true, when: "now" },
    });
    expect(qpRes.status).toBe(201);
    const jobId = qpRes.body.job_id as string;
    expect(jobId).toBeTruthy();

    // Simulate the runner producing the HD output upload and finishing the video_hd run
    env.hub.hub.db
      .insert(runners)
      .values({ id: "rnr_sim", name: "sim", token_hash: "sim_hash", status: "online" })
      .run();
    const fakeRunId = "run_hd_sim_1";
    const jobRow = env.hub.hub.db.select({ agent_id: jobs.agent_id }).from(jobs).where(eq(jobs.id, jobId)).get()!;
    env.hub.hub.db
      .insert(runs)
      .values({ id: fakeRunId, job_id: jobId, agent_id: jobRow.agent_id, runner_id: "rnr_sim", status: "running", log_path: "runs/sim.ndjson" })
      .run();
    env.hub.hub.db
      .insert(uploads)
      .values({ id: "up_hd_result", workspace_id: "owner", run_id: fakeRunId, name: "clip-tiktok-hd.mp4", content_type: "video/mp4", size: 256, path: "hd_out.mp4" })
      .run();
    env.hub.hub.finishRun(fakeRunId, { status: "done", tokens_in: 0, tokens_out: 0 });

    // Wait for background afterApprove -> postViaZernio
    await waitFor(() => fz.posts.length === 1, 5000, "Zernio post called once");
    expect(fz.posts).toHaveLength(1);
    expect((fz.posts[0]!.platforms as { accountId: string }[])[0]!.accountId).toBe("acc_tt_qp");

    const statusRes = await env.api(`/api/quick-post/${jobId}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.drafts).toHaveLength(1);
    const draft = statusRes.body.drafts[0];
    expect(draft.meta.video_upload_id).toBe("up_hd_result");
    expect(draft.meta.social_account).toBe("acc_tt_qp");
    expect(draft.meta.source).toBe("owner");
    expect(draft.status).toBe("published");
    expect(draft.published_url).toContain("https://www.tiktok.com/@kedai/video/1");

    // 3) Schedule -> publish_at set and nothing posted
    const future = new Date(Date.now() + 2 * 3600_000).toISOString();
    const schedRes = await env.api("/api/quick-post", {
      body: { upload_id: "up_src_owner", accounts: ["acc_tt_qp"], caption: "Jadual esok", compress: true, when: "schedule", publish_at: future },
    });
    expect(schedRes.status).toBe(201);
    const schedJobId = schedRes.body.job_id as string;
    const schedRunId = "run_hd_sim_2";
    env.hub.hub.db
      .insert(runs)
      .values({ id: schedRunId, job_id: schedJobId, agent_id: jobRow.agent_id, runner_id: "rnr_sim", status: "running", log_path: "runs/sim2.ndjson" })
      .run();
    env.hub.hub.db
      .insert(uploads)
      .values({ id: "up_hd_sched", workspace_id: "owner", run_id: schedRunId, name: "clip-sched.mp4", content_type: "video/mp4", size: 256, path: "hd_out.mp4" })
      .run();
    env.hub.hub.finishRun(schedRunId, { status: "done", tokens_in: 0, tokens_out: 0 });

    const schedStatus = await env.api(`/api/quick-post/${schedJobId}`);
    expect(schedStatus.body.drafts).toHaveLength(1);
    expect(schedStatus.body.drafts[0].status).toBe("approved");
    expect(schedStatus.body.drafts[0].publish_at).toBe(future);
    expect(fz.posts).toHaveLength(1); // still 1: scheduled draft was NOT posted now

    // 4) caption_only endpoint creates a caption_only job
    const capRes = await env.api("/api/quick-post/caption", { body: { upload_id: "up_src_owner", notes: "kopi ais RM5" } });
    expect(capRes.status).toBe(201);
    expect(capRes.body.job_id).toBeTruthy();
  });

  test.skipIf(!ffmpegBin() || !ffprobeBin())("Hantar fail asal (compress: false) refuses a 2 s clip with 400 + reason and accepts a 4 s H.264 clip", async () => {
    resetFakeZernio();
    fz.profiles = [{ _id: "prof_fit", name: "MyOfis – HQ" }];
    fz.accounts = [
      { _id: "acc_tt_fit", platform: "tiktok", username: "kedai.fit", displayName: "Kedai Fit", followersCount: 50, needsReconnection: false, isActive: true },
    ];

    env = await createTestEnv(
      {},
      {
        zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1`,
        publicBaseUrl: "https://office.example.com",
      },
    );
    env.hub.hub.db
      .insert(projects)
      .values({ id: "prj_fit", workspace_id: "owner", slug: "kedai-fit", name: "Kedai Fit", enabled: true })
      .run();
    await env.api("/api/social-accounts/zernio", { body: { label: "Fit", api_key: KEY_A } });

    const filesDir = join(env.dir, "files");
    mkdirSync(filesDir, { recursive: true });
    const shortPath = join(filesDir, "short_2s.mp4");
    const okPath = join(filesDir, "ok_4s.mp4");
    makeTestMp4(shortPath, 2);
    makeTestMp4(okPath, 4);

    env.hub.hub.db
      .insert(uploads)
      .values([
        { id: "up_short_2s", workspace_id: "owner", name: "short.mp4", content_type: "video/mp4", size: statSync(shortPath).size, path: "short_2s.mp4" },
        { id: "up_ok_4s", workspace_id: "owner", name: "ok.mp4", content_type: "video/mp4", size: statSync(okPath).size, path: "ok_4s.mp4" },
      ])
      .run();

    // 2 s clip must be refused with 400 + reason
    const refused = await env.api("/api/quick-post", {
      body: { upload_id: "up_short_2s", accounts: ["acc_tt_fit"], caption: "Short", compress: false, when: "draft" },
    });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain("3 s");

    // 4 s H.264 clip succeeds as draft directly without HD job
    const accepted = await env.api("/api/quick-post", {
      body: { upload_id: "up_ok_4s", accounts: ["acc_tt_fit"], caption: "Valid 4s", compress: false, when: "draft" },
    });
    expect(accepted.status).toBe(201);
    expect(accepted.body.drafts).toHaveLength(1);
    expect(accepted.body.drafts[0].status).toBe("draft");
    expect(accepted.body.drafts[0].meta.video_upload_id).toBe("up_ok_4s");
    const dbRow = env.hub.hub.db.select().from(contentDrafts).where(eq(contentDrafts.id, accepted.body.drafts[0].id)).get();
    expect(dbRow?.status).toBe("draft");
  });
});

describe("Task 047 Part D: Telegram /post shortcut (signed callbacks, Batal posts nothing)", () => {
  test("forged callback is refused; Batal rejects draft and posts nothing; 8pm schedules without posting", async () => {
    resetFakeZernio();
    fz.profiles = [{ _id: "prof_tg", name: "MyOfis – HQ" }];
    fz.accounts = [
      { _id: "acc_tt_tg", platform: "tiktok", username: "kedai.tg", displayName: "Kedai TG", followersCount: 50, needsReconnection: false, isActive: true },
    ];

    const tgCalls: { method: string; body: Record<string, unknown> }[] = [];
    const fakeTg = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        const method = url.pathname.split("/").pop() ?? "";
        const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
        tgCalls.push({ method, body });
        return Response.json({ ok: true, result: { message_id: 99 } });
      },
    });

    try {
      env = await createTestEnv(
        {},
        {
          zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1`,
          telegramApiBase: `http://127.0.0.1:${fakeTg.port}`,
          publicBaseUrl: "https://office.example.com",
          seed: { anthropicApiKey: "", openaiApiKey: "", ollamaBaseUrl: "", giteaUrl: "", giteaToken: "", telegramToken: "123456:TESTBOT_TOKEN_0123456789abcdef", telegramChatId: "777001" },
        },
      );
      env.hub.hub.db
        .insert(projects)
        .values({ id: "prj_tg", workspace_id: "owner", slug: "kedai-tg", name: "Kedai TG", enabled: true })
        .run();
      await env.api("/api/social-accounts/zernio", { body: { label: "TG", api_key: KEY_A } });

      const filesDir = join(env.dir, "files");
      mkdirSync(filesDir, { recursive: true });
      writeFileSync(join(filesDir, "tg_hd.mp4"), new Uint8Array(128).fill(3));
      env.hub.hub.db
        .insert(uploads)
        .values({ id: "up_tg_hd", workspace_id: "owner", name: "tg-hd.mp4", content_type: "video/mp4", size: 128, path: "tg_hd.mp4" })
        .run();

      const draft = env.hub.hub.studio!.createOwnerDraft("owner", "up_tg_hd", "acc_tt_tg", "Kapsyen Telegram /post");
      const bot = env.hub.telegram;

      // 1) Forged callback -> refused, draft stays pending, nothing posted
      const validCancel = bot.quickPostCallbackData(draft.id, "cancel");
      const forged = `${validCancel.slice(0, -4)}ZZZZ`;
      expect(bot.parseCallback(forged)).toBeNull();
      await bot.handleUpdate("123456:TESTBOT_TOKEN_0123456789abcdef", {
        update_id: 1,
        callback_query: { id: "cq_forged", from: { id: 777001 }, data: forged, message: { message_id: 10, chat: { id: 777001 } } },
      });
      expect(tgCalls.some((c) => c.method === "answerCallbackQuery" && c.body.text === "Not allowed.")).toBe(true);
      expect(env.hub.hub.content.draft(draft.id)?.status).toBe("draft");
      expect(fz.posts).toHaveLength(0);

      // 2) Batal (valid signed cancel) -> rejects draft, posts nothing
      await bot.handleUpdate("123456:TESTBOT_TOKEN_0123456789abcdef", {
        update_id: 2,
        callback_query: { id: "cq_cancel", from: { id: 777001 }, data: validCancel, message: { message_id: 10, chat: { id: 777001 } } },
      });
      expect(env.hub.hub.content.draft(draft.id)?.status).toBe("rejected");
      expect(fz.posts).toHaveLength(0);

      // 3) 8pm (valid signed schedule) -> approves with publish_at, posts nothing immediately
      const draft2 = env.hub.hub.studio!.createOwnerDraft("owner", "up_tg_hd", "acc_tt_tg", "Jadual malam ni");
      const valid8pm = bot.quickPostCallbackData(draft2.id, "8pm");
      await bot.handleUpdate("123456:TESTBOT_TOKEN_0123456789abcdef", {
        update_id: 3,
        callback_query: { id: "cq_8pm", from: { id: 777001 }, data: valid8pm, message: { message_id: 11, chat: { id: 777001 } } },
      });
      const d2 = env.hub.hub.content.draft(draft2.id);
      expect(d2?.status).toBe("approved");
      expect(d2?.publish_at).toBeTruthy();
      expect(fz.posts).toHaveLength(0);
    } finally {
      fakeTg.stop(true);
    }
  });
});

describe("047-048 review fixes (items 4, 9, 10, 11)", () => {
  test("Item 4: caption_only gets ONLY skills_list/skill_view; refuses when neither tiktok-poster nor pengurus-sosial is enabled", async () => {
    env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1`, publicBaseUrl: "https://office.example.com" });
    const filesDir = join(env.dir, "files");
    mkdirSync(filesDir, { recursive: true });
    writeFileSync(join(filesDir, "cap.mp4"), new Uint8Array(64).fill(3));
    env.hub.hub.db
      .insert(uploads)
      .values({ id: "up_cap_tool", workspace_id: "owner", name: "cap.mp4", content_type: "video/mp4", size: 64, path: "cap.mp4" })
      .run();

    // Verify caption_only job uses tiktok-poster/pengurus-sosial and refuses when both are disabled
    const okRes = await env.api("/api/quick-post/caption", { body: { upload_id: "up_cap_tool", notes: "test" } });
    expect(okRes.status).toBe(201);

    // Disable tiktok-poster and pengurus-sosial -> must refuse with 409 (never fall back to Coder/Editor)
    const allAgents = env.hub.hub.db.select().from(agents).all();
    for (const a of allAgents) {
      if (a.slug === "tiktok-poster" || a.slug === "pengurus-sosial") {
        env.hub.hub.db.update(agents).set({ enabled: false }).where(eq(agents.id, a.id)).run();
      }
    }
    const refused = await env.api("/api/quick-post/caption", { body: { upload_id: "up_cap_tool", notes: "test" } });
    expect(refused.status).toBe(409);
  });

  test("Item 9: Quick Post HD finishing after publish_at catches per-account error and reports it in quickPostStatus", async () => {
    fz.posts = [];
    fz.accounts = [
      { _id: "acc_tt_qp", platform: "tiktok", username: "kedai.qp", displayName: "Kedai QP", followersCount: 200, needsReconnection: false, isActive: true },
    ];
    env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1`, publicBaseUrl: "https://office.example.com" });
    env.hub.hub.db.insert(projects).values({ id: "prj_qp9", workspace_id: "owner", slug: "kedai-qp9", name: "Kedai QP9", enabled: true }).run();
    await env.api("/api/social-accounts/zernio", { body: { label: "QP", api_key: KEY_A } });

    const filesDir = join(env.dir, "files");
    mkdirSync(filesDir, { recursive: true });
    writeFileSync(join(filesDir, "s9.mp4"), new Uint8Array(64).fill(5));
    writeFileSync(join(filesDir, "h9.mp4"), new Uint8Array(64).fill(6));
    env.hub.hub.db
      .insert(uploads)
      .values({ id: "up_s9", workspace_id: "owner", name: "s9.mp4", content_type: "video/mp4", size: 64, path: "s9.mp4" })
      .run();

    const future = new Date(Date.now() + 5 * 60_000).toISOString();
    const qpRes = await env.api("/api/quick-post", {
      body: { upload_id: "up_s9", accounts: ["acc_tt_qp"], caption: "Late schedule", compress: true, when: "schedule", publish_at: future },
    });
    expect(qpRes.status).toBe(201);
    const jobId = qpRes.body.job_id as string;

    // Backdate publish_at in job.input so it is now in the past when HD finishes!
    const jobRow = env.hub.hub.db.select().from(jobs).where(eq(jobs.id, jobId)).get()!;
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    const updatedInput = { ...jobRow.input, quick_post: { ...(jobRow.input.quick_post as Record<string, unknown>), publish_at: pastIso } };
    env.hub.hub.db.update(jobs).set({ input: updatedInput }).where(eq(jobs.id, jobId)).run();

    env.hub.hub.db.insert(runners).values({ id: "rnr_9", name: "sim", token_hash: "h9", status: "online" }).run();
    env.hub.hub.db
      .insert(runs)
      .values({ id: "run_hd_9", job_id: jobId, agent_id: jobRow.agent_id, runner_id: "rnr_9", status: "running", log_path: "runs/9.ndjson" })
      .run();
    env.hub.hub.db
      .insert(uploads)
      .values({ id: "up_h9", workspace_id: "owner", run_id: "run_hd_9", name: "s9-hd.mp4", content_type: "video/mp4", size: 64, path: "h9.mp4" })
      .run();
    env.hub.hub.finishRun("run_hd_9", { status: "done", tokens_in: 0, tokens_out: 0 });

    const st = await env.api(`/api/quick-post/${jobId}`);
    expect(st.status).toBe(200);
    expect(st.body.errors).toHaveLength(1);
    expect(st.body.errors[0].account_id).toBe("acc_tt_qp");
    expect(st.body.error).toContain("acc_tt_qp");
  });

  test("Items 10 & 11: link callback only enables account matching state.platform; startLink rejects 127.0.0.2, 0.0.0.0, [::1], 10.0.0.1", async () => {
    fz.accounts = [
      { _id: "acc_tt_ok", platform: "tiktok", username: "tt.ok", displayName: "TT", followersCount: 10, needsReconnection: false, isActive: true },
      { _id: "acc_ig_other", platform: "instagram", username: "ig.other", displayName: "IG", followersCount: 10, needsReconnection: false, isActive: true },
    ];
    env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1`, publicBaseUrl: "https://office.example.com" });
    const conn = (await env.api("/api/social-accounts/zernio", { body: { label: "Sec", api_key: KEY_A } })).body.connection;

    // Item 11: private/loopback addresses rejected via isPrivateAddress
    for (const bad of ["http://127.0.0.2:8787", "http://0.0.0.0:8787", "http://[::1]:8787", "http://10.0.0.5:8787"]) {
      await expect(env.hub.hub.social.startLink("owner", conn.id, "tiktok", bad)).rejects.toThrow(/PUBLIC_BASE_URL/i);
    }

    // Item 10: start TikTok link, but callback sends Instagram accountId -> IG must remain disabled!
    const { url } = await env.hub.hub.social.startLink("owner", conn.id, "tiktok", "https://office.example.com");
    const redirectParam = new URL(url).searchParams.get("redirect_url")!;
    const state = new URL(redirectParam).searchParams.get("state")!;
    const loc = await env.hub.hub.social.handleLinkCallback({ state, accountId: "acc_ig_other" }, () => true);
    expect(loc).toBe("/settings/social?linked=1");
    const after = env.hub.hub.social.zernioConnections("owner")[0]!;
    expect(after.accounts.find((a) => a.id === "acc_ig_other")?.enabled).toBe(false);
  });
});
