import { describe, expect, test } from "bun:test";
import {
  DEFAULT_BRAND_KIT,
  aggregateLinkStats,
  encodeQrMatrix,
  escapeBioHtml,
  extractReferrerHost,
  isBotUserAgent,
  isSafeBioUrl,
  renderBioPageHtml,
  rewriteCaptionUrls,
} from "../src/index.ts";

describe("Task 049 Step 1: bio escaping, URL allowlist, caption rewrite, stats aggregation & QR encoder", () => {
  test("isSafeBioUrl allows https:, tel:, mailto: and refuses javascript:, data:, http:, file:", () => {
    expect(isSafeBioUrl("https://wa.me/60123456789")).toBe(true);
    expect(isSafeBioUrl("https://shop.tiktok.com/product/123")).toBe(true);
    expect(isSafeBioUrl("tel:+60123456789")).toBe(true);
    expect(isSafeBioUrl("mailto:hi@kedaikopi.my")).toBe(true);
    expect(isSafeBioUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeBioUrl("JAVASCRIPT:alert(1)")).toBe(false);
    expect(isSafeBioUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isSafeBioUrl("http://insecure.example.com")).toBe(false);
    expect(isSafeBioUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeBioUrl("")).toBe(false);
  });

  test("renderBioPageHtml escapes <script> labels, stays <= 30 KB, and has zero inline scripts", () => {
    const html = renderBioPageHtml({
      slug: "kedai-kopi",
      title: `Kedai <script>alert(1)</script> Kopi`,
      intro: `Kopi "terbaik" & segar`,
      avatarImgUrl: "/l/kedai-kopi/img/0",
      theme: DEFAULT_BRAND_KIT,
      links: [
        {
          label: `<script>evil()</script> Order WhatsApp`,
          href: "/l/s/Ab12Cd",
          icon: "star",
          kind: "whatsapp",
          price_text: "RM 12",
          imgUrl: "/l/kedai-kopi/img/1",
        },
      ],
      latestPosts: [{ title: "Promo <img src=x onerror=alert(1)>", platform: "tiktok", url: "https://tiktok.com/@k/1" }],
    });
    expect(Buffer.byteLength(html, "utf8")).toBeLessThanOrEqual(30 * 1024);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;evil()&lt;/script&gt;");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<img src=x");
    expect(escapeBioHtml(`"a'&<>`)).toBe("&quot;a&#39;&amp;&lt;&gt;");
  });

  test("rewriteCaptionUrls shortens https URLs, preserves punctuation, and skips already-short /l/s/ URLs", () => {
    let n = 0;
    const res = rewriteCaptionUrls(
      "Tempah sekarang di https://kedaikopi.my/menu! Atau WhatsApp https://wa.me/60123456789. Sudah pendek: https://myofis.test/l/s/Ab12Cd",
      (url) => `https://myofis.test/l/s/s0000${++n}`,
    );
    expect(res.links).toEqual([
      { original: "https://kedaikopi.my/menu", short: "https://myofis.test/l/s/s00001" },
      { original: "https://wa.me/60123456789", short: "https://myofis.test/l/s/s00002" },
    ]);
    expect(res.text).toBe(
      "Tempah sekarang di https://myofis.test/l/s/s00001! Atau WhatsApp https://myofis.test/l/s/s00002. Sudah pendek: https://myofis.test/l/s/Ab12Cd",
    );
  });

  test("aggregateLinkStats separates bots, counts unique visitors, top countries, and per-draft totals", () => {
    const out = aggregateLinkStats(
      [
        { id: "Ab12Cd", label: "Menu", target_url: "https://kedaikopi.my", draft_id: "drf_1", project_id: "prj_1" },
        { id: "Ef34Gh", label: "WA", target_url: "https://wa.me/6012", draft_id: null, project_id: "prj_1" },
      ],
      [
        { short_id: "Ab12Cd", at_minute: "2026-11-27T10:00", country: "MY", referrer_host: "l.instagram.com", visitor_hash: "v1", is_bot: 0 },
        { short_id: "Ab12Cd", at_minute: "2026-11-27T10:01", country: "MY", referrer_host: "l.instagram.com", visitor_hash: "v1", is_bot: 0 },
        { short_id: "Ab12Cd", at_minute: "2026-11-27T10:02", country: "SG", referrer_host: "", visitor_hash: "v2", is_bot: 0 },
        { short_id: "Ab12Cd", at_minute: "2026-11-27T10:03", country: "US", referrer_host: "", visitor_hash: "bot1", is_bot: 1 },
      ],
    );
    expect(out.total_clicks).toBe(3);
    expect(out.total_unique).toBe(2);
    expect(out.by_link[0]).toEqual({
      id: "Ab12Cd",
      label: "Menu",
      target_url: "https://kedaikopi.my",
      draft_id: "drf_1",
      clicks: 3,
      unique: 2,
      bot_clicks: 1,
      top_countries: [
        { country: "MY", count: 2 },
        { country: "SG", count: 1 },
      ],
    });
    expect(out.by_draft["drf_1"]).toEqual({ draft_id: "drf_1", clicks: 3, unique: 2 });
    expect(isBotUserAgent("facebookexternalhit/1.1")).toBe(true);
    expect(isBotUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)")).toBe(false);
    expect(extractReferrerHost("https://l.instagram.com/?u=secret")).toBe("l.instagram.com");
  });

  test("encodeQrMatrix produces a valid square QR matrix with finder patterns", () => {
    const m = encodeQrMatrix("https://myofis.bijokdev.com/l/kedai-kopi");
    expect(m.length).toBeGreaterThanOrEqual(21);
    expect(m.every((row) => row.length === m.length)).toBe(true);
    // Top-left 7x7 finder outer border is dark
    for (let i = 0; i < 7; i++) {
      expect(m[0]![i]).toBe(true);
      expect(m[6]![i]).toBe(true);
      expect(m[i]![0]).toBe(true);
      expect(m[i]![6]).toBe(true);
    }
    // Center 3x3 of top-left finder is dark
    expect(m[3]![3]).toBe(true);
  });
});
