import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { and, eq } from "drizzle-orm";
import { AUDIO_TYPES, DOC_TYPES, MEDIA_TYPES, VIDEO_TYPES, freshFetch, groupDraftSets, redactString, type AgentEvent } from "@agent-office/shared";
import type { Hub } from "./core.ts";
import { agents, approvals, contentDrafts, jobs, projects, settings } from "./db/schema.ts";
import type { Integrations } from "./integrations.ts";
import { getAgent, getJob, getRun } from "./repo.ts";
import { OWNER_WORKSPACE, ownApproval, ownDraft } from "./scope.ts";

const POLL_TIMEOUT_S = 25;
const MESSAGE_MAX = 3500;
/** Job types whose finished report is sent to the owner (Pak Guard's morning report, the nightly smoke test). */
const REPORT_JOB_TYPES = new Set(["health_check", "smoke_test", "bookings_report", "daily_briefing", "project_status"]);
/** Photos sent as an album arrive as separate messages: wait this long for the rest. */
const ALBUM_WAIT_MS = 1500;
/** At most this many draft cards per run; the rest are summarised. */
const DRAFT_CARDS_PER_RUN = 5;
const CHAT_KEY = "telegram.chat";
const SCRIPT_CARDS_KEY = "telegram.script_cards";

interface TgPhoto {
  file_id: string;
  file_size?: number;
  width?: number;
  height?: number;
}
/** A video or file sent as a "document". */
interface TgFile {
  file_id: string;
  file_size?: number;
  file_name?: string;
  mime_type?: string;
}
/** One file to hand to the agent: the photo's largest size, or the video. */
interface InFile {
  file_id: string;
  file_size?: number;
  name: string;
  type: string;
}
/** Telegram bots may download files up to 20 MB and send up to 50 MB. */
const TG_DOWNLOAD_MAX = 20 * 1024 * 1024;
const TG_SEND_MAX = 50 * 1024 * 1024;

interface TgMessage {
  message_id?: number;
  chat: { id: number };
  from?: { id: number };
  text?: string;
  caption?: string;
  photo?: TgPhoto[];
  video?: TgFile;
  document?: TgFile;
  /** A music/recording file, and a voice note (OGG/Opus, no file name). */
  audio?: TgFile;
  voice?: TgFile;
  media_group_id?: string;
  reply_to_message?: TgMessage;
}
interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: { id: string; from: { id: number }; data?: string; message?: { message_id: number; chat: { id: number } } };
}

/** Which agent the owner is chatting with from Telegram, and the thread (stored in `settings`). */
interface TgChat {
  agent_id: string | null;
  thread_id: string | null;
  project_id: string | null;
}

/**
 * Telegram bot for the owner (spec §12, extended):
 * - approvals with inline Approve / Reject buttons;
 * - every new draft as a card with Approve / Reject (approving a website post publishes it);
 * - chatting with an agent (Publisher by default): text and photos go to the agent, its answer
 *   comes back here. /agent, /project and /new switch who and what;
 * - morning reports, failures, budgets.
 * Long polling, so the hub needs no public URL. Only the configured owner chat is answered
 * (except /id for setup), and every button carries an HMAC so a forged callback decides nothing.
 */
export class TelegramBot {
  #abort: AbortController | null = null;
  #offset = 0;
  /** Highest offset the poll loop has already sent to Telegram (which confirms every update below it). */
  #sentOffset = 0;
  #unsubscribe: (() => void) | null = null;
  #lastPollOkAt: string | null = null;
  #lastPollError: string | null = null;
  readonly #handledCallbacks = new Set<string>();
  /** approval id -> the message with its buttons (so a web decision can update it). */
  readonly #approvalMessages = new Map<string, { chat: string; message_id: number }>();
  /** run id -> drafts saved, sent as cards once the run ends. */
  readonly #draftsByRun = new Map<string, string[]>();
  /** Telegram message_id -> `video_script` draft id (so text replies become revision feedback; Task 074). */
  readonly #scriptCardMessages = new Map<number, string>();
  /** media_group_id -> photos and caption collected so far. */
  readonly #albums = new Map<string, { files: InFile[]; caption: string; timer: ReturnType<typeof setTimeout> }>();

  constructor(
    private readonly hub: Hub,
    private readonly integrations: Integrations,
    private readonly apiBase: string,
    private readonly secretsKey: string,
  ) {}

