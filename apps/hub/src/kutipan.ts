import { createHash } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { and, desc, eq, inArray, lt, ne } from "drizzle-orm";
import {
  AdminCommand,
  CollectionInput,
  CollectionMemberInput,
  CollectionOptions,
  DEFAULT_STATUS_TEMPLATE,
  KUTIPAN_PRESETS,
  KUTIPAN_RECEIPT_RETENTION_DAYS,
  ReceiptExtraction,
  WA_LIMITS,
  addMonthsToDueDate,
  canDmMember,
  currentPeriodInfo,
  effectivePayeeNames,
  formatBmShortDate,
  formatMoney,
  formatPayeeLine,
  introMessage,
  isCollectionAdmin,
  isInFirstWeek,
  isMemberPaidForPeriod,
  isQuietHours,
  isReminderDay,
  maskMsisdn,
  maskPhonesInText,
  matchCollectionForReceipt,
  matchMemberBySender,
  matchReceipt,
  memoryContentProblem,
  normalizeLid,
  normalizeMsisdn,
  parseAdminCommandFast,
  parseConsentCommand,
  planReminderDms,
  shouldEditStatusList,
  statusText,
  userJid,
  type KutipanCollectionView,
  type KutipanMemberView,
  type KutipanPaymentView,
  type KutipanPeriodView,
  type UnpaidReminderItem,
  OWNER_WORKSPACE,
} from "@agent-office/shared";
import type { Hub } from "./core.ts";
import {
  collectionMembers,
  collectionPayments,
  collectionPeriods,
  collections,
  kutipanProcessedMessages,
  settings,
  uploads,
  users,
  workspaces,
} from "./db/schema.ts";
import { HttpError, newId } from "./repo.ts";

export interface KutipanGroupInfo {
  jid: string;
  subject: string;
  participants: { id: string; lid: string | null; phone: string | null; notify: string | null }[];
}

export interface KutipanIncomingMessage {
  chat_jid: string;
  is_group: boolean;
  message_id: string;
  message_key: Record<string, unknown>;
  sender_phone: string | null;
  sender_lid: string | null;
  push_name: string | null;
  text: string;
  quoted_id: string | null;
  media: { content_type: string; name: string; base64: string; size: number } | null;
  ts: number;
}

export interface KutipanTransport {
  setAllowlist(groups: string[], dms: string[]): Promise<void>;
  listGroups(): Promise<KutipanGroupInfo[]>;
  sendText(to: string, text: string, opts?: { image_path?: string }): Promise<{ message_id: string | null; key?: Record<string, unknown> | null }>;
  editText(to: string, messageId: string, text: string, key?: Record<string, unknown> | null): Promise<{ message_id: string | null }>;
  react(to: string, key: Record<string, unknown>, emoji: string): Promise<void>;
  pin(to: string, messageId: string, key?: Record<string, unknown> | null): Promise<{ pinned: boolean }>;
  setKeepAlive?(enabled: boolean): Promise<void>;
}

export type ReceiptReader = (input: {
  workspace_id: string;
  content_type: string;
  bytes: Uint8Array;
  name: string;
}) => Promise<ReceiptExtraction>;

export type AdminCommandParser = (input: {
  workspace_id: string;
  text: string;
  collections: string[];
  members: string[];
}) => Promise<AdminCommand>;

interface PendingAdminReview {
  id: string;
  workspace_id: string;
  collection_id: string;
  period_id: string;
  payment_id: string | null;
  kind: "receipt_review" | "unknown_sender" | "ambiguous_collection";
  sender_phone: string | null;
  sender_lid: string | null;
  push_name: string | null;
  caption?: string;
  amount_sen: number;
  ref_no: string | null;
  receipt_upload_id: string | null;
  receipt_upload_path?: string | null;
  receipt_hash: string | null;
  extracted: ReceiptExtraction | null;
  group_jid: string;
  group_msg_key: Record<string, unknown> | null;
  candidate_collection_ids?: string[];
  candidate_member_ids?: string[];
  admin_msg_ids: Record<string, string>;
  created_at: number;
  resolved: boolean;
}

interface DeferredReminder {
  day: string;
  phone: string;
  text: string;
  qr_upload_id?: string | null;
  workspace_id?: string | null;
  collection_id?: string | null;
  member_id?: string | null;
}

interface TrackedReceiptUpload {
  id: string;
  created_at: string;
}

const REVIEWS_KEY = "kutipan.pending_reviews";
const REMINDED_KEY = "kutipan.reminded_today";
const SENT_LOG_KEY = "kutipan.sent_log";
const DEFERRED_KEY = "kutipan.deferred_count";
const DEFERRED_QUEUE_KEY = "kutipan.deferred_queue";
const RECEIPT_UPLOADS_KEY = "kutipan.receipt_uploads";
const DIRTY_COLLECTIONS_KEY = "kutipan.dirty_collections";
const DAILY_DMS_KEY = "kutipan.daily_dms";
const FIRST_WEEK_DAILY_DM_CAP = 20;
const REVIEW_TTL_MS = 24 * 3_600_000;

