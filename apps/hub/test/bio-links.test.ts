import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { freshFetch } from "@agent-office/shared";
import { contentDrafts, linkClicks, projects, uploads } from "../src/db/schema.ts";
import { createTestEnv, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(async () => {
  await env?.close();
});

describe("Task 049: Link-in-bio page (/l/:slug), short links (/l/s/:id), image scoping, rate limit & stats", () => {
  test("escaping, javascript: refusal, unpublished 404, image scoping, short link 302 + hashed click (no raw IP), stats & cross-room 404", async () => {
    env = await createTestEnv({}, { publicBaseUrl: "https://office.example.com" });

    // Seed two projects: one in owner ws, one in another room
    env.hub.hub.db
      .insert(projects)
      .values([
        { id: "prj_bio_1", workspace_id: "owner", slug: "kedai-kopi", name: "Kedai Kopi", enabled: true },
        { id: "prj_bio_other", workspace_id: "ws_other_room", slug: "other-shop", name: "Other Shop", enabled: true },
      ])
      .run();

    // Seed images: avatar (owner), product img (owner), unrelated secret img (owner)
    const filesDir = join(env.dir, "files");
    mkdirSync(filesDir, { recursive: true });
    writeFileSync(join(filesDir, "avatar.png"), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    writeFileSync(join(filesDir, "prod.png"), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]));
    writeFileSync(join(filesDir, "secret.png"), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9, 9]));

    env.hub.hub.db
      .insert(uploads)
      .values([
        { id: "up_avatar", workspace_id: "owner", name: "avatar.png", content_type: "image/png", size: 7, path: "avatar.png" },
        { id: "up_prod", workspace_id: "owner", name: "prod.png", content_type: "image/png", size: 7, path: "prod.png" },
        { id: "up_secret", workspace_id: "owner", name: "secret.png", content_type: "image/png", size: 7, path: "secret.png" },
      ])
      .run();

    // 1) Cross-room edit -> 404
    const cross = await env.api("/api/projects/prj_bio_other/bio", {
      method: "PUT",
      body: { slug: "hacked", title: "Hack", published: true, links: [] },
    });
    expect(cross.status).toBe(404);

    // 2) javascript: URL refused with 400
    const badUrl = await env.api("/api/projects/prj_bio_1/bio", {
      method: "PUT",
      body: {
        slug: "kedai-kopi",
        title: "Kedai Kopi",
        published: true,
        links: [{ label: "Click me", url: "javascript:alert(1)", kind: "link", icon: "star", enabled: true }],
      },
    });
    expect(badUrl.status).toBe(400);

    // 3) Save UNPUBLISHED bio page -> GET /l/kedai-kopi returns 404
    const saveDraft = await env.api("/api/projects/prj_bio_1/bio", {
      method: "PUT",
      body: {
        slug: "kedai-kopi",
        title: "Kedai <script>alert(1)</script> Kopi",
        intro: "Kopi segar setiap hari",
        avatar_upload_id: "up_avatar",
        published: false,
        show_latest_posts: true,
        shorten_links: true,
        links: [
          {
            label: "<script>xss()</script> Tempah WhatsApp",
            url: "https://wa.me/60123456789",
            kind: "whatsapp",
            icon: "star",
            price_text: "RM 10",
            image_upload_id: "up_prod",
            sort: 0,
            enabled: true,
          },
        ],
      },
    });
    expect(saveDraft.status).toBe(200);
    const unpubRes = await freshFetch(`${env.hub.url}/l/kedai-kopi`);
    expect(unpubRes.status).toBe(404);

    // 4) Publish bio page -> GET /l/kedai-kopi returns 200, escaped HTML, strict CSP, <= 30 KB
    const published = await env.api("/api/projects/prj_bio_1/bio", {
      method: "PUT",
      body: {
        ...saveDraft.body.page,
        published: true,
        links: saveDraft.body.links,
      },
    });
    expect(published.status).toBe(200);
    const shortId = published.body.links[0].short_id as string;
    expect(shortId).toMatch(/^[0-9A-Za-z]{6}$/);

    const pubRes = await freshFetch(`${env.hub.url}/l/kedai-kopi`);
    expect(pubRes.status).toBe(200);
    expect(pubRes.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(pubRes.headers.get("set-cookie")).toBeNull();
    const html = await pubRes.text();
    expect(Buffer.byteLength(html, "utf8")).toBeLessThanOrEqual(30 * 1024);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;xss()&lt;/script&gt;");
    expect(html).toContain(`/l/s/${shortId}`);
    expect(html).not.toContain("up_avatar");
    expect(html).not.toContain("up_prod");

    // 5) Image route serves only attached uploads (0 = avatar, 1 = product); out-of-range or raw upload id -> 404
    const img0 = await freshFetch(`${env.hub.url}/l/kedai-kopi/img/0`);
    expect(img0.status).toBe(200);
    expect(img0.headers.get("content-type")).toBe("image/png");
    const img1 = await freshFetch(`${env.hub.url}/l/kedai-kopi/img/1`);
    expect(img1.status).toBe(200);
    const img2 = await freshFetch(`${env.hub.url}/l/kedai-kopi/img/2`);
    expect(img2.status).toBe(404);
    const imgSecret = await freshFetch(`${env.hub.url}/l/kedai-kopi/img/up_secret`);
    expect(imgSecret.status).toBe(404);

    // 6) Short link 302 + click row logged with hashed visitor and NO raw IP
    const rawIp = "203.0.113.42";
    const redir = await freshFetch(`${env.hub.url}/l/s/${shortId}`, {
      redirect: "manual",
      headers: {
        "cf-connecting-ip": rawIp,
        "cf-ipcountry": "MY",
        referer: "https://l.instagram.com/?secret=123",
        "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)",
      },
    });
    expect(redir.status).toBe(302);
    expect(redir.headers.get("location")).toBe("https://wa.me/60123456789");
    expect(redir.headers.get("set-cookie")).toBeNull();

    // Bot click counted separately
    const botRedir = await freshFetch(`${env.hub.url}/l/s/${shortId}`, {
      redirect: "manual",
      headers: { "cf-connecting-ip": "198.51.100.7", "user-agent": "facebookexternalhit/1.1" },
    });
    expect(botRedir.status).toBe(302);

    // Check DB row: hashed visitor, no raw IP stored, referrer host only
    const clicks = env.hub.hub.db.select().from(linkClicks).where(eq(linkClicks.short_id, shortId)).all();
    expect(clicks).toHaveLength(2);
    expect(clicks[0]!.visitor_hash).not.toContain(rawIp);
    expect(clicks[0]!.visitor_hash.length).toBe(24);
    expect(clicks[0]!.country).toBe("MY");
    expect(clicks[0]!.referrer_host).toBe("l.instagram.com");
    expect(clicks[0]!.is_bot).toBe(false);
    expect(clicks[1]!.is_bot).toBe(true);

    // 7) Unknown short link -> 404
    const unknown = await freshFetch(`${env.hub.url}/l/s/ZZZZ99`);
    expect(unknown.status).toBe(404);

    // 8) Stats API returns clicks=1, unique=1, bot_clicks=1, top_countries=[MY]
    const stats = await env.api("/api/links/stats?project=prj_bio_1&days=30");
    expect(stats.status).toBe(200);
    expect(stats.body.total_clicks).toBe(1);
    expect(stats.body.total_unique).toBe(1);
    expect(stats.body.by_link[0].bot_clicks).toBe(1);
    expect(stats.body.by_link[0].top_countries).toEqual([{ country: "MY", count: 1 }]);

    // 9) Agent bio_links_list helper
    const agentView = env.hub.hub.bio.agentBioLinksList("prj_bio_1", "owner");
    expect(agentView.published).toBe(true);
    expect(agentView.links).toHaveLength(1);
    expect(agentView.links[0]!.short_url).toBe(`https://office.example.com/l/s/${shortId}`);
  });

  test("per-IP rate limit on /l/* returns 429 after 60 requests in a minute", async () => {
    env = await createTestEnv({}, { publicBaseUrl: "https://office.example.com" });
    const ip = "198.51.100.99";
    for (let i = 0; i < 60; i++) {
      expect(env.hub.hub.bio.checkRateLimit(ip, 1_000_000 + i * 100)).toBe(true);
    }
    expect(env.hub.hub.bio.checkRateLimit(ip, 1_000_000 + 60 * 100)).toBe(false);

    // Verify HTTP endpoint returns 429 when rate-limited
    const testIp = "203.0.113.88";
    for (let i = 0; i < 60; i++) {
      env.hub.hub.bio.checkRateLimit(testIp);
    }
    const limited = await freshFetch(`${env.hub.url}/l/nonexistent`, {
      headers: { "cf-connecting-ip": testIp },
    });
    expect(limited.status).toBe(429);
  });
});
