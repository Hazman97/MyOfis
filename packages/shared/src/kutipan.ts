import { z } from "zod";
import { normalizeMsisdn, maskMsisdn, WA_LIMITS } from "./whatsapp.ts";

/**
 * Task 057: Kutipan (WhatsApp monthly shared-payment collection bot).
 * Pure domain schemas, receipt matching, status list formatting, LID/phone identity matching,
 * multi-collection routing, quiet-hours reminder planning, and admin DM command schemas.
 */

export const KUTIPAN_EDIT_WINDOW_MS = 15 * 60_000;
export const KUTIPAN_RECEIPT_RETENTION_DAYS = 90;

export const KUTIPAN_PRESETS = [
  { id: "netflix", name: "Netflix Family", emoji: "🎬" },
  { id: "youtube", name: "YouTube Premium", emoji: "▶️" },
  { id: "spotify", name: "Spotify Family", emoji: "🎵" },
  { id: "apple_music", name: "Apple Music Family", emoji: "🎧" },
  { id: "disney", name: "Disney+ Hotstar", emoji: "✨" },
  { id: "custom", name: "Kutipan Bulanan", emoji: "💳" },
] as const;

export const DEFAULT_STATUS_TEMPLATE = [
  "*{{name}}* — {{amount}} seorang",
  "Tarikh akhir: setiap {{due_day}}hb",
  "",
  "{{list}}",
  "",
  "Bayar ke: {{payee_line}}",
  "Hantar screenshot resit dalam group ni ya 🙏",
].join("\n");

/** Payment account entry inside `CollectionOptions.pay_accounts` (Task 083, max 3). */
export const PayAccount = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(40),
  bank: z.string().trim().max(40).default(""),
  account_no: z.string().trim().max(40).default(""),
  holder: z.string().trim().max(80).default(""),
  qr_upload_id: z.string().trim().max(64).optional(),
});
export type PayAccount = z.infer<typeof PayAccount>;

/** Per-collection bot switches (Task 057 Update 2026-12-05 + Task 083 pay_accounts/send_qr). Checked right before every send. */
export const CollectionOptions = z.object({
  dm_reminders: z.boolean().default(true),
  days_before: z.array(z.number().int().min(0).max(14)).max(7).default([3, 1, 0]),
  after_due_every_days: z.number().int().min(1).max(14).default(2),
  quiet_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/).default("22:00-08:00"),
  merge_reminders: z.boolean().default(true),
  thank_you_dm: z.boolean().default(false),
  admin_review_dm: z.boolean().default(true),
  telegram_copy: z.boolean().default(true),
  monthly_summary_dm: z.boolean().default(true),
  member_dm_paid: z.boolean().default(true),
  admin_dm_commands: z.boolean().default(true),
  group_react: z.boolean().default(true),
  group_status_list: z.boolean().default(true),
  group_pin_list: z.boolean().default(true),
  group_due_nudge: z.boolean().default(false),
  auto_approve: z.boolean().default(true),
  pay_accounts: z.array(PayAccount).max(3).default([]),
  send_qr: z.boolean().default(true),
  /** Task 084: ISO timestamp when bot intro message was sent to the group. */
  intro_sent_at: z.string().max(40).nullable().optional(),
  /** Task 084: Test mode routes DMs to owner's WhatsApp and prefixes [UJIAN]. Defaults false for existing collections, true on create. */
  test_mode: z.boolean().default(false),
});
export type CollectionOptions = z.infer<typeof CollectionOptions>;

export const CollectionInput = z.object({
  name: z.string().trim().min(1).max(100),
  group_jid: z.string().trim().max(120).default(""),
  amount_sen: z.number().int().min(1).max(100_000_000),
  currency: z.string().trim().min(3).max(6).default("MYR"),
  due_day: z.number().int().min(1).max(28).default(5),
  cycle: z.literal("monthly").default("monthly"),
  payee_names: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
  payee_line: z.string().trim().max(300).default(""),
  admins: z.array(z.string().trim().min(1).max(30)).max(10).default([]),
  template: z.string().max(2000).default(DEFAULT_STATUS_TEMPLATE),
  batch_minutes: z.number().int().min(0).max(60).default(10),
  options: CollectionOptions.partial().default({}),
  enabled: z.boolean().default(true),
  paused: z.boolean().default(false),
});
export type CollectionInput = z.infer<typeof CollectionInput>;

export const CollectionMemberInput = z.object({
  name: z.string().trim().min(1).max(80),
  phone: z.string().trim().max(30).default(""),
  lid: z.string().trim().max(80).nullable().optional(),
  active: z.boolean().default(true),
  paid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});
export type CollectionMemberInput = z.infer<typeof CollectionMemberInput>;

