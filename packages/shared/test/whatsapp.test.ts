import { describe, expect, test } from "bun:test";
import {
  WA_GAP_MS,
  WA_VIDEO_MAX_BYTES,
  WaSelfSettings,
  WaSendInput,
  isUserJid,
  maskMsisdn,
  normalizeMsisdn,
  planWaMessages,
  pruneSendLog,
  userJid,
  waGapMs,
  waRateCheck,
} from "../src/whatsapp.ts";

const MB = 1024 * 1024;

describe("WhatsApp to me (task 071)", () => {
  test("phone numbers: Malaysian formats become 60…, junk is refused", () => {
    expect(normalizeMsisdn("012-345 6789")).toBe("60123456789");
    expect(normalizeMsisdn("+60 12 345 6789")).toBe("60123456789");
    expect(normalizeMsisdn("60123456789")).toBe("60123456789");
    expect(normalizeMsisdn("0060123456789")).toBe("60123456789");
    expect(normalizeMsisdn("+65 9123 4567")).toBe("6591234567");
    expect(normalizeMsisdn("abc")).toBeNull();
    expect(normalizeMsisdn("12345")).toBeNull();
    expect(normalizeMsisdn("")).toBeNull();
    expect(maskMsisdn("60123456789")).toBe("+6012•••789");
  });

  test("only one-to-one user chats: never Status, groups, broadcast lists, channels or LIDs", () => {
    expect(isUserJid(userJid("60123456789"))).toBe(true);
    for (const jid of ["status@broadcast", "120363040000000000@g.us", "12345@broadcast", "123@newsletter", "123456789@lid", "60123456789@s.whatsapp.net.evil", "x@s.whatsapp.net"]) {
      expect(isUserJid(jid)).toBe(false);
    }
    const msg = { upload_id: "u1", name: "a.mp4", content_type: "video/mp4", kind: "video" as const, caption: "a" };
    expect(WaSendInput.safeParse({ to: ["status@broadcast"], messages: [msg] }).success).toBe(false);
    expect(WaSendInput.safeParse({ to: ["120363040000000000@g.us"], messages: [msg] }).success).toBe(false);
    expect(WaSendInput.safeParse({ to: [userJid("60123456789")], messages: [msg] }).success).toBe(true);
    // at most 3 numbers
    expect(WaSendInput.safeParse({ to: ["601111111111", "602222222222", "603333333333", "604444444444"].map(userJid), messages: [msg] }).success).toBe(false);
  });

  test("settings: at most 3 numbers, Status targets on by default when auto is turned on", () => {
    const s = WaSelfSettings.parse({});
    expect(s).toEqual({ numbers: [], auto: { enabled: false, targets: ["whatsapp_status", "story"] } });
    expect(WaSelfSettings.safeParse({ numbers: ["60111111111", "60122222222", "60133333333", "60144444444"] }).success).toBe(false);
    expect(WaSelfSettings.safeParse({ numbers: ["0123"] }).success).toBe(false);
  });

  test("plan: videos as video messages in order with 1/N captions; very big ones as documents; Status hint", () => {
    const parts = [1, 2, 3].map((i) => ({ upload_id: `s${i}`, name: `story_${i}.mp4`, content_type: "video/mp4", size: 10 * MB, target: "story" as const }));
    const p = planWaMessages(parts);
    expect(p.messages.map((m) => [m.upload_id, m.kind, m.caption])).toEqual([
      ["s1", "video", "story_1.mp4 1/3"],
      ["s2", "video", "story_2.mp4 2/3"],
      ["s3", "video", "story_3.mp4 3/3"],
    ]);
    expect(p.notes).toEqual([]);

    const big = planWaMessages([{ upload_id: "b", name: "long.mp4", content_type: "video/mp4", size: WA_VIDEO_MAX_BYTES + 1, target: "whatsapp" }], "Promo");
    expect(big.messages[0]).toMatchObject({ kind: "document", caption: "Promo" });
    expect(big.notes.join(" ")).toContain("dokumen");
    expect(big.notes.join(" ")).toContain("WhatsApp Status");

    const huge = planWaMessages([{ upload_id: "h", name: "h.mp4", content_type: "video/mp4", size: 3 * 1024 * MB }]);
    expect(huge.messages).toEqual([]);
    expect(huge.notes[0]).toContain("2 GB");
  });

  test("rate limits: 20 an hour, 100 a day, and when to try again", () => {
    const now = 1_000_000_000_000;
    expect(waRateCheck([], now, 3)).toEqual({ ok: true });
    const hour = Array.from({ length: 19 }, (_, i) => now - 60_000 * (i + 1));
    expect(waRateCheck(hour, now, 1)).toEqual({ ok: true });
    const over = waRateCheck(hour, now, 2);
    expect(over.ok).toBe(false);
    if (!over.ok) {
      expect(over.reason).toContain("sejam");
      // the oldest send leaves the window first
      expect(over.retry_at).toBe(now - 60_000 * 19 + 3_600_000);
    }
    const day = Array.from({ length: 100 }, (_, i) => now - 2 * 3_600_000 - i * 60_000);
    const dayOver = waRateCheck(day, now, 1);
    expect(dayOver.ok).toBe(false);
    if (!dayOver.ok) expect(dayOver.reason).toContain("sehari");
    expect(waRateCheck([], now, 21).ok).toBe(false);
    expect(pruneSendLog([now - 90_000_000, now - 1000], now)).toEqual([now - 1000]);
  });

  test("gap between messages stays in range", () => {
    expect(waGapMs(() => 0)).toBe(WA_GAP_MS.min);
    expect(waGapMs(() => 1)).toBe(WA_GAP_MS.max);
  });
});
