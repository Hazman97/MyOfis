import { z } from "zod";
import { HdTarget } from "./video.ts";

/**
 * Task 071 (first part of 057): MyOfis sends finished videos to the owner's own WhatsApp from a bot
 * number (a spare SIM linked as a WhatsApp device through Baileys). The owner forwards them to Status
 * by hand: nothing here ever posts a Status, writes to a group, or messages anyone else.
 */

/** Direct jobs (no LLM, 0 tokens) that run on the runner that holds the WhatsApp session. */
export const WA_LINK_JOB = "wa_link";
export const WA_SEND_JOB = "wa_send";

/** At most this many of the owner's numbers may receive videos. */
export const WA_MAX_SELF_NUMBERS = 3;
/** Sending limits (lower the ban risk of an unofficial client). */
export const WA_LIMITS = { per_hour: 20, per_day: 100 } as const;
/** Random pause between two messages, ms. */
export const WA_GAP_MS = { min: 2_000, max: 5_000 } as const;
/** WhatsApp's own limit for a file in a chat (help centre: "up to 2 GB"). */
export const WA_MAX_BYTES = 2 * 1024 ** 3;
/** Files over this go as a document (a video message this big is slow to open on a phone). */
export const WA_VIDEO_MAX_BYTES = 100 * 1024 ** 2;
/** Outputs that are already cut for Status (≤ 60 s per part). */
export const WA_STATUS_TARGETS: readonly HdTarget[] = ["whatsapp_status", "story"];

/**
 * "012-345 6789", "+60 12 345 6789", "60123456789" → "60123456789" (digits, country code first).
 * A leading 0 means Malaysia (60). Returns null when it cannot be a phone number.
 */
