import { existsSync, unlinkSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { and, asc, count, desc, eq, inArray, isNull, lt, ne } from "drizzle-orm";
import { z } from "zod";
import type { Hub } from "./core.ts";
import { boothActions, boothAssets, boothLogs, boothPairingCodes, boothPhotos, booths, uploads } from "./db/schema.ts";
import { shareKeyHash } from "./boothShare.ts";
import { hashToken, normalizeCode, pairingCode, randomToken } from "./crypto.ts";
import { HttpError, newId } from "./repo.ts";

/**
 * Photobooth remote control + monitoring (owner request, 2026-12-22).
 *
 * The booth tablet (Flutter app, `lib/core/remote/booth_link.dart`) is the only client of the
 * `/api/booth/pair|sync|photos` routes; the owner manages booths from the web page `/booth`.
 * The tablet always works offline on its own settings; this is an optional extra.
 *
 * Settings sync is two-way with a revision number: whichever side changed since the last sync
 * sends its copy; when both changed, the most recent change wins (`decideSync`). Counters
 * (sessions, prints, media used) belong to the tablet and are never overwritten by the hub.
 */

export const BOOTH_PROTOCOL = 1;
const PAIRING_TTL_MS = 10 * 60 * 1000;
/** A booth that has not synced for this long is shown offline (it polls every 15 s). */
export const BOOTH_ONLINE_MS = 60_000;
export const BOOTH_POLL_SECONDS = 15;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
/** A full print (300 dpi JPEG) for sharing with the guest. */
export const MAX_FULL_PHOTO_BYTES = 12 * 1024 * 1024;
/** Thumbnails kept per booth; older ones are deleted with their files. */
const MAX_PHOTOS_PER_BOOTH = 1000;
/** An action the booth took but never answered (e.g. it crashed) is shown as timed out. */
const ACTION_TIMEOUT_MS = 5 * 60_000;

export const BOOTH_ACTIONS = ["restart_camera", "test_print", "check_printer", "sync_themes", "reset_media", "reprint", "save_look"] as const;
export type BoothActionType = (typeof BOOTH_ACTIONS)[number];

/** What the owner's page may queue; `reprint` and `save_look` carry arguments. */
export const boothActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("reprint"), args: z.object({ eventId: z.string().min(1).max(80), sessionId: z.string().min(1).max(80) }) }),
  z.object({ type: z.literal("save_look"), args: z.object({ name: z.string().trim().min(1).max(60) }) }),
  z.object({ type: z.enum(["restart_camera", "test_print", "check_printer", "sync_themes", "reset_media"]) }),
]);

/** Pictures uploaded for a booth (backgrounds, print frames). The tablet refuses anything over 10 MB. */
export const MAX_ASSET_BYTES = 8 * 1024 * 1024;
/** Longest side: a tablet decodes the whole picture in memory (24 MP is about 96 MB). */
const MAX_ASSET_SIDE = 6000;
const MAX_ASSETS_PER_BOOTH = 60;
const MAX_LOGS_PER_BOOTH = 2000;

const cut = (max: number) => z.string().transform((s) => s.slice(0, max));
/** Long texts are shortened, not refused: a refusal would make the tablet send them forever. */
export const boothLogsSchema = z.object({
  app: z.object({ version: cut(40).nullish(), model: cut(120).nullish() }).passthrough().default({}),
  logs: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        level: z.enum(["error", "warn", "report"]),
        area: cut(40),
        message: cut(1000),
        detail: cut(8000).default(""),
        at: z.number(),
        lastAt: z.number(),
        count: z.number().int().min(1).max(1_000_000),
      }),
    )
    .max(50),
});

// ------------------------------------------------------------------ validation

const eventShape = z.object({ id: z.string().min(1).max(80), name: z.string().max(200) }).passthrough();

/** The parts of the tablet's AppSettings the hub relies on; everything else passes through. */
export const boothSettingsSchema = z
  .object({
    events: z.array(eventShape).min(1).max(200),
    activeEventId: z.string().min(1).max(80),
    adminPin: z.string().regex(/^\d{4,8}$/, "PIN mesti 4 hingga 8 digit").optional(),
  })
  .passthrough();

