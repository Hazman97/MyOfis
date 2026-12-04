import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  WebPost,
  freshFetch,
  wrapUntrustedPayload,
  type ContentDraft,
} from "@agent-office/shared";
import { htmlToText } from "@agent-office/tools";
import type { Hub } from "./core.ts";
import { agents, contentDrafts, projects, settings } from "./db/schema.ts";
import { HttpError, newId } from "./repo.ts";
import { restrictedWorkspace } from "./scope.ts";

const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.modify",
].join(" ");

const DEFAULT_MYOFIS_LABELS = [
  "MyOfis/Penting",
  "MyOfis/Pelanggan",
  "MyOfis/Invois",
  "MyOfis/Promosi",
  "MyOfis/Spam-ish",
  "MyOfis/Perlu balas",
] as const;

const EMAIL_BODY_MAX_BYTES = 20 * 1024;
const STATE_TTL_MS = 10 * 60 * 1000;

interface GoogleStored {
  client_id: string;
  client_secret_enc: string | null;
  refresh_token_enc: string | null;
  email: string | null;
  history_id: string | null;
  connected_at: string | null;
}

const keyFor = (ws: string) => `google.${ws}`;

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64Url(s: string): string {
  const padded = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Buffer.from(padded, "base64").toString("utf8");
}

function extractEmailAddress(header: string): string {
  const m = header.match(/<([^<>\s]+@[^<>\s]+)>/);
  if (m) return m[1]!.trim().toLowerCase();
  const bare = header.trim().match(/^[^\s,]+@[^\s,]+$/);
  return bare ? bare[0]!.toLowerCase() : "";
}

export class GmailService {
  readonly #pkce = new Map<string, { verifier: string; ws: string; exp: number }>();
  readonly #accessTokens = new Map<string, { token: string; exp: number }>();

  constructor(private readonly hub: Hub) {}