function klDateString(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function maskJidOrPhone(raw: string): string {
  const digits = raw.replace(/@.*$/, "").replace(/:\d+$/, "");
  const norm = normalizeMsisdn(digits);
  if (norm) return maskMsisdn(norm);
  return raw;
}

export class KutipanService {
  transport: KutipanTransport | null = null;
  readReceipt: ReceiptReader | null = null;
  parseAdminCommand: AdminCommandParser | null = null;
  telegramNotify: ((text: string) => Promise<void>) | null = null;

  readonly #batchTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #listDueAt = new Map<string, string>();
  readonly #dirtyCollections = new Set<string>();
  readonly #lastListKeys = new Map<string, Record<string, unknown>>();
  #cachedGroups: KutipanGroupInfo[] | null = null;
  #incomingQueue: Promise<void> = Promise.resolve();

  constructor(private readonly hub: Hub) {
    // N8 + 057-review-3 #6: Restore any status-list dirty flags that survived a hub restart and schedule their flush
    for (const id of this.#getSetting<string[]>(DIRTY_COLLECTIONS_KEY, [])) {
      if (typeof id === "string" && id) {
        this.#dirtyCollections.add(id);
        this.scheduleStatusList(id);
      }
    }
  }

  #markDirty(colId: string): void {
    this.#dirtyCollections.add(colId);
    this.#setSetting(DIRTY_COLLECTIONS_KEY, [...this.#dirtyCollections]);
  }

  #clearDirty(colId: string): void {
    if (!this.#dirtyCollections.delete(colId)) return;
    this.#setSetting(DIRTY_COLLECTIONS_KEY, [...this.#dirtyCollections]);
  }

  #getSetting<T>(key: string, fallback: T): T {
    const row = this.hub.db.select().from(settings).where(eq(settings.key, key)).get();
    return (row?.value as T | undefined) ?? fallback;
  }

  #setSetting(key: string, value: unknown): void {
    this.hub.db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  }

  #toColView(row: typeof collections.$inferSelect): KutipanCollectionView {
    const opts = CollectionOptions.safeParse(row.options ?? {});
    return {
      id: row.id,
      name: row.name,
      group_jid: row.group_jid,
      amount_sen: row.amount_sen,
      currency: row.currency,
      due_day: row.due_day,
      payee_names: row.payee_names ?? [],
      payee_line: row.payee_line,
      admins: row.admins ?? [],
      template: row.template || DEFAULT_STATUS_TEMPLATE,
      batch_minutes: row.batch_minutes,
      options: opts.success ? opts.data : CollectionOptions.parse({}),
      enabled: row.enabled,
      paused: row.paused,
    };
  }

  #toMemberView(row: typeof collectionMembers.$inferSelect): KutipanMemberView {
    return {
      id: row.id,
      collection_id: row.collection_id,
      name: row.name,
      phone: row.phone,
      lid: row.lid,
      active: row.active,
      paid_until: row.paid_until,
      dm_opt_out: Boolean(row.dm_opt_out),
      dm_seen_at: row.dm_seen_at ?? null,
    };
  }

  /** Task 084 + Review M2: Owner room routes test_mode DMs to 071 `wa.self.numbers`; member rooms route ONLY to that room's admin. */
  #ownerTestDmPhone(col: KutipanCollectionView, workspaceId: string): string | null {
    if (workspaceId === OWNER_WORKSPACE) {
      const selfNums = this.hub.whatsapp?.settings().numbers ?? [];
      for (const n of selfNums) {
        const norm = normalizeMsisdn(n);
        if (norm) return norm;
      }
    }
    for (const a of col.admins) {
      const norm = normalizeMsisdn(a);
      if (norm) return norm;
    }
    return null;
  }

  /** Task 084: Check if any enabled collection is within 7 days of `intro_sent_at`; if so, enforce 20 DM/day cap. */
  #hasFirstWeekDmBudget(now: Date): boolean {
    const allCols = this.hub.db.select({ options: collections.options }).from(collections).where(eq(collections.enabled, true)).all();
    const anyFirstWeek = allCols.some((r) => isInFirstWeek(CollectionOptions.parse(r.options ?? {}).intro_sent_at, now.getTime()));
    if (!anyFirstWeek) return true;
    const today = klDateString(now);
    const store = this.#getSetting<{ day: string; count: number }>(DAILY_DMS_KEY, { day: today, count: 0 });
    const used = store.day === today ? store.count : 0;
    return used < FIRST_WEEK_DAILY_DM_CAP;
  }

  #recordDailyDm(now: Date): void {
    const today = klDateString(now);
    const store = this.#getSetting<{ day: string; count: number }>(DAILY_DMS_KEY, { day: today, count: 0 });
    const count = (store.day === today ? store.count : 0) + 1;
    this.#setSetting(DAILY_DMS_KEY, { day: today, count });
  }

  /** Task 084: Send a member DM respecting `test_mode` (routes to owner's WA with `[UJIAN → name]`) and first-week 20/day cap. */
  async #sendMemberDm(
    col: KutipanCollectionView,
    member: { name: string; phone: string },
    text: string,
    now: Date,
    opts?: { image_path?: string },
  ): Promise<boolean> {
    if (!this.transport) return false;
    if (!this.hasSendBudget(now.getTime())) return false;
    if (!this.#hasFirstWeekDmBudget(now)) return false;

    if (col.options.test_mode) {
      const ws =
        this.hub.db.select({ ws: collections.workspace_id }).from(collections).where(eq(collections.id, col.id)).get()?.ws ??
        OWNER_WORKSPACE;
      const ownerPhone = this.#ownerTestDmPhone(col, ws);
      if (!ownerPhone) return false;
      const prefixed = `[UJIAN → ${member.name}]\n${text}`;
      await this.transport.sendText(userJid(ownerPhone), prefixed, opts);
      this.#recordSent(now.getTime());
      this.#recordDailyDm(now);
      return true;
    }

    const norm = normalizeMsisdn(member.phone);
    if (!norm) return false;
    await this.transport.sendText(userJid(norm), text, opts);
    this.#recordSent(now.getTime());
    this.#recordDailyDm(now);
    return true;
  }

  /** Task 084 + Review L2: Send the one-time group intro message and record `options.intro_sent_at`. */
  async sendIntro(
    ws: string,
    colId: string,
    now = new Date(),
    opts: { force?: boolean } = {},
  ): Promise<{ intro_sent_at: string; message_id: string | null }> {
    const row = this.#ownCollection(ws, colId);
    const col = this.#toColView(row);
    if (!col.group_jid) throw new HttpError(400, "Sila tetapkan group WhatsApp dahulu.");
    if (!col.enabled || col.paused) {
      throw new HttpError(409, "Kutipan mesti aktif (tidak dijeda) sebelum menghantar pengenalan.");
    }
    if (col.options.intro_sent_at && !opts.force) {
      throw new HttpError(409, "Mesej pengenalan sudah dihantar sebelum ini.");
    }
    if (!this.transport) throw new HttpError(409, "Bot WhatsApp belum bersambung.");
    if (!this.hasSendBudget(now.getTime())) throw new HttpError(429, "Had mesej sejam bot telah dicapai — cuba sebentar lagi.");

    const wsRow = this.hub.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, ws)).get();
    const ownerUser =
      ws === OWNER_WORKSPACE
        ? this.hub.db.select({ name: users.name }).from(users).where(eq(users.role, "owner")).get()
        : undefined;
    const ownerName = ownerUser?.name?.trim() || wsRow?.name?.trim() || "admin";
    const body = introMessage({ collectionName: col.name, ownerName });
    const finalText = col.options.test_mode ? `[UJIAN] ${body}` : body;
    const sent = await this.transport.sendText(col.group_jid, finalText);
    this.#recordSent(now.getTime());

    const iso = now.toISOString();
    const nextOpts = CollectionOptions.parse({ ...col.options, intro_sent_at: iso });
    this.hub.db.update(collections).set({ options: nextOpts }).where(eq(collections.id, colId)).run();
    return { intro_sent_at: iso, message_id: sent.message_id };
  }

  /**
   * A member added by phone who writes from a LID: keep the LID, so the next message matches even when
   * WhatsApp sends only the LID (2026-12-05). Never overwrites a stored LID or takes another member's.
   */
  #rememberMemberLid(member: KutipanMemberView | null | undefined, rawLid: string | null): void {
    const lid = normalizeLid(rawLid);
    if (!member || !lid || member.lid) return;
    const taken = this.hub.db
      .select({ id: collectionMembers.id })
      .from(collectionMembers)
      .where(
        and(
          eq(collectionMembers.collection_id, member.collection_id),
          eq(collectionMembers.lid, lid),
          eq(collectionMembers.active, true), // an inactive "unknown sender" placeholder does not block it
        ),
      )
      .get();
    if (taken) return;
    this.hub.db.update(collectionMembers).set({ lid }).where(eq(collectionMembers.id, member.id)).run();
    member.lid = lid;
    void this.syncAllowlist().catch(() => {});
  }

  #toPaymentView(row: typeof collectionPayments.$inferSelect): KutipanPaymentView {
    return {
      id: row.id,
      period_id: row.period_id,
      member_id: row.member_id,
      paid_by_member_id: row.paid_by_member_id,
      status: row.status,
      amount_sen: row.amount_sen,
      paid_at: row.paid_at,
      ref_no: row.ref_no,
      receipt_upload_id: row.receipt_upload_id,
      receipt_hash: row.receipt_hash,
      confidence: row.confidence,
      decided_by: row.decided_by,
      note: row.note,
    };
  }

  #ownCollection(ws: string, id: string): typeof collections.$inferSelect {
    const row = this.hub.db.select().from(collections).where(and(eq(collections.id, id), eq(collections.workspace_id, ws))).get();
    if (!row) throw new HttpError(404, "kutipan not found");
    return row;
  }

  /** Check hub-side hourly rate budget before any outgoing WhatsApp send. */
  hasSendBudget(nowMs = Date.now(), maxPerHour = WA_LIMITS.per_hour): boolean {
    const log = this.#getSetting<number[]>(SENT_LOG_KEY, []).filter((t) => t > nowMs - 3_600_000);
    return log.length < maxPerHour;
  }

  #assertSendBudget(nowMs = Date.now()): void {
    if (!this.hasSendBudget(nowMs)) {
      throw new HttpError(429, "WhatsApp hourly rate limit reached");
    }
  }

  #recordSent(nowMs = Date.now()): void {
    const log = this.#getSetting<number[]>(SENT_LOG_KEY, []).filter((t) => t > nowMs - 86_400_000);
    log.push(nowMs);
    this.#setSetting(SENT_LOG_KEY, log);
  }

  #trackReceiptUpload(uploadId: string, createdAtIso: string): void {
    const list = this.#getSetting<TrackedReceiptUpload[]>(RECEIPT_UPLOADS_KEY, []);
    list.push({ id: uploadId, created_at: createdAtIso });
    this.#setSetting(RECEIPT_UPLOADS_KEY, list.slice(-5000));
  }

  #deleteUploadAndFile(uploadId: string): void {
    const u = this.hub.db.select().from(uploads).where(eq(uploads.id, uploadId)).get();
    if (u?.path) {
      // M9: Resolve path and verify it stays strictly inside filesDir/uploads before unlinking
      const uploadsRoot = resolve(this.hub.config.filesDir, "uploads");
      const full = resolve(this.hub.config.filesDir, u.path);
      const rel = relative(uploadsRoot, full);
      const inside = rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
      if (!inside) {
        console.warn(`[kutipan] purge skipped unsafe upload path outside uploads dir: ${u.id}`);
      } else {
        try {
          if (existsSync(full)) unlinkSync(full);
        } catch {
          /* ignore */
        }
      }
    }
    this.hub.db.delete(uploads).where(eq(uploads.id, uploadId)).run();
  }

  /** Task 083: Upload a payment QR image (≤ 2 MB, PNG/JPG/WebP only, room-scoped). Never purged by 90-day receipt cleanup. */
  uploadQr(
    ws: string,
    colId: string,
    file: { name: string; contentType: string; bytes: Uint8Array },
  ): { upload_id: string } {
    this.#ownCollection(ws, colId);
    const MAX_QR_BYTES = 2 * 1024 * 1024;
    if (!file.bytes.byteLength) throw new HttpError(400, "Fail QR kosong.");
    if (file.bytes.byteLength > MAX_QR_BYTES) {
      throw new HttpError(400, "Gambar QR terlalu besar (had maksimum 2 MB).");
    }
    const ct = file.contentType.split(";")[0]!.trim().toLowerCase();
    const b = file.bytes;
    const isPng = b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
    const isJpg = b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    const isWebp =
      b.length >= 12 &&
      b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
    let resolvedMime = "";
    if (ct === "image/png" && isPng) resolvedMime = "image/png";
    else if ((ct === "image/jpeg" || ct === "image/jpg") && isJpg) resolvedMime = "image/jpeg";
    else if (ct === "image/webp" && isWebp) resolvedMime = "image/webp";
    else if (!ct && isPng) resolvedMime = "image/png";
    else if (!ct && isJpg) resolvedMime = "image/jpeg";
    else if (!ct && isWebp) resolvedMime = "image/webp";
    else {
      throw new HttpError(400, "Format QR tidak disokong — sila muat naik PNG, JPG, atau WebP sahaja.");
    }

    const ext = resolvedMime === "image/png" ? "png" : resolvedMime === "image/webp" ? "webp" : "jpg";
    const safeName = (file.name || `kutipan-qr.${ext}`).replace(/[^a-zA-Z0-9._-]/g, "_");
    const saved = this.hub.publisher.saveUpload(safeName, resolvedMime, file.bytes, ws);
    return { upload_id: saved.id };
  }

  #resolveQrImagePath(uploadId: string | null | undefined, ws?: string): string | undefined {
    if (!uploadId) return undefined;
    const row = ws
      ? this.hub.db.select().from(uploads).where(and(eq(uploads.id, uploadId), eq(uploads.workspace_id, ws))).get()
      : this.hub.db.select().from(uploads).where(eq(uploads.id, uploadId)).get();
    if (!row?.path) return undefined;
    return resolve(this.hub.config.filesDir, row.path);
  }

  async #rawGroups(): Promise<KutipanGroupInfo[]> {
    if (!this.transport) return this.#cachedGroups ?? [];
    const groups = await this.transport.listGroups();
    this.#cachedGroups = groups.map((g) => ({
      ...g,
      participants: g.participants.map((p) => ({
        ...p,
        phone: p.phone ? normalizeMsisdn(p.phone) : null,
      })),
    }));
    return this.#cachedGroups;
  }

  #participantMatchesGroup(group: KutipanGroupInfo, phone: string | null, lid: string | null): boolean {
    const normPhone = phone ? normalizeMsisdn(phone) : null;
    const normLid = lid ? normalizeLid(lid) : null;
    return group.participants.some((p) => {
      if (normPhone && p.phone && normalizeMsisdn(p.phone) === normPhone) return true;
      if (normLid && p.lid && normalizeLid(p.lid) === normLid) return true;
      return false;
    });
  }

  async #validateTargetForActor(
    ws: string,
    groupJid: string,
    phones: { phone: string | null; lid?: string | null }[],
    isOwner: boolean,
  ): Promise<void> {
    if (groupJid) {
      const crossWs = this.hub.db
        .select({ id: collections.id })
        .from(collections)
        .where(and(eq(collections.group_jid, groupJid), ne(collections.workspace_id, ws)))
        .get();
      if (crossWs) {
        throw new HttpError(403, "group is already used by another workspace");
      }
    }
    if (isOwner) return;

    if (groupJid) {
      const groups = await this.#rawGroups();
      const hit = groups.find((g) => g.jid === groupJid);
      if (!hit) {
        throw new HttpError(403, "group is not in the bot's joined groups");
      }
      for (const target of phones) {
        if (!target.phone && !target.lid) continue;
        if (!this.#participantMatchesGroup(hit, target.phone, target.lid ?? null)) {
          throw new HttpError(403, "number is not a participant of the selected group");
        }
      }
    } else if (phones.length > 0) {
      throw new HttpError(403, "select a valid group before adding numbers");
    }
  }

  /** Sync enabled groups + validated admins/members to the WhatsApp worker allow-list, and update keep-alive. */
  async syncAllowlist(): Promise<void> {
    if (!this.transport) return;
    const allCols = this.hub.db.select().from(collections).where(eq(collections.enabled, true)).all();
    const groups = new Set<string>();
    const dms = new Set<string>();

    // nothing enabled: clear the list without asking for groups (that would start the bot session for nothing)
    if (!allCols.length) {
      await this.transport.setAllowlist([], []);
      if (this.transport.setKeepAlive) await this.transport.setKeepAlive(false).catch(() => {});
      return;
    }

    let joinedGroups: KutipanGroupInfo[] | null = null;
    try {
      joinedGroups = await this.#rawGroups();
    } catch {
      joinedGroups = null;
    }
    const joinedByJid = joinedGroups ? new Map(joinedGroups.map((g) => [g.jid, g])) : null;
    const claimedGroupWs = new Map<string, string>();

    for (const c of allCols) {
      const isOwnerWs = c.workspace_id === OWNER_WORKSPACE;
      if (c.group_jid) {
        const ownerOfGroup = claimedGroupWs.get(c.group_jid);
        if (ownerOfGroup && ownerOfGroup !== c.workspace_id) continue;
        if (joinedByJid && joinedByJid.size > 0 && !joinedByJid.has(c.group_jid)) continue;
        claimedGroupWs.set(c.group_jid, c.workspace_id);
        groups.add(c.group_jid);
      }
      const grp = c.group_jid && joinedByJid ? joinedByJid.get(c.group_jid) ?? null : null;

      for (const a of c.admins ?? []) {
        const norm = normalizeMsisdn(a);
        if (!norm) continue;
        if (!isOwnerWs && grp && !this.#participantMatchesGroup(grp, norm, null)) continue;
        dms.add(userJid(norm));
      }
      const mems = this.hub.db
        .select()
        .from(collectionMembers)
        .where(and(eq(collectionMembers.collection_id, c.id), eq(collectionMembers.active, true)))
        .all();
      for (const m of mems) {
        const norm = normalizeMsisdn(m.phone);
        const lid = normalizeLid(m.lid);
        if (!isOwnerWs && grp && !this.#participantMatchesGroup(grp, norm, lid)) continue;
        if (norm) dms.add(userJid(norm));
        if (lid) dms.add(lid);
      }
    }
    await this.transport.setAllowlist([...groups], [...dms]);
    if (this.transport.setKeepAlive) {
      await this.transport.setKeepAlive(allCols.length > 0).catch(() => {});
    }
  }

  // ---------------------------------------------------------------- CRUD & Web API

  ensureCurrentPeriod(collectionId: string, now = new Date()): KutipanPeriodView {
    const col = this.hub.db.select().from(collections).where(eq(collections.id, collectionId)).get();
    if (!col) throw new HttpError(404, "kutipan not found");
    const info = currentPeriodInfo(col.due_day, now);
    return this.#ensurePeriodRow(collectionId, info.period, info.due_date);
  }

  #ensurePeriodRow(collectionId: string, periodKey: string, dueDate: string): KutipanPeriodView {
    const existing = this.hub.db
      .select()
      .from(collectionPeriods)
      .where(and(eq(collectionPeriods.collection_id, collectionId), eq(collectionPeriods.period, periodKey)))
      .get();
    if (existing) return existing;
    return this.hub.db
      .insert(collectionPeriods)
      .values({ id: newId("kpr"), collection_id: collectionId, period: periodKey, due_date: dueDate })
      .returning()
      .get();
  }

  /** Eagerly create the current period for every enabled collection (called on 1st of month). */
  ensureAllCurrentPeriods(now = new Date()): number {
    const allCols = this.hub.db.select().from(collections).where(eq(collections.enabled, true)).all();
    let count = 0;
    for (const c of allCols) {
      this.ensureCurrentPeriod(c.id, now);
      count++;
    }
    return count;
  }

  list(ws: string, now = new Date(), opts: { isOwner?: boolean } = {}) {
    const isOwner = opts.isOwner !== false;
    const rows = this.hub.db.select().from(collections).where(eq(collections.workspace_id, ws)).orderBy(desc(collections.created_at)).all();
    const items = rows.map((row) => {
      const col = this.#toColView(row);
      const period = this.ensureCurrentPeriod(row.id, now);
      const mems = this.hub.db.select().from(collectionMembers).where(eq(collectionMembers.collection_id, row.id)).all().map((m) => this.#toMemberView(m));
      const pays = this.hub.db.select().from(collectionPayments).where(eq(collectionPayments.period_id, period.id)).all().map((p) => this.#toPaymentView(p));
      const active = mems.filter((m) => m.active);
      const paidCount = active.filter((m) => isMemberPaidForPeriod(m, period, pays)).length;
      const pendingReviewCount = pays.filter((p) => p.status === "pending_review").length;
      return {
        ...col,
        admins: isOwner ? col.admins : col.admins.map((a) => maskMsisdn(a)),
        last_list_at: row.last_list_at,
        list_due_at: this.#listDueAt.get(col.id) ?? null,
        current_period: period,
        members: mems.map((m) => {
          const masked = m.phone ? maskMsisdn(m.phone) : "";
          return {
            ...m,
            phone: isOwner ? m.phone : masked,
            masked_phone: masked,
          };
        }),
        payments: pays,
        pending_reviews: this.hub.db
          .select()
          .from(collectionPayments)
          .where(and(eq(collectionPayments.period_id, period.id), eq(collectionPayments.status, "pending_review")))
          .all()
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map((p) => {
            const m = mems.find((x) => x.id === p.member_id);
            const isUnknown = Boolean(m && !m.active);
            const senderLabel = m
              ? m.active
                ? m.name
                : m.phone
                  ? `${maskMsisdn(m.phone)}${m.name ? ` (${m.name})` : ""}`
                  : `${m.name || "Pengirim tak dikenali"}`
              : "Pengirim tak dikenali";
            return {
              id: p.id,
              member_id: p.member_id,
              sender_label: senderLabel,
              is_unknown_sender: isUnknown,
              amount_sen: p.amount_sen,
              created_at: p.created_at,
              ref_no: p.ref_no,
              receipt_upload_id: p.receipt_upload_id,
              note: p.note || "Perlu semakan admin",
            };
          }),
        paid_count: paidCount,
        member_count: active.length,
        pending_review_count: pendingReviewCount,
        preview_text: statusText(col, period, mems, pays),
      };
    });
    return {
      presets: KUTIPAN_PRESETS,
      collections: items,
      deferred_messages: this.#getSetting<number>(DEFERRED_KEY, 0),
    };
  }

  async create(ws: string, raw: unknown, opts: { isOwner?: boolean } = {}) {
    const isOwner = opts.isOwner !== false;
    const rawObj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const rawOpts = rawObj.options && typeof rawObj.options === "object" ? (rawObj.options as Record<string, unknown>) : {};
    const data = CollectionInput.parse(raw);
    const admins = data.admins.map((a) => normalizeMsisdn(a)).filter((x): x is string => Boolean(x));
    await this.#validateTargetForActor(
      ws,
      data.group_jid,
      admins.map((phone) => ({ phone })),
      isOwner,
    );

    // Task 084: New collections default to test_mode: true unless explicitly specified
    const colOpts = CollectionOptions.parse({
      ...(data.options ?? {}),
      test_mode: "test_mode" in rawOpts ? rawOpts.test_mode : true,
    });
    const row = this.hub.db
      .insert(collections)
      .values({
        id: newId("kut"),
        workspace_id: ws,
        name: data.name,
        group_jid: data.group_jid,
        amount_sen: data.amount_sen,
        currency: data.currency,
        due_day: data.due_day,
        cycle: data.cycle,
        payee_names: data.payee_names,
        payee_line: data.payee_line,
        admins,
        template: data.template || DEFAULT_STATUS_TEMPLATE,
        batch_minutes: data.batch_minutes,
        options: colOpts,
        enabled: data.enabled,
        paused: data.paused,
      })
      .returning()
      .get();
    this.ensureCurrentPeriod(row.id);
    void this.syncAllowlist().catch(() => {});
    return this.#toColView(row);
  }

  async update(ws: string, id: string, raw: unknown, opts: { isOwner?: boolean } = {}) {
    const isOwner = opts.isOwner !== false;
    const cur = this.#ownCollection(ws, id);
    const rawObj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const patch = CollectionInput.partial().parse(rawObj);
    const nextGroupJid = "group_jid" in rawObj && patch.group_jid !== undefined ? patch.group_jid : cur.group_jid;
    const admins = "admins" in rawObj && patch.admins ? patch.admins.map((a) => normalizeMsisdn(a)).filter((x): x is string => Boolean(x)) : cur.admins;

    if ("group_jid" in rawObj || "admins" in rawObj) {
      await this.#validateTargetForActor(
        ws,
        nextGroupJid,
        admins.map((phone) => ({ phone })),
        isOwner,
      );
    }

    const rawOpts = rawObj.options && typeof rawObj.options === "object" ? (rawObj.options as Record<string, unknown>) : null;
    const options = rawOpts ? CollectionOptions.parse({ ...cur.options, ...rawOpts }) : CollectionOptions.parse(cur.options ?? {});
    // 083-review L1: Verify every qr_upload_id on pay_accounts belongs to this workspace
    for (const acc of options.pay_accounts) {
      if (!acc.qr_upload_id) continue;
      const up = this.hub.db
        .select({ id: uploads.id })
        .from(uploads)
        .where(and(eq(uploads.id, acc.qr_upload_id), eq(uploads.workspace_id, ws)))
        .get();
      if (!up) {
        throw new HttpError(400, "QR tidak sah atau bukan milik bilik ini.");
      }
    }
    const nextEnabled = "enabled" in rawObj && patch.enabled !== undefined ? patch.enabled : cur.enabled;
    const nextPayeeLine = "payee_line" in rawObj && patch.payee_line !== undefined ? patch.payee_line : cur.payee_line;

    // Task 084 #3 + Review M1: Refuse ONLY on a real transition (from test_mode or disabled -> live) when no payment account & empty payee_line
    const wasLive = Boolean(cur.enabled) && !CollectionOptions.parse(cur.options ?? {}).test_mode;
    const isNowLive = nextEnabled === true && options.test_mode === false;
    const turningLive = !wasLive && isNowLive;
    if (turningLive && options.pay_accounts.length === 0 && !nextPayeeLine.trim()) {
      throw new HttpError(400, "Tetapkan akaun bayaran dulu");
    }

    const updated = this.hub.db
      .update(collections)
      .set({
        ...("name" in rawObj && patch.name !== undefined ? { name: patch.name } : {}),
        ...("group_jid" in rawObj && patch.group_jid !== undefined ? { group_jid: patch.group_jid } : {}),
        ...("amount_sen" in rawObj && patch.amount_sen !== undefined ? { amount_sen: patch.amount_sen } : {}),
        ...("currency" in rawObj && patch.currency !== undefined ? { currency: patch.currency } : {}),
        ...("due_day" in rawObj && patch.due_day !== undefined ? { due_day: patch.due_day } : {}),
        ...("payee_names" in rawObj && patch.payee_names !== undefined ? { payee_names: patch.payee_names } : {}),
        ...("payee_line" in rawObj && patch.payee_line !== undefined ? { payee_line: patch.payee_line } : {}),
        ...("template" in rawObj && patch.template !== undefined ? { template: patch.template } : {}),
        ...("batch_minutes" in rawObj && patch.batch_minutes !== undefined ? { batch_minutes: patch.batch_minutes } : {}),
        ...("enabled" in rawObj && patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...("paused" in rawObj && patch.paused !== undefined ? { paused: patch.paused } : {}),
        admins,
        options,
      })
      .where(eq(collections.id, id))
      .returning()
      .get()!;
    void this.syncAllowlist().catch(() => {});
    return this.#toColView(updated);
  }

  remove(ws: string, id: string): void {
    this.#ownCollection(ws, id);
    const t = this.#batchTimers.get(id);
    if (t) {
      clearTimeout(t);
      this.#batchTimers.delete(id);
    }
    this.#listDueAt.delete(id);
    this.hub.db.delete(collections).where(eq(collections.id, id)).run();
    void this.syncAllowlist().catch(() => {});
  }

  async addMember(ws: string, colId: string, raw: unknown, opts: { isOwner?: boolean } = {}): Promise<KutipanMemberView> {
    const isOwner = opts.isOwner !== false;
    const col = this.#ownCollection(ws, colId);
    const data = CollectionMemberInput.parse(raw);
    const phone = data.phone ? (normalizeMsisdn(data.phone) ?? "") : "";
    const lid = normalizeLid(data.lid);
    if (!phone && !lid) throw new HttpError(400, "phone or LID is required");
    await this.#validateTargetForActor(ws, col.group_jid, [{ phone: phone || null, lid }], isOwner);

    const row = this.hub.db
      .insert(collectionMembers)
      .values({
        id: newId("kmb"),
        collection_id: colId,
        name: data.name,
        phone,
        lid,
        active: data.active,
        paid_until: data.paid_until ?? null,
      })
      .returning()
      .get();
    void this.syncAllowlist().catch(() => {});
    return this.#toMemberView(row);
  }

  async importMembers(ws: string, colId: string, list: unknown[], opts: { isOwner?: boolean } = {}): Promise<KutipanMemberView[]> {
    const isOwner = opts.isOwner !== false;
    const col = this.#ownCollection(ws, colId);
    const parsedList = list.map((raw) => {
      const data = CollectionMemberInput.parse(raw);
      return {
        data,
        phone: data.phone ? (normalizeMsisdn(data.phone) ?? "") : "",
        lid: normalizeLid(data.lid),
      };
    });
    await this.#validateTargetForActor(
      ws,
      col.group_jid,
      parsedList.map((x) => ({ phone: x.phone || null, lid: x.lid })),
      isOwner,
    );

    const existing = this.hub.db.select().from(collectionMembers).where(eq(collectionMembers.collection_id, colId)).all();
    const out: KutipanMemberView[] = [];
    for (const { data, phone, lid } of parsedList) {
      if (!phone && !lid) continue;
      const dup = existing.find((e) => (phone && e.phone === phone) || (lid && e.lid === lid));
      if (dup) {
        const upd = this.hub.db
          .update(collectionMembers)
          .set({ name: data.name, phone: phone || dup.phone, lid: lid || dup.lid, active: true })
          .where(eq(collectionMembers.id, dup.id))
          .returning()
          .get()!;
        out.push(this.#toMemberView(upd));
      } else {
        const ins = this.hub.db
          .insert(collectionMembers)
          .values({ id: newId("kmb"), collection_id: colId, name: data.name, phone, lid, active: true })
          .returning()
          .get();
        existing.push(ins);
        out.push(this.#toMemberView(ins));
      }
    }
    void this.syncAllowlist().catch(() => {});
    return out;
  }

  async updateMember(ws: string, colId: string, memberId: string, raw: unknown, opts: { isOwner?: boolean } = {}): Promise<KutipanMemberView> {
    const isOwner = opts.isOwner !== false;
    const col = this.#ownCollection(ws, colId);
    const cur = this.hub.db.select().from(collectionMembers).where(and(eq(collectionMembers.id, memberId), eq(collectionMembers.collection_id, colId))).get();
    if (!cur) throw new HttpError(404, "member not found");
    const patch = CollectionMemberInput.partial().parse(raw);
    const phone = patch.phone !== undefined ? (normalizeMsisdn(patch.phone) ?? "") : cur.phone;
    const lid = patch.lid !== undefined ? normalizeLid(patch.lid) : cur.lid;
    if (patch.phone !== undefined || patch.lid !== undefined) {
      await this.#validateTargetForActor(ws, col.group_jid, [{ phone: phone || null, lid }], isOwner);
    }

    const upd = this.hub.db
      .update(collectionMembers)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.active !== undefined ? { active: patch.active } : {}),
        ...(patch.paid_until !== undefined ? { paid_until: patch.paid_until } : {}),
        phone,
        lid,
      })
      .where(eq(collectionMembers.id, memberId))
      .returning()
      .get()!;
    void this.syncAllowlist().catch(() => {});
    return this.#toMemberView(upd);
  }

  /** Deactivate a member (never hard-delete payment history). */
  removeMember(ws: string, colId: string, memberId: string): void {
    this.#ownCollection(ws, colId);
    this.hub.db
      .update(collectionMembers)
      .set({ active: false })
      .where(and(eq(collectionMembers.id, memberId), eq(collectionMembers.collection_id, colId)))
      .run();
    void this.syncAllowlist().catch(() => {});
  }

  history(ws: string, colId: string) {
    this.#ownCollection(ws, colId);
    const periods = this.hub.db.select().from(collectionPeriods).where(eq(collectionPeriods.collection_id, colId)).orderBy(desc(collectionPeriods.period)).all();
    const members = this.hub.db.select().from(collectionMembers).where(eq(collectionMembers.collection_id, colId)).all();
    const memMap = new Map(members.map((m) => [m.id, m.name]));
    return periods.map((p) => {
      const pays = this.hub.db.select().from(collectionPayments).where(eq(collectionPayments.period_id, p.id)).all();
      return {
        ...p,
        payments: pays.map((pay) => ({
          ...this.#toPaymentView(pay),
          member_name: memMap.get(pay.member_id) ?? pay.member_id,
          extracted: pay.extracted,
        })),
      };
    });
  }

  exportCsv(ws: string, colId: string): string {
    const col = this.#ownCollection(ws, colId);
    const hist = this.history(ws, colId);
    // N10: Neutralize CSV formula injection (=, +, -, @) by prefixing `'`
    const esc = (s: unknown) => {
      let str = String(s ?? "");
      if (/^[=+\-@]/.test(str)) str = `'${str}`;
      return `"${str.replace(/"/g, '""')}"`;
    };
    const rows: string[] = ["collection,period,due_date,member,status,amount,paid_at,ref_no,decided_by,note"];
    for (const p of hist) {
      for (const pay of p.payments) {
        rows.push(
          [
            col.name,
            p.period,
            p.due_date,
            pay.member_name,
            pay.status,
            (pay.amount_sen / 100).toFixed(2),
            pay.paid_at ?? "",
            pay.ref_no ?? "",
            pay.decided_by,
            pay.note ?? "",
          ]
            .map(esc)
            .join(","),
        );
      }
    }
    return rows.join("\n");
  }

  decidePayment(
    ws: string,
    colId: string,
    paymentId: string,
    input: { status: "paid" | "rejected" | "waived"; months?: number; for_next_month?: boolean; note?: string; link_member_id?: string },
  ) {
    const colRow = this.#ownCollection(ws, colId);
    const pay = this.hub.db.select().from(collectionPayments).where(eq(collectionPayments.id, paymentId)).get();
    if (!pay) throw new HttpError(404, "payment not found");
    // 084-review L4: Refuse stale page decisions if payment was already decided on WhatsApp or elsewhere
    if (pay.status !== "pending_review") {
      throw new HttpError(409, "Bayaran ini sudah diputuskan.");
    }
    const period = this.hub.db.select().from(collectionPeriods).where(and(eq(collectionPeriods.id, pay.period_id), eq(collectionPeriods.collection_id, colId))).get();
    if (!period) throw new HttpError(404, "period not found");

    const nowIso = new Date().toISOString();

    // Task 084 #4: Keep page & Telegram/WA in step by marking any matching pending admin review as resolved
    const markReviewResolved = () => {
      const reviews = this.#getSetting<PendingAdminReview[]>(REVIEWS_KEY, []);
      let changed = false;
      for (const r of reviews) {
        if (r.payment_id === paymentId && !r.resolved) {
          r.resolved = true;
          changed = true;
        }
      }
      if (changed) this.#setSetting(REVIEWS_KEY, reviews);
    };

    // Task 084 #4: Link an unknown-sender payment to an existing active member (same effect as reply `3 n`)
    if (input.status === "paid" && input.link_member_id) {
      const target = this.hub.db
        .select()
        .from(collectionMembers)
        .where(and(eq(collectionMembers.id, input.link_member_id), eq(collectionMembers.collection_id, colId), eq(collectionMembers.active, true)))
        .get();
      if (!target) throw new HttpError(404, "ahli aktif tidak ditemui");
      const oldMem = this.hub.db.select().from(collectionMembers).where(eq(collectionMembers.id, pay.member_id)).get();
      if (oldMem && oldMem.id !== target.id) {
        // 083-review M2: Never overwrite an existing stored LID on target member
        const memberPatch = {
          ...(!target.lid && oldMem.lid ? { lid: oldMem.lid } : {}),
          ...(!target.phone && oldMem.phone ? { phone: oldMem.phone } : {}),
        };
        if (Object.keys(memberPatch).length > 0) {
          this.hub.db
            .update(collectionMembers)
            .set(memberPatch)
            .where(eq(collectionMembers.id, target.id))
            .run();
        }
      }
      const upd = this.hub.db
        .update(collectionPayments)
        .set({
          member_id: target.id,
          status: "paid",
          paid_at: pay.paid_at ?? nowIso,
          decided_by: "admin",
          note: input.note ?? `Dipadankan ke ahli sedia ada (${target.name}) oleh admin`,
        })
        .where(eq(collectionPayments.id, paymentId))
        .returning()
        .get()!;
      if (oldMem && oldMem.id !== target.id && !oldMem.active) {
        // 083-review M1: Move all other payments from the placeholder to target before deleting placeholder
        this.hub.db
          .update(collectionPayments)
          .set({ member_id: target.id })
          .where(eq(collectionPayments.member_id, oldMem.id))
          .run();
        this.hub.db.delete(collectionMembers).where(eq(collectionMembers.id, oldMem.id)).run();
      }
      void this.syncAllowlist().catch(() => {});
      markReviewResolved();
      this.scheduleStatusList(colId);
      return this.#toPaymentView(upd);
    }

    // N7: If approving an unknown_sender placeholder member, activate them automatically & sync allow-list
    if (input.status === "paid") {
      const mem = this.hub.db.select().from(collectionMembers).where(eq(collectionMembers.id, pay.member_id)).get();
      if (mem && !mem.active) {
        this.hub.db.update(collectionMembers).set({ active: true }).where(eq(collectionMembers.id, mem.id)).run();
        void this.syncAllowlist().catch(() => {});
      }
    }

    // "3 = sah untuk bulan depan": move payment to next month's period; do NOT mark this month paid
    if (input.status === "paid" && input.for_next_month) {
      const nextDueDate = addMonthsToDueDate(period.due_date, 1, colRow.due_day);
      const nextPeriodKey = nextDueDate.slice(0, 7);
      const nextPeriod = this.#ensurePeriodRow(colId, nextPeriodKey, nextDueDate);
      const upd = this.hub.db
        .update(collectionPayments)
        .set({
          period_id: nextPeriod.id,
          status: "paid",
          paid_at: pay.paid_at ?? nowIso,
          decided_by: "admin",
          ...(input.note !== undefined ? { note: input.note } : {}),
        })
        .where(eq(collectionPayments.id, paymentId))
        .returning()
        .get()!;
      markReviewResolved();
      this.scheduleStatusList(colId);
      return this.#toPaymentView(upd);
    }

    const upd = this.hub.db
      .update(collectionPayments)
      .set({
        status: input.status,
        paid_at: input.status === "paid" ? (pay.paid_at ?? nowIso) : null,
        decided_by: "admin",
        ...(input.note !== undefined ? { note: input.note } : {}),
      })
      .where(eq(collectionPayments.id, paymentId))
      .returning()
      .get()!;

    if (input.status === "paid" && input.months && input.months >= 1) {
      const mem = this.hub.db.select().from(collectionMembers).where(eq(collectionMembers.id, pay.member_id)).get();
      if (mem) {
        const base = mem.paid_until && mem.paid_until > period.due_date ? mem.paid_until : period.due_date;
        const nextUntil = addMonthsToDueDate(base, input.months, colRow.due_day);
        this.hub.db.update(collectionMembers).set({ paid_until: nextUntil }).where(eq(collectionMembers.id, mem.id)).run();
      }
    }
    markReviewResolved();
    this.scheduleStatusList(colId);
    return this.#toPaymentView(upd);
  }

  /**
   * List WhatsApp groups with participant phone numbers masked server-side.
   * Non-owners see ONLY groups already used by their room's collections.
   */
  async listGroups(ws?: string, opts: { isOwner?: boolean } = {}): Promise<KutipanGroupInfo[]> {
    const isOwner = opts.isOwner !== false;
    const raw = await this.#rawGroups();
    let allowedJids: Set<string> | null = null;
    if (!isOwner && ws) {
      const wsCols = this.hub.db.select({ group_jid: collections.group_jid }).from(collections).where(eq(collections.workspace_id, ws)).all();
      allowedJids = new Set(wsCols.map((c) => c.group_jid).filter(Boolean));
    }

    return raw
      .filter((g) => !allowedJids || allowedJids.has(g.jid))
      .map((g) => ({
        ...g,
        participants: g.participants.map((p) => ({
          ...p,
          id: maskJidOrPhone(p.id),
          phone: p.phone ? maskMsisdn(p.phone) : null,
        })),
      }));
  }

  // ---------------------------------------------------------------- Status list (edit < 15 min, else new, never delete, batched)

  isDirty(colId: string): boolean {
    return this.#dirtyCollections.has(colId);
  }

  scheduleStatusList(colId: string, nowMs = Date.now()): void {
    const colRow = this.hub.db.select().from(collections).where(eq(collections.id, colId)).get();
    if (!colRow || !colRow.enabled || colRow.paused || !colRow.group_jid) return;
    const col = this.#toColView(colRow);
    if (!col.options.group_status_list) return;
    this.#markDirty(colId);
    if (col.batch_minutes <= 0) {
      void this.flushStatusList(colId, nowMs).catch(() => {});
      return;
    }
    if (this.#batchTimers.has(colId)) return;
    const dueMs = nowMs + col.batch_minutes * 60_000;
    this.#listDueAt.set(colId, new Date(dueMs).toISOString());
    const timer = setTimeout(() => {
      this.#batchTimers.delete(colId);
      this.#listDueAt.delete(colId);
      void this.flushStatusList(colId).catch(() => {});
    }, col.batch_minutes * 60_000);
    timer.unref?.();
    this.#batchTimers.set(colId, timer);
  }

  async flushStatusList(colId: string, nowMs = Date.now(), force = false): Promise<{ action: "edit" | "new" | "skipped"; message_id?: string | null }> {
    const existingTimer = this.#batchTimers.get(colId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.#batchTimers.delete(colId);
    }
    this.#listDueAt.delete(colId);
    if (!force && !this.#dirtyCollections.has(colId)) return { action: "skipped" };

    const colRow = this.hub.db.select().from(collections).where(eq(collections.id, colId)).get();
    if (!colRow || !colRow.enabled || colRow.paused || !colRow.group_jid) {
      this.#clearDirty(colId);
      return { action: "skipped" };
    }
    const col = this.#toColView(colRow);
    if (!col.options.group_status_list || !this.transport) {
      if (!col.options.group_status_list) this.#clearDirty(colId);
      return { action: "skipped" };
    }
    if (!this.hasSendBudget(nowMs)) {
      return { action: "skipped" };
    }

    const period = this.ensureCurrentPeriod(colId, new Date(nowMs));
    const mems = this.hub.db.select().from(collectionMembers).where(eq(collectionMembers.collection_id, colId)).all().map((m) => this.#toMemberView(m));
    const pays = this.hub.db.select().from(collectionPayments).where(eq(collectionPayments.period_id, period.id)).all().map((p) => this.#toPaymentView(p));
    const rawText = statusText(col, period, mems, pays);
    const text = col.options.test_mode ? `[UJIAN] ${rawText}` : rawText;

    const mode = colRow.last_list_msg_id ? shouldEditStatusList(colRow.last_list_at, nowMs) : "new";
    if (mode === "edit" && colRow.last_list_msg_id) {
      await this.transport.editText(col.group_jid, colRow.last_list_msg_id, text, this.#lastListKeys.get(colId) ?? null);
      this.#clearDirty(colId);
      this.#recordSent(nowMs);
      return { action: "edit", message_id: colRow.last_list_msg_id };
    }
    const sent = await this.transport.sendText(col.group_jid, text);
    this.#clearDirty(colId);
    this.#recordSent(nowMs);
    const nowIso = new Date(nowMs).toISOString();
    this.hub.db
      .update(collections)
      .set({ last_list_msg_id: sent.message_id, last_list_at: nowIso, status_msg_id: sent.message_id })
      .where(eq(collections.id, colId))
      .run();
    if (sent.key) this.#lastListKeys.set(colId, sent.key);
    if (sent.message_id && col.options.group_pin_list && this.hasSendBudget(nowMs)) {
      await this.transport.pin(col.group_jid, sent.message_id, sent.key ?? null).catch(() => {});
      this.#recordSent(nowMs);
    }
    // Task 083: send each payment QR right after a NEW status list (never on edits); skip if out of budget
    if (col.options.send_qr !== false && col.options.pay_accounts.length > 0) {
      for (const acc of col.options.pay_accounts) {
        if (!acc.qr_upload_id) continue;
        if (!this.hasSendBudget(nowMs)) break;
        const qrPath = this.#resolveQrImagePath(acc.qr_upload_id, colRow.workspace_id);
        if (!qrPath) continue;
        const qrCaption = col.options.test_mode ? `[UJIAN] QR ${acc.label}` : `QR ${acc.label}`;
        await this.transport.sendText(col.group_jid, qrCaption, { image_path: qrPath }).catch(() => {});
        this.#recordSent(nowMs);
      }
    }
    return { action: "new", message_id: sent.message_id };
  }

  // ---------------------------------------------------------------- Incoming WhatsApp message flow

  /** 057-review-3 #3: Serialize background incoming messages through one promise chain (preserves order & room budget). */
  enqueueIncoming(msg: KutipanIncomingMessage, now = new Date()): Promise<void> {
    const run = () => this.handleIncoming(msg, now);
    this.#incomingQueue = this.#incomingQueue.then(run, run).catch((err) => {
      console.error(`[hub] kutipan incoming failed: ${(err as Error).message}`);
    });
    return this.#incomingQueue;
  }

  async handleIncoming(msg: KutipanIncomingMessage, now = new Date()): Promise<void> {
    // M4 + N9 + 057-review-3 #2: Claim message_id atomically FIRST (onConflictDoNothing returning);
    // delete claim on throw so a retry can succeed, preventing concurrent duplicate races.
    if (msg.message_id) {
      const claimed = this.hub.db
        .insert(kutipanProcessedMessages)
        .values({ message_id: msg.message_id, processed_at: now.toISOString() })
        .onConflictDoNothing()
        .returning({ message_id: kutipanProcessedMessages.message_id })
        .get();
      if (!claimed) return;
    }

    try {
      if (msg.is_group) {
        await this.#handleGroupMessage(msg, now);
      } else {
        await this.#handleDmMessage(msg, now);
      }
    } catch (err) {
      if (msg.message_id) {
        this.hub.db.delete(kutipanProcessedMessages).where(eq(kutipanProcessedMessages.message_id, msg.message_id)).run();
      }
      throw err;
    }

    if (msg.message_id) {
      const cutoff = new Date(now.getTime() - 14 * 86_400_000).toISOString();
      this.hub.db.delete(kutipanProcessedMessages).where(lt(kutipanProcessedMessages.processed_at, cutoff)).run();
    }
  }

  async #handleGroupMessage(msg: KutipanIncomingMessage, now: Date): Promise<void> {
    if (!msg.media) return;
    const cols = this.hub.db
      .select()
      .from(collections)
      .where(and(eq(collections.group_jid, msg.chat_jid), eq(collections.enabled, true)))
      .all()
      .filter((c) => !c.paused);
    if (!cols.length) return;

    // 057-review-3 Should-fix: reply to sender on unsupported media format instead of only logging
    const mediaType = (msg.media.content_type || "").split(";")[0]!.trim().toLowerCase();
    const isSupportedReceipt =
      mediaType === "image/jpeg" ||
      mediaType === "image/jpg" ||
      mediaType === "image/png" ||
      mediaType === "image/webp" ||
      mediaType === "application/pdf";
    if (!isSupportedReceipt) {
      // 057-review-4 L2: Route through #sendMemberDm so test_mode, STOP (opt_out), and daily DM cap are honoured
      const firstCol = this.#toColView(cols[0]!);
      const unsupportedText = "Format fail tidak disokong — sila hantar screenshot resit (PNG/JPG/WebP) atau fail PDF sahaja 🙏";
      const allMembers = this.hub.db
        .select()
        .from(collectionMembers)
        .where(eq(collectionMembers.collection_id, firstCol.id))
        .all();
      const normSenderPhone = msg.sender_phone ? normalizeMsisdn(msg.sender_phone) : null;
      const normSenderLid = msg.sender_lid ? normalizeLid(msg.sender_lid) : null;
      const matched = allMembers.find(
        (m) =>
          (normSenderPhone && m.phone && normalizeMsisdn(m.phone) === normSenderPhone) ||
          (normSenderLid && m.lid && normalizeLid(m.lid) === normSenderLid),
      );
      if (matched?.dm_opt_out) return;
      if (msg.sender_phone) {
        const dmSent = await this.#sendMemberDm(
          firstCol,
          { name: matched?.name || msg.push_name || "Ahli", phone: msg.sender_phone },
          unsupportedText,
          now,
        ).catch(() => false);
        if (!dmSent && firstCol.options.test_mode && this.transport && this.hasSendBudget(now.getTime())) {
          await this.transport.sendText(msg.chat_jid, `[UJIAN] ${unsupportedText}`).catch(() => {});
          this.#recordSent(now.getTime());
        }
      } else if (this.transport && this.hasSendBudget(now.getTime())) {
        const groupText = firstCol.options.test_mode ? `[UJIAN] ${unsupportedText}` : unsupportedText;
        await this.transport.sendText(msg.chat_jid, groupText).catch(() => {});
        this.#recordSent(now.getTime());
      }
      return;
    }

    const bytes = new Uint8Array(Buffer.from(msg.media.base64, "base64"));
    const receiptHash = createHash("sha256").update(bytes).digest("hex");
    const upload = this.hub.publisher.saveUpload(msg.media.name || "receipt.jpg", msg.media.content_type, bytes, cols[0]!.workspace_id);
    this.#trackReceiptUpload(upload.id, now.toISOString());

    // Extract receipt fields via vision / PDF reader
    let extracted: ReceiptExtraction;
    let readerFailed = false;
    try {
      extracted = this.readReceipt
        ? await this.readReceipt({ workspace_id: cols[0]!.workspace_id, content_type: msg.media.content_type, bytes, name: msg.media.name })
        : ReceiptExtraction.parse({ amount: null, date_time: null, recipient_name: null, recipient_account_last4: null, sender_name: null, bank_or_app: null, ref_no: null, status_text: null, looks_edited: false });
    } catch {
      readerFailed = true;
      extracted = ReceiptExtraction.parse({ amount: null, date_time: null, recipient_name: null, recipient_account_last4: null, sender_name: null, bank_or_app: null, ref_no: null, status_text: null, looks_edited: false });
    }

    // M5: Non-receipt photo (reader succeeded and found no amount, no ref, no status) -> clean up & ignore
    const isEmptyNonReceipt =
      !readerFailed &&
      this.readReceipt !== null &&
      extracted.amount === null &&
      !extracted.ref_no &&
      !extracted.status_text &&
      !extracted.looks_edited;
    if (isEmptyNonReceipt) {
      const anyReact = cols.some((c) => this.#toColView(c).options.group_react);
      if (anyReact && this.transport && this.hasSendBudget(now.getTime())) {
        await this.transport.react(msg.chat_jid, msg.message_key, "").catch(() => {});
        this.#recordSent(now.getTime());
      }
      this.#deleteUploadAndFile(upload.id);
      return;
    }

    const amountSen = extracted.amount !== null && Number.isFinite(extracted.amount) ? Math.round(extracted.amount * 100) : null;
    const matched = matchCollectionForReceipt(
      cols.map((c) => this.#toColView(c)),
      amountSen,
      msg.text,
    );

    if (matched.kind === "none") return;

    // L10: Use the matched collection's `group_react` (not cols[0]'s) for ⏳
    const reactEnabled =
      matched.kind === "matched"
        ? matched.collection.options.group_react
        : matched.candidates.some((c) => c.options.group_react);
    if (reactEnabled && this.transport && this.hasSendBudget(now.getTime())) {
      await this.transport.react(msg.chat_jid, msg.message_key, "⏳").catch(() => {});
      this.#recordSent(now.getTime());
    }

    if (matched.kind === "ambiguous") {
      if (reactEnabled && this.transport && this.hasSendBudget(now.getTime())) {
        await this.transport.react(msg.chat_jid, msg.message_key, "❓").catch(() => {});
        this.#recordSent(now.getTime());
      }
      const firstCandRow = cols.find((c) => c.id === matched.candidates[0]!.id) ?? cols[0]!;
      const firstPeriod = this.ensureCurrentPeriod(firstCandRow.id, now);
      const allMems = this.hub.db.select().from(collectionMembers).where(eq(collectionMembers.collection_id, firstCandRow.id)).all().map((m) => this.#toMemberView(m));
      let memberId = matchMemberBySender({ phone: msg.sender_phone, lid: msg.sender_lid }, allMems)?.id;
      if (!memberId) {
        const placeholder = this.hub.db
          .insert(collectionMembers)
          .values({
            id: newId("kmb"),
            collection_id: firstCandRow.id,
            name: msg.push_name || (msg.sender_phone ? maskMsisdn(msg.sender_phone) : "Pengirim"),
            phone: msg.sender_phone ? (normalizeMsisdn(msg.sender_phone) ?? "") : "",
            lid: normalizeLid(msg.sender_lid),
            active: false,
          })
          .returning()
          .get();
        memberId = placeholder.id;
      }
      const pendingPay = this.hub.db
        .insert(collectionPayments)
        .values({
          id: newId("kpy"),
          period_id: firstPeriod.id,
          member_id: memberId,
          status: "pending_review",
          amount_sen: amountSen ?? 0,
          ref_no: extracted.ref_no,
          receipt_upload_id: upload.id,
          receipt_hash: receiptHash,
          extracted,
          confidence: 0.4,
          decided_by: "ai",
          note: "Kutipan tidak pasti — pilih kutipan",
        })
        .returning()
        .get();

      const listStr = matched.candidates.map((c, i) => `${i + 1} = ${c.name}`).join(", ");
      const who = msg.sender_phone ? maskMsisdn(msg.sender_phone) : msg.push_name || "Ahli";
      const dmText = `${who} hantar resit ${amountSen ? formatMoney(amountSen) : "(jumlah tidak pasti)"} dalam group yang ada ${matched.candidates.length} kutipan. Untuk yang mana? Balas ${listStr}`;
      await this.#notifyAdminsReview(
        firstCandRow,
        {
          kind: "ambiguous_collection",
          period_id: firstPeriod.id,
          payment_id: pendingPay.id,
          sender_phone: msg.sender_phone,
          sender_lid: msg.sender_lid,
          push_name: msg.push_name,
          caption: msg.text,
          amount_sen: amountSen ?? 0,
          ref_no: extracted.ref_no,
          receipt_upload_id: upload.id,
          receipt_upload_path: upload.path,
          receipt_hash: receiptHash,
          extracted,
          group_jid: msg.chat_jid,
          group_msg_key: msg.message_key,
          candidate_collection_ids: matched.candidates.map((c) => c.id),
        },
        dmText,
        upload.path,
      );
      return;
    }

    const colRow = cols.find((c) => c.id === matched.collection.id)!;
    await this.#processReceiptForCollection(colRow, {
      sender_phone: msg.sender_phone,
      sender_lid: msg.sender_lid,
      push_name: msg.push_name,
      caption: msg.text,
      chat_jid: msg.chat_jid,
      message_key: msg.message_key,
      extracted,
      receiptHash,
      uploadId: upload.id,
      uploadPath: upload.path,
    }, now);
  }

  async #processReceiptForCollection(
    colRow: typeof collections.$inferSelect,
    ctx: {
      sender_phone: string | null;
      sender_lid: string | null;
      push_name: string | null;
      caption: string;
      chat_jid: string;
      message_key: Record<string, unknown> | null;
      extracted: ReceiptExtraction;
      receiptHash: string | null;
      uploadId: string | null;
      uploadPath?: string | null;
    },
    now: Date,
  ): Promise<{ decision: "paid" | "review"; memberName?: string }> {
    const col = this.#toColView(colRow);
    const period = this.ensureCurrentPeriod(col.id, now);
    const allMems = this.hub.db.select().from(collectionMembers).where(eq(collectionMembers.collection_id, col.id)).all().map((m) => this.#toMemberView(m));
    const senderMember = matchMemberBySender({ phone: ctx.sender_phone, lid: ctx.sender_lid }, allMems);
    this.#rememberMemberLid(senderMember, ctx.sender_lid);

    const untrustedWarning = memoryContentProblem(
      [ctx.extracted.recipient_name, ctx.extracted.sender_name, ctx.extracted.bank_or_app, ctx.extracted.ref_no, ctx.extracted.status_text].filter(Boolean).join(" "),
    );
    const amountSen = ctx.extracted.amount !== null && Number.isFinite(ctx.extracted.amount) ? Math.round(ctx.extracted.amount * 100) : null;

    const allPeriodIds = this.hub.db.select({ id: collectionPeriods.id }).from(collectionPeriods).where(eq(collectionPeriods.collection_id, col.id)).all().map((p) => p.id);
    const allPays = allPeriodIds.length
      ? this.hub.db.select().from(collectionPayments).where(inArray(collectionPayments.period_id, allPeriodIds)).all()
      : [];
    const usedRefNos = new Set(allPays.filter((p) => p.status !== "rejected" && p.ref_no).map((p) => p.ref_no!.trim().toLowerCase()));
    const usedHashes = new Set(allPays.filter((p) => p.status !== "rejected" && p.receipt_hash).map((p) => p.receipt_hash!));
    const periodPayments = allPays.filter((p) => p.period_id === period.id).map((p) => this.#toPaymentView(p));

    const result = matchReceipt(ctx.extracted, col, senderMember, period, { usedRefNos, usedHashes, periodPayments, allMembers: allMems }, {
      receiptHash: ctx.receiptHash ?? undefined,
      caption: ctx.caption,
      now,
    });

    if (untrustedWarning) {
      result.decision = "review";
      result.reasons.push(`amaran kandungan resit: ${untrustedWarning}`);
    }

    if (result.decision === "paid" && result.targetMemberIds.length > 0) {
      const paidAt = now.toISOString();
      const perMemberAmount = Math.round((amountSen ?? col.amount_sen) / result.targetMemberIds.length);
      for (const targetId of result.targetMemberIds) {
        this.hub.db
          .insert(collectionPayments)
          .values({
            id: newId("kpy"),
            period_id: period.id,
            member_id: targetId,
            paid_by_member_id: senderMember && senderMember.id !== targetId ? senderMember.id : null,
            status: "paid",
            amount_sen: perMemberAmount,
            paid_at: paidAt,
            ref_no: ctx.extracted.ref_no,
            receipt_upload_id: ctx.uploadId,
            receipt_hash: ctx.receiptHash,
            extracted: ctx.extracted,
            confidence: 0.95,
            decided_by: "ai",
            note: result.senderNameNote,
          })
          .run();
        if (result.monthsCovered > 1) {
          const mRow = this.hub.db.select().from(collectionMembers).where(eq(collectionMembers.id, targetId)).get();
          const base = mRow?.paid_until && mRow.paid_until > period.due_date ? mRow.paid_until : period.due_date;
          const nextUntil = addMonthsToDueDate(base, result.monthsCovered - 1, col.due_day);
          this.hub.db.update(collectionMembers).set({ paid_until: nextUntil }).where(eq(collectionMembers.id, targetId)).run();
        }
      }
      if (col.options.group_react && this.transport && ctx.message_key && this.hasSendBudget(now.getTime())) {
        await this.transport.react(ctx.chat_jid, ctx.message_key, "✅").catch(() => {});
        this.#recordSent(now.getTime());
      }
      if (col.options.thank_you_dm && senderMember?.phone && canDmMember(senderMember, col.options)) {
        await this.#sendMemberDm(
          col,
          { name: senderMember.name, phone: senderMember.phone },
          `Terima kasih ${senderMember.name}! Bayaran *${col.name}* (${formatMoney(amountSen ?? col.amount_sen, col.currency)}) telah disahkan ✅`,
          now,
        ).catch(() => {});
      }
      this.scheduleStatusList(col.id, now.getTime());
      return { decision: "paid", memberName: senderMember?.name };
    }

    // Review path
    if (col.options.group_react && this.transport && ctx.message_key && this.hasSendBudget(now.getTime())) {
      await this.transport.react(ctx.chat_jid, ctx.message_key, "❓").catch(() => {});
      this.#recordSent(now.getTime());
    }

    if (!senderMember) {
      // M3 + N7: Reuse existing inactive placeholder for the same sender (phone/LID) or create one
      const normPhone = ctx.sender_phone ? (normalizeMsisdn(ctx.sender_phone) ?? "") : "";
      const normLid = normalizeLid(ctx.sender_lid);
      const existingInactive = allMems.find(
        (m) => !m.active && ((normPhone && m.phone === normPhone) || (normLid && m.lid === normLid)),
      );
      const placeholder = existingInactive
        ? existingInactive
        : this.hub.db
            .insert(collectionMembers)
            .values({
              id: newId("kmb"),
              collection_id: col.id,
              name: ctx.push_name || (ctx.sender_phone ? maskMsisdn(ctx.sender_phone) : "Pengirim Tidak Dikenali"),
              phone: normPhone,
              lid: normLid,
              active: false,
            })
            .returning()
            .get();
      const payRow = this.hub.db
        .insert(collectionPayments)
        .values({
          id: newId("kpy"),
          period_id: period.id,
          member_id: placeholder.id,
          status: "pending_review",
          amount_sen: amountSen ?? col.amount_sen,
          ref_no: ctx.extracted.ref_no,
          receipt_upload_id: ctx.uploadId,
          receipt_hash: ctx.receiptHash,
          extracted: ctx.extracted,
          confidence: 0.4,
          decided_by: "ai",
          note: "Pengirim tidak dikenali (belum dalam senarai ahli)",
        })
        .returning()
        .get();

      // Task 083: never expose raw LID in DM / Telegram text; add option 3 n to link to an existing active member
      const senderLabel = ctx.sender_phone
        ? `${maskMsisdn(ctx.sender_phone)}${ctx.push_name ? ` (nama WA: ${ctx.push_name})` : ""}`
        : `nama WA: ${ctx.push_name || "tidak dikenali"} (nombor tak dikongsi WhatsApp)`;
      const activeMembers = this.hub.db
        .select()
        .from(collectionMembers)
        .where(and(eq(collectionMembers.collection_id, col.id), eq(collectionMembers.active, true)))
        .all();
      const memberOptions = activeMembers.length
        ? `\n3 = ini ahli sedia ada → pilih nombor (balas cth. "3 1"):\n${activeMembers.map((m, i) => `${i + 1}. ${m.name}`).join("\n")}`
        : "";
      const dmText = `${senderLabel} hantar resit ${amountSen ? formatMoney(amountSen, col.currency) : "(tiada jumlah)"} untuk *${col.name}*. Balas 1 = tambah sebagai ahli + sah, 2 = abaikan${memberOptions}`;
      await this.#notifyAdminsReview(
        colRow,
        {
          kind: "unknown_sender",
          period_id: period.id,
          payment_id: payRow.id,
          sender_phone: ctx.sender_phone,
          sender_lid: ctx.sender_lid,
          push_name: ctx.push_name,
          amount_sen: amountSen ?? col.amount_sen,
          ref_no: ctx.extracted.ref_no,
          receipt_upload_id: ctx.uploadId,
          receipt_upload_path: ctx.uploadPath ?? null,
          receipt_hash: ctx.receiptHash,
          extracted: ctx.extracted,
          group_jid: ctx.chat_jid,
          group_msg_key: ctx.message_key,
          candidate_member_ids: activeMembers.map((m) => m.id),
        },
        dmText,
        ctx.uploadPath ?? undefined,
      );
      return { decision: "review" };
    }

    const payRow = this.hub.db
      .insert(collectionPayments)
      .values({
        id: newId("kpy"),
        period_id: period.id,
        member_id: senderMember.id,
        status: "pending_review",
        amount_sen: amountSen ?? 0,
        ref_no: ctx.extracted.ref_no,
        receipt_upload_id: ctx.uploadId,
        receipt_hash: ctx.receiptHash,
        extracted: ctx.extracted,
        confidence: 0.5,
        decided_by: "ai",
        note: [...result.reasons, ...(result.senderNameNote ? [result.senderNameNote] : [])].join("; "),
      })
      .returning()
      .get();

    const dmText = `${senderMember.name} hantar resit ${amountSen ? formatMoney(amountSen, col.currency) : "(tiada jumlah)"} (patut ${formatMoney(col.amount_sen, col.currency)}) untuk *${col.name}*. Sebab: ${result.reasons.join("; ")}. Balas 1 = sah, 2 = tolak, 3 = sah untuk bulan depan`;
    await this.#notifyAdminsReview(
      colRow,
      {
        kind: "receipt_review",
        period_id: period.id,
        payment_id: payRow.id,
        sender_phone: ctx.sender_phone,
        sender_lid: ctx.sender_lid,
        push_name: ctx.push_name,
        amount_sen: amountSen ?? col.amount_sen,
        ref_no: ctx.extracted.ref_no,
        receipt_upload_id: ctx.uploadId,
        receipt_upload_path: ctx.uploadPath ?? null,
        receipt_hash: ctx.receiptHash,
        extracted: ctx.extracted,
        group_jid: ctx.chat_jid,
        group_msg_key: ctx.message_key,
      },
      dmText,
      ctx.uploadPath ?? undefined,
    );
    return { decision: "review", memberName: senderMember.name };
  }

  async #notifyAdminsReview(
    colRow: typeof collections.$inferSelect,
    review: Omit<PendingAdminReview, "id" | "workspace_id" | "collection_id" | "admin_msg_ids" | "created_at" | "resolved">,
    dmText: string,
    receiptRelPath?: string,
  ): Promise<void> {
    const col = this.#toColView(colRow);
    const adminMsgIds: Record<string, string> = {};
    if (col.options.admin_review_dm && this.transport) {
      const fullPath = receiptRelPath ? `${this.hub.config.filesDir}/${receiptRelPath}` : undefined;
      for (const a of col.admins) {
        const norm = normalizeMsisdn(a);
        if (!norm) continue;
        if (!this.hasSendBudget()) break;
        try {
          const sent = await this.transport.sendText(userJid(norm), dmText, fullPath ? { image_path: fullPath } : undefined);
          this.#recordSent();
          if (sent.message_id) adminMsgIds[norm] = sent.message_id;
        } catch {
          /* continue to next admin */
        }
      }
    }
    const all = this.#getSetting<PendingAdminReview[]>(REVIEWS_KEY, []).filter((r) => Date.now() - r.created_at < REVIEW_TTL_MS);
    all.push({
      ...review,
      id: newId("krv"),
      workspace_id: colRow.workspace_id,
      collection_id: colRow.id,
      admin_msg_ids: adminMsgIds,
      created_at: Date.now(),
      resolved: false,
    });
    this.#setSetting(REVIEWS_KEY, all.slice(-100));

    if (col.options.telegram_copy && this.telegramNotify) {
      const safeTg = maskPhonesInText(dmText).replace(/\b[\w.-]+@lid\b/gi, "(nombor tak dikongsi WhatsApp)");
      const tag = col.options.test_mode ? " (ujian)" : "";
      await this.telegramNotify(`💳 Kutipan (${col.name})${tag}:\n${safeTg}`).catch(() => {});
    }
  }

  async #handleDmMessage(msg: KutipanIncomingMessage, now: Date): Promise<void> {
    const senderPhone = msg.sender_phone ? normalizeMsisdn(msg.sender_phone) : null;
    const text = msg.text.trim();
    if (!text) return;

    // Task 084 #1: Record dm_seen_at for any matching member who writes to the bot, and handle STOP / START consent commands
    const allMems = this.hub.db.select().from(collectionMembers).all();
    const senderNormLid = normalizeLid(msg.sender_lid);
    const matchingMembers = allMems.filter(
      (m) => (senderPhone && m.phone && normalizeMsisdn(m.phone) === senderPhone) || (senderNormLid && m.lid && normalizeLid(m.lid) === senderNormLid),
    );
    if (matchingMembers.length) {
      const seenIso = now.toISOString();
      for (const m of matchingMembers) {
        this.hub.db.update(collectionMembers).set({ dm_seen_at: seenIso }).where(eq(collectionMembers.id, m.id)).run();
      }
      const consent = parseConsentCommand(text);
      if (consent === "stop") {
        for (const m of matchingMembers) {
          this.hub.db.update(collectionMembers).set({ dm_opt_out: true }).where(eq(collectionMembers.id, m.id)).run();
        }
        const replyTo = senderPhone ? userJid(senderPhone) : senderNormLid;
        if (replyTo && this.transport && this.hasSendBudget(now.getTime())) {
          await this.transport
            .sendText(replyTo, "Okay, tiada lagi peringatan DM. Group masih dikemas kini. Hantar START untuk sambung.")
            .catch(() => {});
          this.#recordSent(now.getTime());
        }
        return;
      }
      if (consent === "start") {
        for (const m of matchingMembers) {
          this.hub.db.update(collectionMembers).set({ dm_opt_out: false }).where(eq(collectionMembers.id, m.id)).run();
        }
        const replyTo = senderPhone ? userJid(senderPhone) : senderNormLid;
        if (replyTo && this.transport && this.hasSendBudget(now.getTime())) {
          await this.transport
            .sendText(replyTo, "Baik, peringatan DM disambung semula ✅")
            .catch(() => {});
          this.#recordSent(now.getTime());
        }
        return;
      }
    }

    const allCols = this.hub.db.select().from(collections).where(eq(collections.enabled, true)).all();
    const adminCols = senderPhone ? allCols.filter((c) => isCollectionAdmin(senderPhone, c.admins ?? [])) : [];

    // 1. Admin review reply (1..9 for ambiguous_collection, 1/2/3 or "3 <n>" for unknown_sender / receipt_review)
    if (adminCols.length > 0 && senderPhone && /^([1-9]|3\s+\d{1,2})$/.test(text)) {
      const handled = await this.#handleAdminReviewReply(senderPhone, text, msg.quoted_id, now);
      if (handled) return;
    }

    // 2. Admin natural-language command
    if (adminCols.length > 0 && senderPhone) {
      const enabledCmdCols = adminCols.filter((c) => this.#toColView(c).options.admin_dm_commands);
      if (enabledCmdCols.length > 0) {
        await this.#handleAdminCommandDm(senderPhone, text, enabledCmdCols, now);
      }
      return;
    }

    // 3. Member DM "dah bayar" without receipt
    if (/dah\s*bayar|sudah\s*bayar|paid/i.test(text)) {
      for (const colRow of allCols) {
        const col = this.#toColView(colRow);
        if (col.paused || !col.options.member_dm_paid) continue;
        const mems = this.hub.db.select().from(collectionMembers).where(eq(collectionMembers.collection_id, col.id)).all().map((m) => this.#toMemberView(m));
        const m = matchMemberBySender({ phone: senderPhone, lid: msg.sender_lid }, mems);
        if (!m) continue;
        const period = this.ensureCurrentPeriod(col.id, now);
        if (isMemberPaidForPeriod(m, period, this.hub.db.select().from(collectionPayments).where(eq(collectionPayments.period_id, period.id)).all().map((p) => this.#toPaymentView(p)))) {
          continue;
        }
        const payRow = this.hub.db
          .insert(collectionPayments)
          .values({
            id: newId("kpy"),
            period_id: period.id,
            member_id: m.id,
            status: "pending_review",
            amount_sen: col.amount_sen,
            decided_by: "ai",
            note: 'Ahli DM "dah bayar" tanpa resit',
          })
          .returning()
          .get();
        const dmText = `${m.name} DM "dah bayar" (tiada resit) untuk *${col.name}* (${formatMoney(col.amount_sen, col.currency)}). Balas 1 = sah, 2 = tolak, 3 = sah untuk bulan depan`;
        await this.#notifyAdminsReview(
          colRow,
          {
            kind: "receipt_review",
            period_id: period.id,
            payment_id: payRow.id,
            sender_phone: senderPhone,
            sender_lid: msg.sender_lid,
            push_name: msg.push_name,
            amount_sen: col.amount_sen,
            ref_no: null,
            receipt_upload_id: null,
            receipt_hash: null,
            extracted: null,
            group_jid: col.group_jid,
            group_msg_key: null,
          },
          dmText,
        );
      }
    }
  }

  async #handleAdminReviewReply(adminPhone: string, choice: string, quotedId: string | null, now: Date): Promise<boolean> {
    const reviews = this.#getSetting<PendingAdminReview[]>(REVIEWS_KEY, []);
    // L12: By quoted msg id first; without quote, pick the newest OPEN (!resolved) review (fallback to newest resolved for idempotent notice)
    let idx = -1;
    let resolvedFallbackIdx = -1;
    for (let i = reviews.length - 1; i >= 0; i--) {
      const r = reviews[i]!;
      if (now.getTime() - r.created_at > REVIEW_TTL_MS) continue;
      const col = this.hub.db.select().from(collections).where(eq(collections.id, r.collection_id)).get();
      if (!col || !isCollectionAdmin(adminPhone, col.admins ?? [])) continue;
      if (quotedId) {
        if (r.admin_msg_ids[adminPhone] === quotedId) {
          idx = i;
          break;
        }
      } else if (!r.resolved) {
        idx = i;
        break;
      } else if (resolvedFallbackIdx < 0) {
        resolvedFallbackIdx = i;
      }
    }
    if (idx < 0) idx = resolvedFallbackIdx;
    if (idx < 0) return false;
    const rev = reviews[idx]!;
    if (rev.resolved) {
      if (this.hasSendBudget(now.getTime())) {
        await this.transport?.sendText(userJid(adminPhone), "Semakan ini sudah diputuskan sebelum ini.").catch(() => {});
        this.#recordSent(now.getTime());
      }
      return true;
    }

    const colRow = this.hub.db.select().from(collections).where(eq(collections.id, rev.collection_id)).get();
    if (!colRow) return false;
    const col = this.#toColView(colRow);

    // M3: Handle ambiguous_collection choice N -> candidate_collection_ids[N - 1] and re-run matching
    if (rev.kind === "ambiguous_collection") {
      const choiceIdx = Number(choice) - 1;
      const candIds = rev.candidate_collection_ids ?? [];
      const chosenColId = candIds[choiceIdx];
      if (!chosenColId) {
        if (this.hasSendBudget(now.getTime())) {
          await this.transport?.sendText(userJid(adminPhone), `Pilihan tidak sah. Balas 1 hingga ${candIds.length}.`).catch(() => {});
          this.#recordSent(now.getTime());
        }
        return true;
      }
      const chosenRow = this.hub.db.select().from(collections).where(eq(collections.id, chosenColId)).get();
      if (!chosenRow) return false;

      // Remove the temporary pending_review payment created on candidates[0]
      if (rev.payment_id) {
        this.hub.db.delete(collectionPayments).where(eq(collectionPayments.id, rev.payment_id)).run();
      }
      rev.resolved = true;
      this.#setSetting(REVIEWS_KEY, reviews);

      const extracted = rev.extracted ?? ReceiptExtraction.parse({
        amount: rev.amount_sen ? rev.amount_sen / 100 : null,
        date_time: null,
        recipient_name: null,
        recipient_account_last4: null,
        sender_name: null,
        bank_or_app: null,
        ref_no: rev.ref_no,
        status_text: null,
        looks_edited: false,
      });

      const outcome = await this.#processReceiptForCollection(
        chosenRow,
        {
          sender_phone: rev.sender_phone,
          sender_lid: rev.sender_lid,
          push_name: rev.push_name,
          caption: rev.caption ?? "",
          chat_jid: rev.group_jid,
          message_key: rev.group_msg_key,
          extracted,
          receiptHash: rev.receipt_hash,
          uploadId: rev.receipt_upload_id,
          uploadPath: rev.receipt_upload_path ?? null,
        },
        now,
      );
      if (this.hasSendBudget(now.getTime())) {
        const msgText =
          outcome.decision === "paid"
            ? `✅ Resit dipadankan dan disahkan untuk *${chosenRow.name}*.`
            : `❓ Resit dipindahkan ke *${chosenRow.name}* untuk semakan lanjut.`;
        await this.transport?.sendText(userJid(adminPhone), msgText).catch(() => {});
        this.#recordSent(now.getTime());
      }
      return true;
    }

    if (rev.kind === "unknown_sender") {
      const linkMatch = choice.match(/^3\s+(\d{1,2})$/);
      if (linkMatch?.[1]) {
        const candIds = rev.candidate_member_ids ?? [];
        const targetId = candIds[Number(linkMatch[1]) - 1];
        const target = targetId
          ? this.hub.db
              .select()
              .from(collectionMembers)
              .where(and(eq(collectionMembers.id, targetId), eq(collectionMembers.collection_id, col.id)))
              .get()
          : undefined;
        if (!target) {
          if (this.hasSendBudget(now.getTime())) {
            await this.transport
              ?.sendText(
                userJid(adminPhone),
                candIds.length ? `Pilihan tidak sah. Balas 3 diikuti nombor 1 hingga ${candIds.length}.` : "Tiada ahli aktif untuk dipadankan.",
              )
              .catch(() => {});
            this.#recordSent(now.getTime());
          }
          return true;
        }
        const normLid = normalizeLid(rev.sender_lid);
        const normPhone = rev.sender_phone ? (normalizeMsisdn(rev.sender_phone) ?? "") : "";
        // 083-review M2: Never overwrite an existing stored LID on target member
        const linkPatch = {
          ...(!target.lid && normLid ? { lid: normLid } : {}),
          ...(!target.phone && normPhone ? { phone: normPhone } : {}),
        };
        if (Object.keys(linkPatch).length > 0) {
          this.hub.db
            .update(collectionMembers)
            .set(linkPatch)
            .where(eq(collectionMembers.id, target.id))
            .run();
        }

        if (rev.payment_id) {
          const payRow = this.hub.db.select().from(collectionPayments).where(eq(collectionPayments.id, rev.payment_id)).get();
          const oldPlaceholderId = payRow?.member_id && payRow.member_id !== target.id ? payRow.member_id : null;
          this.hub.db
            .update(collectionPayments)
            .set({
              member_id: target.id,
              status: "paid",
              paid_at: now.toISOString(),
              decided_by: "admin",
              note: `Dipadankan ke ahli sedia ada (${target.name}) oleh admin`,
            })
            .where(eq(collectionPayments.id, rev.payment_id))
            .run();
          if (oldPlaceholderId) {
            const oldMem = this.hub.db.select().from(collectionMembers).where(eq(collectionMembers.id, oldPlaceholderId)).get();
            if (oldMem && !oldMem.active) {
              // 083-review M1: Move all other payments from placeholder to target before deleting placeholder
              this.hub.db
                .update(collectionPayments)
                .set({ member_id: target.id })
                .where(eq(collectionPayments.member_id, oldPlaceholderId))
                .run();
              this.hub.db.delete(collectionMembers).where(eq(collectionMembers.id, oldPlaceholderId)).run();
            }
          }
        } else {
          this.hub.db
            .insert(collectionPayments)
            .values({
              id: newId("kpy"),
              period_id: rev.period_id,
              member_id: target.id,
              status: "paid",
              amount_sen: rev.amount_sen || col.amount_sen,
              paid_at: now.toISOString(),
              ref_no: rev.ref_no,
              receipt_upload_id: rev.receipt_upload_id,
              receipt_hash: rev.receipt_hash,
              extracted: rev.extracted,
              decided_by: "admin",
              note: `Dipadankan ke ahli sedia ada (${target.name}) oleh admin`,
            })
            .run();
        }
        void this.syncAllowlist().catch(() => {});
        if (col.options.group_react && rev.group_msg_key && this.hasSendBudget(now.getTime())) {
          await this.transport?.react(rev.group_jid, rev.group_msg_key, "✅").catch(() => {});
          this.#recordSent(now.getTime());
        }
        this.scheduleStatusList(col.id, now.getTime());
        if (this.hasSendBudget(now.getTime())) {
          await this.transport
            ?.sendText(userJid(adminPhone), `✅ Dipadankan ke ${target.name} dan bayaran untuk *${col.name}* disahkan.`)
            .catch(() => {});
          this.#recordSent(now.getTime());
        }
        rev.resolved = true;
        this.#setSetting(REVIEWS_KEY, reviews);
        return true;
      }
      if (choice === "1") {
        if (rev.payment_id) {
          this.decidePayment(colRow.workspace_id, col.id, rev.payment_id, {
            status: "paid",
            note: "Ditambah & disahkan oleh admin",
          });
        } else {
          const added = await this.addMember(colRow.workspace_id, col.id, {
            name: rev.push_name || (rev.sender_phone ? maskMsisdn(rev.sender_phone) : "Ahli Baru"),
            phone: rev.sender_phone ?? "",
            lid: rev.sender_lid,
            active: true,
          });
          this.hub.db
            .insert(collectionPayments)
            .values({
              id: newId("kpy"),
              period_id: rev.period_id,
              member_id: added.id,
              status: "paid",
              amount_sen: rev.amount_sen || col.amount_sen,
              paid_at: now.toISOString(),
              ref_no: rev.ref_no,
              receipt_upload_id: rev.receipt_upload_id,
              receipt_hash: rev.receipt_hash,
              extracted: rev.extracted,
              decided_by: "admin",
              note: "Ditambah & disahkan oleh admin",
            })
            .run();
        }
        if (col.options.group_react && rev.group_msg_key && this.hasSendBudget(now.getTime())) {
          await this.transport?.react(rev.group_jid, rev.group_msg_key, "✅").catch(() => {});
          this.#recordSent(now.getTime());
        }
        this.scheduleStatusList(col.id, now.getTime());
        if (this.hasSendBudget(now.getTime())) {
          await this.transport?.sendText(userJid(adminPhone), `✅ ${rev.push_name || "Ahli"} ditambah ke *${col.name}* dan bayaran disahkan.`).catch(() => {});
          this.#recordSent(now.getTime());
        }
      } else {
        if (rev.payment_id) {
          this.decidePayment(colRow.workspace_id, col.id, rev.payment_id, { status: "rejected", note: "Diabaikan oleh admin" });
        }
        if (this.hasSendBudget(now.getTime())) {
          await this.transport?.sendText(userJid(adminPhone), "Diabaikan.").catch(() => {});
          this.#recordSent(now.getTime());
        }
      }
      rev.resolved = true;
      this.#setSetting(REVIEWS_KEY, reviews);
      return true;
    }

    if (rev.kind === "receipt_review" && rev.payment_id) {
      if (choice === "1") {
        this.decidePayment(colRow.workspace_id, col.id, rev.payment_id, { status: "paid", note: "Disahkan admin via WhatsApp" });
        if (col.options.group_react && rev.group_msg_key && this.hasSendBudget(now.getTime())) {
          await this.transport?.react(rev.group_jid, rev.group_msg_key, "✅").catch(() => {});
          this.#recordSent(now.getTime());
        }
        if (this.hasSendBudget(now.getTime())) {
          await this.transport?.sendText(userJid(adminPhone), `✅ Bayaran untuk *${col.name}* disahkan.`).catch(() => {});
          this.#recordSent(now.getTime());
        }
      } else if (choice === "2") {
        this.decidePayment(colRow.workspace_id, col.id, rev.payment_id, { status: "rejected", note: "Ditolak admin via WhatsApp" });
        if (this.hasSendBudget(now.getTime())) {
          await this.transport?.sendText(userJid(adminPhone), `❌ Bayaran untuk *${col.name}* ditolak.`).catch(() => {});
          this.#recordSent(now.getTime());
        }
      } else if (choice === "3") {
        // M6: Move payment to next month's period; do NOT pay this month
        this.decidePayment(colRow.workspace_id, col.id, rev.payment_id, {
          status: "paid",
          for_next_month: true,
          note: "Disahkan untuk bulan depan oleh admin",
        });
        if (col.options.group_react && rev.group_msg_key && this.hasSendBudget(now.getTime())) {
          await this.transport?.react(rev.group_jid, rev.group_msg_key, "✅").catch(() => {});
          this.#recordSent(now.getTime());
        }
        if (this.hasSendBudget(now.getTime())) {
          await this.transport?.sendText(userJid(adminPhone), `✅ Bayaran untuk *${col.name}* dipindahkan & disahkan untuk bulan depan.`).catch(() => {});
          this.#recordSent(now.getTime());
        }
      }
      rev.resolved = true;
      this.#setSetting(REVIEWS_KEY, reviews);
      return true;
    }

    return false;
  }

  async #handleAdminCommandDm(adminPhone: string, text: string, adminCols: (typeof collections.$inferSelect)[], now: Date): Promise<void> {
    const reply = async (msg: string) => {
      if (!this.hasSendBudget(now.getTime())) return;
      await this.transport?.sendText(userJid(adminPhone), msg).catch(() => {});
      this.#recordSent(now.getTime());
    };

    // "semua: siapa belum bayar?" across all collections
    if (/^semua\s*:/i.test(text) && /siapa|belum/i.test(text)) {
      const blocks = adminCols.map((c) => {
        const period = this.ensureCurrentPeriod(c.id, now);
        const mems = this.hub.db.select().from(collectionMembers).where(and(eq(collectionMembers.collection_id, c.id), eq(collectionMembers.active, true))).all().map((m) => this.#toMemberView(m));
        const pays = this.hub.db.select().from(collectionPayments).where(eq(collectionPayments.period_id, period.id)).all().map((p) => this.#toPaymentView(p));
        const unpaid = mems.filter((m) => !isMemberPaidForPeriod(m, period, pays)).map((m) => m.name);
        return `• *${c.name}*: ${unpaid.length ? unpaid.join(", ") : "semua dah bayar ✅"}`;
      });
      await reply(blocks.join("\n"));
      return;
    }

    // Fast-path regex first, then LLM parser with strict zod schema
    const allMemNames = adminCols.flatMap((c) =>
      this.hub.db.select({ name: collectionMembers.name }).from(collectionMembers).where(eq(collectionMembers.collection_id, c.id)).all().map((m) => m.name),
    );
    const fast = parseAdminCommandFast(text);
    const cmd: AdminCommand =
      fast ??
      (this.parseAdminCommand
        ? await this.parseAdminCommand({
            workspace_id: adminCols[0]!.workspace_id,
            text,
            collections: adminCols.map((c) => c.name),
            members: [...new Set(allMemNames)],
          })
        : { action: "unclear", question: "Maaf, saya tidak faham arahan itu. Cuba cth: 'siapa belum bayar?', 'tambah Mira 0123456789', atau 'hantar senarai'." });

    if (cmd.action === "unclear") {
      await reply(cmd.question);
      return;
    }

    // Resolve target collection when admin has > 1
    let target = adminCols.length === 1 ? adminCols[0]! : null;
    if (!target) {
      const hint = (cmd.collection ?? text).toLowerCase();
      const hits = adminCols.filter((c) => {
        const tokens = c.name.toLowerCase().split(/[^a-z0-9+]+/).filter((t) => t.length >= 3);
        return tokens.some((t) => hint.includes(t));
      });
      if (hits.length === 1) target = hits[0]!;
      else {
        const numbered = adminCols.map((c, i) => `${i + 1}. ${c.name}`).join("\n");
        await reply(`Anda ada ${adminCols.length} kutipan. Nyatakan nama kutipan dulu (cth: "netflix: ${text}"):\n${numbered}`);
        return;
      }
    }

    const col = this.#toColView(target);
    const period = this.ensureCurrentPeriod(col.id, now);
    const mems = this.hub.db.select().from(collectionMembers).where(eq(collectionMembers.collection_id, col.id)).all().map((m) => this.#toMemberView(m));

    switch (cmd.action) {
      case "add_member": {
        const added = await this.addMember(target.workspace_id, col.id, { name: cmd.name, phone: cmd.phone, active: true });
        await reply(`✅ Ditambah ${added.name} (${maskMsisdn(added.phone)}) ke *${col.name}*.`);
        return;
      }
      case "remove_member": {
        const hit = mems.find((m) => m.name.toLowerCase() === cmd.name.toLowerCase() && m.active);
        if (!hit) {
          await reply(`Tiada ahli bernama "${cmd.name}" dalam *${col.name}*.`);
          return;
        }
        await this.updateMember(target.workspace_id, col.id, hit.id, { active: false });
        await reply(`✅ ${hit.name} dikeluarkan daripada *${col.name}*.`);
        return;
      }
      case "who_unpaid": {
        const pays = this.hub.db.select().from(collectionPayments).where(eq(collectionPayments.period_id, period.id)).all().map((p) => this.#toPaymentView(p));
        const unpaid = mems.filter((m) => m.active && !isMemberPaidForPeriod(m, period, pays)).map((m) => m.name);
        await reply(unpaid.length ? `*${col.name}* belum bayar: ${unpaid.join(", ")}` : `*${col.name}*: semua ahli dah bayar ✅`);
        return;
      }
      case "change_amount": {
        await this.update(target.workspace_id, col.id, { amount_sen: cmd.amount_sen });
        await reply(`✅ Jumlah *${col.name}* ditukar kepada ${formatMoney(cmd.amount_sen, col.currency)}.`);
        return;
      }
      case "mark_paid": {
        const hit = mems.find((m) => m.name.toLowerCase() === cmd.name.toLowerCase() && m.active);
        if (!hit) {
          await reply(`Tiada ahli bernama "${cmd.name}" dalam *${col.name}*.`);
          return;
        }
        this.hub.db
          .insert(collectionPayments)
          .values({
            id: newId("kpy"),
            period_id: period.id,
            member_id: hit.id,
            status: "paid",
            amount_sen: col.amount_sen * (cmd.months ?? 1),
            paid_at: now.toISOString(),
            decided_by: "admin",
            note: cmd.note ?? "Ditanda bayar oleh admin",
          })
          .run();
        if (cmd.months && cmd.months > 1) {
          const base = hit.paid_until && hit.paid_until > period.due_date ? hit.paid_until : period.due_date;
          this.hub.db
            .update(collectionMembers)
            .set({ paid_until: addMonthsToDueDate(base, cmd.months - 1, col.due_day) })
            .where(eq(collectionMembers.id, hit.id))
            .run();
        }
        this.scheduleStatusList(col.id, now.getTime());
        await reply(`✅ ${hit.name} ditanda sudah bayar untuk *${col.name}*.`);
        return;
      }
      case "send_list": {
        // L11: Tell admin when the group status list switch is off
        if (!col.options.group_status_list) {
          await reply(`⚠️ Senarai status group untuk *${col.name}* sedang dimatikan. Hidupkan dahulu di halaman /kutipan.`);
          return;
        }
        await this.flushStatusList(col.id, now.getTime(), true);
        await reply(`✅ Senarai *${col.name}* telah dihantar ke group.`);
        return;
      }
      case "pause_reminder": {
        const hit = mems.find((m) => m.name.toLowerCase() === cmd.name.toLowerCase() && m.active);
        if (!hit) {
          await reply(`Tiada ahli bernama "${cmd.name}" dalam *${col.name}*.`);
          return;
        }
        this.hub.db.update(collectionMembers).set({ paused_period: period.period }).where(eq(collectionMembers.id, hit.id)).run();
        await reply(`✅ Peringatan untuk ${hit.name} (*${col.name}*) dihentikan untuk bulan ${period.period}.`);
        return;
      }
      case "pause_collection": {
        await this.update(target.workspace_id, col.id, { paused: true });
        await reply(`⏸️ Kutipan *${col.name}* dijeda (sejarah kekal disimpan).`);
        return;
      }
      case "resume_collection": {
        await this.update(target.workspace_id, col.id, { paused: false });
        await reply(`▶️ Kutipan *${col.name}* disambung semula.`);
        return;
      }
    }
  }

  // ---------------------------------------------------------------- Reminders, Monthly Summaries & 90-Day Privacy Cleanup

  async runReminders(now = new Date()): Promise<{ sent: number; deferred: number; group_nudges: number }> {
    if (!this.transport) return { sent: 0, deferred: 0, group_nudges: 0 };
    const klToday = klDateString(now);

    const remindedStore = this.#getSetting<{ day: string; phones: string[] }>(REMINDED_KEY, { day: klToday, phones: [] });
    const remindedToday = new Set(remindedStore.day === klToday ? remindedStore.phones : []);

    // 1. Drain any reminders deferred from an earlier hour today first (084-review H1: honour test_mode, paused, STOP, and first-week cap)
    let sent = 0;
    const prevDeferred = this.#getSetting<DeferredReminder[]>(DEFERRED_QUEUE_KEY, []).filter(
      (d) => d.day === klToday && !remindedToday.has(d.phone),
    );
    const stillDeferred: DeferredReminder[] = [];
    for (const d of prevDeferred) {
      if (!d.collection_id || !d.member_id) continue; // drop unverifiable legacy entry
      const colRow = this.hub.db.select().from(collections).where(eq(collections.id, d.collection_id)).get();
      if (!colRow || !colRow.enabled || colRow.paused) continue;
      const colView = this.#toColView(colRow);
      // Drop entries whose collection is now in test mode or has dm_reminders disabled
      if (colView.options.test_mode || !colView.options.dm_reminders) continue;
      const memRow = this.hub.db
        .select()
        .from(collectionMembers)
        .where(and(eq(collectionMembers.id, d.member_id), eq(collectionMembers.collection_id, colRow.id), eq(collectionMembers.active, true)))
        .get();
      if (!memRow || !memRow.phone) continue;
      const memView = this.#toMemberView(memRow);
      if (!canDmMember(memView, colView.options)) continue; // honours STOP (dm_opt_out) & consent

      if (!this.hasSendBudget(now.getTime()) || !this.#hasFirstWeekDmBudget(now)) {
        stillDeferred.push(d);
        continue;
      }
      try {
        // 083-review L1: Room-scoped QR lookup (never resolve across rooms)
        const qrPath = this.#resolveQrImagePath(d.qr_upload_id, colRow.workspace_id);
        const ok = await this.#sendMemberDm(
          colView,
          { name: memView.name, phone: memView.phone },
          d.text,
          now,
          qrPath ? { image_path: qrPath } : undefined,
        );
        if (!ok) {
          stillDeferred.push(d);
          continue;
        }
        remindedToday.add(d.phone);
        sent++;
      } catch {
        stillDeferred.push(d);
      }
    }

    const allCols = this.hub.db.select().from(collections).where(eq(collections.enabled, true)).all().filter((c) => !c.paused);
    const items: UnpaidReminderItem[] = [];
    let groupNudges = 0;

    for (const row of allCols) {
      const col = this.#toColView(row);
      if (isQuietHours(col.options.quiet_hours, now)) continue;
      const period = this.ensureCurrentPeriod(col.id, now);

      // L15: When due_day <= 3 and we are near the end of the month, also check next month's period for before-due reminders
      const periodsToCheck: KutipanPeriodView[] = [period];
      const maxBefore = col.options.days_before.length ? Math.max(...col.options.days_before) : 0;
      if (col.due_day <= maxBefore && maxBefore > 0) {
        const nextDue = addMonthsToDueDate(period.due_date, 1, col.due_day);
        const nextDueMs = Date.parse(`${nextDue}T00:00:00+08:00`);
        const todayMs = Date.parse(`${klToday}T00:00:00+08:00`);
        const daysUntilNext = Math.round((nextDueMs - todayMs) / 86_400_000);
        if (daysUntilNext > 0 && daysUntilNext <= maxBefore) {
          periodsToCheck.push(this.#ensurePeriodRow(col.id, nextDue.slice(0, 7), nextDue));
        }
      }

      const memRows = this.hub.db.select().from(collectionMembers).where(and(eq(collectionMembers.collection_id, col.id), eq(collectionMembers.active, true))).all();

      for (const p of periodsToCheck) {
        const pays = this.hub.db.select().from(collectionPayments).where(eq(collectionPayments.period_id, p.id)).all().map((pay) => this.#toPaymentView(pay));

        // Optional due-day group nudge
        if (col.options.group_due_nudge && col.group_jid && p.due_date === klToday && this.hasSendBudget(now.getTime())) {
          const pRow = this.hub.db.select().from(collectionPeriods).where(eq(collectionPeriods.id, p.id)).get();
          if (pRow && !pRow.nudge_sent_at) {
            const unpaidCount = memRows.filter((m) => !isMemberPaidForPeriod(this.#toMemberView(m), p, pays)).length;
            if (unpaidCount > 0) {
              const nudgeBase = `⏰ Peringatan mesra: hari ini tarikh akhir kutipan *${col.name}* (${formatMoney(col.amount_sen, col.currency)}). Masih ada ${unpaidCount} ahli belum hantar resit 🙏`;
              await this.transport.sendText(col.group_jid, col.options.test_mode ? `[UJIAN] ${nudgeBase}` : nudgeBase).catch(() => {});
              this.#recordSent(now.getTime());
              this.hub.db.update(collectionPeriods).set({ nudge_sent_at: now.toISOString() }).where(eq(collectionPeriods.id, p.id)).run();
              groupNudges++;
            }
          }
        }

        if (!col.options.dm_reminders) continue;
        if (!isReminderDay(p.due_date, col.options, now)) continue;

        for (const mRow of memRows) {
          if (!mRow.phone) continue;
          if (mRow.paused_period === p.period) continue;
          const m = this.#toMemberView(mRow);
          if (isMemberPaidForPeriod(m, p, pays)) continue;
          // Task 084 #1: Only DM a member if not opted out AND (intro sent OR member wrote to bot before)
          if (!canDmMember(m, col.options)) continue;
          items.push({
            collectionId: col.id,
            collectionName: col.name,
            memberId: m.id,
            memberName: m.name,
            phone: m.phone,
            amountSen: col.amount_sen,
            currency: col.currency,
            dueDate: p.due_date,
            payeeLine: formatPayeeLine(col),
            merge: col.options.merge_reminders,
            qrUploadId: col.options.send_qr !== false ? (col.options.pay_accounts.find((a) => a.qr_upload_id)?.qr_upload_id ?? null) : null,
          });
        }
      }
    }

    const colById = new Map(allCols.map((c) => [c.id, this.#toColView(c)]));
    const wsByColId = new Map(allCols.map((c) => [c.id, c.workspace_id]));

    // 084-review L1: Plan live and test_mode reminder items SEPARATELY so a live DM is never bundled into an owner test DM
    const liveItems = items.filter((i) => !colById.get(i.collectionId)?.options.test_mode);
    const testItems = items.filter((i) => Boolean(colById.get(i.collectionId)?.options.test_mode));

    const sentLog = this.#getSetting<number[]>(SENT_LOG_KEY, []);
    const livePlan = planReminderDms(liveItems, {
      remindedPhonesToday: remindedToday,
      sentTimestampsLastHour: sentLog,
      nowMs: now.getTime(),
    });
    const testPlan = planReminderDms(testItems, {
      remindedPhonesToday: new Set<string>(),
      sentTimestampsLastHour: sentLog,
      nowMs: now.getTime(),
    });

    for (const dm of livePlan.sendNow) {
      const dmQrItem = dm.items.find((i) => i.qrUploadId);
      const dmQrId = dmQrItem?.qrUploadId ?? null;
      const firstItem = dm.items[0];
      const firstCol = firstItem ? colById.get(firstItem.collectionId) : undefined;
      const qrWs = dmQrItem ? wsByColId.get(dmQrItem.collectionId) : firstItem ? wsByColId.get(firstItem.collectionId) : undefined;
      const deferredEntry: DeferredReminder = {
        day: klToday,
        phone: dm.phone,
        text: dm.text,
        qr_upload_id: dmQrId,
        workspace_id: qrWs ?? null,
        collection_id: firstItem?.collectionId ?? null,
        member_id: firstItem?.memberId ?? null,
      };
      if (!firstCol || !this.hasSendBudget(now.getTime()) || !this.#hasFirstWeekDmBudget(now)) {
        stillDeferred.push(deferredEntry);
        continue;
      }
      try {
        const qrPath = qrWs ? this.#resolveQrImagePath(dmQrId, qrWs) : undefined;
        const ok = await this.#sendMemberDm(
          firstCol,
          { name: firstItem?.memberName ?? "Ahli", phone: dm.phone },
          dm.text,
          now,
          qrPath ? { image_path: qrPath } : undefined,
        );
        if (!ok) {
          stillDeferred.push(deferredEntry);
          continue;
        }
        remindedToday.add(dm.phone);
        sent++;
      } catch {
        stillDeferred.push(deferredEntry);
      }
    }

    for (const dm of livePlan.deferred) {
      const dmQrItem = dm.items.find((i) => i.qrUploadId);
      const dmQrId = dmQrItem?.qrUploadId ?? null;
      const firstItem = dm.items[0];
      const qrWs = dmQrItem ? wsByColId.get(dmQrItem.collectionId) : firstItem ? wsByColId.get(firstItem.collectionId) : undefined;
      if (!stillDeferred.some((d) => d.phone === dm.phone)) {
        stillDeferred.push({
          day: klToday,
          phone: dm.phone,
          text: dm.text,
          qr_upload_id: dmQrId,
          workspace_id: qrWs ?? null,
          collection_id: firstItem?.collectionId ?? null,
          member_id: firstItem?.memberId ?? null,
        });
      }
    }

    // Test-mode reminders: route to owner/room admin via #sendMemberDm, never defer into real-member queue
    for (const dm of testPlan.sendNow) {
      const dmQrItem = dm.items.find((i) => i.qrUploadId);
      const dmQrId = dmQrItem?.qrUploadId ?? null;
      const firstItem = dm.items[0];
      const firstCol = firstItem ? colById.get(firstItem.collectionId) : undefined;
      const qrWs = dmQrItem ? wsByColId.get(dmQrItem.collectionId) : firstItem ? wsByColId.get(firstItem.collectionId) : undefined;
      if (!firstCol) continue;
      try {
        const qrPath = qrWs ? this.#resolveQrImagePath(dmQrId, qrWs) : undefined;
        const ok = await this.#sendMemberDm(
          firstCol,
          { name: firstItem?.memberName ?? "Ahli", phone: dm.phone },
          dm.text,
          now,
          qrPath ? { image_path: qrPath } : undefined,
        );
        if (ok) sent++;
      } catch {
        /* non-fatal in test mode */
      }
    }

    this.#setSetting(REMINDED_KEY, { day: klToday, phones: [...remindedToday] });
    this.#setSetting(DEFERRED_QUEUE_KEY, stillDeferred);
    this.#setSetting(DEFERRED_KEY, stillDeferred.length);
    return { sent, deferred: stillDeferred.length, group_nudges: groupNudges };
  }

  async runMonthlySummaries(now = new Date()): Promise<number> {
    const klToday = klDateString(now);
    const allCols = this.hub.db.select().from(collections).where(eq(collections.enabled, true)).all().filter((c) => !c.paused);
    let sent = 0;

    for (const row of allCols) {
      const col = this.#toColView(row);
      // N1 + 057-review-3 #4: Summarize ONLY the latest unsummarized period whose due_date < klToday;
      // mark any older unsent periods as sent without sending so deploy never spams a backlog.
      const candidatePeriods = this.hub.db
        .select()
        .from(collectionPeriods)
        .where(and(eq(collectionPeriods.collection_id, col.id), lt(collectionPeriods.due_date, klToday)))
        .all()
        .filter((p) => !p.summary_sent_at)
        .sort((a, b) => b.due_date.localeCompare(a.due_date));

      if (!candidatePeriods.length) continue;

      const [latestPeriod, ...olderPeriods] = candidatePeriods;
      for (const oldP of olderPeriods) {
        this.hub.db.update(collectionPeriods).set({ summary_sent_at: now.toISOString() }).where(eq(collectionPeriods.id, oldP.id)).run();
      }

      if (latestPeriod) {
        const pRow = latestPeriod;
        const mems = this.hub.db
          .select()
          .from(collectionMembers)
          .where(and(eq(collectionMembers.collection_id, col.id), eq(collectionMembers.active, true)))
          .all()
          .map((m) => this.#toMemberView(m));
        const pays = this.hub.db
          .select()
          .from(collectionPayments)
          .where(eq(collectionPayments.period_id, pRow.id))
          .all()
          .map((p) => this.#toPaymentView(p));
        const paidCount = mems.filter((m) => isMemberPaidForPeriod(m, pRow, pays)).length;
        const unpaid = mems.filter((m) => !isMemberPaidForPeriod(m, pRow, pays)).map((m) => m.name);
        const summary = `📊 Ringkasan *${col.name}* (${pRow.period}): ${paidCount}/${mems.length} dah bayar${unpaid.length ? `, belum: ${unpaid.join(", ")}` : " — semua selesai ✅"}`;

        if (col.options.monthly_summary_dm && this.transport) {
          for (const a of col.admins) {
            const norm = normalizeMsisdn(a);
            if (!norm || !this.hasSendBudget(now.getTime())) continue;
            await this.transport.sendText(userJid(norm), summary).catch(() => {});
            this.#recordSent(now.getTime());
          }
        }
        if (col.options.telegram_copy && this.telegramNotify) {
          const tag = col.options.test_mode ? " (ujian)" : "";
          await this.telegramNotify(`${summary}${tag}`).catch(() => {});
        }
        this.hub.db.update(collectionPeriods).set({ summary_sent_at: now.toISOString() }).where(eq(collectionPeriods.id, pRow.id)).run();
        sent++;
      }
    }
    return sent;
  }

  /** M9: Auto-delete receipt upload files (on disk + DB) older than 90 days, including orphan receipt uploads. Never purges payment QR uploads (Task 083). */
  purgeOldReceipts(now = new Date()): number {
    const cutoffIso = new Date(now.getTime() - KUTIPAN_RECEIPT_RETENTION_DAYS * 86_400_000).toISOString();
    const purgedIds = new Set<string>();

    // Task 083: Collect all payment QR upload IDs across collections so they are NEVER purged
    const protectedQrIds = new Set<string>();
    for (const colRow of this.hub.db.select({ options: collections.options }).from(collections).all()) {
      const opts = CollectionOptions.parse(colRow.options ?? {});
      for (const acc of opts.pay_accounts) {
        if (acc.qr_upload_id) protectedQrIds.add(acc.qr_upload_id);
      }
    }

    // 1. Payment-linked receipt uploads older than 90 days
    const oldPays = this.hub.db
      .select()
      .from(collectionPayments)
      .where(lt(collectionPayments.created_at, cutoffIso))
      .all()
      .filter((p) => p.receipt_upload_id);
    for (const p of oldPays) {
      if (p.receipt_upload_id && !protectedQrIds.has(p.receipt_upload_id)) {
        this.#deleteUploadAndFile(p.receipt_upload_id);
        this.hub.db.update(collectionPayments).set({ receipt_upload_id: null }).where(eq(collectionPayments.id, p.id)).run();
        purgedIds.add(p.receipt_upload_id);
      }
    }

    // 2. Orphan Kutipan receipt uploads (no payment row, e.g. ignored/review) older than 90 days
    const tracked = this.#getSetting<TrackedReceiptUpload[]>(RECEIPT_UPLOADS_KEY, []);
    const remaining: TrackedReceiptUpload[] = [];
    for (const item of tracked) {
      if (purgedIds.has(item.id)) continue;
      if (protectedQrIds.has(item.id)) {
        remaining.push(item);
        continue;
      }
      if (item.created_at < cutoffIso) {
        const exists = this.hub.db.select({ id: uploads.id }).from(uploads).where(eq(uploads.id, item.id)).get();
        if (exists) {
          this.#deleteUploadAndFile(item.id);
          purgedIds.add(item.id);
        }
      } else {
        remaining.push(item);
      }
    }
    this.#setSetting(RECEIPT_UPLOADS_KEY, remaining);
    return purgedIds.size;
  }
}