export const boothSyncSchema = z.object({
  protocol: z.number().int().min(1),
  baseRev: z.number().int().min(0),
  now: z.number(),
  settings: boothSettingsSchema.optional(),
  changedAt: z.number().optional(),
  status: z.record(z.string(), z.unknown()).default({}),
  results: z
    .array(z.object({ id: z.string().max(64), ok: z.boolean(), message: z.string().max(1000).default("") }))
    .max(50)
    .default([]),
});
export type BoothSyncRequest = z.infer<typeof boothSyncSchema>;

// ------------------------------------------------------------------ pure logic

export interface SyncDecision {
  /** Store the tablet's settings as the new revision. */
  accept: boolean;
  /** Send the hub's settings to the tablet. */
  send: boolean;
  /** The hub has nothing: ask the tablet to send its settings. */
  needSettings: boolean;
  /** When `accept`: the change time on the hub clock. */
  changedMs: number;
}

/**
 * Two-way sync rule. `hubNow - req.now` corrects the tablet's clock, so "most recent wins" compares
 * like with like even when the tablet's clock is off.
 */
export function decideSync(
  cur: { rev: number; hasSettings: boolean; changedMs: number },
  req: { baseRev: number; hasSettings: boolean; changedAt?: number; now: number },
  hubNow: number,
): SyncDecision {
  const none: SyncDecision = { accept: false, send: false, needSettings: false, changedMs: 0 };
  if (req.hasSettings) {
    const theirs = (req.changedAt ?? req.now) + (hubNow - req.now);
    // Never accept a change "from the future" relative to the hub clock.
    const changedMs = Math.min(theirs, hubNow);
    if (!cur.hasSettings || req.baseRev === cur.rev || changedMs >= cur.changedMs) {
      return { ...none, accept: true, changedMs };
    }
    return { ...none, send: true };
  }
  if (!cur.hasSettings) return { ...none, needSettings: true };
  if (cur.rev !== req.baseRev) return { ...none, send: true };
  return none;
}

/** The tablet owns its counters: keep the tablet's values when the owner saves settings. */
export function keepTabletCounters(next: Record<string, unknown>, current: Record<string, unknown> | null) {
  if (!current) return next;
  const curEvents = new Map(
    ((current.events as Record<string, unknown>[] | undefined) ?? []).map((e) => [e.id as string, e] as const),
  );
  const events = ((next.events as Record<string, unknown>[] | undefined) ?? []).map((e) => {
    const was = curEvents.get(e.id as string);
    return was ? { ...e, sessionCount: was.sessionCount ?? 0, printCount: was.printCount ?? 0 } : e;
  });
  const curPrinter = (current.printer as Record<string, unknown> | undefined) ?? {};
  const printer = { ...((next.printer as Record<string, unknown> | undefined) ?? {}) };
  if (curPrinter.mediaUsed !== undefined) printer.mediaUsed = curPrinter.mediaUsed;
  return { ...next, events, printer };
}

/** Share codes are upper-case letters/digits; dashes and spaces a guest types are ignored. */
export function normalizeShareCode(code: string | undefined) {
  return (code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
}

/** Type and size of a PNG or JPEG from its own header (never from its name); null for anything else. */
export function imageInfo(b: Uint8Array): { ext: "png" | "jpg"; width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length >= 24 && v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a) {
    return { ext: "png", width: v.getUint32(16), height: v.getUint32(20) };
  }
  if (!isJpeg(b)) return null;
  for (let i = 2; i + 9 < b.length; ) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i++;
      continue;
    }
    // SOF0..SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { ext: "jpg", height: v.getUint16(i + 5), width: v.getUint16(i + 7) };
    }
    i += 2 + v.getUint16(i + 2);
  }
  return null;
}