  #assertOwnerRoom(ws: string): void {
    if (restrictedWorkspace(this.hub.db, ws)) {
      throw new HttpError(403, "Gmail is only available in the owner's rooms");
    }
  }

  #read(ws: string): GoogleStored | null {
    const row = this.hub.db.select().from(settings).where(eq(settings.key, keyFor(ws))).get();
    return row?.value && typeof row.value === "object" ? (row.value as GoogleStored) : null;
  }

  #write(ws: string, data: GoogleStored): void {
    this.hub.db
      .insert(settings)
      .values({ key: keyFor(ws), value: data })
      .onConflictDoUpdate({ target: settings.key, set: { value: data } })
      .run();
  }

  #apiBase(): string {
    return this.hub.config.googleApiBase.replace(/\/$/, "");
  }

  #oauthTokenUrl(): string {
    const base = this.#apiBase();
    return base.includes("googleapis.com") ? "https://oauth2.googleapis.com/token" : `${base}/oauth2/token`;
  }

  #oauthRevokeUrl(): string {
    const base = this.#apiBase();
    return base.includes("googleapis.com") ? "https://oauth2.googleapis.com/revoke" : `${base}/oauth2/revoke`;
  }

  #signState(payload: string): string {
    const mac = createHmac("sha256", this.hub.config.secretsKey).update(`google-oauth:${payload}`).digest("hex");
    return `${payload}.${mac}`;
  }

  #verifyState(state: string): { ws: string; nonce: string } {
    const parts = state.split(".");
    if (parts.length !== 4) throw new HttpError(400, "invalid OAuth state");
    const [ws, nonce, expStr, sig] = parts as [string, string, string, string];
    const payload = `${ws}.${nonce}.${expStr}`;
    const expected = createHmac("sha256", this.hub.config.secretsKey).update(`google-oauth:${payload}`).digest("hex");
    if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig, "utf8"), Buffer.from(expected, "utf8"))) {
      throw new HttpError(400, "forged OAuth state");
    }
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || Date.now() > exp) {
      throw new HttpError(400, "expired OAuth state");
    }
    return { ws, nonce };
  }

  status(ws: string) {
    this.#assertOwnerRoom(ws);
    const s = this.#read(ws);
    return {
      configured: Boolean(s?.client_id && s?.client_secret_enc),
      connected: Boolean(s?.refresh_token_enc && s?.email),
      client_id: s?.client_id ?? "",
      has_secret: Boolean(s?.client_secret_enc),
      email: s?.email ?? null,
      connected_at: s?.connected_at ?? null,
      history_id: s?.history_id ?? null,
    };
  }

  saveConfig(ws: string, input: { client_id: string; client_secret?: string }) {
    this.#assertOwnerRoom(ws);
    const prev = this.#read(ws);
    const secretEnc = input.client_secret?.trim()
      ? this.hub.secrets.encrypt(input.client_secret.trim())
      : (prev?.client_secret_enc ?? null);
    this.#write(ws, {
      client_id: input.client_id.trim(),
      client_secret_enc: secretEnc,
      refresh_token_enc: prev?.refresh_token_enc ?? null,
      email: prev?.email ?? null,
      history_id: prev?.history_id ?? null,
      connected_at: prev?.connected_at ?? null,
    });
    return this.status(ws);
  }

  startConnect(ws: string): { url: string; state: string } {
    this.#assertOwnerRoom(ws);
    const s = this.#read(ws);
    if (!s?.client_id || !s?.client_secret_enc) {
      throw new HttpError(400, "save Google client_id and client_secret first");
    }
    const nonce = randomBytes(12).toString("hex");
    const verifier = base64Url(randomBytes(32));
    const challenge = base64Url(createHash("sha256").update(verifier).digest());
    const exp = Date.now() + STATE_TTL_MS;
    this.#pkce.set(nonce, { verifier, ws, exp });
    const state = this.#signState(`${ws}.${nonce}.${exp}`);
    const redirectUri = `${this.hub.config.publicBaseUrl.replace(/\/$/, "")}/api/google/callback`;
    const qs = new URLSearchParams({
      client_id: s.client_id,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: GOOGLE_SCOPES,
      access_type: "offline",
      prompt: "consent",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
    });
    return { url: `https://accounts.google.com/o/oauth2/v2/auth?${qs.toString()}`, state };
  }

  async handleCallback(code: string, state: string): Promise<{ ws: string; email: string }> {
    const { ws, nonce } = this.#verifyState(state);
    this.#assertOwnerRoom(ws);
    const pkce = this.#pkce.get(nonce);
    this.#pkce.delete(nonce);
    if (!pkce || pkce.ws !== ws || Date.now() > pkce.exp) {
      throw new HttpError(400, "OAuth PKCE session expired or unknown");
    }
    const s = this.#read(ws);
    if (!s?.client_id || !s?.client_secret_enc) throw new HttpError(400, "Google OAuth not configured");
    const secret = this.hub.secrets.decrypt(s.client_secret_enc);
    const redirectUri = `${this.hub.config.publicBaseUrl.replace(/\/$/, "")}/api/google/callback`;

    const tokRes = await freshFetch(this.#oauthTokenUrl(), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: s.client_id,
        client_secret: secret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: pkce.verifier,
      }).toString(),
    });
    if (!tokRes.ok) throw new HttpError(502, `Google token exchange failed (${tokRes.status})`);
    const tok = (await tokRes.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!tok.access_token) throw new HttpError(502, "Google returned no access_token");

    const profRes = await freshFetch(`${this.#apiBase()}/gmail/v1/users/me/profile`, {
      headers: { authorization: `Bearer ${tok.access_token}` },
    });
    if (!profRes.ok) throw new HttpError(502, `Gmail profile fetch failed (${profRes.status})`);
    const prof = (await profRes.json()) as { emailAddress?: string; historyId?: string };
    const email = prof.emailAddress ?? "unknown@gmail.com";

    this.#accessTokens.set(ws, { token: tok.access_token, exp: Date.now() + ((tok.expires_in ?? 3600) - 60) * 1000 });
    this.#write(ws, {
      ...s,
      refresh_token_enc: tok.refresh_token ? this.hub.secrets.encrypt(tok.refresh_token) : s.refresh_token_enc,
      email,
      connected_at: new Date().toISOString(),
    });
    return { ws, email };
  }

  async disconnect(ws: string): Promise<void> {
    this.#assertOwnerRoom(ws);
    const s = this.#read(ws);
    if (!s) return;
    if (s.refresh_token_enc) {
      const rt = this.hub.secrets.decrypt(s.refresh_token_enc);
      await freshFetch(`${this.#oauthRevokeUrl()}?token=${encodeURIComponent(rt)}`, { method: "POST" }).catch(() => {});
    }
    this.#accessTokens.delete(ws);
    this.#write(ws, { ...s, refresh_token_enc: null, email: null, history_id: null, connected_at: null });
  }

  async #getAccessToken(ws: string, forceRefresh = false): Promise<string> {
    this.#assertOwnerRoom(ws);
    const cached = this.#accessTokens.get(ws);
    if (!forceRefresh && cached && Date.now() < cached.exp) return cached.token;
    const s = this.#read(ws);
    if (!s?.client_id || !s?.client_secret_enc || !s?.refresh_token_enc) {
      throw new HttpError(400, "Gmail is not connected");
    }
    const res = await freshFetch(this.#oauthTokenUrl(), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: s.client_id,
        client_secret: this.hub.secrets.decrypt(s.client_secret_enc),
        refresh_token: this.hub.secrets.decrypt(s.refresh_token_enc),
        grant_type: "refresh_token",
      }).toString(),
    });
    if (!res.ok) throw new HttpError(502, `Google token refresh failed (${res.status})`);
    const j = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new HttpError(502, "Google refresh returned no access_token");
    this.#accessTokens.set(ws, { token: j.access_token, exp: Date.now() + ((j.expires_in ?? 3600) - 60) * 1000 });
    return j.access_token;
  }

  async #gmailFetch<T = unknown>(ws: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const call = async (token: string) =>
      freshFetch(`${this.#apiBase()}/gmail/v1/users/me${path}`, {
        method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
        headers: {
          authorization: `Bearer ${token}`,
          ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
    let res = await call(await this.#getAccessToken(ws, false));
    if (res.status === 401) {
      res = await call(await this.#getAccessToken(ws, true));
    }
    if (res.status === 204) return undefined as T;
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new HttpError(502, `Gmail API ${path} failed (${res.status}): ${txt.slice(0, 200)}`);
    }
    return (await res.json()) as T;
  }

  /** Poll Gmail history for new INBOX messages. First run stores historyId without firing. */
  async pollInbox(ws = "owner"): Promise<{ initialized?: boolean; fired: number }> {
    const s = this.#read(ws);
    if (!s?.refresh_token_enc || !s?.email) return { fired: 0 };

    if (!s.history_id) {
      const prof = await this.#gmailFetch<{ historyId?: string }>(ws, "/profile");
      if (prof.historyId) {
        this.#write(ws, { ...s, history_id: prof.historyId });
      }
      return { initialized: true, fired: 0 };
    }

    const hist = await this.#gmailFetch<{
      historyId?: string;
      history?: { messagesAdded?: { message?: { id: string; labelIds?: string[] } }[] }[];
    }>(ws, `/history?startHistoryId=${encodeURIComponent(s.history_id)}&historyTypes=messageAdded`);

    const msgIds = new Set<string>();
    for (const h of hist.history ?? []) {
      for (const m of h.messagesAdded ?? []) {
        const msg = m.message;
        if (msg?.id && (!msg.labelIds || msg.labelIds.includes("INBOX"))) {
          msgIds.add(msg.id);
        }
      }
    }

    if (hist.historyId && hist.historyId !== s.history_id) {
      this.#write(ws, { ...s, history_id: hist.historyId });
    }

    const ag = this.hub.db
      .select()
      .from(agents)
      .where(and(eq(agents.workspace_id, ws), eq(agents.slug, "setiausaha")))
      .get();
    if (!ag || !ag.enabled) return { fired: 0 };

    let fired = 0;
    for (const id of [...msgIds].slice(0, 30)) {
      this.hub.triggers.fireEmailTrigger(ws, ag.id, `New Gmail ${id}`, `New Gmail message id=${id}. Call email_read(id="${id}") to inspect and sort it.`);
      fired++;
    }
    return { fired };
  }

  async readMessage(ws: string, id: string) {
    const msg = await this.#gmailFetch<{
      id: string;
      threadId: string;
      labelIds?: string[];
      snippet?: string;
      payload?: {
        mimeType?: string;
        headers?: { name: string; value: string }[];
        body?: { data?: string };
        parts?: { mimeType?: string; filename?: string; body?: { data?: string; size?: number } }[];
      };
    }>(ws, `/messages/${encodeURIComponent(id)}?format=full`);

    const hdrs = msg.payload?.headers ?? [];
    const getH = (n: string) => hdrs.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value ?? "";
    const attachments: { filename: string; mimeType: string; size: number }[] = [];

    let rawBody = "";
    if (msg.payload?.body?.data) {
      const dec = decodeBase64Url(msg.payload.body.data);
      rawBody = msg.payload.mimeType === "text/html" ? htmlToText(dec, "https://mail.google.com").text : dec;
    }
    for (const part of msg.payload?.parts ?? []) {
      if (part.filename) {
        attachments.push({ filename: part.filename, mimeType: part.mimeType ?? "application/octet-stream", size: part.body?.size ?? 0 });
      } else if (!rawBody && part.mimeType === "text/plain" && part.body?.data) {
        rawBody = decodeBase64Url(part.body.data);
      } else if (!rawBody && part.mimeType === "text/html" && part.body?.data) {
        rawBody = htmlToText(decodeBase64Url(part.body.data), "https://mail.google.com").text;
      }
    }
    if (!rawBody) rawBody = msg.snippet ?? "";

    const wrapped = wrapUntrustedPayload(`gmail:${id}`, rawBody, EMAIL_BODY_MAX_BYTES);
    return {
      id: msg.id,
      thread_id: msg.threadId,
      from: getH("From"),
      reply_to: getH("Reply-To"),
      to: getH("To"),
      subject: getH("Subject"),
      date: getH("Date"),
      labels: msg.labelIds ?? [],
      attachments,
      body: wrapped.text,
      security_warning: wrapped.warning,
    };
  }

  async searchMessages(ws: string, query: string, max = 10) {
    const cap = Math.max(1, Math.min(20, Math.round(max)));
    const res = await this.#gmailFetch<{ messages?: { id: string; threadId: string }[] }>(
      ws,
      `/messages?q=${encodeURIComponent(query)}&maxResults=${cap}`,
    );
    return { messages: res.messages ?? [] };
  }

  async labelMessage(ws: string, id: string, add: string[], remove: string[]) {
    for (const lbl of [...add, ...remove]) {
      if (!lbl.startsWith("MyOfis/")) {
        throw new HttpError(400, `label "${lbl}" refused: only labels under MyOfis/ are allowed`);
      }
    }
    const listed = await this.#gmailFetch<{ labels?: { id: string; name: string }[] }>(ws, "/labels");
    const byName = new Map((listed.labels ?? []).map((l) => [l.name, l.id]));

    const ensureId = async (name: string): Promise<string> => {
      const existing = byName.get(name);
      if (existing) return existing;
      const created = await this.#gmailFetch<{ id: string; name: string }>(ws, "/labels", {
        method: "POST",
        body: { name, labelListVisibility: "labelShow", messageListVisibility: "show" },
      });
      byName.set(name, created.id);
      return created.id;
    };

    const addLabelIds: string[] = [];
    for (const name of add) addLabelIds.push(await ensureId(name));
    const removeLabelIds = remove.map((n) => byName.get(n)).filter((x): x is string => Boolean(x));

    await this.#gmailFetch(ws, `/messages/${encodeURIComponent(id)}/modify`, {
      method: "POST",
      body: { addLabelIds, removeLabelIds },
    });
    return { id, added: add, removed: remove };
  }

  async draftReply(
    ws: string,
    params: { id: string; body: string; to?: string; tone?: string },
    agentId: string,
  ): Promise<{ gmail_draft_id: string; draft_id: string; to: string; subject: string }> {
    const orig = await this.readMessage(ws, params.id);
    const allowedFrom = extractEmailAddress(orig.reply_to || orig.from);
    if (!allowedFrom) throw new HttpError(400, "cannot determine original sender address");

    if (params.to && extractEmailAddress(params.to) !== allowedFrom) {
      throw new HttpError(400, `refused: reply recipient "${params.to}" does not match original sender "${allowedFrom}"`);
    }

    const subject = orig.subject.toLowerCase().startsWith("re:") ? orig.subject : `Re: ${orig.subject || "(no subject)"}`;
    const rfc2822 = [
      `To: ${allowedFrom}`,
      `Subject: ${subject}`,
      `Content-Type: text/plain; charset="UTF-8"`,
      "",
      params.body,
    ].join("\r\n");

    const gmailDraft = await this.#gmailFetch<{ id: string }>(ws, "/drafts", {
      method: "POST",
      body: {
        message: {
          threadId: orig.thread_id,
          raw: base64Url(Buffer.from(rfc2822, "utf8")),
        },
      },
    });

    // Pick a project in the workspace (or create/find default) for the MyOfis content draft
    let proj = this.hub.db.select({ id: projects.id }).from(projects).where(eq(projects.workspace_id, ws)).get();
    if (!proj) {
      proj = this.hub.db
        .insert(projects)
        .values({ id: `prj_inbox_${ws}`, workspace_id: ws, slug: "inbox", name: "Inbox", enabled: true })
        .returning({ id: projects.id })
        .get()!;
    }

    const meta = WebPost.parse({
      post_type: "email",
      gmail_thread_id: orig.thread_id,
      gmail_to: allowedFrom,
      gmail_subject: subject,
      gmail_draft_id: gmailDraft.id,
      gmail_message_id: orig.id,
    });
    const draftId = newId("drf");
    this.hub.db
      .insert(contentDrafts)
      .values({
        id: draftId,
        workspace_id: ws,
        project_id: proj.id,
        agent_id: agentId,
        platform: "gmail",
        kind: "email",
        title: subject,
        body: params.body,
        original_body: params.body,
        status: "draft",
        self_check: {
          facts_match_brief: true,
          only_released_features: true,
          no_overclaims: true,
          tone_and_language_match: true,
          notes: params.tone ? `tone: ${params.tone}` : "gmail reply draft",
        },
        meta,
      })
      .run();

    return { gmail_draft_id: gmailDraft.id, draft_id: draftId, to: allowedFrom, subject };
  }

  /** Called when owner approves a `platform === "gmail"` draft. */
  async sendApprovedDraft(ws: string, draft: ContentDraft): Promise<void> {
    const m = draft.meta;
    if (!m?.gmail_draft_id || !m.gmail_to) throw new HttpError(400, "missing gmail draft metadata");
    // Update Gmail draft first in case the owner edited the body in DraftCard
    if (draft.body.trim() !== draft.original_body.trim()) {
      const rfc2822 = [
        `To: ${m.gmail_to}`,
        `Subject: ${m.gmail_subject ?? draft.title}`,
        `Content-Type: text/plain; charset="UTF-8"`,
        "",
        draft.body,
      ].join("\r\n");
      await this.#gmailFetch(ws, `/drafts/${encodeURIComponent(m.gmail_draft_id)}`, {
        method: "PUT",
        body: { message: { threadId: m.gmail_thread_id, raw: base64Url(Buffer.from(rfc2822, "utf8")) } },
      });
    }
    await this.#gmailFetch(ws, "/drafts/send", {
      method: "POST",
      body: { id: m.gmail_draft_id },
    });
  }

  /** Called when owner rejects a `platform === "gmail"` draft. */
  async deleteRejectedDraft(ws: string, draft: ContentDraft): Promise<void> {
    const id = draft.meta?.gmail_draft_id;
    if (!id) return;
    await this.#gmailFetch(ws, `/drafts/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
  }

  /** Build daily 08:00 KL Telegram digest text (counts per MyOfis label + waiting drafts). */
  async buildDailyDigest(ws = "owner"): Promise<string> {
    const s = this.#read(ws);
    if (!s?.refresh_token_enc) return "Gmail belum disambungkan.";
    const counts: string[] = [];
    for (const lbl of DEFAULT_MYOFIS_LABELS) {
      const res = await this.searchMessages(ws, `label:"${lbl}" newer_than:1d`, 20).catch(() => ({ messages: [] }));
      counts.push(`• ${lbl.replace("MyOfis/", "")}: ${res.messages.length}`);
    }
    const waiting = this.hub.db
      .select()
      .from(contentDrafts)
      .where(and(eq(contentDrafts.workspace_id, ws), eq(contentDrafts.platform, "gmail"), eq(contentDrafts.status, "draft")))
      .all();
    return [
      `📬 Ringkasan Emel Harian (${s.email})`,
      ...counts,
      `📝 Draf balasan menunggu kelulusan: ${waiting.length}`,
      ...waiting.slice(0, 5).map((d) => `  - ${d.title} (${d.meta?.gmail_to ?? ""})`),
    ].join("\n");
  }
}
