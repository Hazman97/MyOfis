import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { WebPost } from "@agent-office/shared";
import { agents, contentDrafts, projects } from "../src/db/schema.ts";
import { createTestEnv, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(async () => {
  await env?.close();
});

const KEY_56 = "zk_056_more_platforms_key";
const posted: Record<string, unknown>[] = [];
let fakeZernio: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  fakeZernio = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.headers.get("authorization") !== `Bearer ${KEY_56}`) {
        return Response.json({ error: "Invalid API key" }, { status: 401 });
      }
      if (url.pathname === "/api/v1/profiles") {
        return Response.json({ profiles: [{ _id: "prof_56", name: "Main" }] });
      }
      if (url.pathname === "/api/v1/accounts") {
        return Response.json({
          accounts: [
            { _id: "acc_tt_56", platform: "tiktok", username: "kedai", displayName: "Kedai TT" },
            { _id: "acc_li_56", platform: "linkedin", username: "kedai-li", displayName: "Kedai LinkedIn" },
            { _id: "acc_x_56", platform: "twitter", username: "kedai_x", displayName: "Kedai X" },
            { _id: "acc_bsky_56", platform: "bluesky", username: "kedai.bsky.social", displayName: "Kedai Bsky" },
            { _id: "acc_pin_56", platform: "pinterest", username: "kedai_pin", displayName: "Kedai Pin" },
          ],
        });
      }
      if (url.pathname === "/api/v1/posts" && req.method === "POST") {
        const body = (await req.json()) as Record<string, unknown>;
        posted.push(body);
        return Response.json({
          post: { _id: `p_${posted.length}`, status: "published", platforms: [{ status: "published", platformPostUrl: "https://linkedin.com/posts/1" }] },
        });
      }
      return Response.json({ error: "not found" }, { status: 404 });
    },
  });
});

afterAll(() => {
  fakeZernio.stop(true);
});

describe("Task 056: New Zernio platforms start disabled & signature applied at post time", () => {
  test("LinkedIn/X/Bluesky/Pinterest start disabled on add & refresh; signature is appended at post time", async () => {
    posted.length = 0;
    env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1` });
    env.hub.hub.db.insert(projects).values({ id: "prj_56", workspace_id: "owner", slug: "kedai-56", name: "Kedai 56", enabled: true }).run();

    const added = await env.api("/api/social-accounts/zernio", { body: { label: "Z56", api_key: KEY_56 } });
    expect(added.status).toBe(201);
    const conn = added.body.connection as { id: string; accounts: { id: string; platform: string; enabled: boolean }[] };

    // TikTok starts enabled; LinkedIn, Twitter, Bluesky, Pinterest start DISABLED
    expect(conn.accounts.find((a) => a.id === "acc_tt_56")?.enabled).toBe(true);
    expect(conn.accounts.find((a) => a.id === "acc_li_56")?.enabled).toBe(false);
    expect(conn.accounts.find((a) => a.id === "acc_x_56")?.enabled).toBe(false);
    expect(conn.accounts.find((a) => a.id === "acc_bsky_56")?.enabled).toBe(false);
    expect(conn.accounts.find((a) => a.id === "acc_pin_56")?.enabled).toBe(false);

    // Enable LinkedIn + set fixed signature
    const patched = await env.api(`/api/social-accounts/${conn.id}`, {
      method: "PATCH",
      body: {
        accounts: {
          acc_li_56: { enabled: true, signature: { text: "— Kedai 56 | myofis.app/l/kedai", position: "end" } },
        },
      },
    });
    expect(patched.status).toBe(200);

    // Post a LinkedIn draft -> signature applied at post time
    const ag = env.hub.hub.db.select({ id: agents.id }).from(agents).get()!;
    env.hub.hub.db
      .insert(contentDrafts)
      .values({
        id: "drf_li_56",
        workspace_id: "owner",
        project_id: "prj_56",
        agent_id: ag.id,
        platform: "linkedin",
        kind: "caption",
        title: "LinkedIn Post",
        body: "Hari ini kami lancarkan cawangan baharu!",
        original_body: "Hari ini kami lancarkan cawangan baharu!",
        status: "approved",
        meta: WebPost.parse({ post_type: "social", placement: "linkedin", social_account: "acc_li_56" }),
      })
      .run();

    await env.hub.hub.social.postViaZernio("drf_li_56");
    expect(posted.length).toBe(1);
    expect(posted[0]!.content).toBe("Hari ini kami lancarkan cawangan baharu!\n\n— Kedai 56 | myofis.app/l/kedai");
  });
});
