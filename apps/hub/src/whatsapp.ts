import { and, desc, eq, inArray } from "drizzle-orm";
import {
  type HdTarget,
  type Job,
  WA_LINK_JOB,
  WA_SEND_JOB,
  WaLinkState,
  WaSelfSettings,
  type WaFile,
  isUserJid,
  maskMsisdn,
  normalizeMsisdn,
  planWaMessages,
  pruneSendLog,
  userJid,
  waRateCheck,
} from "@agent-office/shared";
import type { Hub } from "./core.ts";
import { events, jobs, runs, settings, uploads } from "./db/schema.ts";
import { HttpError } from "./repo.ts";
import { visibleAgents } from "./scope.ts";

/**
 * Task 071 (first part of 057): send finished videos to the owner's own WhatsApp from a bot number.
 * The runner that holds the WhatsApp session does the sending (direct jobs `wa_link` / `wa_send`, no AI,
 * 0 tokens). Recipients come only from the owner's list (`wa.self`); nothing ever goes to a group,
 * a broadcast list or Status. When WhatsApp fails, the files go to Telegram instead.
 */

const SELF_KEY = "wa.self";
const STATUS_KEY = "wa.status";
const SENT_KEY = "wa.sent_log";
/** A pairing code is only good for a few minutes. */
const CODE_TTL_MS = 3 * 60_000;
/** WhatsApp rotates its login QR about every 20 s; an older one is useless. */
const QR_TTL_MS = 60_000;

export interface WaStatus {
  state: WaLinkState;
  /** The bot's number, masked. */
  me: string | null;
  code: string | null;
  code_at: string | null;
  /** The login QR to scan (the raw text; the page draws it). */
  qr: string | null;
  qr_at: string | null;
  error: string | null;
  updated_at: string | null;
  runner_id: string | null;
  /** The newest link request: reports and endings of older (cancelled) ones are ignored. */
  link_job_id?: string | null;
}

export type TelegramFile = (path: string, name: string, caption: string) => Promise<void>;

export class WhatsAppService {
  /** Set by the server once the Telegram bot exists (fallback when WhatsApp fails). */
  telegramFile: TelegramFile | null = null;

  constructor(private readonly hub: Hub) {}

