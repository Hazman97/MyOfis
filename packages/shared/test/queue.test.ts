import { describe, expect, test } from "bun:test";
import { EMPTY_QUEUE, QUEUE_PRESETS, QueueConfig, nextSlots } from "../src/queue.ts";

describe("Task 048 Step 1: QueueConfig & nextSlots", () => {
  test("empty queue and paused queue return []", () => {
    const from = new Date("2026-11-27T10:00:00+08:00");
    expect(nextSlots(EMPTY_QUEUE, [], from, 5)).toEqual([]);
    expect(nextSlots({ slots: [{ day: "daily", time: "20:00" }], paused: true }, [], from, 3)).toEqual([]);
    expect(nextSlots({ slots: [{ day: "daily", time: "20:00" }], paused: true }, [], from, 1, { ignorePaused: true })).toEqual([
      "2026-11-27T20:00:00+08:00",
    ]);
  });

  test("skips past times (< 2 min ahead) and picks next free KL slots", () => {
    // 2026-11-27 is Friday (day 5)
    const q = { slots: [{ day: "daily" as const, time: "12:00" }, { day: "daily" as const, time: "20:00" }], paused: false };
    // 11:59 KL -> 12:00 is only 1 min ahead -> skipped!
    expect(nextSlots(q, [], new Date("2026-11-27T11:59:00+08:00"), 3)).toEqual([
      "2026-11-27T20:00:00+08:00",
      "2026-11-28T12:00:00+08:00",
      "2026-11-28T20:00:00+08:00",
    ]);
    // 11:58 KL -> 12:00 is exactly 2 min ahead -> included!
    expect(nextSlots(q, [], new Date("2026-11-27T11:58:00+08:00"), 2)).toEqual([
      "2026-11-27T12:00:00+08:00",
      "2026-11-27T20:00:00+08:00",
    ]);
  });

  test("skips taken slots within ±10 min", () => {
    const q = { slots: [{ day: "daily" as const, time: "12:00" }, { day: "daily" as const, time: "20:00" }], paused: false };
    const from = new Date("2026-11-27T09:00:00+08:00");
    // 12:05 and 19:52 are within ±10 min of 12:00 and 20:00 respectively -> both skipped
    const taken = ["2026-11-27T12:05:00+08:00", "2026-11-27T19:52:00+08:00"];
    expect(nextSlots(q, taken, from, 2)).toEqual([
      "2026-11-28T12:00:00+08:00",
      "2026-11-28T20:00:00+08:00",
    ]);
  });

  test("handles week wrap and daily + weekday mix without duplicates", () => {
    // 2026-11-28 is Saturday (day 6), 2026-11-29 is Sunday (day 0), 2026-11-30 is Monday (day 1)
    const q = {
      slots: [
        { day: "daily" as const, time: "20:00" },
        { day: 1, time: "20:00" }, // duplicate with daily on Monday -> deduplicated
        { day: 1, time: "09:00" }, // Monday morning extra
        { day: 0, time: "15:00" }, // Sunday afternoon
      ],
      paused: false,
    };
    const from = new Date("2026-11-28T18:00:00+08:00");
    expect(nextSlots(q, [], from, 5)).toEqual([
      "2026-11-28T20:00:00+08:00", // Sat
      "2026-11-29T15:00:00+08:00", // Sun
      "2026-11-29T20:00:00+08:00", // Sun
      "2026-11-30T09:00:00+08:00", // Mon
      "2026-11-30T20:00:00+08:00", // Mon (deduped)
    ]);
  });

  test("looks ahead up to 60 days when earlier slots are all taken", () => {
    const q = { slots: [{ day: "daily" as const, time: "20:00" }], paused: false };
    const from = new Date("2026-11-27T10:00:00+08:00");
    // Mark first 59 days as taken
    const taken: string[] = [];
    for (let i = 0; i < 59; i++) {
      const d = new Date(Date.parse("2026-11-27T20:00:00+08:00") + i * 86_400_000);
      taken.push(d.toISOString());
    }
    const found = nextSlots(q, taken, from, 5);
    expect(found).toHaveLength(1); // day 59 (60th day within 60-day window)
    expect(Date.parse(found[0]!) - from.getTime()).toBeLessThanOrEqual(60 * 86_400_000);
  });

  test("QueueConfig enforces max 6 slots per day and presets validate", () => {
    for (const p of QUEUE_PRESETS) {
      expect(QueueConfig.safeParse({ slots: p.slots }).success).toBe(true);
    }
    const tooMany = Array.from({ length: 7 }, (_, i) => ({ day: 1, time: `${String(10 + i).padStart(2, "0")}:00` }));
    const bad = QueueConfig.safeParse({ slots: tooMany });
    expect(bad.success).toBe(false);
  });
});