function isJpeg(b: Uint8Array) {
  return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

const isoOrNow = (ms: string | number | undefined) => {
  const n = Number(ms);
  return Number.isFinite(n) && n > 0 && n < Date.now() + 86_400_000 ? new Date(n).toISOString() : new Date().toISOString();
};

type BoothRow = typeof booths.$inferSelect;

/** `ref` is what `style.backgroundImage` / `style.printOverlay` hold; the tablet turns it into its own file. */
const assetView = (a: typeof boothAssets.$inferSelect) => ({ id: a.id, name: a.name, upload_id: a.upload_id, ref: `myofis:${a.id}.${a.ext}`, created_at: a.created_at });

const withoutKey = ({ share_key_hash: _, ...photo }: typeof boothPhotos.$inferSelect) => photo;

// ------------------------------------------------------------------ service

export class BoothService {
  constructor(private readonly hub: Hub) {}

  get #db() {
    return this.hub.db;
  }

  // ---- owner side

  createPairingCode(ws: string) {
    const code = pairingCode();
    const expires = new Date(Date.now() + PAIRING_TTL_MS).toISOString();
    this.#db.delete(boothPairingCodes).where(lt(boothPairingCodes.expires_at, new Date().toISOString())).run();
    this.#db.insert(boothPairingCodes).values({ code_hash: hashToken(normalizeCode(code)), workspace_id: ws, expires_at: expires }).run();
    return { code, expires_at: expires };
  }

  /** Whether a code was used (the pairing page polls this to show "joined"). */
  pairingState(ws: string, code: string) {
    const row = this.#db
      .select()
      .from(boothPairingCodes)
      .where(and(eq(boothPairingCodes.code_hash, hashToken(normalizeCode(code))), eq(boothPairingCodes.workspace_id, ws)))
      .get();
    if (!row) throw new HttpError(404, "kod tidak dijumpai");
    return { used: !!row.used_at, booth_id: row.booth_id };
  }

  list(ws: string) {
    return this.#db
      .select()
      .from(booths)
      .where(eq(booths.workspace_id, ws))
      .orderBy(asc(booths.created_at))
      .all()
      .map((b) => this.#summary(b));
  }

  detail(ws: string, id: string) {
    const b = this.#own(ws, id);
    const actions = this.#db
      .select()
      .from(boothActions)
      .where(eq(boothActions.booth_id, id))
      .orderBy(desc(boothActions.created_at))
      .limit(20)
      .all()
      .map((a) => ({ ...a, state: this.#actionState(a) }));
    return {
      ...this.#summary(b),
      settings: b.settings,
      rev: b.rev,
      catalog: b.catalog ?? { themes: [], templates: [] },
      actions,
    };
  }

  photos(ws: string, id: string, opts: { limit: number; before?: string; eventId?: string }) {
    this.#own(ws, id);
    const conds = [eq(boothPhotos.booth_id, id)];
    if (opts.before) conds.push(lt(boothPhotos.taken_at, opts.before));
    if (opts.eventId) conds.push(eq(boothPhotos.event_id, opts.eventId));
    return this.#db
      .select()
      .from(boothPhotos)
      .where(and(...conds))
      .orderBy(desc(boothPhotos.taken_at))
      .limit(opts.limit)
      .all()
      .map(withoutKey);
  }

  /** The owner saves settings in MyOfis. `baseRev` must match, or someone else changed them first. */
  saveSettings(ws: string, id: string, input: { settings: unknown; baseRev: number }) {
    const b = this.#own(ws, id);
    const parsed = boothSettingsSchema.parse(input.settings);
    if (input.baseRev !== b.rev) {
      throw new HttpError(409, "Setting booth berubah sejak anda buka halaman ini. Muat semula dan cuba lagi.");
    }
    const settings = keepTabletCounters(parsed, b.settings);
    const rev = b.rev + 1;
    this.#db.update(booths).set({ settings, rev, settings_changed_ms: Date.now() }).where(eq(booths.id, id)).run();
    return { rev };
  }

  rename(ws: string, id: string, name: string) {
    this.#own(ws, id);
    this.#db.update(booths).set({ name }).where(eq(booths.id, id)).run();
  }

  queueAction(ws: string, id: string, action: z.infer<typeof boothActionSchema>) {
    this.#own(ws, id);
    const row = this.#db
      .insert(boothActions)
      .values({ id: newId("bact"), booth_id: id, type: action.type, args: "args" in action ? action.args : null })
      .returning()
      .get();
    return { ...row, state: this.#actionState(row) };
  }

  // ---- pictures for the booth (background, print frame)

  assets(ws: string, id: string) {
    this.#own(ws, id);
    return this.#db.select().from(boothAssets).where(eq(boothAssets.booth_id, id)).orderBy(desc(boothAssets.created_at)).all().map(assetView);
  }

  addAsset(ws: string, id: string, name: string, bytes: Uint8Array) {
    this.#own(ws, id);
    if (bytes.length > MAX_ASSET_BYTES) throw new HttpError(400, "gambar melebihi 8 MB");
    const info = imageInfo(bytes);
    if (!info) throw new HttpError(400, "hanya PNG atau JPEG");
    if (!info.width || !info.height || Math.max(info.width, info.height) > MAX_ASSET_SIDE) {
      throw new HttpError(400, `gambar terlalu besar: sisi paling panjang ${MAX_ASSET_SIDE} piksel`);
    }
    if (this.assets(ws, id).length >= MAX_ASSETS_PER_BOOTH) throw new HttpError(400, `had ${MAX_ASSETS_PER_BOOTH} gambar: padam yang lama dahulu`);
    const upload = this.hub.publisher.saveUpload(name || `gambar.${info.ext}`, info.ext === "png" ? "image/png" : "image/jpeg", bytes, ws);
    const row = this.#db.insert(boothAssets).values({ id: newId("bas"), booth_id: id, upload_id: upload.id, name: upload.name, ext: info.ext }).returning().get();
    return assetView(row);
  }

  removeAsset(ws: string, id: string, assetId: string) {
    const b = this.#own(ws, id);
    const a = this.#db.select().from(boothAssets).where(and(eq(boothAssets.id, assetId), eq(boothAssets.booth_id, id))).get();
    if (!a) throw new HttpError(404, "gambar tidak dijumpai");
    if (JSON.stringify(b.settings ?? {}).includes(assetView(a).ref)) throw new HttpError(409, "Gambar ini masih digunakan oleh event. Buang dari event dan simpan dahulu.");
    this.#deleteUpload(a.upload_id);
    this.#db.delete(boothAssets).where(eq(boothAssets.id, a.id)).run();
  }

  /** For the tablet: `<id>.<ext>` of its own booth only. */
  assetFile(b: BoothRow, file: string) {
    const a = this.#db
      .select()
      .from(boothAssets)
      .where(and(eq(boothAssets.id, file.replace(/\.(png|jpg)$/, "")), eq(boothAssets.booth_id, b.id)))
      .get();
    const f = a ? this.hub.publisher.uploadFile(a.upload_id) : null;
    if (!f) throw new HttpError(404, "gambar tidak dijumpai");
    return { file: f.file, type: f.row.content_type };
  }

  // ---- errors and problem reports

  logs(ws: string, id: string, opts: { limit: number; all: boolean }) {
    this.#own(ws, id);
    return this.#db
      .select()
      .from(boothLogs)
      .where(and(eq(boothLogs.booth_id, id), ...(opts.all ? [] : [isNull(boothLogs.resolved_at)])))
      .orderBy(desc(boothLogs.last_at))
      .limit(opts.limit)
      .all();
  }

  /** Marks as handled; an entry that happens again opens by itself. Without `ids`: all of them. */
  resolveLogs(ws: string, id: string, ids?: string[]) {
    this.#own(ws, id);
    this.#db
      .update(boothLogs)
      .set({ resolved_at: new Date().toISOString() })
      .where(and(eq(boothLogs.booth_id, id), isNull(boothLogs.resolved_at), ...(ids ? [inArray(boothLogs.id, ids)] : [])))
      .run();
  }

  /** From the tablet. Safe to resend: one row per entry, and only a higher count changes it. */
  saveLogs(b: BoothRow, req: z.infer<typeof boothLogsSchema>) {
    this.#db.transaction((tx) => {
      for (const l of req.logs) {
        const old = tx.select().from(boothLogs).where(and(eq(boothLogs.booth_id, b.id), eq(boothLogs.entry_id, l.id))).get();
        if (old) {
          if (l.count > old.count) {
            tx.update(boothLogs).set({ count: l.count, last_at: isoOrNow(l.lastAt), resolved_at: null }).where(eq(boothLogs.id, old.id)).run();
          }
          continue;
        }
        tx.insert(boothLogs)
          .values({
            id: newId("blog"),
            booth_id: b.id,
            entry_id: l.id,
            level: l.level,
            area: l.area,
            message: l.message,
            detail: l.detail,
            count: l.count,
            app_version: req.app.version ?? "",
            model: req.app.model ?? "",
            first_at: isoOrNow(l.at),
            last_at: isoOrNow(l.lastAt),
          })
          .run();
      }
      const extra = tx.select({ id: boothLogs.id }).from(boothLogs).where(eq(boothLogs.booth_id, b.id)).orderBy(desc(boothLogs.last_at)).limit(500).offset(MAX_LOGS_PER_BOOTH).all();
      if (extra.length) tx.delete(boothLogs).where(inArray(boothLogs.id, extra.map((e) => e.id))).run();
    });
    return { ok: true as const };
  }

  /** Forget a booth: its token stops working at once; thumbnails are deleted with their files. */
  remove(ws: string, id: string) {
    this.#own(ws, id);
    const photos = this.#db.select().from(boothPhotos).where(eq(boothPhotos.booth_id, id)).all();
    this.#deletePhotos(photos);
    for (const a of this.#db.select().from(boothAssets).where(eq(boothAssets.booth_id, id)).all()) this.#deleteUpload(a.upload_id);
    this.#db.delete(boothAssets).where(eq(boothAssets.booth_id, id)).run();
    this.#db.delete(boothLogs).where(eq(boothLogs.booth_id, id)).run();
    this.#db.delete(boothActions).where(eq(boothActions.booth_id, id)).run();
    this.#db.delete(booths).where(eq(booths.id, id)).run();
  }

  // ---- tablet side (bearer token, no owner session)

  pair(code: string, name: string) {
    const codeHash = hashToken(normalizeCode(code));
    const now = new Date().toISOString();
    const token = randomToken(32);
    const id = newId("bth");
    const ok = this.#db.transaction((tx) => {
      const row = tx.select().from(boothPairingCodes).where(eq(boothPairingCodes.code_hash, codeHash)).get();
      if (!row || row.used_at || row.expires_at < now) return false;
      tx.insert(booths).values({ id, name, token_hash: hashToken(token), workspace_id: row.workspace_id }).run();
      tx.update(boothPairingCodes).set({ used_at: now, booth_id: id }).where(eq(boothPairingCodes.code_hash, codeHash)).run();
      return true;
    });
    if (!ok) throw new HttpError(401, "Kod pairing salah, sudah digunakan atau tamat tempoh");
    return { boothId: id, token, name };
  }

  authenticate(authorization: string | undefined): BoothRow {
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
    const b = token ? this.#db.select().from(booths).where(eq(booths.token_hash, hashToken(token))).get() : undefined;
    if (!b) throw new HttpError(401, "unauthorized");
    return b;
  }

  sync(b: BoothRow, req: BoothSyncRequest) {
    const hubNow = Date.now();
    const d = decideSync(
      { rev: b.rev, hasSettings: !!b.settings, changedMs: b.settings_changed_ms },
      { baseRev: req.baseRev, hasSettings: !!req.settings, changedAt: req.changedAt, now: req.now },
      hubNow,
    );

    const { catalog, catalogHash, ...status } = req.status as Record<string, unknown> & {
      catalog?: Record<string, unknown>;
      catalogHash?: string;
    };
    const nowIso = new Date(hubNow).toISOString();
    let rev = b.rev;

    const out = this.#db.transaction((tx) => {
      const patch: Partial<typeof booths.$inferInsert> = { status, last_seen_at: nowIso };
      if (catalog && typeof catalogHash === "string") {
        patch.catalog = catalog;
        patch.catalog_hash = catalogHash.slice(0, 64);
      }
      if (d.accept && req.settings) {
        rev = b.rev + 1;
        patch.settings = req.settings;
        patch.rev = rev;
        patch.settings_changed_ms = d.changedMs;
      }
      tx.update(booths).set(patch).where(eq(booths.id, b.id)).run();

      // Results of earlier actions.
      for (const r of req.results) {
        tx.update(boothActions)
          .set({ state: r.ok ? "done" : "failed", result: r.message.slice(0, 1000), done_at: nowIso })
          .where(and(eq(boothActions.id, r.id), eq(boothActions.booth_id, b.id)))
          .run();
      }
      // New actions: hand each over once.
      const queued = tx
        .select()
        .from(boothActions)
        .where(and(eq(boothActions.booth_id, b.id), eq(boothActions.state, "queued")))
        .orderBy(asc(boothActions.created_at))
        .limit(10)
        .all();
      if (queued.length) {
        tx.update(boothActions)
          .set({ state: "sent", sent_at: nowIso })
          .where(inArray(boothActions.id, queued.map((a) => a.id)))
          .run();
      }
      return queued.map((a) => ({ id: a.id, type: a.type, args: a.args ?? {} }));
    });

    return {
      rev,
      ...(d.accept ? { accepted: true } : {}),
      ...(d.send ? { settings: b.settings } : {}),
      ...(d.needSettings ? { needSettings: true } : {}),
      actions: out,
      pollSeconds: BOOTH_POLL_SECONDS,
      share: this.hub.boothShare.forTablet(b.workspace_id),
      catalogHash: (catalog && typeof catalogHash === "string" ? catalogHash : b.catalog_hash) ?? null,
    };
  }

  /**
   * A finished print from the tablet. `kind=thumb` (default) is the small
   * dashboard image and creates the photo; `kind=full` attaches the full print
   * to the same session for sharing. Both are idempotent per session, so the
   * tablet can safely resend after a lost reply.
   */
  savePhoto(
    b: BoothRow,
    q: { eventId?: string; sessionId?: string; takenAt?: string; kind?: string; code?: string; key?: string },
    bytes: Uint8Array,
  ) {
    const full = q.kind === "full";
    if (!bytes.length) throw new HttpError(400, "gambar kosong");
    if (bytes.length > (full ? MAX_FULL_PHOTO_BYTES : MAX_PHOTO_BYTES)) {
      throw new HttpError(400, full ? "gambar penuh melebihi 12 MB" : "gambar melebihi 2 MB");
    }
    if (!isJpeg(bytes)) throw new HttpError(400, "hanya JPEG");
    const sessionId = (q.sessionId ?? "").replace(/[^\w.-]/g, "").slice(0, 80);
    const shareCode = normalizeShareCode(q.code);
    const keyHash = shareKeyHash(q.key);
    const existing = sessionId
      ? this.#db
          .select()
          .from(boothPhotos)
          .where(and(eq(boothPhotos.booth_id, b.id), eq(boothPhotos.session_id, sessionId)))
          .get()
      : undefined;
    if (existing && !full) return { id: existing.id };

    const name = `booth-${sessionId || "photo"}${full ? "-full" : ""}.jpg`;
    const upload = this.hub.publisher.saveUpload(name, "image/jpeg", bytes, b.workspace_id);
    if (existing) {
      const old = existing.full_upload_id;
      this.#db
        .update(boothPhotos)
        .set({
          full_upload_id: upload.id,
          ...(existing.share_code ? {} : { share_code: shareCode }),
          ...(existing.share_key_hash ? {} : { share_key_hash: keyHash }),
        })
        .where(eq(boothPhotos.id, existing.id))
        .run();
      this.hub.boothShare.photoReady({ ...existing, share_code: existing.share_code || shareCode, full_upload_id: upload.id });
      if (old && old !== existing.upload_id) this.#deleteUpload(old);
      return { id: existing.id };
    }
    const row = this.#db
      .insert(boothPhotos)
      .values({
        id: newId("bph"),
        booth_id: b.id,
        event_id: (q.eventId ?? "").slice(0, 80),
        session_id: sessionId,
        upload_id: upload.id,
        full_upload_id: full ? upload.id : null,
        share_code: shareCode,
        share_key_hash: keyHash,
        taken_at: isoOrNow(q.takenAt),
      })
      .returning()
      .get();
    this.#prune(b.id);
    if (full) this.hub.boothShare.photoReady(row);
    return { id: row.id };
  }

  /** Owner looks up a guest's photo by the code shown on the booth (any of their booths). */
  photoByCode(ws: string, code: string) {
    const c = normalizeShareCode(code);
    if (!c) throw new HttpError(404, "kod tidak dijumpai");
    const hit = this.#db
      .select({ photo: boothPhotos, booth_name: booths.name })
      .from(boothPhotos)
      .innerJoin(booths, eq(booths.id, boothPhotos.booth_id))
      .where(and(eq(boothPhotos.share_code, c), eq(booths.workspace_id, ws)))
      .orderBy(desc(boothPhotos.taken_at))
      .get();
    if (!hit) throw new HttpError(404, "kod tidak dijumpai");
    return { ...withoutKey(hit.photo), booth_name: hit.booth_name };
  }

  // ---- helpers

  #own(ws: string, id: string): BoothRow {
    const b = this.#db.select().from(booths).where(and(eq(booths.id, id), eq(booths.workspace_id, ws))).get();
    if (!b) throw new HttpError(404, "booth tidak dijumpai");
    return b;
  }

  #summary(b: BoothRow) {
    const seen = b.last_seen_at ? Date.parse(b.last_seen_at) : 0;
    const settings = b.settings as { events?: { id: string; name: string }[]; activeEventId?: string } | null;
    const active = settings?.events?.find((e) => e.id === settings.activeEventId) ?? settings?.events?.[0];
    const lastPhoto = this.#db
      .select({ upload_id: boothPhotos.upload_id, taken_at: boothPhotos.taken_at })
      .from(boothPhotos)
      .where(eq(boothPhotos.booth_id, b.id))
      .orderBy(desc(boothPhotos.taken_at))
      .limit(1)
      .get();
    return {
      id: b.id,
      name: b.name,
      online: seen > 0 && Date.now() - seen < BOOTH_ONLINE_MS,
      last_seen_at: b.last_seen_at,
      created_at: b.created_at,
      status: b.status,
      active_event: active ? { id: active.id, name: active.name } : null,
      last_photo: lastPhoto ?? null,
      /** Unhandled errors and reports; warnings (e.g. a short outage) are listed but not counted. */
      open_logs:
        this.#db
          .select({ n: count() })
          .from(boothLogs)
          .where(and(eq(boothLogs.booth_id, b.id), isNull(boothLogs.resolved_at), ne(boothLogs.level, "warn")))
          .get()?.n ?? 0,
    };
  }

  #actionState(a: typeof boothActions.$inferSelect): "queued" | "sent" | "done" | "failed" | "timeout" {
    if (a.state === "sent" && a.sent_at && Date.now() - Date.parse(a.sent_at) > ACTION_TIMEOUT_MS) return "timeout";
    return a.state;
  }

  #prune(boothId: string) {
    const extra = this.#db
      .select()
      .from(boothPhotos)
      .where(eq(boothPhotos.booth_id, boothId))
      .orderBy(desc(boothPhotos.taken_at))
      .limit(500)
      .offset(MAX_PHOTOS_PER_BOOTH)
      .all();
    if (extra.length) this.#deletePhotos(extra);
  }

  #deletePhotos(rows: (typeof boothPhotos.$inferSelect)[]) {
    if (!rows.length) return;
    for (const p of rows) {
      this.#deleteUpload(p.upload_id);
      if (p.full_upload_id && p.full_upload_id !== p.upload_id) this.#deleteUpload(p.full_upload_id);
    }
    this.#db.delete(boothPhotos).where(inArray(boothPhotos.id, rows.map((r) => r.id))).run();
  }

  #deleteUpload(uploadId: string) {
    const uploadsRoot = resolve(this.hub.config.filesDir, "uploads");
    const u = this.#db.select().from(uploads).where(eq(uploads.id, uploadId)).get();
    if (u?.path) {
      // Only ever delete inside filesDir/uploads.
      const full = resolve(this.hub.config.filesDir, u.path);
      const rel = relative(uploadsRoot, full);
      if (rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel)) {
        try {
          if (existsSync(full)) unlinkSync(full);
        } catch {
          /* a locked file is left for the storage cleanup */
        }
      }
    }
    this.#db.delete(uploads).where(eq(uploads.id, uploadId)).run();
  }
}
