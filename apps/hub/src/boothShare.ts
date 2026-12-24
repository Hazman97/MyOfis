import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { scrubbedEnv } from "@agent-office/tools";
import type { Hub } from "./core.ts";
import { hashToken } from "./crypto.ts";
import { boothPhotos, booths, settings } from "./db/schema.ts";
import { HttpError } from "./repo.ts";

/**
 * Guest delivery for the photobooth (owner request, 2026-12-23). Two ways for a guest to get their print:
 *
 * 1. Web: the tablet shows a QR of `/foto/<key>`. The key is 128+ random bits made by the tablet, stored hashed;
 *    the page needs no login, shows that one photo only and stops working after SHARE_DAYS.
 * 2. WhatsApp: the QR opens a chat with the booth's own number and a ready message ("Kod: K7MQ2X"). The guest
 *    writes first, the bot answers with the print. It never starts a chat: the worker itself refuses to write to
 *    anyone who has not written in the last 24 hours (packages/tools/whatsapp/worker.mjs, WA_BOOTH=1).
 *
 * Both are off until the owner turns them on. The WhatsApp number is separate from the Kutipan bot: its own
 * session folder, its own worker. Guests' numbers are never stored or logged.
 */

export const SHARE_DAYS = 30;
const SETTINGS_KEY = "booth.share";
/** Only the owner's own booths are served. */
const WORKSPACE = "owner";
const SHARE_KEY = /^[A-Za-z0-9_-]{22,64}$/;
/** A guest whose print is still on its way from the tablet gets it when it lands, up to this long after asking. */
const PENDING_MS = 12 * 3_600_000;
const MAX_PENDING = 500;
const REVIVE_MS = 30_000;

const ShareSettings = z.object({
  web: z.boolean().default(false),
  whatsapp: z.boolean().default(false),
  /** The booth bot's number (digits), known once linked. */
  number: z.string().regex(/^\d{8,15}$/).or(z.literal("")).default(""),
});
type ShareSettings = z.infer<typeof ShareSettings>;
export const ShareSettingsInput = z.object({ web: z.boolean().optional(), whatsapp: z.boolean().optional() });

/** The hash to store for a tablet's link key; "" when it is missing or too weak to be a secret. */
export const shareKeyHash = (key: string | undefined) => (key && SHARE_KEY.test(key) ? hashToken(key) : "");

/**
 * Possible share codes in a guest's message, best first. `explicit` means the guest clearly sent a code: written
 * after "Kod:"/"Code:", or the whole message. Only that is answered when no photo matches; other six-character
 * words ("GAMBAR", a number plate) are looked up quietly.
 */