  #get<T>(key: string): T | undefined {
    return this.hub.db.select().from(settings).where(eq(settings.key, key)).get()?.value as T | undefined;
  }

  #set(key: string, value: unknown): void {
    this.hub.db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  }

  settings(): WaSelfSettings {
    const parsed = WaSelfSettings.safeParse(this.#get(SELF_KEY) ?? {});
    return parsed.success ? parsed.data : WaSelfSettings.parse({});
  }

  /** Save the owner's numbers (any format; stored as digits) and the auto-send choice. */
  saveSettings(input: { numbers?: string[]; auto?: { enabled?: boolean; targets?: HdTarget[] } }): WaSelfSettings {
    const cur = this.settings();
    let numbers = cur.numbers;
    if (input.numbers) {
      numbers = [];
      for (const raw of input.numbers) {
        if (!raw.trim()) continue;
        const n = normalizeMsisdn(raw);
        if (!n) throw new HttpError(400, `"${raw}" is not a phone number`);
        if (!numbers.includes(n)) numbers.push(n);
      }
    }
    const next = WaSelfSettings.safeParse({ numbers, auto: { ...cur.auto, ...(input.auto ?? {}) } });
    if (!next.success) throw new HttpError(400, next.error.issues[0]?.message ?? "invalid settings");
    this.#set(SELF_KEY, next.data);
    return next.data;
  }

  status(): WaStatus {
    const s = this.#get<Partial<WaStatus>>(STATUS_KEY) ?? {};
    const codeFresh = s.code && s.code_at && Date.now() - Date.parse(s.code_at) < CODE_TTL_MS;
    const qrFresh = s.qr && s.qr_at && Date.now() - Date.parse(s.qr_at) < QR_TTL_MS;
    return {
      state: WaLinkState.safeParse(s.state).success ? (s.state as WaLinkState) : "unlinked",
      me: s.me ?? null,
      code: codeFresh ? (s.code ?? null) : null,
      code_at: codeFresh ? (s.code_at ?? null) : null,
      qr: qrFresh ? (s.qr ?? null) : null,
      qr_at: qrFresh ? (s.qr_at ?? null) : null,
      error: s.error ?? null,
      updated_at: s.updated_at ?? null,
      runner_id: s.runner_id ?? null,
      link_job_id: s.link_job_id ?? null,
    };
  }

  /** For the Settings page: status, the numbers (masked and full, owner only), and recent sends. */
  view() {
    const cfg = this.settings();
    return {
      status: this.status(),
      settings: cfg,
      numbers: cfg.numbers.map((n) => ({ number: n, masked: maskMsisdn(n) })),
      sent_last_24h: pruneSendLog(this.#get<number[]>(SENT_KEY) ?? [], Date.now()).length,
      recent: this.recentJobs(),
    };
  }

  /** The runner reports how the link is doing (only from a running wa_link / wa_send job on that runner). */
  report(runnerId: string, runId: string, update: { state: string; me?: string | null; code?: string | null; qr?: string | null; error?: string | null }): void {
    const run = this.hub.db.select().from(runs).where(eq(runs.id, runId)).get();
    if (!run || run.runner_id !== runnerId || run.status !== "running") throw new HttpError(404, "run not found");
    const job = this.hub.db.select().from(jobs).where(eq(jobs.id, run.job_id)).get();
    if (!job || (job.type !== WA_LINK_JOB && job.type !== WA_SEND_JOB)) throw new HttpError(403, "not a WhatsApp job");
    const state = WaLinkState.safeParse(update.state);
    if (!state.success) throw new HttpError(400, "bad state");
    const prev = this.status();
    // an older link request that was replaced must not overwrite the new one's code or QR
    const action = (job.input as { params?: { action?: string } }).params?.action;
    const isLinkRequest = job.type === WA_LINK_JOB && (action === "link" || action === "qr");
    if (isLinkRequest && prev.link_job_id && job.id !== prev.link_job_id && state.data !== "linked") return;
    const code = update.code ? String(update.code).slice(0, 16) : null;
    const qr = update.qr ? String(update.qr).slice(0, 1000) : null;
    this.#set(STATUS_KEY, {
      state: state.data,
      me: state.data === "logged_out" ? null : (update.me ?? prev.me),
      code: state.data === "pairing" ? code : null,
      code_at: state.data === "pairing" && code ? new Date().toISOString() : null,
      qr: state.data === "pairing" ? qr : null,
      qr_at: state.data === "pairing" && qr ? new Date().toISOString() : null,
      error: update.error ? String(update.error).slice(0, 300) : null,
      updated_at: new Date().toISOString(),
      runner_id: runnerId,
      link_job_id: prev.link_job_id,
    });
  }

  /** The agent that runs the button jobs: an enabled one in this room, unpinned first (the session lives on one PC). */
  #agent(ws: string) {
    const all = visibleAgents(this.hub.db, ws).filter((a) => a.enabled && !a.config?.external);
    const unpinned = all.filter((a) => !a.runner_id);
    const agent = unpinned.find((a) => a.slug === "editor") ?? unpinned[0] ?? all.find((a) => a.slug === "editor") ?? all[0];
    if (!agent) throw new HttpError(409, "no enabled agent in this room to run the WhatsApp job");
    return agent;
  }

  #linkJob(ws: string, params: Record<string, unknown>, title: string): Job {
    return this.hub.createJob(
      { agent_id: this.#agent(ws).id, project_id: null, type: WA_LINK_JOB, title, input: { text: title, params }, trigger: "manual" },
      ws,
    );
  }

  /**
   * Start linking: the runner asks WhatsApp for a pairing code for the bot's number (`code`), or shows
   * WhatsApp's login QR to scan with the bot phone (`qr`). An older link request still open is cancelled
   * first: two at once make WhatsApp drop the code or QR already on screen ("Couldn't link device").
   */
  link(phone: string | undefined, ws: string, method: "code" | "qr" = "code"): Job {
    let params: Record<string, unknown> = { action: "qr" };
    if (method === "code") {
      const n = normalizeMsisdn(phone ?? "");
      if (!n) throw new HttpError(400, "enter the bot's phone number (the spare SIM)");
      if (this.settings().numbers.includes(n)) throw new HttpError(400, "the bot needs its own number (a spare SIM), not one of your numbers");
      params = { action: "link", phone: n };
    }
    const open = this.hub.db
      .select({ id: jobs.id, input: jobs.input })
      .from(jobs)
      .where(and(eq(jobs.type, WA_LINK_JOB), inArray(jobs.status, ["queued", "running"])))
      .all()
      .filter((j) => {
        const a = (j.input as { params?: { action?: string } }).params?.action;
        return a === "link" || a === "qr";
      });
    for (const j of open) this.hub.cancelJob(j.id, "replaced by a new link request");
    const job = this.#linkJob(ws, params, method === "qr" ? "WhatsApp: link the bot by QR" : "WhatsApp: link the bot number");
    this.#set(STATUS_KEY, {
      ...this.status(),
      state: "connecting",
      code: null,
      code_at: null,
      qr: null,
      qr_at: null,
      error: null,
      updated_at: new Date().toISOString(),
      link_job_id: job.id,
    });
    return job;
  }

  check(ws: string): Job {
    return this.#linkJob(ws, { action: "status" }, "WhatsApp: check the link");
  }

  unlink(ws: string): Job {
    return this.#linkJob(ws, { action: "logout" }, "WhatsApp: unlink the bot number");
  }

  /**
   * Send files to the owner's numbers. `files` are uploads of this room, in order (Story parts 1..N).
   * Throws 409 when no number is set, 429 over the sending limits.
   */
  send(files: WaFile[], ws: string, opts: { label?: string; source_job_id?: string | null; auto?: boolean } = {}): Job {
    const cfg = this.settings();
    if (!cfg.numbers.length) throw new HttpError(409, "add your WhatsApp number first (Settings → WhatsApp)");
    if (!files.length) throw new HttpError(404, "no finished file to send");
    const to = cfg.numbers.map(userJid).filter(isUserJid);
    const plan = planWaMessages(files, opts.label);
    if (!plan.messages.length) throw new HttpError(400, plan.notes.join(" ") || "nothing to send");
    const now = Date.now();
    const log = pruneSendLog(this.#get<number[]>(SENT_KEY) ?? [], now);
    const count = plan.messages.length * to.length;
    const rate = waRateCheck(log, now, count);
    if (!rate.ok) throw new HttpError(429, `WhatsApp: ${rate.reason}. Cuba lagi selepas ${new Date(rate.retry_at).toLocaleTimeString("ms-MY", { timeZone: "Asia/Kuala_Lumpur", hour: "2-digit", minute: "2-digit" })}.`);
    this.#set(SENT_KEY, [...log, ...Array.from({ length: count }, () => now)]);
    const attachments = plan.messages.map((m) => ({ id: m.upload_id, name: m.name, content_type: m.content_type }));
    const title = `WhatsApp to me: ${files[0]!.name}${files.length > 1 ? ` (+${files.length - 1})` : ""}`.slice(0, 200);
    return this.hub.createJob(
      {
        agent_id: this.#agent(ws).id,
        project_id: null,
        type: WA_SEND_JOB,
        title,
        input: {
          text: title,
          attachments,
          params: { to, messages: plan.messages },
          notes: plan.notes,
          ...(opts.source_job_id ? { source_job_id: opts.source_job_id } : {}),
          ...(opts.auto ? { auto: true } : {}),
        },
        trigger: "manual",
      },
      ws,
    );
  }

  /** Uploads of this room as WhatsApp files (checked: same room, exist). */
  filesOf(uploadIds: string[], ws: string, target?: HdTarget | null): WaFile[] {
    if (!uploadIds.length) return [];
    const rows = this.hub.db.select().from(uploads).where(inArray(uploads.id, uploadIds)).all();
    return uploadIds.map((id) => {
      const u = rows.find((r) => r.id === id);
      if (!u || u.workspace_id !== ws) throw new HttpError(404, "file not found");
      return { upload_id: u.id, name: u.name, content_type: u.content_type, size: u.size, target: target ?? null };
    });
  }

  /** The files a finished Video HD job made, oldest first (Story parts in order). */
  hdResults(jobId: string, ws: string): { files: WaFile[]; target: HdTarget | null } {
    const job = this.hub.db.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.workspace_id, ws))).get();
    if (!job) throw new HttpError(404, "job not found");
    const runIds = this.hub.db.select({ id: runs.id }).from(runs).where(eq(runs.job_id, jobId)).all().map((r) => r.id);
    const target = (job.input.target as HdTarget | undefined) ?? null;
    if (!runIds.length) return { files: [], target };
    const made = this.hub.db.select().from(uploads).where(inArray(uploads.run_id, runIds)).orderBy(uploads.created_at, uploads.id).all();
    return { files: made.map((u) => ({ upload_id: u.id, name: u.name, content_type: u.content_type, size: u.size, target })), target };
  }

  /** Called when a Video HD run finishes: auto-send when the owner switched it on for this target (once per run). */
  autoAfterHd(runId: string, job: { id: string; workspace_id: string; input: Record<string, unknown> }): void {
    const cfg = this.settings();
    const target = (job.input.target as HdTarget | undefined) ?? "tiktok";
    if (!cfg.auto.enabled || !cfg.numbers.length || !cfg.auto.targets.includes(target)) return;
    const marker = `wa.auto.${runId}`;
    if (this.#get(marker)) return;
    this.#set(marker, true);
    const made = this.hub.db.select().from(uploads).where(eq(uploads.run_id, runId)).orderBy(uploads.created_at, uploads.id).all();
    if (!made.length) return;
    try {
      this.send(
        made.map((u) => ({ upload_id: u.id, name: u.name, content_type: u.content_type, size: u.size, target })),
        job.workspace_id,
        { source_job_id: job.id, auto: true },
      );
    } catch (err) {
      console.error(`[whatsapp] auto-send for ${job.id} skipped: ${(err as Error).message}`);
    }
  }

  /**
   * A wa_link run ended. When it did not finish, the page must not keep saying "connecting": show why.
   * A linked session stays linked (a failed "check" does not unlink it).
   */
  afterLink(job: { id: string; input: Record<string, unknown> }, status: string, error: string | undefined): void {
    if (status === "done") return;
    const prev = this.status();
    const action = (job.input as { params?: { action?: string } }).params?.action;
    // a newer link request is in charge: an older, replaced one must not touch the status
    if ((action === "link" || action === "qr") && prev.link_job_id && prev.link_job_id !== job.id) return;
    const stuck = prev.state === "connecting" || prev.state === "pairing";
    this.#set(STATUS_KEY, {
      ...prev,
      state: stuck ? (prev.me ? "linked" : "unlinked") : prev.state,
      code: null,
      code_at: null,
      qr: null,
      qr_at: null,
      error: String(error ?? (status === "cancelled" ? "cancelled" : "failed")).slice(0, 300),
      updated_at: new Date().toISOString(),
    });
  }

  /** A wa_send run ended. Failed: send the files through Telegram instead and say why. */
  async afterSend(job: { id: string; input: Record<string, unknown> }, status: string, error: string | undefined): Promise<void> {
    if (status !== "failed" || !this.telegramFile) return;
    const atts = (job.input.attachments as { id: string; name: string }[] | undefined) ?? [];
    let first = true;
    for (const a of atts) {
      const f = this.hub.publisher.uploadFile(a.id);
      if (!f) continue;
      const why = first ? `WhatsApp tak dapat hantar (${(error ?? "unknown").slice(0, 200)}), jadi ini melalui Telegram.\n` : "";
      first = false;
      await this.telegramFile(f.file, f.row.name, `${why}${f.row.name}`).catch((err) => console.error(`[whatsapp] Telegram fallback failed: ${(err as Error).message}`));
    }
  }

  /** Latest WhatsApp jobs (Settings page and the buttons' progress). */
  recentJobs(limit = 10) {
    return this.hub.db
      .select({ id: jobs.id, type: jobs.type, title: jobs.title, status: jobs.status, created_at: jobs.created_at, input: jobs.input })
      .from(jobs)
      .where(inArray(jobs.type, [WA_LINK_JOB, WA_SEND_JOB]))
      .orderBy(desc(jobs.created_at))
      .limit(limit)
      .all()
      .map((j) => ({
        id: j.id,
        type: j.type,
        title: j.title,
        status: j.status,
        created_at: j.created_at,
        source_job_id: (j.input.source_job_id as string | undefined) ?? null,
        notes: (j.input.notes as string[] | undefined) ?? [],
      }));
  }

  /** One job's state for a button (queued → running → done / failed with the reason). */
  jobState(jobId: string, ws: string) {
    const j = this.hub.db.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.workspace_id, ws))).get();
    if (!j || (j.type !== WA_SEND_JOB && j.type !== WA_LINK_JOB)) throw new HttpError(404, "job not found");
    const run = this.hub.db.select().from(runs).where(eq(runs.job_id, j.id)).orderBy(desc(runs.started_at)).get();
    const failed = run
      ? this.hub.db
          .select({ payload: events.payload })
          .from(events)
          .where(and(eq(events.run_id, run.id), eq(events.type, "run.failed")))
          .orderBy(desc(events.id))
          .get()
      : undefined;
    const error = (failed?.payload as { error?: string } | undefined)?.error ?? null;
    return { id: j.id, status: j.status, error, notes: (j.input.notes as string[] | undefined) ?? [] };
  }
}