  start(): void {
    this.#unsubscribe = this.hub.store.subscribe((e) => void this.#onEvent(e).catch((err) => console.error("[telegram] notify failed:", redactString(String(err)))));
    if (this.hub.studio) {
      this.hub.studio.onTelegramHdDone = (job, uploadId) => void this.#onTelegramHdDone(job, uploadId).catch((err) => console.error("[telegram] /post HD hook failed:", redactString(String(err))));
      this.hub.studio.onTelegramCaptionDone = (job, caption, error) => void this.#onTelegramCaptionDone(job, caption, error).catch((err) => console.error("[telegram] /post caption hook failed:", redactString(String(err))));
      this.hub.studio.onBulkSetReady = (setId, ws) => {
        if (ws !== "owner") return;
        const rows = this.hub.db
          .select()
          .from(contentDrafts)
          .where(and(eq(contentDrafts.workspace_id, ws), eq(contentDrafts.status, "draft")))
          .all()
          .filter((r) => r.meta?.set_id === setId);
        if (rows.length) {
          void this.#sendSetCard(setId, rows, "Bulk Quick Post").catch((err) =>
            console.error("[telegram] bulk set card failed:", redactString(String(err))),
          );
        }
      };
      this.hub.studio.onExplainerVideoDraftCreated = (draft, ws) => {
        if (ws !== OWNER_WORKSPACE) return;
        void this.#sendDraftCard(draft.id, "Cikgu Info").catch((err) =>
          console.error("[telegram] explainer video card failed:", redactString(String(err))),
        );
      };
      this.hub.studio.onExplainerVideoFailed = (scriptDraft, reason, ws) => {
        if (ws !== OWNER_WORKSPACE) return;
        void this.notify(`⚠️ Render video gagal untuk 「${scriptDraft.title}」:\n${reason}\n\nBuka Agent Office → Drafts untuk tekan "Cuba render semula".`).catch((err) =>
          console.error("[telegram] explainer video failed notice error:", redactString(String(err))),
        );
      };
    }
    this.integrations.onTelegramChange(() => this.#restartPolling());
    this.#restartPolling();
  }

  get lastPollOkAt(): string | null {
    return this.#lastPollOkAt;
  }

  get lastPollError(): string | null {
    return this.#lastPollError;
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#abort?.abort();
    this.#abort = null;
    for (const a of this.#albums.values()) clearTimeout(a.timer);
    this.#albums.clear();
  }

  // ---------------------------------------------------------------- Bot API

  async #call<T>(token: string, method: string, body: Record<string, unknown>, timeoutMs = 15_000, signal?: AbortSignal): Promise<T> {
    const res = await freshFetch(`${this.apiBase}/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      timeoutMs,
      signal,
    });
    const json = (await res.json().catch(() => null)) as { ok: boolean; result?: T; description?: string } | null;
    if (!json?.ok) throw new Error(`Telegram ${method} failed: ${json?.description ?? res.status}`);
    return json.result as T;
  }

  /** Send a video file to the owner (multipart upload). */
  async #sendVideo(path: string, name: string, caption: string): Promise<void> {
    const cfg = this.integrations.telegram();
    if (!cfg?.chatId) return;
    const form = new FormData();
    form.set("chat_id", cfg.chatId);
    form.set("caption", caption.slice(0, 1000));
    form.set("supports_streaming", "true");
    form.set("video", Bun.file(path), name);
    const res = await freshFetch(`${this.apiBase}/bot${cfg.token}/sendVideo`, { method: "POST", body: form, timeoutMs: 5 * 60_000 });
    const json = (await res.json().catch(() => null)) as { ok: boolean; description?: string } | null;
    if (!json?.ok) throw new Error(`Telegram sendVideo failed: ${json?.description ?? res.status}`);
  }

  /**
   * Send a file to the owner (task 071: the WhatsApp fallback). Videos ≤ 50 MB as video, other files
   * ≤ 50 MB as a document; bigger files only as a note (the bot API refuses uploads over 50 MB).
   */
  async sendFile(path: string, name: string, caption: string): Promise<void> {
    const cfg = this.integrations.telegram();
    if (!cfg?.chatId) return;
    const size = Bun.file(path).size;
    if (size > TG_SEND_MAX) {
      await this.notify(`${caption}\n(Fail ${Math.round(size / 1024 / 1024)} MB terlalu besar untuk Telegram: muat turun dari MyOfis.)`);
      return;
    }
    if (/\.(mp4|mov|m4v|webm)$/i.test(name)) return this.#sendVideo(path, name, caption);
    const form = new FormData();
    form.set("chat_id", cfg.chatId);
    form.set("caption", caption.slice(0, 1000));
    form.set("document", Bun.file(path), name);
    const res = await freshFetch(`${this.apiBase}/bot${cfg.token}/sendDocument`, { method: "POST", body: form, timeoutMs: 5 * 60_000 });
    const json = (await res.json().catch(() => null)) as { ok: boolean; description?: string } | null;
    if (!json?.ok) throw new Error(`Telegram sendDocument failed: ${json?.description ?? res.status}`);
  }

  /** Send a text to the owner. Returns false when Telegram is not set up. */
  async notify(text: string, extra: Record<string, unknown> = {}): Promise<{ message_id: number } | null> {
    const cfg = this.integrations.telegram();
    if (!cfg?.chatId) return null;
    return this.#call<{ message_id: number }>(cfg.token, "sendMessage", { chat_id: cfg.chatId, text: clip(text), disable_web_page_preview: true, ...extra });
  }

  /** "Test" button in Settings. */
  async test(): Promise<void> {
    const sent = await this.notify("✅ Agent Office is connected. Approvals, drafts, morning reports and failures will come here. Send a message or a photo to chat with an agent.");
    if (!sent) throw new Error("set the bot token and your chat id first");
  }

  // ---------------------------------------------------------------- signing

  #sign(subject: string, d: string): string {
    return createHmac("sha256", this.secretsKey).update(`tg:${subject}:${d}`).digest("base64url").slice(0, 12);
  }

  #verify(subject: string, d: string, sig: string): boolean {
    const want = Buffer.from(this.#sign(subject, d));
    const got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got);
  }

  /**
   * `a:<approval id>:<y|n>:<sig>` (an approval), `d:<draft id>:<y|n>:<sig>` (a draft),
   * `s:<set id>:<y|n>:<sig>` (a post set), or `q:<draft id>:<now|8pm|cancel>:<sig>` (Telegram /post)
   * → decision, or null when malformed or forged.
   */
  parseCallback(
    data: string,
  ):
    | { kind: "approval" | "draft" | "set"; id: string; yes: boolean; queue?: boolean }
    | { kind: "quickpost"; id: string; action: "now" | "8pm" | "cancel" }
    | { kind: "service"; name: string; action: "start" | "stop" | "restart" | "cancel" }
    | null {
    const svcm = data.match(/^sv:(start|stop|restart|cancel):([A-Za-z0-9._-]{1,40}):([A-Za-z0-9_-]{12})$/);
    if (svcm) {
      const [, action, name, sig] = svcm as unknown as [string, "start" | "stop" | "restart" | "cancel", string, string];
      if (!this.#verify(`sv:${name}`, action, sig)) return null;
      return { kind: "service", name, action };
    }
    const qm = data.match(/^q:([A-Za-z0-9_-]{3,40}):(now|8pm|cancel):([A-Za-z0-9_-]{12})$/);
    if (qm) {
      const [, id, action, sig] = qm as unknown as [string, string, "now" | "8pm" | "cancel", string];
      if (!this.#verify(`q:${id}`, action, sig)) return null;
      return { kind: "quickpost", id, action };
    }
    const sm = data.match(/^s:([A-Za-z0-9_:-]{3,48}):([yn]):([A-Za-z0-9_-]{12})$/);
    if (sm) {
      const [, id, d, sig] = sm as unknown as [string, string, "y" | "n", string];
      if (!this.#verify(`s:${id}`, d, sig)) return null;
      return { kind: "set", id, yes: d === "y" };
    }
    const m = data.match(/^([ad]):([A-Za-z0-9_-]{3,40}):([ynq]):([A-Za-z0-9_-]{12})$/);
    if (!m) return null;
    const [, k, id, d, sig] = m as unknown as [string, "a" | "d", string, "y" | "n" | "q", string];
    if (d === "q" && k !== "d") return null;
    const subject = k === "a" ? id : `${k}:${id}`;
    if (!this.#verify(subject, d, sig)) return null;
    return { kind: k === "a" ? "approval" : "draft", id, yes: d === "y", ...(d === "q" ? { queue: true } : {}) };
  }

  quickPostCallbackData(draftId: string, action: "now" | "8pm" | "cancel"): string {
    return `q:${draftId}:${action}:${this.#sign(`q:${draftId}`, action)}`;
  }

  serviceCallbackData(name: string, action: "start" | "stop" | "restart" | "cancel"): string {
    if (name.length > 40) throw new Error("Service name too long for Telegram button (max 40 chars)");
    return `sv:${action}:${name}:${this.#sign(`sv:${name}`, action)}`;
  }

  callbackData(approvalId: string, d: "y" | "n"): string {
    return `a:${approvalId}:${d}:${this.#sign(approvalId, d)}`;
  }

  draftCallbackData(draftId: string, d: "y" | "n" | "q"): string {
    return `d:${draftId}:${d}:${this.#sign(`d:${draftId}`, d)}`;
  }

  setCallbackData(setId: string, d: "y" | "n"): string {
    return `s:${setId}:${d}:${this.#sign(`s:${setId}`, d)}`;
  }

  // ---------------------------------------------------------------- outgoing

  async #onEvent(e: AgentEvent): Promise<void> {
    if (!this.integrations.telegram()) return;
    // the bot is the owner's phone: members' work is never sent here
    if (e.workspace_id && e.workspace_id !== OWNER_WORKSPACE) return;
    const agentName = () => (e.agent_id ? (getAgent(this.hub.db, e.agent_id)?.name ?? "An agent") : "An agent");
    const jobTitle = () => {
      const run = e.run_id ? getRun(this.hub.db, e.run_id) : undefined;
      return run ? (getJob(this.hub.db, run.job_id)?.title ?? "") : "";
    };
    switch (e.type) {
      case "agent.needs_approval": {
        const p = e.payload;
        const icon = p.risk_level === "dangerous" ? "⚠️" : "🔔";
        const sent = await this.notify(`${icon} ${agentName()} needs your OK (${p.risk_level})\n\n${p.action}\n\nJob: ${jobTitle()}`, {
          reply_markup: {
            inline_keyboard: [
              [
                { text: "✅ Approve", callback_data: this.callbackData(p.approval_id, "y") },
                { text: "❌ Reject", callback_data: this.callbackData(p.approval_id, "n") },
              ],
            ],
          },
        });
        const cfg = this.integrations.telegram();
        if (sent && cfg) this.#approvalMessages.set(p.approval_id, { chat: cfg.chatId, message_id: sent.message_id });
        return;
      }
      case "approval.decided": {
        // decided on the web (Telegram decisions edit their own message): take the buttons away
        const msg = this.#approvalMessages.get(e.payload.approval_id);
        this.#approvalMessages.delete(e.payload.approval_id);
        if (!msg || e.payload.via === "telegram") return;
        const cfg = this.integrations.telegram();
        if (!cfg) return;
        await this.#call(cfg.token, "editMessageReplyMarkup", { chat_id: msg.chat, message_id: msg.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
        await this.notify(`${e.payload.decision === "approved" ? "✅ Approved" : "❌ Rejected"} on the web.`, { reply_to_message_id: msg.message_id });
        return;
      }
      case "draft.created": {
        if (!e.run_id) return;
        this.#draftsByRun.set(e.run_id, [...(this.#draftsByRun.get(e.run_id) ?? []), e.payload.draft_id]);
        return;
      }
      case "run.failed": {
        this.#draftsByRun.delete(e.payload.run_id);
        const job = getJob(this.hub.db, e.payload.job_id);
        if (job?.input.source === "telegram") {
          await this.notify(`❌ ${agentName()} could not answer: ${e.payload.error}`);
          return;
        }
        // a failed web chat message already shows in the chat itself
        if (job?.type === "chat") return;
        await this.notify(`❌ ${agentName()} failed: ${jobTitle()}\n\n${e.payload.error}`);
        return;
      }
      case "run.finished": {
        const drafts = this.#draftsByRun.get(e.payload.run_id) ?? [];
        this.#draftsByRun.delete(e.payload.run_id);
        if (e.payload.status !== "done") return;
        const job = getJob(this.hub.db, e.payload.job_id);
        // the agent's answer to a message sent from Telegram goes back to Telegram
        if (job?.input.source === "telegram") {
          const out = this.hub.store.state.runs[e.payload.run_id]?.output?.trim();
          await this.notify(`${agentName()}: ${out || "(no answer)"}`);
        }
        const rows = drafts
          .map((id) => this.hub.db.select().from(contentDrafts).where(eq(contentDrafts.id, id)).get())
          .filter((r): r is NonNullable<typeof r> => !!r && r.status === "draft");
        const groups = groupDraftSets(rows);
        for (const g of groups.slice(0, DRAFT_CARDS_PER_RUN)) {
          if (g.set_id) await this.#sendSetCard(g.set_id, g.drafts, agentName());
          else await this.#sendDraftCard(g.drafts[0]!.id, agentName());
        }
        if (groups.length > DRAFT_CARDS_PER_RUN) await this.notify(`📝 …and ${groups.length - DRAFT_CARDS_PER_RUN} more draft(s)/set(s) in Agent Office → Drafts.`);
        if (job && REPORT_JOB_TYPES.has(job.type)) {
          const out = this.hub.store.state.runs[e.payload.run_id]?.output?.trim();
          if (out) await this.notify(`📋 ${agentName()}: ${job.title}\n\n${out}`);
        }
        return;
      }
      case "skill.proposed":
        await this.notify(`🧠 ${agentName()} wants to ${e.payload.action} the skill "${e.payload.name}". Review it in Agent Office → Skills.`);
        return;
      case "budget.exceeded":
        await this.notify(`💤 ${agentName()} used today's token budget (${e.payload.used.toLocaleString("en")} / ${e.payload.budget.toLocaleString("en")}) and went home. Jobs wait until tomorrow or a higher budget.`);
        return;
      default:
        return;
    }
  }

  /** One post set card with Lulus semua / Tolak (HMAC-signed like draft buttons). */
  async #sendSetCard(setId: string, items: (typeof contentDrafts.$inferSelect)[], agentName: string): Promise<void> {
    if (!items.length) return;
    const project = this.hub.db.select({ name: projects.name }).from(projects).where(eq(projects.id, items[0]!.project_id)).get();
    const lines = items.map((d) => {
      if (d.meta?.repost_of) {
        const orig = this.hub.content.draft(d.meta.repost_of);
        const origLine = (orig?.body ?? d.title).split(/\r?\n/)[0]?.slice(0, 70) ?? d.title;
        const views = d.meta.repost_original_views ?? 0;
        return `• 🔁 Repost: ${origLine} (asal: ${views.toLocaleString()} views)`;
      }
      const place = d.meta?.placement ? ` (${d.meta.placement})` : "";
      const whenIso = d.publish_at ?? d.meta?.proposed_publish_at ?? null;
      const whenLabel = whenIso
        ? ` · 🕒 ${new Intl.DateTimeFormat("ms-MY", { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(whenIso))}`
        : "";
      const preview = d.body.replace(/\s+/g, " ").slice(0, 90);
      return `• ${d.platform}${place}${whenLabel}: ${d.title} — ${preview}${d.body.length > 90 ? "…" : ""}`;
    });
    const text = [
      `📦 ${agentName} menyediakan set pos (${items.length} draf) untuk ${project?.name ?? "projek"}`,
      "",
      ...lines,
      "",
      "Semak butiran penuh atau jadualkan di Agent Office → Drafts.",
    ].join("\n");
    await this.notify(text, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "✅ Lulus semua", callback_data: this.setCallbackData(setId, "y") },
            { text: "❌ Tolak", callback_data: this.setCallbackData(setId, "n") },
          ],
        ],
      },
    });
  }

  /** Register a sent Telegram message_id for a `video_script` card (persisted in settings, cap 200, so replies survive hub restarts). */
  registerScriptCardMessage(messageId: number, draftId: string): void {
    this.#scriptCardMessages.set(messageId, draftId);
    if (this.#scriptCardMessages.size > 200) {
      const first = this.#scriptCardMessages.keys().next().value;
      if (first !== undefined) this.#scriptCardMessages.delete(first);
    }
    const row = this.hub.db.select().from(settings).where(eq(settings.key, SCRIPT_CARDS_KEY)).get();
    const prev = Array.isArray(row?.value) ? (row.value as [number, string][]) : [];
    const next = [...prev.filter(([mid]) => mid !== messageId), [messageId, draftId] as [number, string]].slice(-200);
    this.hub.db
      .insert(settings)
      .values({ key: SCRIPT_CARDS_KEY, value: next })
      .onConflictDoUpdate({ target: settings.key, set: { value: next } })
      .run();
  }

  /** Look up a `video_script` draft id by Telegram message_id (memory first, then persisted settings). */
  #lookupScriptCardMessage(messageId: number): string | null {
    const cached = this.#scriptCardMessages.get(messageId);
    if (cached) return cached;
    const row = this.hub.db.select().from(settings).where(eq(settings.key, SCRIPT_CARDS_KEY)).get();
    if (!Array.isArray(row?.value)) return null;
    for (const [mid, did] of row.value as [number, string][]) {
      if (typeof mid === "number" && typeof did === "string") {
        this.#scriptCardMessages.set(mid, did);
      }
    }
    return this.#scriptCardMessages.get(messageId) ?? null;
  }

  /** Format a draft's Telegram approval card text (including topic, pillar, and sources / fact sheet). */
  formatDraftCard(
    d: { id?: string; title: string; body: string; platform: string; kind: string; project_id: string; meta: typeof contentDrafts.$inferSelect.meta },
    agentName: string,
    projectName: string,
  ): string {
    const meta = d.meta;
    const pillarLabels: Record<string, string> = {
      tech: "Teknologi & Gajet",
      general: "Pengetahuan Am & Fakta",
      money: "Kewangan & Tip Harian",
      trend: "Berita & Trend Minggu Ini",
    };
    const pillarLine = meta?.pillar ? `📌 Tonggak: ${pillarLabels[meta.pillar] ?? meta.pillar}` : "";

    // Task 074 Step 1: `video_script` card -> topic, pillar, hook, short scene narrations, and fact sheet (claim -> value -> domain, max 8)
    if (d.kind === "video_script") {
      const sc = meta?.script;
      const lines: string[] = [
        `📜 ${agentName} menyediakan skrip video untuk ${projectName}`,
        "",
        `「${d.title}」`,
        ...(pillarLine ? [pillarLine] : []),
      ];
      if (sc?.hook) lines.push("", `🎯 Hook: ${sc.hook}`);
      if (sc?.scenes?.length) {
        lines.push("", "🎬 Babak:");
        for (let i = 0; i < sc.scenes.length; i++) {
          const s = sc.scenes[i]!;
          const narr = s.narration.length > 90 ? `${s.narration.slice(0, 89)}…` : s.narration;
          lines.push(`${i + 1}. ${narr}`);
        }
      }
      const sheet = meta?.fact_sheet ?? sc?.fact_sheet ?? [];
      if (sheet.length) {
        lines.push("", "🔎 Lembaran Fakta:");
        const shown = sheet.slice(0, 8);
        for (const f of shown) {
          let dom = "";
          if (f.source_url) {
            try {
              dom = new URL(f.source_url).hostname.replace(/^www\./, "");
            } catch {
              dom = f.source_url;
            }
          }
          lines.push(`• ${f.claim} → ${f.value}${dom ? ` → ${dom}` : ""}`);
        }
        if (sheet.length > 8) {
          const base = (this.hub.config.publicBaseUrl ?? "").trim().replace(/\/+$/, "");
          const link = base ? `${base}/drafts` : "Agent Office → Drafts";
          lines.push(`+${sheet.length - 8} lagi (${link})`);
        }
      }
      lines.push("", "💬 Balas mesej ini dengan teks untuk beri komen semakan semula.");
      return lines.join("\n");
    }

    const web = d.kind === "web_post";
    const head = web
      ? `🌐 ${agentName} drafted a website post for ${projectName}`
      : `📝 ${agentName} drafted a ${d.platform} ${d.kind.replace(/_/g, " ")} for ${projectName}`;
    const details = web && meta ? [meta.post_type, meta.event_date, meta.event_time, meta.location].filter(Boolean).join(" · ") : "";
    const sourcesBlock = (() => {
      const sheet = meta?.fact_sheet ?? [];
      if (!sheet.length) return "";
      const seen = new Set<string>();
      const lines: string[] = [];
      for (const item of sheet) {
        if (!item.source_url) continue;
        let domain = item.source_url;
        try {
          domain = new URL(item.source_url).hostname.replace(/^www\./, "");
        } catch {
          /* keep raw */
        }
        const label = (item.title?.trim() || item.claim.trim()).slice(0, 80);
        const key = `${domain}|${label}`;
        if (seen.has(key)) continue;
        seen.add(key);
        lines.push(`• ${domain} — ${label}`);
        if (lines.length >= 5) break;
      }
      return lines.length ? `\n\n🔎 Sumber:\n${lines.join("\n")}` : "";
    })();
    return [
      head,
      "",
      `「${d.title}」${pillarLine ? `\n${pillarLine}` : ""}${details ? `\n${details}` : ""}${web && meta?.cover_upload_id ? "\n📷 with cover photo" : ""}`,
      "",
      d.body.length > 1500 ? `${d.body.slice(0, 1500)}…\n(full text in Agent Office → Drafts)` : d.body,
    ].join("\n") + sourcesBlock;
  }

  /** One draft with Approve / Reject. Approving a website post publishes it; queue-intent drafts go to queue; video_script starts render. */
  async #sendDraftCard(draftId: string, agentName: string): Promise<void> {
    const d = this.hub.db.select().from(contentDrafts).where(eq(contentDrafts.id, draftId)).get();
    if (!d || d.status !== "draft") return;
    const project = this.hub.db.select({ name: projects.name }).from(projects).where(eq(projects.id, d.project_id)).get();
    const isScript = d.kind === "video_script";
    const web = d.kind === "web_post";
    const social = !web && !isScript && this.hub.social.configured(d.platform, d.project_id) ? d.platform : null;
    const meta = d.meta;
    const queueOnApprove = !isScript && meta?.bulk_when === "queue";
    const text = this.formatDraftCard(d, agentName, project?.name ?? "a project");
    const video = meta?.video_upload_id ? this.hub.publisher.uploadFile(meta.video_upload_id) : null;
    if (video && video.row.size <= TG_SEND_MAX) await this.#sendVideo(video.file, video.row.name, `🎬 ${d.title}`).catch((err) => console.error("[telegram] video failed:", redactString(String(err))));
    else if (video) await this.notify(`🎬 The video is ${Math.round(video.row.size / 1024 ** 2)} MB, too big for Telegram (50 MB): watch it in Agent Office → Drafts.`);
    const sent = await this.notify(text, {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: isScript
                ? "✅ Lulus → buat video"
                : queueOnApprove
                  ? "✅ Lulus (→ queue)"
                  : web
                    ? "✅ Approve & publish"
                    : social
                      ? `✅ Approve & post to ${social[0]!.toUpperCase()}${social.slice(1)}`
                      : "✅ Approve",
              callback_data: this.draftCallbackData(draftId, "y"),
            },
            ...(!isScript && !queueOnApprove && (web || social) ? [{ text: "📅 Queue", callback_data: this.draftCallbackData(draftId, "q") }] : []),
            { text: isScript || queueOnApprove ? "❌ Tolak" : "❌ Reject", callback_data: this.draftCallbackData(draftId, "n") },
          ],
        ],
      },
    });
    if (isScript && sent?.message_id) {
      this.registerScriptCardMessage(sent.message_id, draftId);
    }
  }

  // ---------------------------------------------------------------- incoming (long polling)

  #restartPolling(): void {
    this.#abort?.abort();
    this.#abort = null;
    const cfg = this.integrations.telegram();
    if (!cfg) return;
    const abort = new AbortController();
    this.#abort = abort;
    void this.#poll(cfg.token, abort.signal);
  }

  async #poll(token: string, signal: AbortSignal): Promise<void> {
    let backoff = 2000;
    while (!signal.aborted) {
      try {
        this.#sentOffset = Math.max(this.#sentOffset, this.#offset);
        const updates = await this.#call<TgUpdate[]>(
          token,
          "getUpdates",
          { offset: this.#offset, timeout: POLL_TIMEOUT_S, allowed_updates: ["message", "callback_query"] },
          (POLL_TIMEOUT_S + 10) * 1000,
          signal,
        );
        backoff = 2000;
        this.#lastPollOkAt = new Date().toISOString();
        this.#lastPollError = null;
        for (const u of updates) {
          this.#offset = Math.max(this.#offset, u.update_id + 1);
          await this.handleUpdate(token, u).catch((err) => console.error("[telegram] update failed:", redactString(String(err))));
        }
      } catch (err) {
        if (signal.aborted) return;
        const msg = redactString(String(err));
        this.#lastPollError = msg.slice(0, 160);
        console.error("[telegram] polling:", msg);
        await Bun.sleep(backoff);
        backoff = Math.min(backoff * 2, 60_000);
      }
    }
  }

  async handleUpdate(token: string, u: TgUpdate): Promise<void> {
    this.#offset = Math.max(this.#offset, u.update_id + 1);
    const owner = this.integrations.telegram()?.chatId ?? "";
    if (u.message) {
      const msg = u.message;
      const chat = String(msg.chat.id);
      const text = (msg.text ?? msg.caption ?? "").trim();
      const cmd = text.startsWith("/") ? text.split(/\s+/)[0]!.toLowerCase().replace(/@\w+$/, "") : "";
      // Anyone may ask for their chat id (needed for setup); nothing else is answered for strangers.
      if (cmd === "/start" || cmd === "/id") {
        await this.#call(token, "sendMessage", { chat_id: chat, text: `Your chat id is ${chat}. Paste it in Agent Office → Settings → Integrations → Telegram.` });
        return;
      }
      if (chat !== owner) return;
      // Task 074: replying with text to a `video_script` card is taken as revision feedback (max 3 rounds).
      const replyToId = msg.reply_to_message?.message_id;
      const scriptDraftId = replyToId && text && !cmd ? this.#lookupScriptCardMessage(replyToId) : null;
      if (scriptDraftId) {
        const scriptDraft = this.hub.content.draft(scriptDraftId);
        if (scriptDraft && scriptDraft.kind === "video_script" && scriptDraft.status === "draft") {
          const rejected = this.hub.content.decideDraft(scriptDraftId, { decision: "reject", feedback: text });
          await this.hub.afterReject(rejected);
          const rev = this.hub.studio?.reviseExplainerScript(rejected, text);
          if (rev?.refused) {
            await this.notify(`⚠️ ${rev.refused}`, { reply_to_message_id: msg.message_id });
          } else if (rev?.job) {
            await this.notify(`🔄 Komen diterima — Cikgu Info sedang baiki skrip untuk 「${rejected.title}」 (pusingan ${(rejected.meta?.script_round ?? 1) + 1}/3).`, {
              reply_to_message_id: msg.message_id,
            });
          }
          return;
        }
      }
      if (cmd === "/post") return this.#handlePostCommand(token, msg, text.slice(cmd.length).trim());
      // Never await a potentially hung pm2 call inside the Telegram poll loop
      if (cmd === "/services" || cmd === "/svcstart" || cmd === "/svcstop" || cmd === "/svcrestart") {
        void this.#handleServiceCommand(cmd, text.slice(cmd.length).trim()).catch((err) =>
          console.error("[telegram] service cmd failed:", redactString(String(err))),
        );
        return;
      }
      if (cmd) return this.#command(cmd, text.slice(cmd.length).trim());
      const file = fileOf(msg);
      if (file && msg.media_group_id) return this.#collectAlbum(token, msg, file);
      if (file || text) await this.#toAgent(token, text, file ? [file] : []);
      return;
    }
    const cq = u.callback_query;
    if (!cq?.data) return;
    const fromOwner = String(cq.from.id) === owner && (!cq.message || String(cq.message.chat.id) === owner);
    const parsed = fromOwner ? this.parseCallback(cq.data) : null;
    if (!parsed) {
      await this.#call(token, "answerCallbackQuery", { callback_query_id: cq.id, text: "Not allowed." }).catch(() => {});
      return;
    }
    if (parsed.kind === "draft") return this.#decideDraft(token, cq.id, cq.message, parsed.id, parsed.yes, !!parsed.queue);
    if (parsed.kind === "set") return this.#decideSet(token, cq.id, cq.message, parsed.id, parsed.yes);
    if (parsed.kind === "quickpost") return this.#decideQuickPost(token, cq.id, cq.message, parsed.id, parsed.action);
    if (parsed.kind === "service") {
      // Dedup callback ids (prevents replay after a self-restart) and never block the poll loop
      const dedupKey = `${u.update_id}:${cq.id}`;
      if (this.#handledCallbacks.has(dedupKey)) return;
      this.#handledCallbacks.add(dedupKey);
      if (this.#handledCallbacks.size > 200) {
        const first = this.#handledCallbacks.values().next().value;
        if (first) this.#handledCallbacks.delete(first);
      }
      void this.#decideService(token, cq.id, cq.message, parsed.name, parsed.action).catch((err) =>
        console.error("[telegram] service callback failed:", redactString(String(err))),
      );
      return;
    }
    let reply: string;
    try {
      ownApproval(this.hub.db, parsed.id, OWNER_WORKSPACE);
      this.hub.decideApproval(parsed.id, parsed.yes ? "approved" : "rejected", "telegram");
      reply = parsed.yes ? "✅ Approved" : "❌ Rejected";
    } catch (err) {
      reply = `Not changed: ${(err as Error).message}`;
    }
    this.#approvalMessages.delete(parsed.id);
    await this.#call(token, "answerCallbackQuery", { callback_query_id: cq.id, text: reply }).catch(() => {});
    if (cq.message) {
      const action = this.hub.db.select({ action: approvals.action }).from(approvals).where(eq(approvals.id, parsed.id)).get()?.action ?? "";
      await this.#call(token, "editMessageText", { chat_id: cq.message.chat.id, message_id: cq.message.message_id, text: clip(`${reply} (Telegram)\n\n${action}`) }).catch(() => {});
    }
  }

  async #decideSet(token: string, callbackId: string, message: { message_id: number; chat: { id: number } } | undefined, setId: string, yes: boolean): Promise<void> {
    let reply: string;
    try {
      const res = await this.hub.decideDraftSet(setId, OWNER_WORKSPACE, { decision: yes ? "approve" : "reject" });
      if (!yes) reply = `❌ Set ditolak (${res.decided_count} draf)`;
      else {
        const published = res.drafts.filter((d) => d.status === "published").length;
        const failed = res.drafts.filter((d) => !!d.publish_error).length;
        reply = `✅ Lulus semua (${res.decided_count} draf${published ? `, ${published} disiarkan` : ""}${failed ? `, ${failed} gagal` : ""})`;
        if (res.past_time_count > 0) {
          reply += `\n⚠️ ${res.past_time_count} draf lepas masa — tekan Publish now / jadual semula`;
        }
        if (res.empty_body_count > 0) {
          reply += `\n⚠️ ${res.empty_body_count} draf tanpa kapsyen dilangkau — tulis kapsyen dahulu di Drafts`;
        }
        if (res.queue_failed_count > 0) {
          reply += `\n⚠️ ${res.queue_failed_count} draf gagal masuk queue${res.queue_failed_reason ? ` (${res.queue_failed_reason})` : ""}`;
        }
      }
    } catch (err) {
      reply = `Not changed: ${(err as Error).message}`;
    }
    await this.#call(token, "answerCallbackQuery", { callback_query_id: callbackId, text: reply.slice(0, 190) }).catch(() => {});
    if (message) {
      await this.#call(token, "editMessageReplyMarkup", { chat_id: message.chat.id, message_id: message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
      await this.#call(token, "sendMessage", { chat_id: message.chat.id, text: reply, reply_to_message_id: message.message_id }).catch(() => {});
    }
  }

  async #decideDraft(token: string, callbackId: string, message: { message_id: number; chat: { id: number } } | undefined, draftId: string, yes: boolean, queue = false): Promise<void> {
    let reply: string;
    try {
      ownDraft(this.hub.db, draftId, OWNER_WORKSPACE);
      const existing = this.hub.content.draft(draftId);
      if (existing?.kind === "video_script") {
        const decided = this.hub.content.decideDraft(draftId, yes ? { decision: "approve" } : { decision: "reject" });
        if (!yes) {
          await this.hub.afterReject(decided);
          reply = "❌ Skrip ditolak";
        } else {
          this.hub.studio!.startExplainerVideo(decided.id, OWNER_WORKSPACE);
          reply = "🎬 Skrip diluluskan — sedang render video infografik (0 token AI)...";
        }
      } else {
        const shouldQueue = queue || (yes && existing?.meta?.bulk_when === "queue" && this.hub.canPublish(existing));
        if (shouldQueue) {
          const queued = this.hub.queueDraft(draftId, OWNER_WORKSPACE);
          reply = `📅 Masuk queue (${queued.publish_at ?? "dijadualkan"}).`;
        } else {
          let publishAt: string | undefined;
          if (yes && existing?.meta?.bulk_when === "daily" && existing.meta.proposed_publish_at && this.hub.canPublish(existing)) {
            const candMs = Date.parse(existing.meta.proposed_publish_at);
            if (Number.isFinite(candMs) && candMs >= Date.now() + 60_000 && candMs <= Date.now() + 60 * 86_400_000) {
              publishAt = new Date(candMs).toISOString();
            }
          }
          const draft = this.hub.content.decideDraft(draftId, yes ? { decision: "approve", ...(publishAt ? { publish_at: publishAt } : {}) } : { decision: "reject" });
          if (!yes) reply = "❌ Rejected";
          else if (publishAt) reply = `🕗 Dijadualkan (${publishAt}).`;
          else {
            // website posts are published, Facebook captions posted (when a Page is connected)
            const after = await this.hub.afterApprove(draft);
            if (after.published_url?.startsWith("http")) reply = `✅ Published: ${after.published_url}`;
            else if (after.publish_error) reply = `⚠️ Approved, but not published: ${after.publish_error}. Use "Publish again" in Agent Office → Drafts.`;
            else reply = "✅ Approved (copy it from Agent Office → Drafts)";
          }
        }
      }
    } catch (err) {
      reply = `Not changed: ${(err as Error).message}`;
    }
    await this.#call(token, "answerCallbackQuery", { callback_query_id: callbackId, text: reply.slice(0, 190) }).catch(() => {});
    if (message) {
      await this.#call(token, "editMessageReplyMarkup", { chat_id: message.chat.id, message_id: message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
      await this.notify(reply, { reply_to_message_id: message.message_id });
    }
  }

  // ---------------------------------------------------------------- Telegram /post shortcut (Task 047 Part D)

  async #handlePostCommand(token: string, msg: TgMessage, arg: string): Promise<void> {
    const file = fileOf(msg) ?? (msg.reply_to_message ? fileOf(msg.reply_to_message) : null);
    if (!file || !file.type.startsWith("video/")) {
      await this.notify("🎬 Hantar video dengan kapsyen /post (atau balas /post pada video).\nContoh: /post @kedai Promo baru hari ni!");
      return;
    }
    const targets = this.hub.social.tiktokTargets(OWNER_WORKSPACE);
    if (!targets.length) {
      await this.notify("⚠️ Tiada akaun TikTok aktif. Sambung dahulu di Settings → Social accounts.");
      return;
    }
    let rest = arg.trim();
    let chosen = targets[0]!;
    const labelMatch = rest.match(/^@(\S+)(?:\s+([\s\S]*))?$/);
    if (labelMatch) {
      const want = labelMatch[1]!.toLowerCase();
      const found = targets.find((t) => t.label.toLowerCase() === want || t.username.toLowerCase().replace(/^@/, "") === want);
      if (!found) {
        await this.notify(`⚠️ Akaun "${labelMatch[1]}" tidak dijumpai. Akaun aktif: ${targets.map((t) => `@${t.username || t.label}`).join(", ")}`);
        return;
      }
      chosen = found;
      rest = (labelMatch[2] ?? "").trim();
    }
    if ((file.file_size ?? 0) > TG_DOWNLOAD_MAX) {
      await this.notify("⚠️ Video melebihi 20 MB (had muat turun bot Telegram). Guna halaman /post di MyOfis (sehingga 2 GB).");
      return;
    }
    try {
      const f = await this.#call<{ file_path?: string }>(token, "getFile", { file_id: file.file_id });
      if (!f.file_path) throw new Error("Telegram tidak memulangkan fail");
      const res = await freshFetch(`${this.apiBase}/file/bot${token}/${f.file_path}`, { timeoutMs: 5 * 60_000 });
      if (!res.ok) throw new Error(`muat turun gagal (${res.status})`);
      const tmp = join(this.hub.config.filesDir, "uploads", `tg-${randomUUID()}.part`);
      mkdirSync(dirname(tmp), { recursive: true });
      await Bun.write(tmp, res);
      const upload = this.hub.publisher.adoptUpload(file.name, file.type, tmp);
      const studio = this.hub.studio;
      if (!studio) throw new Error("Video Studio tidak aktif");
      const [hdJob] = studio.videoHd(upload.id, ["tiktok"], "auto", OWNER_WORKSPACE);
      if (hdJob) {
        const nextInput = { ...hdJob.input, telegram_post: { account_id: chosen.id, account_label: chosen.label || chosen.username, caption: rest } };
        this.hub.db.update(jobs).set({ input: nextInput }).where(eq(jobs.id, hdJob.id)).run();
      }
      await this.notify(`🎬 Memproses video untuk TikTok (${chosen.label || chosen.username})${rest ? "" : " + jana kapsyen AI"}…`);
    } catch (err) {
      await this.notify(`⚠️ /post gagal: ${(err as Error).message}`);
    }
  }

  async #onTelegramHdDone(job: { id: string; workspace_id: string; input: Record<string, unknown> }, hdUploadId: string): Promise<void> {
    const tp = job.input.telegram_post as { account_id?: string; account_label?: string; caption?: string } | undefined;
    if (!tp?.account_id || !this.hub.studio) return;
    const caption = (tp.caption ?? "").trim();
    if (!caption) {
      this.hub.studio.captionOnly(hdUploadId, "", job.workspace_id, {
        telegram_post: { account_id: tp.account_id, account_label: tp.account_label ?? "TikTok", hd_upload_id: hdUploadId },
      });
      return;
    }
    const draft = this.hub.studio.createOwnerDraft(job.workspace_id, hdUploadId, tp.account_id, caption);
    await this.#sendQuickPostCard(draft.id, tp.account_label ?? "TikTok", caption);
  }

  async #onTelegramCaptionDone(job: { id: string; workspace_id: string; input: Record<string, unknown> }, caption: string, error: string | null): Promise<void> {
    const tp = job.input.telegram_post as { account_id?: string; account_label?: string; hd_upload_id?: string } | undefined;
    if (!tp?.account_id || !tp.hd_upload_id || !this.hub.studio) return;
    const finalCaption = caption.trim() || (error ? "(kapsyen AI gagal — sunting di MyOfis)" : "Video baru!");
    const draft = this.hub.studio.createOwnerDraft(job.workspace_id, tp.hd_upload_id, tp.account_id, finalCaption);
    await this.#sendQuickPostCard(draft.id, tp.account_label ?? "TikTok", finalCaption);
  }

  async #sendQuickPostCard(draftId: string, accountLabel: string, caption: string): Promise<void> {
    const preview = caption.replace(/\s+/g, " ").slice(0, 260);
    const text = `🎬 Siap untuk TikTok (${accountLabel})\n\n${preview}${caption.length > 260 ? "…" : ""}\n\nPilih tindakan:`;
    await this.notify(text, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "🚀 Post sekarang", callback_data: this.quickPostCallbackData(draftId, "now") },
            { text: "🕗 Jadual malam ni 8pm", callback_data: this.quickPostCallbackData(draftId, "8pm") },
          ],
          [{ text: "❌ Batal", callback_data: this.quickPostCallbackData(draftId, "cancel") }],
        ],
      },
    });
  }

  async #decideQuickPost(
    token: string,
    callbackId: string,
    message: { message_id: number; chat: { id: number } } | undefined,
    draftId: string,
    action: "now" | "8pm" | "cancel",
  ): Promise<void> {
    let reply: string;
    try {
      ownDraft(this.hub.db, draftId, OWNER_WORKSPACE);
      if (action === "cancel") {
        this.hub.content.decideDraft(draftId, { decision: "reject", feedback: "Telegram /post Batal" });
        reply = "❌ Dibatalkan — tiada apa-apa disiarkan.";
      } else if (action === "8pm") {
        const publishAt = next8pmMytIso();
        this.hub.content.decideDraft(draftId, { decision: "approve", publish_at: publishAt });
        reply = `🕗 Dijadualkan untuk 8:00 malam (${publishAt.slice(0, 10)}).`;
      } else {
        const draft = this.hub.content.decideDraft(draftId, { decision: "approve" });
        const after = await this.hub.afterApprove(draft);
        if (after.published_url?.startsWith("http")) reply = `✅ Disiarkan: ${after.published_url}`;
        else if (after.publish_error) reply = `⚠️ Diluluskan tetapi gagal disiarkan: ${after.publish_error}`;
        else reply = "✅ Diluluskan dan sedang dihantar ke TikTok.";
      }
    } catch (err) {
      reply = `Tidak berubah: ${(err as Error).message}`;
    }
    await this.#call(token, "answerCallbackQuery", { callback_query_id: callbackId, text: reply.slice(0, 190) }).catch(() => {});
    if (message) {
      await this.#call(token, "editMessageReplyMarkup", { chat_id: message.chat.id, message_id: message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
      await this.notify(reply, { reply_to_message_id: message.message_id });
    }
  }

  // ---------------------------------------------------------------- chatting with an agent

  #chatState(): TgChat {
    const row = this.hub.db.select().from(settings).where(eq(settings.key, CHAT_KEY)).get();
    const v = (row?.value ?? {}) as Partial<TgChat>;
    return { agent_id: v.agent_id ?? null, thread_id: v.thread_id ?? null, project_id: v.project_id ?? null };
  }

  #setChatState(next: TgChat): void {
    this.hub.db.insert(settings).values({ key: CHAT_KEY, value: next }).onConflictDoUpdate({ target: settings.key, set: { value: next } }).run();
  }

  /** The agent to talk to: the chosen one, else Publisher, else the first enabled agent. */
  #agent(state: TgChat) {
    const enabled = this.hub.db.select().from(agents).where(and(eq(agents.enabled, true), eq(agents.workspace_id, OWNER_WORKSPACE))).all();
    return enabled.find((a) => a.id === state.agent_id) ?? enabled.find((a) => a.slug === "publisher") ?? enabled[0] ?? null;
  }

  /** The project for this chat: the chosen one, else the only project whose website accepts posts. */
  #project(state: TgChat): string | null {
    if (state.project_id) return state.project_id;
    const withSite = this.hub.db.select({ id: projects.id, publish: projects.publish }).from(projects).where(and(eq(projects.enabled, true), eq(projects.workspace_id, OWNER_WORKSPACE))).all().filter((p) => p.publish?.info);
    return withSite.length === 1 ? withSite[0]!.id : null;
  }

  async #handleServiceCommand(cmd: string, arg: string): Promise<void> {
    if (cmd === "/services") {
      try {
        const res = await this.hub.services.list();
        if (!res.pm2_available) {
          await this.notify("⚠️ PM2 is not available on this host.");
          return;
        }
        const lines = res.services.map((s) => {
          const icon = s.status === "online" ? "🟢" : s.status === "launching" || s.status === "stopping" ? "🟡" : "🔴";
          const allow = res.config.allow.includes(s.name) ? "" : " (read-only)";
          return `${icon} ${s.name}: ${s.status} · ↻${s.restarts}${allow}`;
        });
        await this.notify(lines.length ? `PM2 Services:\n${lines.join("\n")}` : "No PM2 services found.");
      } catch (err) {
        await this.notify(`⚠️ ${redactString((err as Error).message)}`);
      }
      return;
    }
    const action = cmd.slice(4) as "start" | "stop" | "restart"; // /svcstart -> start
    const name = arg.trim();
    if (!name) {
      await this.notify(`Usage: ${cmd} <service-name>`);
      return;
    }
    if (name.length > 40) {
      await this.notify(`⚠️ Service name "${name.slice(0, 40)}…" exceeds 40 chars (Telegram button limit). Control it from the web UI.`);
      return;
    }
    if (name === "myofis-hub" && action === "stop") {
      await this.notify("⚠️ Stopping myofis-hub is not allowed (use /svcrestart myofis-hub instead).");
      return;
    }
    try {
      const res = await this.hub.services.list();
      if (!res.config.allow.includes(name)) {
        await this.notify(`🔒 ${name} is read-only. Enable it in MyOfis → Services → Settings first.`);
        return;
      }
      await this.notify(`Confirm ${action.toUpperCase()} for ${name}?`, {
        reply_markup: {
          inline_keyboard: [[
            { text: `✅ ${action} ${name}`, callback_data: this.serviceCallbackData(name, action) },
            { text: "❌ Cancel", callback_data: this.serviceCallbackData(name, "cancel") },
          ]],
        },
      });
    } catch (err) {
      await this.notify(`⚠️ ${redactString((err as Error).message)}`);
    }
  }

  async #decideService(
    token: string,
    callbackId: string,
    message: { message_id: number; chat: { id: number } } | undefined,
    name: string,
    action: "start" | "stop" | "restart" | "cancel",
  ): Promise<void> {
    let reply: string;
    if (action === "cancel") {
      reply = `❌ Cancelled ${name}.`;
    } else {
      try {
        // Before restarting myofis-hub, confirm the Telegram offset so the same callback is never replayed after boot.
        // If that confirm fails (e.g. 409 because the long poll is running), the poll loop may already have sent
        // a newer offset; otherwise refuse, or Telegram would replay this callback after boot and restart again.
        let confirmed = true;
        if (name === "myofis-hub" && action === "restart") {
          const target = this.#offset;
          confirmed = await this.#call(token, "getUpdates", { offset: target, timeout: 0 }, 5_000)
            .then(() => true)
            .catch(() => this.#sentOffset >= target);
        }
        const res = confirmed
          ? await this.hub.services.act(name, action, "telegram")
          : { ok: false, self_restart: false, error: "Could not confirm with Telegram, try again" };
        reply = res.ok ? `✅ ${action} ${name}${res.self_restart ? " (restarting hub…)" : ""}` : `⚠️ Failed: ${redactString(res.error ?? "error")}`;
      } catch (err) {
        reply = `⚠️ Not allowed: ${redactString((err as Error).message)}`;
      }
    }
    await this.#call(token, "answerCallbackQuery", { callback_query_id: callbackId, text: reply.slice(0, 190) }).catch(() => {});
    if (message) {
      await this.#call(token, "editMessageReplyMarkup", { chat_id: message.chat.id, message_id: message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
      await this.notify(reply, { reply_to_message_id: message.message_id });
    }
  }

  async #command(cmd: string, arg: string): Promise<void> {
    const state = this.#chatState();
    const list = () => this.hub.db.select({ slug: agents.slug, name: agents.name, role: agents.role }).from(agents).where(and(eq(agents.enabled, true), eq(agents.workspace_id, OWNER_WORKSPACE))).all();
    switch (cmd) {
      case "/status":
        await this.notify(this.#statusText());
        return;
      case "/new":
        this.#setChatState({ ...state, thread_id: null });
        await this.notify(`🆕 New conversation with ${this.#agent(state)?.name ?? "no agent"}.`);
        return;
      case "/agents":
        await this.notify(`Agents (switch with /agent <slug>):\n${list().map((a) => `• ${a.slug}: ${a.name}${a.role ? ` (${a.role})` : ""}`).join("\n")}`);
        return;
      case "/agent": {
        const a = this.hub.db.select().from(agents).where(and(eq(agents.slug, arg.toLowerCase()), eq(agents.enabled, true), eq(agents.workspace_id, OWNER_WORKSPACE))).get();
        if (!a) {
          await this.notify(`No agent "${arg}". ${list().map((x) => x.slug).join(", ")}`);
          return;
        }
        this.#setChatState({ ...state, agent_id: a.id, thread_id: null });
        await this.notify(`💬 Now talking to ${a.name}. Send text or photos.`);
        return;
      }
      case "/project": {
        const all = this.hub.db.select({ id: projects.id, slug: projects.slug, name: projects.name }).from(projects).where(and(eq(projects.enabled, true), eq(projects.workspace_id, OWNER_WORKSPACE))).all();
        const p = all.find((x) => x.slug === arg.toLowerCase());
        if (!p) {
          await this.notify(`Projects: ${all.map((x) => x.slug).join(", ") || "none"}. Use /project <slug>.`);
          return;
        }
        this.#setChatState({ ...state, project_id: p.id });
        await this.notify(`📁 Project set to ${p.name}.`);
        return;
      }
      default: {
        const a = this.#agent(state);
        await this.notify(
          [
            `💬 You are talking to ${a?.name ?? "no agent"}. Send text or photos (an album works too).`,
            "/agent <slug>: talk to another agent  ·  /agents: list them",
            "/project <slug>: which project posts are for",
            "/new: start a new conversation",
            "/status: what the office is doing",
          ].join("\n"),
        );
      }
    }
  }

  #collectAlbum(token: string, msg: TgMessage, file: InFile): void {
    const id = msg.media_group_id!;
    const cur = this.#albums.get(id);
    if (cur) clearTimeout(cur.timer);
    const album = cur ?? { files: [], caption: "", timer: setTimeout(() => {}, 0) };
    album.files.push(file);
    if (msg.caption) album.caption = msg.caption.trim();
    album.timer = setTimeout(() => {
      this.#albums.delete(id);
      void this.#toAgent(token, album.caption, album.files).catch((err) => console.error("[telegram] album failed:", redactString(String(err))));
    }, ALBUM_WAIT_MS);
    this.#albums.set(id, album);
  }

  /** Download the photos and videos, then send the message to the agent as a chat. */
  async #toAgent(token: string, text: string, files: InFile[]): Promise<void> {
    const state = this.#chatState();
    const agent = this.#agent(state);
    if (!agent) {
      await this.notify("No agent is enabled.");
      return;
    }
    try {
      const attachments: string[] = [];
      for (const f of files.slice(0, 10)) {
        if ((f.file_size ?? 0) > TG_DOWNLOAD_MAX) {
          await this.notify(`⚠️ ${f.name} is over 20 MB, and Telegram does not let bots download bigger files. Send it in Agent Office → Chat instead (up to 2 GB).`);
          continue;
        }
        const file = await this.#call<{ file_path?: string }>(token, "getFile", { file_id: f.file_id });
        if (!file.file_path) continue;
        const res = await freshFetch(`${this.apiBase}/file/bot${token}/${file.file_path}`, { timeoutMs: 5 * 60_000 });
        if (!res.ok) throw new Error(`could not download ${f.name} (${res.status})`);
        // photos and documents are small (saved whole); videos and recordings are streamed to disk
        if (!MEDIA_TYPES[f.type]) {
          attachments.push(this.hub.publisher.saveUpload(file.file_path.split("/").pop() ?? f.name, f.type, new Uint8Array(await res.arrayBuffer())).id);
        } else {
          const tmp = join(this.hub.config.filesDir, "uploads", `tg-${randomUUID()}.part`);
          mkdirSync(dirname(tmp), { recursive: true });
          await Bun.write(tmp, res);
          attachments.push(this.hub.publisher.adoptUpload(f.name, f.type, tmp).id);
        }
      }
      if (!attachments.length && !text) return;
      // a forwarded PDF / DOCX is read and indexed into the chat's project first (Project Assistant)
      await this.hub.ingestAttachments(attachments, OWNER_WORKSPACE, this.#project(state));
      const { thread_id } = this.hub.chat({
        agent_id: agent.id,
        text: text || (attachments.length ? "(sent files)" : ""),
        thread_id: state.thread_id,
        project_id: this.#project(state),
        attachments,
        source: "telegram",
      });
      if (thread_id !== state.thread_id) this.#setChatState({ ...state, agent_id: agent.id, thread_id });
      const cfg = this.integrations.telegram();
      if (cfg) await this.#call(token, "sendChatAction", { chat_id: cfg.chatId, action: "typing" }).catch(() => {});
    } catch (err) {
      await this.notify(`Could not send that to ${agent.name}: ${(err as Error).message}`);
    }
  }

  #statusText(): string {
    const s = this.hub.store.state;
    const all = Object.values(s.agents);
    const busy = all.filter((a) => a.activity === "working").length;
    const waiting = Object.keys(s.pending_approvals).length;
    const drafts = Object.keys(s.pending_drafts).length;
    const talking = this.#agent(this.#chatState());
    return `🏢 Agent Office${s.paused ? " (PAUSED)" : ""}\nWorking: ${busy}\nWaiting for you: ${waiting} approval${waiting === 1 ? "" : "s"}, ${drafts} draft${drafts === 1 ? "" : "s"}\nChatting with: ${talking?.name ?? "nobody"}`;
  }
}