export function codesInMessage(text: string): { explicit: string | null; candidates: string[] } {
  const up = text.toUpperCase().slice(0, 500);
  const labelled = up.match(/\b(?:KOD|CODE)\b[\s:#-]*([A-Z0-9]{3}-?[A-Z0-9]{3})\b/)?.[1]?.replace("-", "") ?? null;
  const all = [...up.matchAll(/\b([A-Z0-9]{3})-?([A-Z0-9]{3})\b/g)].map((m) => m[1]! + m[2]!);
  const alone = up.trim().match(/^([A-Z0-9]{3})[- ]?([A-Z0-9]{3})$/);
  const explicit = labelled ?? (alone && /\d/.test(up) && /[A-Z]/.test(up) ? alone[1]! + alone[2]! : null);
  return { explicit, candidates: [...new Set([...(explicit ? [explicit] : []), ...all])].slice(0, 8) };
}

// ------------------------------------------------------------------ worker

export interface BoothWaEvents {
  state(s: { state: string; number?: string | null; qr?: string; deliberate?: boolean }): void;
  message(m: { chat: string; text: string }): void;
  exit(): void;
}
/** The WhatsApp worker process (tests pass a fake). */
export interface BoothWaWorker {
  call(cmd: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<{ ok: boolean; error?: string; [k: string]: unknown }>;
  close(): void;
}
export type BoothWaFactory = (on: BoothWaEvents) => BoothWaWorker;

const TOOLS_DIR = join(import.meta.dir, "../../../packages/tools");

/** The booth bot's login keys: never the Kutipan bot's folder. */
const authDir = () =>
  process.env.BOOTH_WA_AUTH_DIR || join(process.env.LOCALAPPDATA || join(homedir(), ".local", "share"), "MyOfis", "whatsapp", "photobooth");

const spawnWorker =
  (secretsKey: string): BoothWaFactory =>
  (on) => {
    if (process.env.NODE_ENV === "test") throw new Error("the real WhatsApp worker is not started in tests");
    if (!Bun.which("node") || !existsSync(join(TOOLS_DIR, "node_modules", "baileys", "package.json"))) {
      throw new HttpError(400, "WhatsApp perlukan Node dan pakej baileys pada PC hub");
    }
    const dir = authDir();
    mkdirSync(dir, { recursive: true });
    const proc = Bun.spawn(["node", join(TOOLS_DIR, "whatsapp", "worker.mjs")], {
      cwd: TOOLS_DIR,
      env: { ...scrubbedEnv(), WA_BOOTH: "1", WA_AUTH_DIR: dir, WA_AUTH_KEY: secretsKey },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    let next = 1;
    let dead = false;
    const waiting = new Map<number, (a: { ok: boolean; error?: string }) => void>();
    const lines = async (stream: ReadableStream<Uint8Array>, fn: (line: string) => void) => {
      const dec = new TextDecoder();
      let buf = "";
      for await (const chunk of stream) {
        buf += dec.decode(chunk, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line) fn(line);
        }
      }
    };
    void lines(proc.stdout, (line) => {
      let m: any;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m.event === "state") on.state(m);
      else if (m.event === "booth_message") on.message({ chat: String(m.chat), text: String(m.text) });
      else {
        waiting.get(m.id)?.(m);
        waiting.delete(m.id);
      }
    });
    void lines(proc.stderr, (line) => console.log(`[booth-wa] ${line}`));
    void proc.exited.then(() => {
      dead = true;
      for (const [, done] of waiting) done({ ok: false, error: "the WhatsApp worker stopped" });
      waiting.clear();
      on.exit();
    });
    return {
      call(cmd, args = {}, timeoutMs = 60_000) {
        if (dead) return Promise.resolve({ ok: false, error: "the WhatsApp worker stopped" });
        const id = next++;
        return new Promise((resolve) => {
          const timer = setTimeout(() => {
            waiting.delete(id);
            resolve({ ok: false, error: `no answer to "${cmd}"` });
          }, timeoutMs);
          waiting.set(id, (a) => {
            clearTimeout(timer);
            resolve(a);
          });
          proc.stdin.write(`${JSON.stringify({ id, cmd, ...args })}\n`);
          proc.stdin.flush();
        });
      },
      close() {
        try {
          proc.stdin.end();
        } catch {
          /* already closed */
        }
        setTimeout(() => proc.kill(), 3_000).unref?.();
      },
    };
  };

// ------------------------------------------------------------------ service

type WaState = "off" | "connecting" | "pairing" | "linked" | "logged_out";
type Photo = typeof boothPhotos.$inferSelect;

export class BoothShare {
  /** Tests replace this before the first start. */
  factory: BoothWaFactory;
  #worker: BoothWaWorker | null = null;
  #state: WaState = "off";
  #qr = "";
  #error = "";
  #stopped = false;
  #revive: ReturnType<typeof setTimeout> | null = null;
  /** Replies go out one at a time. */
  #queue: Promise<void> = Promise.resolve();
  /** `chat code` → when the guest asked. Memory only: a guest's number is never written to disk. */
  readonly #pending = new Map<string, { chat: string; code: string; at: number }>();

  constructor(private readonly hub: Hub) {
    this.factory = spawnWorker(hub.config.secretsKey);
  }

  get settings(): ShareSettings {
    const row = this.hub.db.select().from(settings).where(eq(settings.key, SETTINGS_KEY)).get();
    const p = ShareSettings.safeParse(row?.value ?? {});
    return p.success ? p.data : ShareSettings.parse({});
  }

  #save(patch: Partial<ShareSettings>) {
    const value = { ...this.settings, ...patch };
    this.hub.db.insert(settings).values({ key: SETTINGS_KEY, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  }

  // ---- owner

  view() {
    const s = this.settings;
    return { web: s.web, whatsapp: s.whatsapp, number: s.number, state: this.#state, qr: this.#qr, error: this.#error, base_url: this.hub.config.publicBaseUrl, days: SHARE_DAYS };
  }

  async update(input: unknown) {
    const patch = ShareSettingsInput.parse(input);
    this.#save(patch);
    if (patch.whatsapp === false) this.#closeWorker("off");
    else if (patch.whatsapp && this.settings.number) await this.#start();
    return this.view();
  }

  /** Start linking: the page then shows the QR to scan with the booth's phone. */
  async link() {
    this.#save({ whatsapp: true });
    await this.#start();
    const w = this.#worker;
    if (w) {
      const r = await w.call("qr", {}, 45_000);
      if (!r.ok) throw new HttpError(502, `WhatsApp tidak memberi QR: ${r.error ?? "cuba lagi"}`);
      if (r.qr && this.#state !== "linked") {
        this.#qr = String(r.qr);
        this.#state = "pairing";
        // nobody scanned it: do not leave a worker asking WhatsApp for QRs forever
        setTimeout(() => {
          if (this.#worker === w && this.#state !== "linked") this.#closeWorker("off");
        }, 180_000).unref?.();
      }
    }
    return this.view();
  }

  async unlink() {
    if (!this.#worker && this.settings.number) await this.#start();
    await this.#worker?.call("logout", {}, 30_000);
    this.#closeWorker("off");
    this.#save({ whatsapp: false, number: "" });
    return this.view();
  }

  // ---- tablet

  /** What the tablet may show its guests; "" means: do not show that QR. */
  forTablet(workspaceId: string) {
    const s = this.settings;
    const mine = workspaceId === WORKSPACE;
    return {
      web: mine && s.web ? `${this.hub.config.publicBaseUrl}/foto/` : "",
      whatsapp: mine && s.whatsapp && this.#state !== "logged_out" ? s.number : "",
    };
  }

  // ---- public page

  /** The photo behind a link key: its file, "pending" (not here yet, or an unknown key), or "expired". */
  byKey(key: string): { status: "pending" | "expired" } | { status: "ready"; file: string; title: string } {
    const h = shareKeyHash(key);
    if (!h || !this.settings.web) return { status: "pending" };
    const hit = this.hub.db
      .select({ photo: boothPhotos, booth_settings: booths.settings })
      .from(boothPhotos)
      .innerJoin(booths, eq(booths.id, boothPhotos.booth_id))
      .where(and(eq(boothPhotos.share_key_hash, h), eq(booths.workspace_id, WORKSPACE)))
      .get();
    if (!hit) return { status: "pending" };
    if (Date.parse(hit.photo.created_at) < Date.now() - SHARE_DAYS * 86_400_000) return { status: "expired" };
    const f = hit.photo.full_upload_id ? this.hub.publisher.uploadFile(hit.photo.full_upload_id) : null;
    if (!f) return { status: "pending" };
    return { status: "ready", file: f.file, title: eventTitle(hit.booth_settings, hit.photo.event_id) };
  }

  // ---- WhatsApp

  /** On hub start: bring an already linked booth number back up. */
  boot() {
    const s = this.settings;
    if (s.whatsapp && s.number) void this.#start().catch((e) => console.error(`[booth-wa] ${(e as Error).message}`));
  }

  shutdown() {
    this.#stopped = true;
    if (this.#revive) clearTimeout(this.#revive);
    this.#worker?.close();
    this.#worker = null;
  }

  async #start() {
    if (this.#worker || this.#stopped) return;
    if (this.#revive) clearTimeout(this.#revive);
    this.#revive = null;
    this.#error = "";
    this.#state = "connecting";
    let w: BoothWaWorker;
    try {
      w = this.factory({
        state: (s) => this.#worker === w && this.#onState(s),
        message: (m) => this.#worker === w && this.#onMessage(m),
        exit: () => this.#worker === w && this.#onExit(),
      });
    } catch (e) {
      this.#state = "off";
      throw e;
    }
    this.#worker = w;
    const r = await w.call("start", {}, 30_000);
    if (!r.ok && this.#worker === w) {
      this.#closeWorker("off");
      this.#error = r.error ?? "WhatsApp tidak dapat dimulakan";
      throw new HttpError(502, this.#error);
    }
  }

  #closeWorker(state: WaState) {
    const w = this.#worker;
    this.#worker = null;
    this.#state = state;
    this.#qr = "";
    this.#pending.clear();
    w?.close();
  }

  #onExit() {
    this.#worker = null;
    this.#qr = "";
    this.#state = "off";
    if (this.#stopped || !this.settings.whatsapp || !this.settings.number) return;
    this.#state = "connecting";
    this.#revive = setTimeout(() => this.boot(), REVIVE_MS);
    this.#revive.unref?.();
  }

  #onState(s: { state: string; number?: string | null; qr?: string; deliberate?: boolean }) {
    if (s.state === "open") {
      this.#state = "linked";
      this.#qr = "";
      this.#error = "";
      if (s.number && s.number !== this.settings.number) this.#save({ number: s.number });
    } else if (s.state === "need_pairing") {
      this.#state = "pairing";
      if (s.qr) this.#qr = s.qr;
    } else if (s.state === "logged_out") {
      this.#state = "logged_out";
      this.#qr = "";
      this.#save({ number: "" });
      if (!s.deliberate) this.#error = "WhatsApp dah log keluar nombor ini. Sambung semula.";
    } else if (this.#state !== "pairing") this.#state = "connecting";
  }

  #photoByCode(codes: string[]): Photo | undefined {
    if (!codes.length) return undefined;
    const since = new Date(Date.now() - SHARE_DAYS * 86_400_000).toISOString();
    const rows = this.hub.db
      .select({ photo: boothPhotos })
      .from(boothPhotos)
      .innerJoin(booths, eq(booths.id, boothPhotos.booth_id))
      .where(and(inArray(boothPhotos.share_code, codes), eq(booths.workspace_id, WORKSPACE), gt(boothPhotos.created_at, since)))
      .orderBy(desc(boothPhotos.created_at))
      .all()
      .map((r) => r.photo);
    for (const c of codes) {
      const hit = rows.find((r) => r.share_code === c);
      if (hit) return hit;
    }
    return undefined;
  }

  #onMessage(m: { chat: string; text: string }) {
    const { explicit, candidates } = codesInMessage(m.text);
    const photo = this.#photoByCode(candidates);
    if (photo?.full_upload_id) return this.#sendPhoto(m.chat, photo);
    const code = photo?.share_code ?? explicit;
    const now = Date.now();
    if (code) {
      const key = `${m.chat} ${code}`;
      const known = this.#pending.has(key);
      this.#pending.set(key, { chat: m.chat, code, at: now });
      if (this.#pending.size > MAX_PENDING) this.#pending.delete(this.#pending.keys().next().value!);
      if (!known) {
        this.#reply(m.chat, {
          text: `Terima kasih! Gambar dengan kod *${code}* belum sampai lagi. Saya hantar sebaik sahaja ia siap. 📸\n\nYour photo is on its way. I'll send it here as soon as it is ready.`,
        });
      }
      return;
    }
    // Anything else is a normal chat (the number may be someone's own): say nothing.
  }

  /** A full print arrived from a tablet: send it to guests who already asked for it. */
  photoReady(photo: Photo) {
    const now = Date.now();
    for (const [key, p] of this.#pending) {
      if (now - p.at > PENDING_MS) this.#pending.delete(key);
      else if (p.code === photo.share_code) {
        this.#pending.delete(key);
        this.#sendPhoto(p.chat, photo);
      }
    }
  }

  #sendPhoto(chat: string, photo: Photo) {
    const f = photo.full_upload_id ? this.hub.publisher.uploadFile(photo.full_upload_id) : null;
    if (!f) return;
    this.#reply(chat, { image_path: f.file, text: "Ini gambar anda. Terima kasih! 📸\nHere is your photo. Thank you!" });
  }

  #reply(chat: string, content: { text: string; image_path?: string }) {
    this.#queue = this.#queue.then(async () => {
      const r = await this.#worker?.call("reply", { to: chat, ...content }, 90_000);
      if (r && !r.ok) console.warn(`[booth-wa] reply not sent: ${r.error}`);
    }).catch((e) => console.error(`[booth-wa] ${(e as Error).message}`));
  }
}

// ------------------------------------------------------------------ the guest's page

function eventTitle(s: unknown, eventId: string): string {
  const events = (s as { events?: { id: string; title?: unknown; name?: unknown }[] } | null)?.events ?? [];
  const e = events.find((x) => x.id === eventId);
  return typeof e?.title === "string" && e.title ? e.title : "";
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const SHARE_PAGE_HEADERS = {
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

export function renderSharePage(key: string, r: ReturnType<BoothShare["byKey"]>): string {
  const title = r.status === "ready" && r.title ? r.title : "Gambar anda";
  const img = `/foto/${encodeURIComponent(key)}/gambar.jpg`;
  const body =
    r.status === "ready"
      ? `<h1>${esc(title)}</h1>
<img src="${img}" alt="Gambar photobooth anda">
<a class="btn" href="${img}?download=1" download="photobooth.jpg">Simpan gambar<small>Save photo</small></a>
<p>iPhone: tekan lama pada gambar, kemudian <b>Save to Photos</b>.<br>Pautan ini aktif selama ${SHARE_DAYS} hari.</p>`
      : r.status === "expired"
        ? `<h1>Pautan ini dah tamat tempoh</h1><p>This link has expired.</p>`
        : `<div class="spin"></div><h1>Gambar sedang dihantar…</h1><p>Halaman ini akan kemas kini sendiri.<br>Your photo is on its way. This page updates by itself.</p>`;
  return `<!doctype html><html lang="ms"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${r.status === "pending" ? '<meta http-equiv="refresh" content="5">' : ""}<title>${esc(title)}</title><style>
:root{color-scheme:light dark;--bg:#faf5f0;--fg:#3a2f28;--mut:#75675d;--btn:#3a2f28;--ink:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#1d1916;--fg:#f3ebe4;--mut:#b5a79c;--btn:#f3ebe4;--ink:#1d1916}}
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:24px 20px;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif;text-align:center}
h1{margin:0;font-size:24px;overflow-wrap:anywhere}p{margin:0;color:var(--mut);font-size:14px}
img{max-width:100%;max-height:68dvh;border-radius:8px;box-shadow:0 8px 30px #0003}
.btn{display:block;width:100%;max-width:340px;padding:14px 20px;border-radius:999px;background:var(--btn);color:var(--ink);font-weight:600;text-decoration:none}.btn small{display:block;font-weight:400;opacity:.8}
.spin{width:44px;height:44px;border-radius:50%;border:4px solid var(--mut);border-top-color:transparent;animation:s 1s linear infinite}@keyframes s{to{transform:rotate(360deg)}}
</style></head><body>${body}</body></html>`;
}