export const ReceiptExtraction = z.object({
  amount: z.number().nonnegative().nullable(),
  currency: z.string().trim().max(10).default("MYR"),
  date_time: z.string().trim().max(64).nullable(),
  recipient_name: z.string().trim().max(160).nullable(),
  recipient_account_last4: z.string().trim().max(12).nullable(),
  sender_name: z.string().trim().max(160).nullable(),
  bank_or_app: z.string().trim().max(80).nullable(),
  ref_no: z.string().trim().max(120).nullable(),
  status_text: z.string().trim().max(80).nullable(),
  looks_edited: z.boolean().default(false),
  looks_edited_reason: z.string().trim().max(240).nullable().optional(),
});
export type ReceiptExtraction = z.infer<typeof ReceiptExtraction>;

export const AdminCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add_member"), collection: z.string().optional(), name: z.string().min(1).max(80), phone: z.string().min(6).max(30) }),
  z.object({ action: z.literal("remove_member"), collection: z.string().optional(), name: z.string().min(1).max(80) }),
  z.object({ action: z.literal("who_unpaid"), collection: z.string().optional(), all: z.boolean().optional() }),
  z.object({ action: z.literal("change_amount"), collection: z.string().optional(), amount_sen: z.number().int().min(1) }),
  z.object({ action: z.literal("mark_paid"), collection: z.string().optional(), name: z.string().min(1).max(80), note: z.string().max(160).optional(), months: z.number().int().min(1).max(24).optional() }),
  z.object({ action: z.literal("send_list"), collection: z.string().optional() }),
  z.object({ action: z.literal("pause_reminder"), collection: z.string().optional(), name: z.string().min(1).max(80) }),
  z.object({ action: z.literal("pause_collection"), collection: z.string().optional() }),
  z.object({ action: z.literal("resume_collection"), collection: z.string().optional() }),
  z.object({ action: z.literal("unclear"), question: z.string().min(1).max(300) }),
]);
export type AdminCommand = z.infer<typeof AdminCommand>;

export interface KutipanCollectionView {
  id: string;
  name: string;
  group_jid: string;
  amount_sen: number;
  currency: string;
  due_day: number;
  payee_names: string[];
  payee_line: string;
  admins: string[];
  template: string;
  batch_minutes: number;
  options: CollectionOptions;
  enabled: boolean;
  paused: boolean;
}

export interface KutipanMemberView {
  id: string;
  collection_id: string;
  name: string;
  phone: string;
  lid: string | null;
  active: boolean;
  paid_until: string | null;
  dm_opt_out?: boolean;
  dm_seen_at?: string | null;
}

export interface KutipanPeriodView {
  id: string;
  collection_id: string;
  period: string; // YYYY-MM
  due_date: string; // YYYY-MM-DD
}

export interface KutipanPaymentView {
  id: string;
  period_id: string;
  member_id: string;
  paid_by_member_id?: string | null;
  status: "paid" | "pending_review" | "rejected" | "waived";
  amount_sen: number;
  paid_at: string | null;
  ref_no: string | null;
  receipt_upload_id: string | null;
  receipt_hash: string | null;
  confidence: number | null;
  decided_by: "ai" | "admin";
  note: string | null;
}

const BM_MONTHS = ["Jan", "Feb", "Mac", "Apr", "Mei", "Jun", "Jul", "Ogos", "Sep", "Okt", "Nov", "Dis"] as const;

export function formatMoney(amountSen: number, currency = "MYR"): string {
  const prefix = currency.toUpperCase() === "MYR" ? "RM" : `${currency.toUpperCase()} `;
  return `${prefix}${(amountSen / 100).toFixed(2)}`;
}

export function formatBmShortDate(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  const yy = m[1]!.slice(2);
  const mon = BM_MONTHS[Number(m[2]) - 1] ?? m[2]!;
  const day = Number(m[3]);
  return `${day} ${mon} ${yy}`;
}

/** Return KL-time YYYY-MM and YYYY-MM-DD due date for `now`. */
export function currentPeriodInfo(dueDay: number, now = new Date()): { period: string; due_date: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")!.value;
  const m = parts.find((p) => p.type === "month")!.value;
  const clampedDay = String(Math.max(1, Math.min(28, dueDay))).padStart(2, "0");
  return { period: `${y}-${m}`, due_date: `${y}-${m}-${clampedDay}` };
}

