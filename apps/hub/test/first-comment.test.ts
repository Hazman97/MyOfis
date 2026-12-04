import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WebPost } from "@agent-office/shared";
import { agents, contentDrafts, projects, uploads } from "../src/db/schema.ts";
import { createTestEnv, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(async () => {
  await env?.close();
});

const KEY_FC = "zk_051_fc_key_123456789";
const fz = {
  posts: [] as Record<string, unknown>[],
  failFirstCommentNext: false,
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
      if (req.headers.get("authorization") !== `Bearer ${KEY_FC}`) {
        return Response.json({ error: "Invalid API key" }, { status: 401 });
      }
      if (url.pathname === "/api/v1/profiles") {
        return Response.json({ profiles: [{ _id: "prof_fc", name: "MyOfis – HQ", isDefault: true }] });
      }
      if (url.pathname === "/api/v1/accounts") {
        return Response.json({
          accounts: [
            { _id: "acc_ig_fc", platform: "instagram", username: "kedai.ig", displayName: "Kedai IG", needsReconnection: false, isActive: true },
            { _id: "acc_tt_fc", platform: "tiktok", username: "kedai.tt", displayName: "Kedai TT", needsReconnection: false, isActive: true },
          ],
        });
      }
      if (url.pathname === "/api/v1/media/presign" && req.method === "POST") {
        const b = (await req.json()) as { filename: string };
        return Response.json({ uploadUrl: `${base}/upload/${b.filename}`, publicUrl: `${base}/public/${b.filename}`, key: b.filename, expiresIn: 3600 });
      }
      if (url.pathname.endsWith("/tiktok/creator-info")) {
        return Response.json({ privacyLevels: [{ value: "PUBLIC_TO_EVERYONE" }] });
      }
      if (url.pathname === "/api/v1/posts" && req.method === "POST") {
        const body = (await req.json()) as Record<string, unknown>;
        fz.posts.push(body);
        const fcErr = fz.failFirstCommentNext ? "Instagram comment rate limit" : undefined;
        fz.failFirstCommentNext = false;
        return Response.json(
          {
            post: {
              _id: `post_fc_${fz.posts.length}`,
              status: "published",
              platforms: [{ status: "published", platformPostUrl: `https://example.social/p/${fz.posts.length}`, ...(fcErr ? { firstCommentError: fcErr } : {}) }],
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

describe("Task 051: Zernio firstComment payload & first_comment_status recording", () => {
  test("sends firstComment for IG feed, omits for TikTok (records not_supported), and stores failure message", async () => {
    fz.posts = [];
    fz.failFirstCommentNext = false;

    env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1` });
    env.hub.hub.db.insert(projects).values({ id: "prj_fc", workspace_id: "owner", slug: "kedai-fc", name: "Kedai FC", enabled: true }).run();
    const conn = (await env.api("/api/social-accounts/zernio", { body: { label: "FC", api_key: KEY_FC } })).body.connection;
    // Non-TikTok accounts start disabled by default (042 review #2): enable and map IG account to project
    await env.api(`/api/social-accounts/${conn.id}`, { method: "PATCH", body: { accounts: { acc_ig_fc: { enabled: true } } } });
    await env.api(`/api/projects/prj_fc/social-accounts`, { method: "PUT", body: { accounts: { instagram: "acc_ig_fc" } } });

    const filesDir = join(env.dir, "files");
    mkdirSync(filesDir, { recursive: true });
    writeFileSync(join(filesDir, "img.png"), new Uint8Array(64).fill(1));
    writeFileSync(join(filesDir, "vid.mp4"), new Uint8Array(64).fill(2));
    env.hub.hub.db
      .insert(uploads)
      .values([
        { id: "up_fc_img", workspace_id: "owner", name: "img.png", content_type: "image/png", size: 64, path: "img.png" },
        { id: "up_fc_vid", workspace_id: "owner", name: "vid.mp4", content_type: "video/mp4", size: 64, path: "vid.mp4" },
      ])
      .run();

    const ag = env.hub.hub.db.select({ id: agents.id }).from(agents).get()!;

    // 1) IG feed with first_comment -> sent in platformSpecificData.firstComment, status = "posted"
    env.hub.hub.db
      .insert(contentDrafts)
      .values({
        id: "drf_ig_fc",
        workspace_id: "owner",
        project_id: "prj_fc",
        agent_id: ag.id,
        platform: "instagram",
        kind: "caption",
        title: "IG Post",
        body: "Kopi pagi!",
        original_body: "Kopi pagi!",
        status: "approved",
        meta: WebPost.parse({ post_type: "social", placement: "ig_feed", cover_upload_id: "up_fc_img", social_account: "acc_ig_fc", first_comment: "Tempah: https://myofis.test/l/kedai" }),
      })
      .run();
    const res1 = await env.hub.hub.social.post("drf_ig_fc");
    expect((fz.posts[0]!.platforms as any)[0].platformSpecificData.firstComment).toBe("Tempah: https://myofis.test/l/kedai");
    expect(res1.meta?.first_comment_status).toEqual({ status: "posted" });

    // 2) IG feed when Zernio reports firstCommentError -> status = "failed" + message stored
    fz.failFirstCommentNext = true;
    env.hub.hub.db
      .insert(contentDrafts)
      .values({
        id: "drf_ig_fc_fail",
        workspace_id: "owner",
        project_id: "prj_fc",
        agent_id: ag.id,
        platform: "instagram",
        kind: "caption",
        title: "IG Fail FC",
        body: "Kopi petang!",
        original_body: "Kopi petang!",
        status: "approved",
        meta: WebPost.parse({ post_type: "social", placement: "ig_feed", cover_upload_id: "up_fc_img", social_account: "acc_ig_fc", first_comment: "Komen gagal" }),
      })
      .run();
    const res2 = await env.hub.hub.social.post("drf_ig_fc_fail");
    expect(res2.meta?.first_comment_status).toEqual({ status: "failed", message: "Instagram comment rate limit" });

    // 3) TikTok with first_comment -> omitted from Zernio body, status = "not_supported"
    env.hub.hub.db
      .insert(contentDrafts)
      .values({
        id: "drf_tt_fc",
        workspace_id: "owner",
        project_id: "prj_fc",
        agent_id: ag.id,
        platform: "tiktok",
        kind: "video",
        title: "TT Vid",
        body: "TikTok clip",
        original_body: "TikTok clip",
        status: "approved",
        meta: WebPost.parse({ post_type: "social", placement: "tiktok", video_upload_id: "up_fc_vid", social_account: "acc_tt_fc", first_comment: "Ignored" }),
      })
      .run();
    const res3 = await env.hub.hub.social.post("drf_tt_fc");
    expect((fz.posts[2]!.platforms as any)[0].platformSpecificData).toBeUndefined();
    expect(res3.meta?.first_comment_status?.status).toBe("not_supported");
  });
});