/** The file in a message: a photo (largest size), a video, a recording or voice note, or one of these / a document sent as a file. */
function fileOf(msg: TgMessage): InFile | null {
  if (msg.photo?.length) {
    const best = [...msg.photo].sort((a, b) => (b.file_size ?? b.width ?? 0) - (a.file_size ?? a.width ?? 0))[0]!;
    return { file_id: best.file_id, file_size: best.file_size, name: "photo.jpg", type: "image/jpeg" };
  }
  const f = msg.video ?? msg.audio ?? msg.voice ?? msg.document;
  const type = f?.mime_type ?? (msg.video ? "video/mp4" : msg.voice ? "audio/ogg" : msg.audio ? "audio/mpeg" : "");
  if (!f || !(MEDIA_TYPES[type] || DOC_TYPES[type] || ["image/jpeg", "image/png", "image/webp"].includes(type))) return null;
  const name = VIDEO_TYPES[type] ? `video.${VIDEO_TYPES[type]}` : AUDIO_TYPES[type] ? `${msg.voice ? "voice-note" : "rakaman"}.${AUDIO_TYPES[type]}` : DOC_TYPES[type] ? `document.${DOC_TYPES[type]}` : "photo.jpg";
  return { file_id: f.file_id, file_size: f.file_size, name: f.file_name ?? name, type };
}

const clip = (s: string) => (s.length > MESSAGE_MAX ? `${s.slice(0, MESSAGE_MAX)}…` : s);

/** Next 8:00 PM Asia/Kuala_Lumpur (+08:00) that is at least 2 minutes in the future. */
function next8pmMytIso(now = new Date()): string {
  const mytDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur" }).format(now);
  let target = Date.parse(`${mytDate}T20:00:00+08:00`);
  if (target <= now.getTime() + 120_000) target += 86_400_000;
  return new Date(target).toISOString();
}
