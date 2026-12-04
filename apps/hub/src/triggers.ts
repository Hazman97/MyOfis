import { randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import {
  TriggerConfig,
  TriggerInput,
  WEBHOOK_MAX_BYTES,
  dayKey,
  freshFetch,
  parseRssFeed,
  wrapUntrustedPayload,
  type TriggerPublic,
} from "@agent-office/shared";
import { verifyWebhookHmac } from "@agent-office/shared/node/triggers";
import { isPrivateAddress } from "@agent-office/tools";
import type { Hub } from "./core.ts";
import { hashToken } from "./crypto.ts";
import { agents, triggers } from "./db/schema.ts";
import { HttpError, newId } from "./repo.ts";

type Row = typeof triggers.$inferSelect;

export class TriggerService {
  readonly #hourHits = new Map<string, number[]>();
  /** Optional hook to notify Telegram on a trigger's first failure of the day. */
  onFirstDailyFailure: ((ws: string, triggerName: string, reason: string) => void) | null = null;
  /** Injectable fetch for RSS tests. */
  fetchFn: typeof freshFetch = freshFetch;

  constructor(private readonly hub: Hub) {}

  #toPublic(row: Row, secretOnce?: string): TriggerPublic {
    const cfg = TriggerConfig.parse(row.config ?? {});
    return {
      id: row.id,
      workspace_id: row.workspace_id,
      agent_id: row.agent_id,
      kind: row.kind,
      name: row.name,
      enabled: row.enabled,
      config: cfg,
      last_fired_at: row.last_fired_at,
      fire_count_today: row.fire_count_today,
      created_at: row.created_at,
      ...(secretOnce ? { secret_once: secretOnce } : {}),
    };
  }

  list(ws: string, agentId?: string): TriggerPublic[] {
    const where = agentId
      ? and(eq(triggers.workspace_id, ws), eq(triggers.agent_id, agentId))
      : eq(triggers.workspace_id, ws);
    return this.hub.db
      .select()
      .from(triggers)
      .where(where)
      .orderBy(desc(triggers.created_at))
      .all()
      .map((r) => this.#toPublic(r));
  }

  get(ws: string, id: string): Row {
    const row = this.hub.db
      .select()
      .from(triggers)
      .where(and(eq(triggers.id, id), eq(triggers.workspace_id, ws)))
      .get();
    if (!row) throw new HttpError(404, "trigger not found");
    return row;
  }

  create(ws: string, raw: unknown): TriggerPublic {
    const input = TriggerInput.parse(raw);
    const ag = this.hub.db
      .select()
      .from(agents)
      .where(and(eq(agents.id, input.agent_id), eq(agents.workspace_id, ws)))
      .get();
    if (!ag) throw new HttpError(404, "agent not found");

    const cfg = TriggerConfig.parse(input.config ?? {});
    if (input.kind === "rss") {
      if (!cfg.feed_url) throw new HttpError(400, "RSS trigger requires config.feed_url");
      this.#assertSafeRssUrl(cfg.feed_url);
    }

    let secretOnce: string | undefined;
    let secretEnc: string | null = null;
    if (input.kind === "webhook") {
      const rawSecret = randomBytes(24).toString("hex");
      secretOnce = rawSecret;
      secretEnc = cfg.auth_mode === "token" ? `sha256:${hashToken(rawSecret)}` : this.hub.secrets.encrypt(rawSecret);
    }

    const id = newId("trg");
    const row = this.hub.db
      .insert(triggers)
      .values({
        id,
        workspace_id: ws,
        agent_id: input.agent_id,
        kind: input.kind,
        name: input.name,
        enabled: input.enabled,
        config: cfg,
        secret_enc: secretEnc,
      })
      .returning()
      .get()!;
    return this.#toPublic(row, secretOnce);
  }

  update(ws: string, id: string, raw: unknown): TriggerPublic {
    const row = this.get(ws, id);
    const patch = TriggerInput.partial().parse(raw);
    const nextCfg = patch.config ? TriggerConfig.parse({ ...(row.config ?? {}), ...patch.config }) : TriggerConfig.parse(row.config ?? {});
    if ((patch.kind ?? row.kind) === "rss" && nextCfg.feed_url) {
      this.#assertSafeRssUrl(nextCfg.feed_url);
    }
    const updated = this.hub.db
      .update(triggers)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        config: nextCfg,
      })
      .where(and(eq(triggers.id, id), eq(triggers.workspace_id, ws)))
      .returning()
      .get()!;
    return this.#toPublic(updated);
  }

  remove(ws: string, id: string): void {
    this.get(ws, id);
    this.hub.db.delete(triggers).where(and(eq(triggers.id, id), eq(triggers.workspace_id, ws))).run();
  }

  #assertSafeRssUrl(urlStr: string): void {
    let parsed: URL;
    try {
      parsed = new URL(urlStr);
    } catch {
      throw new HttpError(400, "invalid RSS feed URL");
    }
    if (!["http:", "https:"].includes(parsed.protocol)) {
      throw new HttpError(400, "RSS feed URL must use http or https");
    }
    if (isPrivateAddress(parsed.hostname)) {
      throw new HttpError(400, "RSS feed URL may not point to a private or loopback address");
    }
  }

  #recordHistory(row: Row, entry: { job_id: string | null; ok: boolean; summary: string }, incCount: boolean) {
    const cfg = TriggerConfig.parse(row.config ?? {});
    const today = dayKey(new Date().toISOString());
    const lastDay = row.last_fired_at ? dayKey(row.last_fired_at) : null;
    const nextCount = incCount ? (lastDay === today ? row.fire_count_today + 1 : 1) : lastDay === today ? row.fire_count_today : 0;
    const history = [{ ts: new Date().toISOString(), ...entry }, ...(cfg.history ?? [])].slice(0, 20);
    let lastErrorDay = cfg.last_error_day;
    if (!entry.ok && lastErrorDay !== today) {
      lastErrorDay = today;
      this.onFirstDailyFailure?.(row.workspace_id, row.name, entry.summary);
    }
    this.hub.db
      .update(triggers)
      .set({
        ...(incCount ? { last_fired_at: new Date().toISOString() } : {}),
        fire_count_today: nextCount,
        config: { ...cfg, history, last_error_day: lastErrorDay },
      })
      .where(eq(triggers.id, row.id))
      .run();
  }

  #checkRateLimit(row: Row, cfg: TriggerConfig): void {
    const now = Date.now();
    const cutoff = now - 3_600_000;
    const hits = (this.#hourHits.get(row.id) ?? []).filter((t) => t > cutoff);
    if (hits.length >= cfg.max_per_hour) {
      throw new HttpError(429, `trigger rate limit exceeded (${cfg.max_per_hour}/hour)`);
    }
    const today = dayKey(new Date().toISOString());
    const lastDay = row.last_fired_at ? dayKey(row.last_fired_at) : null;
    const todayCount = lastDay === today ? row.fire_count_today : 0;
    if (todayCount >= cfg.max_per_day) {
      throw new HttpError(429, `trigger daily limit exceeded (${cfg.max_per_day}/day)`);
    }
    hits.push(now);
    this.#hourHits.set(row.id, hits);
  }

  #fireJob(row: Row, payloadText: string, titleSuffix: string): { job_id: string; warning: string | null } {
    const cfg = TriggerConfig.parse(row.config ?? {});
    const wrapped = wrapUntrustedPayload(`${row.kind}:${row.id}`, payloadText);
    const promptPrefix = cfg.prompt?.trim() ? `${cfg.prompt.trim()}\n\n` : "";
    const job = this.hub.createJob(
      {
        agent_id: row.agent_id,
        project_id: null,
        type: "trigger",
        title: `${row.name}${titleSuffix ? `: ${titleSuffix}` : ""}`.slice(0, 200),
        input: {
          text: `${promptPrefix}${wrapped.text}`,
          trigger_id: row.id,
          kind: row.kind,
          payload: wrapped.text,
          ...(wrapped.warning ? { security_warning: wrapped.warning } : {}),
        },
        trigger: "event",
      },
      row.workspace_id,
    );
    this.hub.store.transact((_tx, emit) => {
      emit({ type: "trigger.fired", payload: { trigger_id: row.id, kind: row.kind, job_id: job.id } }, { agent_id: row.agent_id, workspace_id: row.workspace_id });
    });
    this.#recordHistory(row, { job_id: job.id, ok: true, summary: titleSuffix || "fired" }, true);
    return { job_id: job.id, warning: wrapped.warning };
  }

  /** Public `POST /hooks/:id` entry point. */
  fireWebhook(
    id: string,
    req: {
      rawBody: string;
      byteLength: number;
      signatureHeader?: string | null;
      timestampHeader?: string | null;
      tokenQuery?: string | null;
      nowMs?: number;
    },
  ): { job_id: string; warning: string | null } {
    if (req.byteLength > WEBHOOK_MAX_BYTES) {
      throw new HttpError(400, `webhook payload exceeds ${WEBHOOK_MAX_BYTES} bytes`);
    }
    const row = this.hub.db.select().from(triggers).where(eq(triggers.id, id)).get();
    if (!row || row.kind !== "webhook" || !row.enabled || !row.secret_enc) {
      throw new HttpError(404, "webhook not found");
    }
    const cfg = TriggerConfig.parse(row.config ?? {});

    if (cfg.auth_mode === "token") {
      const provided = (req.tokenQuery ?? "").trim();
      const expectedHex = row.secret_enc.replace(/^sha256:/, "");
      const actualHex = provided ? hashToken(provided) : "";
      const ok =
        actualHex.length === expectedHex.length &&
        timingSafeEqual(Buffer.from(actualHex, "utf8"), Buffer.from(expectedHex, "utf8"));
      if (!ok) throw new HttpError(401, "invalid webhook token");
    } else {
      const secret = this.hub.secrets.decrypt(row.secret_enc);
      const ts = Number(req.timestampHeader ?? "");
      const sig = req.signatureHeader ?? "";
      const check = verifyWebhookHmac(secret, ts, req.rawBody, sig, req.nowMs);
      if (!check.ok) throw new HttpError(401, `invalid webhook signature: ${check.reason}`);
    }

    this.#checkRateLimit(row, cfg);
    return this.#fireJob(row, req.rawBody.trim(), "webhook");
  }

  /** Owner test-fire from the Agents -> Triggers tab. */
  testFire(ws: string, id: string, samplePayload = '{"test":true}'): { job_id: string; warning: string | null } {
    const row = this.get(ws, id);
    return this.#fireJob(row, samplePayload, "test-fire");
  }

  /** Poll one or all enabled RSS triggers. First poll records seen GUIDs without firing; later polls fire max 5 per poll. */
  async pollRss(opts: { triggerId?: string; allowPrivateInTest?: boolean } = {}): Promise<{ polled: number; fired: number }> {
    const rows = opts.triggerId
      ? this.hub.db.select().from(triggers).where(and(eq(triggers.id, opts.triggerId), eq(triggers.kind, "rss"))).all()
      : this.hub.db.select().from(triggers).where(and(eq(triggers.kind, "rss"), eq(triggers.enabled, true))).all();

    let polled = 0;
    let fired = 0;
    for (const row of rows) {
      const cfg = TriggerConfig.parse(row.config ?? {});
      if (!cfg.feed_url) continue;
      if (!opts.allowPrivateInTest) {
        try {
          this.#assertSafeRssUrl(cfg.feed_url);
        } catch (err) {
          this.#recordHistory(row, { job_id: null, ok: false, summary: (err as Error).message }, false);
          continue;
        }
      }
      polled++;
      try {
        const res = await this.fetchFn(cfg.feed_url, { timeoutMs: 20_000 });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const xml = await res.text();
        const items = parseRssFeed(xml);
        const seen = new Set(cfg.seen_ids ?? []);

        if (!cfg.initialized) {
          // First poll: record seen IDs without firing
          const allIds = items.map((i) => i.guid).slice(0, 500);
          this.hub.db
            .update(triggers)
            .set({ config: { ...cfg, initialized: true, seen_ids: allIds } })
            .where(eq(triggers.id, row.id))
            .run();
          continue;
        }

        const fresh = items.filter((i) => !seen.has(i.guid)).slice(0, 5);
        for (const item of fresh) {
          const payload = JSON.stringify(item, null, 2);
          this.#fireJob(row, payload, item.title.slice(0, 80));
          seen.add(item.guid);
          fired++;
        }
        if (fresh.length) {
          const latestRow = this.hub.db.select().from(triggers).where(eq(triggers.id, row.id)).get()!;
          const latestCfg = TriggerConfig.parse(latestRow.config ?? {});
          this.hub.db
            .update(triggers)
            .set({ config: { ...latestCfg, initialized: true, seen_ids: [...seen].slice(-500) } })
            .where(eq(triggers.id, row.id))
            .run();
        }
      } catch (err) {
        this.#recordHistory(row, { job_id: null, ok: false, summary: `RSS poll failed: ${(err as Error).message}` }, false);
      }
    }
    return { polled, fired };
  }

  /** Fire an email trigger for a workspace/agent (used by Task 055 Gmail polling). */
  fireEmailTrigger(ws: string, agentId: string, summary: string, payloadText: string): { job_id: string } {
    const existing = this.hub.db
      .select()
      .from(triggers)
      .where(and(eq(triggers.workspace_id, ws), eq(triggers.agent_id, agentId), eq(triggers.kind, "email"), eq(triggers.enabled, true)))
      .get();
    if (existing) {
      const cfg = TriggerConfig.parse(existing.config ?? {});
      this.#checkRateLimit(existing, cfg);
      return this.#fireJob(existing, payloadText, summary);
    }
    // Direct fallback if no explicit email trigger row exists yet
    const wrapped = wrapUntrustedPayload("email:gmail", payloadText);
    const job = this.hub.createJob(
      {
        agent_id: agentId,
        project_id: null,
        type: "trigger",
        title: `Email: ${summary}`.slice(0, 200),
        input: { text: wrapped.text, kind: "email", payload: wrapped.text },
        trigger: "event",
      },
      ws,
    );
    return { job_id: job.id };
  }
}