export function normalizeMsisdn(raw: string, defaultCountry = "60"): string | null {
  const trimmed = raw.trim();
  let digits = trimmed.replace(/[^\d]/g, "");
  if (!digits) return null;
  if (trimmed.startsWith("+")) {
    // already international
  } else if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = defaultCountry + digits.slice(1);
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

/** "60123456789" → "60123456789@s.whatsapp.net". */
export const userJid = (msisdn: string): string => `${msisdn}@s.whatsapp.net`;

/** A one-to-one user chat. Groups (@g.us), Status (status@broadcast), broadcast lists, channels and LIDs are not. */
export const isUserJid = (jid: string): boolean => /^\d{6,15}@s\.whatsapp\.net$/.test(jid);

/** "60123456789" → "+6012•••789" (for the UI and logs). */
export function maskMsisdn(msisdn: string): string {
  const d = msisdn.replace(/\D/g, "");
  return d.length < 8 ? "•••" : `+${d.slice(0, 4)}•••${d.slice(-3)}`;
}

/** The owner's settings (`settings` key `wa.self`). */
export const WaSelfSettings = z.object({
  numbers: z.array(z.string().regex(/^[1-9]\d{7,14}$/)).max(WA_MAX_SELF_NUMBERS).default([]),
  auto: z
    .object({
      enabled: z.boolean().default(false),
      targets: z.array(HdTarget).max(12).default([...WA_STATUS_TARGETS]),
    })
    .default({ enabled: false, targets: [...WA_STATUS_TARGETS] }),
});
export type WaSelfSettings = z.infer<typeof WaSelfSettings>;

/** What the runner last said about the WhatsApp link (`settings` key `wa.status`). */
export const WaLinkState = z.enum(["unlinked", "pairing", "connecting", "linked", "logged_out"]);
export type WaLinkState = z.infer<typeof WaLinkState>;

export interface WaFile {
  upload_id: string;
  name: string;
  content_type: string;
  size: number;
  /** The Video HD target that made it, when known. */
  target?: HdTarget | null;
}

export interface WaMessagePlan {
  upload_id: string;
  name: string;
  content_type: string;
  kind: "video" | "document";
  caption: string;
}

export interface WaPlan {
  messages: WaMessagePlan[];
  /** Plain-language notes for the owner (BM). */
  notes: string[];
}

/**
 * Turn finished files into WhatsApp messages, in order. Videos go as video messages (so the owner can
 * forward them to Status); very big ones as documents. Several files (Story parts) get "1/3"… captions.
 */
export function planWaMessages(files: readonly WaFile[], label?: string): WaPlan {
  const notes: string[] = [];
  const usable = files.filter((f) => {
    if (f.size > WA_MAX_BYTES) {
      notes.push(`${f.name} terlalu besar untuk WhatsApp (lebih 2 GB), tak dihantar.`);
      return false;
    }
    return true;
  });
  const n = usable.length;
  const messages = usable.map((f, i): WaMessagePlan => {
    const isVideo = f.content_type.startsWith("video/");
    const asVideo = isVideo && f.size <= WA_VIDEO_MAX_BYTES;
    if (isVideo && !asVideo) notes.push(`${f.name} lebih 100 MB, dihantar sebagai dokumen (tak boleh terus ke Status).`);
    const head = label ? `${label}` : f.name;
    return {
      upload_id: f.upload_id,
      name: f.name,
      content_type: f.content_type,
      kind: asVideo ? "video" : "document",
      caption: (n > 1 ? `${head} ${i + 1}/${n}` : head).slice(0, 200),
    };
  });
  const forStatus = usable.every((f) => f.target && WA_STATUS_TARGETS.includes(f.target));
  if (n && !forStatus && usable.some((f) => f.content_type.startsWith("video/"))) {
    notes.push("Untuk Status, guna sasaran WhatsApp Status atau Story dalam Video HD (dipotong ≤ 60 s).");
  }
  return { messages, notes };
}

/**
 * Whether `count` more messages may go out now, given the send times of the last day (ms).
 * Returns when to try again otherwise.
 */
export function waRateCheck(sentAt: readonly number[], now: number, count: number, limits = WA_LIMITS): { ok: true } | { ok: false; reason: string; retry_at: number } {
  const hour = sentAt.filter((t) => t > now - 3_600_000).sort((a, b) => a - b);
  const day = sentAt.filter((t) => t > now - 86_400_000).sort((a, b) => a - b);
  if (count > limits.per_hour) return { ok: false, reason: `lebih ${limits.per_hour} fail sekali hantar`, retry_at: now };
  if (hour.length + count > limits.per_hour) {
    const free = hour[hour.length + count - limits.per_hour - 1]!;
    return { ok: false, reason: `had ${limits.per_hour} fail sejam`, retry_at: free + 3_600_000 };
  }
  if (day.length + count > limits.per_day) {
    const free = day[day.length + count - limits.per_day - 1]!;
    return { ok: false, reason: `had ${limits.per_day} fail sehari`, retry_at: free + 86_400_000 };
  }
  return { ok: true };
}

/** Keep only the send times that still count (last 24 h). */
export const pruneSendLog = (sentAt: readonly number[], now: number): number[] => sentAt.filter((t) => t > now - 86_400_000);

/** A random pause in WA_GAP_MS. `rand` is injectable for tests. */
export const waGapMs = (rand: () => number = Math.random): number => Math.round(WA_GAP_MS.min + rand() * (WA_GAP_MS.max - WA_GAP_MS.min));

/** Input of a `wa_send` job (built by the hub only from the owner's allow-list). */
export const WaSendInput = z.object({
  to: z.array(z.string().refine(isUserJid, "only one-to-one user chats")).min(1).max(WA_MAX_SELF_NUMBERS),
  messages: z
    .array(
      z.object({
        upload_id: z.string().min(1),
        name: z.string().max(300),
        content_type: z.string().max(100),
        kind: z.enum(["video", "document"]),
        caption: z.string().max(200),
      }),
    )
    .min(1)
    .max(WA_LIMITS.per_hour),
});
export type WaSendInput = z.infer<typeof WaSendInput>;