/** Advance a YYYY-MM-DD due date by `months` keeping `dueDay` (1..28). */
export function addMonthsToDueDate(baseDueDate: string, months: number, dueDay: number): string {
  const m = baseDueDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return baseDueDate;
  const totalMonths = Number(m[1]) * 12 + (Number(m[2]) - 1) + months;
  const y = Math.floor(totalMonths / 12);
  const mon = (totalMonths % 12) + 1;
  const d = Math.max(1, Math.min(28, dueDay));
  return `${String(y).padStart(4, "0")}-${String(mon).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function isMemberPaidForPeriod(
  member: Pick<KutipanMemberView, "id" | "paid_until">,
  period: Pick<KutipanPeriodView, "due_date">,
  payments: readonly Pick<KutipanPaymentView, "member_id" | "status">[],
): boolean {
  if (member.paid_until && member.paid_until >= period.due_date) return true;
  return payments.some((p) => p.member_id === member.id && (p.status === "paid" || p.status === "waived"));
}

/** Format `{{payee_line}}` from `options.pay_accounts` when present, else fall back to legacy `payee_line` (Task 083). */
export function formatPayeeLine(
  collection: Pick<KutipanCollectionView, "payee_line"> & { options?: Partial<Pick<CollectionOptions, "pay_accounts" | "send_qr">> },
): string {
  const accounts = collection.options?.pay_accounts ?? [];
  if (accounts.length > 0) {
    const lines = accounts.map((acc) => {
      const bankAndNo = [acc.bank.trim(), acc.account_no.trim()].filter(Boolean).join(" ");
      const holder = acc.holder.trim();
      if (bankAndNo && holder) return `🏦 ${bankAndNo} (${holder})`;
      if (bankAndNo) return `🏦 ${bankAndNo}`;
      if (holder) return `🏦 ${acc.label.trim()} (${holder})`;
      return `🏦 ${acc.label.trim()}`;
    });
    if (collection.options?.send_qr !== false && accounts.some((a) => Boolean(a.qr_upload_id))) {
      lines.push("📷 QR: lihat gambar di bawah");
    }
    return lines.join("\n");
  }
  return collection.payee_line?.trim() || "(sila tetapkan akaun bayaran)";
}

/** Merge owner-typed `payee_names` with every `pay_accounts[].holder` and last 4 digits of `account_no` (Task 083). */
export function effectivePayeeNames(
  payeeNames: readonly string[],
  payAccounts?: readonly PayAccount[],
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (val: string) => {
    const clean = val.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  for (const n of payeeNames) add(n);
  for (const acc of payAccounts ?? []) {
    if (acc.holder) add(acc.holder);
    const digits = (acc.account_no ?? "").replace(/\D/g, "");
    if (digits.length >= 4) add(digits.slice(-4));
  }
  return out;
}

/** Pure status list formatter for the WhatsApp group (uses editable `collection.template`). */
export function statusText(
  collection: Pick<KutipanCollectionView, "name" | "amount_sen" | "currency" | "due_day" | "payee_line" | "template"> & {
    options?: Partial<Pick<CollectionOptions, "pay_accounts" | "send_qr">>;
  },
  period: Pick<KutipanPeriodView, "period" | "due_date">,
  members: readonly KutipanMemberView[],
  payments: readonly KutipanPaymentView[],
): string {
  const active = members.filter((m) => m.active);
  let paidCount = 0;
  let collectedSen = 0;

  const listLines = active.map((m, idx) => {
    const paid = isMemberPaidForPeriod(m, period, payments);
    const pendingReview = !paid && payments.some((p) => p.member_id === m.id && p.status === "pending_review");
    if (paid) {
      paidCount++;
      const pay = payments.find((p) => p.member_id === m.id && p.status === "paid");
      collectedSen += pay?.amount_sen ?? collection.amount_sen;
    }
    const validTill = m.paid_until && paid ? ` (Valid till ${formatBmShortDate(m.paid_until)})` : "";
    const icon = paid ? "✅" : pendingReview ? "❓" : "⏳";
    return `${idx + 1}. ${m.name}${validTill} ${icon}`;
  });

  const totalSen = active.length * collection.amount_sen;
  const tpl = (collection.template || DEFAULT_STATUS_TEMPLATE).trim() || DEFAULT_STATUS_TEMPLATE;
  return tpl
    .replace(/\{\{name\}\}/g, collection.name)
    .replace(/\{\{amount\}\}/g, formatMoney(collection.amount_sen, collection.currency))
    .replace(/\{\{due_day\}\}/g, String(collection.due_day))
    .replace(/\{\{list\}\}/g, listLines.length ? listLines.join("\n") : "(tiada ahli lagi)")
    .replace(/\{\{payee_line\}\}/g, formatPayeeLine(collection))
    .replace(/\{\{collected\}\}/g, formatMoney(collectedSen, collection.currency))
    .replace(/\{\{total\}\}/g, formatMoney(totalSen, collection.currency))
    .replace(/\{\{paid_count\}\}/g, String(paidCount))
    .replace(/\{\{member_count\}\}/g, String(active.length))
    .replace(/\{\{period\}\}/g, period.period)
    .replace(/\{\{due_date\}\}/g, formatBmShortDate(period.due_date));
}

/** Normalize a JID or LID string for comparison. */
export function normalizeLid(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed.endsWith("@lid")) return null;
  return trimmed.replace(/:\d+@lid$/, "@lid");
}

export function extractPhoneFromJid(jid: string | null | undefined): string | null {
  if (!jid) return null;
  const clean = jid.trim().replace(/:\d+@/, "@");
  if (!clean.endsWith("@s.whatsapp.net")) return null;
  return normalizeMsisdn(clean.slice(0, -"@s.whatsapp.net".length));
}

/**
 * Identity = sender's WhatsApp account (phone OR lid), NEVER display name (`pushName`).
 * Task 057 Update 2026-12-05.
 */
export function matchMemberBySender(
  sender: { phone?: string | null; lid?: string | null },
  members: readonly KutipanMemberView[],
): KutipanMemberView | null {
  const phone = sender.phone ? normalizeMsisdn(sender.phone) : null;
  const lid = normalizeLid(sender.lid);
  for (const m of members) {
    if (!m.active) continue;
    if (lid && m.lid && normalizeLid(m.lid) === lid) return m;
    if (phone && m.phone && normalizeMsisdn(m.phone) === phone) return m;
  }
  return null;
}

/** Check whether sender phone matches an admin of `collection`. */
export function isCollectionAdmin(senderPhone: string | null | undefined, admins: readonly string[]): boolean {
  const norm = senderPhone ? normalizeMsisdn(senderPhone) : null;
  if (!norm) return false;
  return admins.some((a) => normalizeMsisdn(a) === norm);
}

/**
 * Match a receipt in a group when multiple collections share the same WhatsApp group.
 * 1) Single collection -> direct match.
 * 2) Exact amount (or clean multiple 1..12) fits exactly one collection -> match.
 * 3) Caption mentions exactly one collection's name keyword -> match.
 * 4) Otherwise -> ambiguous (admin DM asks which one).
 */
export function matchCollectionForReceipt<T extends Pick<KutipanCollectionView, "id" | "name" | "amount_sen" | "enabled" | "paused">>(
  collectionsInGroup: readonly T[],
  amountSen: number | null,
  caption: string,
): { kind: "matched"; collection: T } | { kind: "ambiguous"; candidates: T[] } | { kind: "none" } {
  const active = collectionsInGroup.filter((c) => c.enabled && !c.paused);
  if (active.length === 0) return { kind: "none" };
  if (active.length === 1) return { kind: "matched", collection: active[0]! };

  if (amountSen && amountSen > 0) {
    const byAmount = active.filter((c) => {
      if (amountSen === c.amount_sen) return true;
      const ratio = amountSen / c.amount_sen;
      return Number.isInteger(ratio) && ratio >= 1 && ratio <= 12;
    });
    if (byAmount.length === 1) return { kind: "matched", collection: byAmount[0]! };
  }

  const cap = caption.toLowerCase();
  if (cap.trim()) {
    const byName = active.filter((c) => {
      const tokens = c.name
        .toLowerCase()
        .split(/[^a-z0-9+]+/)
        .filter((t) => t.length >= 3 && !["family", "bulanan", "kutipan", "premium"].includes(t));
      return tokens.some((t) => cap.includes(t));
    });
    if (byName.length === 1) return { kind: "matched", collection: byName[0]! };
  }

  return { kind: "ambiguous", candidates: active };
}

const normText = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const FAILED_STATUS_RE = /\b(failed|gagal|rejected|ditolak|unsuccessful|cancelled|batal|pending|processing|dalam proses)\b/i;

export function payeeMatches(
  extracted: Pick<ReceiptExtraction, "recipient_name" | "recipient_account_last4">,
  payeeNames: readonly string[],
): boolean {
  if (!payeeNames.length) return false;
  const recName = normText(extracted.recipient_name ?? "");
  const recLast4 = (extracted.recipient_account_last4 ?? "").replace(/\D/g, "").slice(-4);
  for (const raw of payeeNames) {
    const pNorm = normText(raw);
    const pDigits = raw.replace(/\D/g, "");
    if (recName && pNorm && (recName.includes(pNorm) || pNorm.includes(recName))) return true;
    if (recLast4.length === 4 && pDigits.length >= 4 && pDigits.endsWith(recLast4)) return true;
  }
  return false;
}

/** Find active members explicitly named in a receipt caption (e.g. "untuk Mira", "Ali + Abu"). */
export function findNamedMembersInCaption(caption: string, members: readonly KutipanMemberView[]): KutipanMemberView[] {
  const cap = caption.toLowerCase();
  if (!cap.trim()) return [];
  const hits: KutipanMemberView[] = [];
  for (const m of members) {
    if (!m.active) continue;
    const escaped = m.name.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!escaped) continue;
    const re = new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, "i");
    if (re.test(cap)) hits.push(m);
  }
  return hits;
}

export interface ReceiptMatchHistory {
  usedRefNos: ReadonlySet<string>;
  usedHashes: ReadonlySet<string>;
  periodPayments: readonly KutipanPaymentView[];
  allMembers: readonly KutipanMemberView[];
}

export interface ReceiptMatchResult {
  decision: "paid" | "review" | "reject";
  reasons: string[];
  monthsCovered: number;
  targetMemberIds: string[];
  senderNameNote: string | null;
}

/**
 * Pure receipt decision engine (Task 057 Part B + Update 2026-12-05).
 * Paid ONLY when every check passes; anything unsure -> "review" with clear reasons.
 */
export function matchReceipt(
  extracted: ReceiptExtraction,
  collection: Pick<KutipanCollectionView, "amount_sen" | "currency" | "payee_names" | "options">,
  senderMember: KutipanMemberView | null,
  period: Pick<KutipanPeriodView, "period" | "due_date">,
  history: ReceiptMatchHistory,
  opts: { receiptHash?: string | null; caption?: string; now?: Date } = {},
): ReceiptMatchResult {
  const reasons: string[] = [];
  let senderNameNote: string | null = null;

  if (extracted.looks_edited) {
    reasons.push(`resit kelihatan disunting${extracted.looks_edited_reason ? `: ${extracted.looks_edited_reason}` : ""}`);
  }
  if (extracted.status_text && FAILED_STATUS_RE.test(extracted.status_text)) {
    reasons.push(`status resit tidak berjaya ("${extracted.status_text}")`);
  }

  // Duplicate ref_no or image hash
  const cleanRef = (extracted.ref_no ?? "").trim().toLowerCase();
  if (cleanRef && history.usedRefNos.has(cleanRef)) {
    reasons.push(`nombor rujukan "${extracted.ref_no}" sudah digunakan sebelum ini`);
  }
  if (opts.receiptHash && history.usedHashes.has(opts.receiptHash)) {
    reasons.push("gambar resit sama sudah dihantar sebelum ini");
  }

  // Payee match (Task 083: merges payee_names with pay_accounts holders + last 4 digits)
  const mergedPayees = effectivePayeeNames(collection.payee_names, collection.options?.pay_accounts);
  if (!payeeMatches(extracted, mergedPayees)) {
    reasons.push(`penerima tidak sepadan (${extracted.recipient_name ?? "tiada nama"}${extracted.recipient_account_last4 ? ` •••${extracted.recipient_account_last4}` : ""})`);
  }

  // Date window: -5 days .. +60 days from period start (1st of month)
  if (!extracted.date_time) {
    reasons.push("tarikh resit tidak dapat dibaca");
  } else {
    const rTs = Date.parse(extracted.date_time);
    const periodStartMs = Date.parse(`${period.period}-01T00:00:00+08:00`);
    if (Number.isNaN(rTs)) {
      reasons.push(`tarikh resit tidak sah ("${extracted.date_time}")`);
    } else {
      const minMs = periodStartMs - 5 * 86_400_000;
      const maxMs = periodStartMs + 60 * 86_400_000;
      if (rTs < minMs || rTs > maxMs) {
        reasons.push(`tarikh resit di luar tempoh kutipan (${extracted.date_time})`);
      }
    }
  }

  // Amount check
  const amountSen = extracted.amount !== null && Number.isFinite(extracted.amount) ? Math.round(extracted.amount * 100) : null;
  if (amountSen === null || amountSen <= 0) {
    reasons.push("jumlah bayaran tidak dapat dibaca");
  } else if (amountSen < collection.amount_sen) {
    reasons.push(`jumlah kurang (${formatMoney(amountSen, collection.currency)}, patut ${formatMoney(collection.amount_sen, collection.currency)})`);
  }

  // Sender / target member resolution (paying for self, paying for named others, or unknown sender)
  const named = findNamedMembersInCaption(opts.caption ?? "", history.allMembers);
  let targetMemberIds: string[] = [];
  let monthsCovered = 1;

  if (!senderMember) {
    reasons.push("penghantar tiada dalam senarai ahli");
  } else {
    if (extracted.sender_name && normText(extracted.sender_name) && !normText(extracted.sender_name).includes(normText(senderMember.name))) {
      // Name mismatch on receipt NEVER rejects on its own (could be spouse's bank account)
      senderNameNote = `Nama pada resit ("${extracted.sender_name}") berbeza daripada ahli "${senderMember.name}" (mungkin akaun pasangan).`;
    }

    if (named.length > 0 && amountSen !== null && amountSen >= collection.amount_sen) {
      const expectedTotal = named.length * collection.amount_sen;
      if (amountSen >= expectedTotal) {
        const unpaidNamed = named.filter((m) => !isMemberPaidForPeriod(m, period, history.periodPayments));
        if (unpaidNamed.length === named.length) {
          targetMemberIds = named.map((m) => m.id);
        } else {
          reasons.push("sebahagian ahli yang dinamakan dalam kapsyen sudah bayar");
        }
      } else {
        reasons.push(`jumlah (${formatMoney(amountSen, collection.currency)}) tidak cukup untuk ${named.length} orang (${formatMoney(expectedTotal, collection.currency)})`);
      }
    } else {
      targetMemberIds = [senderMember.id];
      const alreadyPaid = isMemberPaidForPeriod(senderMember, period, history.periodPayments);
      if (alreadyPaid) {
        reasons.push(`${senderMember.name} sudah bayar untuk bulan ini`);
      }
      if (amountSen !== null && amountSen >= collection.amount_sen * 2) {
        const exactMonths = amountSen / collection.amount_sen;
        if (Number.isInteger(exactMonths) && exactMonths >= 2 && exactMonths <= 24) {
          monthsCovered = exactMonths;
        } else {
          reasons.push(`jumlah lebih (${formatMoney(amountSen, collection.currency)}) bukan gandaan tepat bagi ${formatMoney(collection.amount_sen, collection.currency)}`);
        }
      }
    }
  }

  if (reasons.length > 0) {
    return { decision: "review", reasons, monthsCovered, targetMemberIds, senderNameNote };
  }
  if (!collection.options.auto_approve) {
    return {
      decision: "review",
      reasons: ["mod manual aktif (auto ✅ dimatikan)"],
      monthsCovered,
      targetMemberIds,
      senderNameNote,
    };
  }
  return { decision: "paid", reasons: [], monthsCovered, targetMemberIds, senderNameNote };
}

/** Edit last status list if < 15 minutes old, otherwise post a new one (NEVER delete). */
export function shouldEditStatusList(lastListAtIso: string | null | undefined, nowMs = Date.now()): "edit" | "new" {
  if (!lastListAtIso) return "new";
  const ts = Date.parse(lastListAtIso);
  if (Number.isNaN(ts)) return "new";
  return nowMs - ts < KUTIPAN_EDIT_WINDOW_MS ? "edit" : "new";
}

/** True when KL local HH:MM falls inside quiet hours (e.g. "22:00-08:00"). */
export function isQuietHours(quietHours: string, now = new Date()): boolean {
  const m = quietHours.match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!m) return false;
  const startMin = Number(m[1]) * 60 + Number(m[2]);
  const endMin = Number(m[3]) * 60 + Number(m[4]);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const curMin = Number(parts.find((p) => p.type === "hour")!.value) * 60 + Number(parts.find((p) => p.type === "minute")!.value);
  if (startMin <= endMin) return curMin >= startMin && curMin < endMin;
  return curMin >= startMin || curMin < endMin;
}

/** Check whether a reminder is due today (KL date) for a collection's `due_date`. */
export function isReminderDay(
  dueDateIso: string,
  options: Pick<CollectionOptions, "days_before" | "after_due_every_days">,
  now = new Date(),
): boolean {
  const klToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const dueMs = Date.parse(`${dueDateIso}T00:00:00+08:00`);
  const todayMs = Date.parse(`${klToday}T00:00:00+08:00`);
  if (Number.isNaN(dueMs) || Number.isNaN(todayMs)) return false;
  const diffDays = Math.round((todayMs - dueMs) / 86_400_000); // negative = before due, 0 = due day, positive = after due
  if (diffDays <= 0) {
    return options.days_before.includes(-diffDays);
  }
  return diffDays % Math.max(1, options.after_due_every_days) === 0;
}

export interface UnpaidReminderItem {
  collectionId: string;
  collectionName: string;
  memberId: string;
  memberName: string;
  phone: string;
  amountSen: number;
  currency: string;
  dueDate: string;
  payeeLine: string;
  merge: boolean;
  qrUploadId?: string | null;
}

/** Build a friendly BM reminder DM (single or merged across multiple collections). */
export function buildReminderText(items: readonly UnpaidReminderItem[]): string {
  if (!items.length) return "";
  const first = items[0]!;
  if (items.length === 1) {
    return [
      `Hai ${first.memberName} 👋`,
      `Peringatan mesra kutipan *${first.collectionName}* sebanyak *${formatMoney(first.amountSen, first.currency)}* (tarikh akhir ${formatBmShortDate(first.dueDate)}).`,
      first.payeeLine ? `Bayar ke: ${first.payeeLine}` : "",
      "Dah bayar nanti hantar screenshot resit dalam group ya 🙏",
    ]
      .filter(Boolean)
      .join("\n");
  }
  const lines = items.map((i) => `• *${i.collectionName}* — ${formatMoney(i.amountSen, i.currency)} (akhir ${formatBmShortDate(i.dueDate)})`);
  const payees = [...new Set(items.map((i) => i.payeeLine).filter(Boolean))];
  return [
    `Hai ${first.memberName} 👋`,
    "Peringatan mesra kutipan yang belum dibayar:",
    ...lines,
    ...(payees.length ? ["", `Bayar ke: ${payees.join(" / ")}`] : []),
    "Hantar screenshot resit dalam group masing-masing ya 🙏",
  ].join("\n");
}

/**
 * Plan outgoing reminder DMs: merges multiple collections for the same phone (when `merge` is on),
 * skips anyone already reminded today, enforces at most ONE reminder DM per phone per day even when
 * `merge` is off (holding extra collections for the next day), and caps to remaining hourly rate budget
 * (returning `deferred` so later hourly ticks actually send them).
 */
export function planReminderDms(
  items: readonly UnpaidReminderItem[],
  opts: { remindedPhonesToday: ReadonlySet<string>; sentTimestampsLastHour: readonly number[]; nowMs?: number; maxPerHour?: number },
): {
  sendNow: { phone: string; text: string; items: UnpaidReminderItem[] }[];
  deferred: { phone: string; text: string; items: UnpaidReminderItem[] }[];
  deferredCount: number;
  heldForNextDay: number;
} {
  const nowMs = opts.nowMs ?? Date.now();
  const maxPerHour = opts.maxPerHour ?? WA_LIMITS.per_hour;
  const usedThisHour = opts.sentTimestampsLastHour.filter((t) => t > nowMs - 3_600_000).length;
  const remaining = Math.max(0, maxPerHour - usedThisHour);

  const grouped: { phone: string; items: UnpaidReminderItem[] }[] = [];
  const mergeMap = new Map<string, UnpaidReminderItem[]>();
  const singleUsedPhones = new Set<string>();
  let heldForNextDay = 0;

  for (const item of items) {
    const phone = normalizeMsisdn(item.phone);
    if (!phone || opts.remindedPhonesToday.has(phone)) continue;
    if (item.merge) {
      if (singleUsedPhones.has(phone)) {
        heldForNextDay++;
        continue;
      }
      let arr = mergeMap.get(phone);
      if (!arr) {
        arr = [];
        mergeMap.set(phone, arr);
        grouped.push({ phone, items: arr });
      }
      arr.push(item);
    } else {
      if (singleUsedPhones.has(phone) || mergeMap.has(phone)) {
        // Max 1 reminder DM per person per day; hold the rest for tomorrow
        heldForNextDay++;
        continue;
      }
      singleUsedPhones.add(phone);
      grouped.push({ phone, items: [item] });
    }
  }

  const allBuilt = grouped.map((g) => ({
    phone: g.phone,
    text: buildReminderText(g.items),
    items: g.items,
  }));
  const sendNow = allBuilt.slice(0, remaining);
  const deferred = allBuilt.slice(remaining);
  return { sendNow, deferred, deferredCount: deferred.length, heldForNextDay };
}

/** Fast-path regex parser for common BM/EN admin DM commands; returns null so caller can fall back to LLM. */
export function parseAdminCommandFast(rawText: string): AdminCommand | null {
  const t = rawText.trim();
  if (!t) return null;

  // Optional "<collection>: <command>" prefix
  let collection: string | undefined;
  let rest = t;
  const colon = t.match(/^([^:]{2,40}):\s*(.+)$/);
  if (colon?.[1] && colon[2] && !/^https?$/i.test(colon[1].trim())) {
    collection = colon[1].trim();
    rest = colon[2].trim();
  }

  if (/^(siapa|sape)\s+(belum|tak|x)\s+bayar\??$/i.test(rest) || /^belum\s+bayar\??$/i.test(rest)) {
    return { action: "who_unpaid", ...(collection ? { collection } : {}) };
  }
  if (/^(hantar|send|update|kemaskini)\s+(senarai|list)$/i.test(rest)) {
    return { action: "send_list", ...(collection ? { collection } : {}) };
  }
  if (/^(jeda|pause)\s*(kutipan)?$/i.test(rest)) {
    return { action: "pause_collection", ...(collection ? { collection } : {}) };
  }
  if (/^(sambung|resume)\s*(kutipan)?$/i.test(rest)) {
    return { action: "resume_collection", ...(collection ? { collection } : {}) };
  }

  const addMatch = rest.match(/^(?:tambah|add)\s+([a-zA-Z0-9 .@_-]{2,40}?)\s+(\+?6?01[\d\s-]{7,13})$/i);
  if (addMatch?.[1] && addMatch[2]) {
    const phone = normalizeMsisdn(addMatch[2]);
    if (phone) {
      return { action: "add_member", name: addMatch[1].trim(), phone, ...(collection ? { collection } : {}) };
    }
  }

  const removeMatch = rest.match(/^(?:buang|remove|keluarkan)\s+([a-zA-Z0-9 .@_-]{2,40})$/i);
  if (removeMatch?.[1]) {
    return { action: "remove_member", name: removeMatch[1].trim(), ...(collection ? { collection } : {}) };
  }

  const amountMatch = rest.match(/^(?:tukar\s+(?:jumlah|harga|amount)|set\s+amount)\s+(?:ke\s+|kepada\s+)?(?:rm\s*)?(\d+(?:\.\d{1,2})?)$/i);
  if (amountMatch?.[1]) {
    const sen = Math.round(Number(amountMatch[1]) * 100);
    if (sen > 0) {
      return { action: "change_amount", amount_sen: sen, ...(collection ? { collection } : {}) };
    }
  }

  const markPaidMatch = rest.match(/^([a-zA-Z0-9 .@_-]{2,40}?)\s+(?:dah|sudah)\s+bayar(?:\s+(\d+)\s*bulan)?(?:\s*\(([^)]+)\))?$/i);
  if (markPaidMatch?.[1]) {
    const months = markPaidMatch[2] ? Math.max(1, Math.min(24, Number(markPaidMatch[2]))) : undefined;
    const note = markPaidMatch[3]?.trim();
    return {
      action: "mark_paid",
      name: markPaidMatch[1].trim(),
      ...(months ? { months } : {}),
      ...(note ? { note } : {}),
      ...(collection ? { collection } : {}),
    };
  }

  const pauseRemMatch = rest.match(/^(?:jangan|stop|jeda)\s+(?:ingatkan|remind)\s+([a-zA-Z0-9 .@_-]{2,40})(?:\s+bulan\s+ini)?$/i);
  if (pauseRemMatch?.[1]) {
    return { action: "pause_reminder", name: pauseRemMatch[1].trim(), ...(collection ? { collection } : {}) };
  }

  return null;
}

/** Mask phone numbers inside log/notification text so full numbers never leak to logs. */
export function maskPhonesInText(text: string): string {
  return text.replace(/\b(\+?60\d{8,11}|01\d{8,9})\b/g, (m) => {
    const norm = normalizeMsisdn(m);
    return norm ? maskMsisdn(norm) : "•••";
  });
}

/** Task 084: Pure group intro message template explaining the bot, saving the number, receipts in group, and STOP in DM. */
export function introMessage(opts: { collectionName: string; ownerName?: string | null }): string {
  const who = opts.ownerName?.trim() || "admin";
  return [
    `Hai semua 👋 Nombor ini ialah bot kutipan *${opts.collectionName}* milik ${who}.`,
    "• Sila simpan (save) nombor ini supaya mesej tak dianggap spam.",
    "• Hantar screenshot atau PDF resit bayaran di dalam group ini sahaja.",
    "• Kalau tak nak terima peringatan melalui DM, balas *STOP* secara DM ke nombor ini bila-bila masa.",
  ].join("\n");
}

/** Task 084: Parse STOP / berhenti / START DM consent command. Pure. */
export function parseConsentCommand(text: string): "stop" | "start" | null {
  const t = text.trim();
  if (/^(stop|berhenti)$/i.test(t)) return "stop";
  if (/^start$/i.test(t)) return "start";
  return null;
}

/** Task 084: Member gets DM reminders / thank-you DMs only when not opted out AND (intro sent OR member has written to bot before). Pure. */
export function canDmMember(
  member: { dm_opt_out?: boolean; dm_seen_at?: string | null },
  options: { intro_sent_at?: string | null },
): boolean {
  if (member.dm_opt_out) return false;
  return Boolean(options.intro_sent_at || member.dm_seen_at);
}

/** Task 084: True for 7 days after `intro_sent_at` (first-week 20 DM/day cap across all collections). Pure. */
export function isInFirstWeek(introSentAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (!introSentAt) return false;
  const ts = Date.parse(introSentAt);
  if (Number.isNaN(ts)) return false;
  const elapsed = nowMs - ts;
  return elapsed >= 0 && elapsed < 7 * 86_400_000;
}
