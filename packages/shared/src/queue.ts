import { z } from "zod";
import { TIMEZONE } from "./entities.ts";

/**
 * Posting queue (Task 048): fixed weekly/daily posting slots per social account.
 * Asia/Kuala_Lumpur is UTC+08:00 year-round (no DST).
 */
export const QUEUE_MAX_PER_DAY = 6;
export const QUEUE_MAX_PER_WEEK = 42;
export const QUEUE_LOOKAHEAD_DAYS = 60;
export const QUEUE_MIN_AHEAD_MS = 2 * 60_000;
export const QUEUE_COLLISION_MS = 10 * 60_000;

const KL_OFFSET_MS = 8 * 3600_000;

export const QueueSlot = z.object({
  /** 0 = Sunday .. 6 = Saturday, or "daily" for every day. */
  day: z.union([z.literal("daily"), z.number().int().min(0).max(6)]),
  /** 24-hour local time "HH:MM". */
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "format HH:MM (00:00–23:59)"),
});
export type QueueSlot = z.infer<typeof QueueSlot>;

export function countWeeklySlots(slots: QueueSlot[]): { perDay: number[]; total: number } {
  const byDay = Array.from({ length: 7 }, () => new Set<string>());
  for (const s of slots) {
    if (s.day === "daily") {
      for (let d = 0; d < 7; d++) byDay[d]!.add(s.time);
    } else {
      byDay[s.day]!.add(s.time);
    }
  }
  const perDay = byDay.map((set) => set.size);
  return { perDay, total: perDay.reduce((a, b) => a + b, 0) };
}

export const QueueConfig = z
  .object({
    slots: z.array(QueueSlot).max(QUEUE_MAX_PER_WEEK).default([]),
    timezone: z.string().trim().min(1).max(64).default(TIMEZONE),
    paused: z.boolean().default(false),
  })
  .superRefine((val, ctx) => {
    const { perDay, total } = countWeeklySlots(val.slots);
    for (let d = 0; d < 7; d++) {
      if (perDay[d]! > QUEUE_MAX_PER_DAY) {
        ctx.addIssue({
          code: "custom",
          path: ["slots"],
          message: `maksimum ${QUEUE_MAX_PER_DAY} slot sehari (hari ${d} mempunyai ${perDay[d]})`,
        });
      }
    }
    if (total > QUEUE_MAX_PER_WEEK) {
      ctx.addIssue({
        code: "custom",
        path: ["slots"],
        message: `maksimum ${QUEUE_MAX_PER_WEEK} slot seminggu (sekarang ${total})`,
      });
    }
  });
export type QueueConfig = z.infer<typeof QueueConfig>;

export const EMPTY_QUEUE: QueueConfig = { slots: [], timezone: TIMEZONE, paused: false };

export const QUEUE_PRESETS: { id: string; label: string; slots: QueueSlot[] }[] = [
  {
    id: "daily_12_20",
    label: "12pm & 8pm setiap hari",
    slots: [
      { day: "daily", time: "12:00" },
      { day: "daily", time: "20:00" },
    ],
  },
  {
    id: "weekdays_20",
    label: "8pm Isn–Jum",
    slots: [
      { day: 1, time: "20:00" },
      { day: 2, time: "20:00" },
      { day: 3, time: "20:00" },
      { day: 4, time: "20:00" },
      { day: 5, time: "20:00" },
    ],
  },
];

const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * Compute the next `n` free posting slot times (ISO 8601 in Asia/Kuala_Lumpur `+08:00`).
 * - Skips past times (must be >= 2 minutes ahead of `from`).
 * - Skips slots within ±10 minutes of any timestamp in `taken`.
 * - Looks ahead up to 60 days.
 * - Returns `[]` when `queue.slots` is empty, `n <= 0`, or `queue.paused` (unless `ignorePaused`).
 */
export function nextSlots(
  queue: Pick<QueueConfig, "slots" | "paused"> & { timezone?: string },
  taken: string[],
  from: Date,
  n: number,
  opts: { ignorePaused?: boolean } = {},
): string[] {
  if (n <= 0 || !queue.slots.length) return [];
  if (queue.paused && !opts.ignorePaused) return [];

  const fromMs = from.getTime();
  const minMs = fromMs + QUEUE_MIN_AHEAD_MS;
  const maxMs = fromMs + QUEUE_LOOKAHEAD_DAYS * 86_400_000;

  const takenMs: number[] = [];
  for (const t of taken) {
    const ms = Date.parse(t);
    if (!Number.isNaN(ms)) takenMs.push(ms);
  }

  // Group unique HH:MM times per weekday (0..6), sorted ascending
  const timesByDay: string[][] = Array.from({ length: 7 }, () => []);
  const sets = Array.from({ length: 7 }, () => new Set<string>());
  for (const s of queue.slots) {
    if (s.day === "daily") {
      for (let d = 0; d < 7; d++) sets[d]!.add(s.time);
    } else if (s.day >= 0 && s.day <= 6) {
      sets[s.day]!.add(s.time);
    }
  }
  for (let d = 0; d < 7; d++) {
    timesByDay[d] = [...sets[d]!].sort();
  }

  // Start from KL calendar day of `from`
  const klStart = new Date(fromMs + KL_OFFSET_MS);
  const baseUtcMidnight = Date.UTC(klStart.getUTCFullYear(), klStart.getUTCMonth(), klStart.getUTCDate());

  const out: string[] = [];
  for (let dayOffset = 0; dayOffset <= QUEUE_LOOKAHEAD_DAYS && out.length < n; dayOffset++) {
    const klDay = new Date(baseUtcMidnight + dayOffset * 86_400_000);
    const year = klDay.getUTCFullYear();
    const month = klDay.getUTCMonth(); // 0-based
    const date = klDay.getUTCDate();
    const dow = klDay.getUTCDay();

    const dayTimes = timesByDay[dow]!;
    for (const hhmm of dayTimes) {
      const [hhStr, mmStr] = hhmm.split(":");
      const hh = Number(hhStr);
      const mm = Number(mmStr);
      const candidateMs = Date.UTC(year, month, date, hh, mm, 0, 0) - KL_OFFSET_MS;
      if (candidateMs < minMs) continue;
      if (candidateMs > maxMs) return out;
      if (takenMs.some((t) => Math.abs(candidateMs - t) <= QUEUE_COLLISION_MS)) continue;

      const iso = `${year}-${pad2(month + 1)}-${pad2(date)}T${pad2(hh)}:${pad2(mm)}:00+08:00`;
      out.push(iso);
      // Treat newly chosen slot as taken so we never emit duplicates
      takenMs.push(candidateMs);
      if (out.length >= n) return out;
    }
  }

  return out;
}
