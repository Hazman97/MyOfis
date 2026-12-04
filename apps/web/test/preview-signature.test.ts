import { describe, expect, test } from "bun:test";
import {
  buildZernioPostBody,
  graphemeLength,
  placementCheck,
  withSignature,
} from "@agent-office/shared";
import { previewModel } from "../src/preview.ts";

describe("Task 056: More platforms, signature, and platform preview", () => {
  test("placementCheck enforces limits for LinkedIn, X/Twitter, Bluesky, and Pinterest", () => {
    // LinkedIn: > 3000 chars fails
    expect(placementCheck({ platform: "linkedin", body: "a".repeat(3001) }).length).toBeGreaterThan(0);
    expect(placementCheck({ platform: "linkedin", body: "Professional update", meta: { images: ["1", "2"] } })).toEqual([]);

    // X / Twitter: > 280 chars or > 4 images fails
    expect(placementCheck({ platform: "twitter", body: "a".repeat(281) }).length).toBeGreaterThan(0);
    expect(placementCheck({ platform: "twitter", body: "ok", meta: { placement: "twitter", images: ["1", "2", "3", "4", "5"] } }).length).toBeGreaterThan(0);

    // Bluesky: 300 graphemes (emoji ZWJ counts as 1 grapheme, not 5 UTF-16 units)
    const familyEmoji = "👨‍👩‍👧‍👦";
    expect(graphemeLength(familyEmoji)).toBe(1);
    expect(placementCheck({ platform: "bluesky", body: familyEmoji.repeat(300) })).toEqual([]);
    expect(placementCheck({ platform: "bluesky", body: familyEmoji.repeat(301) }).length).toBeGreaterThan(0);

    // Pinterest: needs media, boardId, and destination link
    const pinBad = placementCheck({ platform: "pinterest", title: "My Pin", body: "Desc", meta: { placement: "pinterest" } });
    expect(pinBad.some((p) => p.includes("gambar"))).toBe(true);
    expect(pinBad.some((p) => p.includes("boardId"))).toBe(true);
    expect(pinBad.some((p) => p.includes("pautan"))).toBe(true);

    const pinOk = placementCheck({
      platform: "pinterest",
      title: "Promo Kopi",
      body: "Kopi segar setiap pagi.",
      meta: {
        placement: "pinterest",
        cover_upload_id: "up_1",
        pinterest_board_id: "board_123",
        pinterest_link: "https://example.com/kopi",
      },
    });
    expect(pinOk).toEqual([]);
  });

  test("buildZernioPostBody emits verified fields for LinkedIn, X, Bluesky, and Pinterest", () => {
    const li = buildZernioPostBody(
      { platform: "linkedin", title: "T", body: "Hello LinkedIn", meta: { linkedin_org_urn: "urn:li:organization:12345" } },
      { accountId: "acc_li", mediaItems: [] },
    );
    expect((li.platforms as Record<string, unknown>[])[0]).toMatchObject({
      platform: "linkedin",
      accountId: "acc_li",
      platformSpecificData: { organizationUrn: "urn:li:organization:12345" },
    });

    const pin = buildZernioPostBody(
      {
        platform: "pinterest",
        title: "Kopi Pagi",
        body: "Resipi kopi",
        meta: { pinterest_board_id: "brd_9", pinterest_link: "https://example.com/kopi" },
      },
      { accountId: "acc_pin", mediaItems: [{ type: "image", url: "https://cdn.example/img.png" }] },
    );
    expect((pin.platforms as Record<string, unknown>[])[0]).toMatchObject({
      platform: "pinterest",
      accountId: "acc_pin",
      platformSpecificData: { boardId: "brd_9", title: "Kopi Pagi", link: "https://example.com/kopi" },
    });

    const x = buildZernioPostBody({ platform: "twitter", title: "", body: "Hello X" }, { accountId: "acc_x", mediaItems: [] });
    expect((x.platforms as Record<string, unknown>[])[0]).toMatchObject({ platform: "twitter", accountId: "acc_x" });

    const bsky = buildZernioPostBody({ platform: "bluesky", title: "", body: "Hello Bluesky" }, { accountId: "acc_bsky", mediaItems: [] });
    expect((bsky.platforms as Record<string, unknown>[])[0]).toMatchObject({ platform: "bluesky", accountId: "acc_bsky" });
  });

  test("withSignature dedupes, trims body while keeping signature, and counts emoji graphemes accurately", () => {
    const sig = { text: "Tempah: https://myofis.app/l/smashpoint", position: "end" as const };
    const r1 = withSignature("Jom main malam ni!", sig, "twitter");
    expect(r1.caption).toBe("Jom main malam ni!\n\nTempah: https://myofis.app/l/smashpoint");
    expect(r1.warnings).toEqual([]);

    // Dedupe when already present
    const rDup = withSignature(r1.caption, sig, "twitter");
    expect(rDup.caption).toBe(r1.caption);

    // Over 280 limit on X/Twitter: body trimmed with "…", signature intact!
    const longEmojiBody = "🔥".repeat(270);
    const rTrim = withSignature(longEmojiBody, sig, "twitter");
    expect(rTrim.caption.endsWith(sig.text)).toBe(true);
    expect(rTrim.caption).toContain("…\n\n");
    expect(graphemeLength(rTrim.caption)).toBeLessThanOrEqual(280);
    expect(rTrim.warnings.length).toBeGreaterThan(0);
  });

  test("previewModel computes platform-specific see-more cut points, aspect classes, and safe areas", () => {
    const longBody = "A".repeat(250);
    const tt = previewModel({ platform: "tiktok", body: longBody, meta: { placement: "tiktok", video_upload_id: "v1" } });
    expect(tt.cutAt).toBe(100);
    expect(tt.hasMore).toBe(true);
    expect(tt.aspectClass).toBe("aspect-9/16");
    expect(tt.showVerticalSafeArea).toBe(true);

    const li = previewModel({ platform: "linkedin", body: longBody });
    expect(li.cutAt).toBe(210);
    expect(li.hasMore).toBe(true);
    expect(li.aspectClass).toBe("aspect-video");
    expect(li.showVerticalSafeArea).toBe(false);

    const tw = previewModel({ platform: "twitter", body: "Short tweet" });
    expect(tw.cutAt).toBe(280);
    expect(tw.hasMore).toBe(false);

    const pin = previewModel({ platform: "pinterest", title: "Pin Title", body: longBody });
    expect(pin.cutAt).toBe(100);
    expect(pin.aspectClass).toBe("aspect-2/3");
  });
});
