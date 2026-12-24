import type { Server, ServerWebSocket } from "bun";
import { Cron } from "croner";
import { eq } from "drizzle-orm";
import { HubToWeb, PROTOCOL_VERSION, RunnerToHub, TIMEZONE, WebToHub, dayKey, parseMessage, type HubToRunner } from "@agent-office/shared";
import { createAuthenticator } from "./auth.ts";
import { Content } from "./content.ts";
import { Learning } from "./learning.ts";
import { Hub, TIMINGS, type RunnerConn } from "./core.ts";
import { Secrets, hashToken } from "./crypto.ts";
import { openDb } from "./db/client.ts";
import { runners, settings } from "./db/schema.ts";
import type { HubConfig } from "./env.ts";
import { EventStore, visibleTo } from "./events.ts";
import { createHttpApp } from "./http.ts";
import { Integrations } from "./integrations.ts";
import { ReleaseWatcher } from "./releases.ts";
import { TelegramBot } from "./telegram.ts";
import { Backups } from "./backup.ts";
import { publicHdSettings } from "./integrations.ts";
import { PublicHd } from "./publicHd.ts";
import { UploadParts } from "./uploads.ts";
import { Studio } from "./studio.ts";
import { Docs } from "./docs.ts";
import { OpencutWatch } from "./opencutWatch.ts";
import { Publisher } from "./publisher.ts";
import { Social } from "./social.ts";
import { BioLinksService } from "./bio.ts";
import { EvergreenService } from "./evergreen.ts";
import { TriggerService } from "./triggers.ts";
import { McpService } from "./mcp.ts";
import { GmailService } from "./gmail.ts";
import { ServicesManager } from "./services.ts";
import { OffsiteBackup } from "./offsiteBackup.ts";
import { WhatsAppService } from "./whatsapp.ts";
import { KutipanService } from "./kutipan.ts";
import { BoothService } from "./booth.ts";
import { BoothShare } from "./boothShare.ts";
import { CANARY_CRON, CanaryService } from "./canary.ts";
import { createAdminCommandParser, createReceiptReader, createRunnerKutipanTransport } from "./kutipanAi.ts";
import { Scheduler } from "./scheduler.ts";
import { seed } from "./seed.ts";
import { BUILTIN_SKILLS } from "@agent-office/agents";
import { LocalStorage } from "./storage.ts";

type RunnerSocketData = { kind: "runner"; runnerId: string; name: string; conn: RunnerConn | null };
type WebSocketData = { kind: "web"; since: number | null; unsubscribe: (() => void) | null; workspace: string };
type SocketData = RunnerSocketData | WebSocketData;

const HELLO_TIMEOUT_MS = 10_000;
const RESUME_BATCH = 500;

export interface HubServer {
  url: string;
  port: number;
  hub: Hub;
  scheduler: Scheduler;
  releases: ReleaseWatcher;
  telegram: TelegramBot;
  stop(): Promise<void>;
}

export function startHub(
  config: HubConfig,
  opts: { timings?: Partial<typeof TIMINGS>; sweepMs?: number; releasePollMs?: number; backupCheckMs?: number; tokenCheckMs?: number; opencutCheckMs?: number; remindCheckMs?: number; publishCheckMs?: number } = {},
): HubServer {
  const { db, sqlite } = openDb(config.databasePath);
  const secrets = new Secrets(config.secretsKey);
  const storage = new LocalStorage(config.filesDir);
  const store = new EventStore(db, storage);
  const hub = new Hub(config, db, store, secrets, { ...TIMINGS, ...opts.timings });
  const auth = createAuthenticator(config, secrets, db);

  seed(db, config, secrets);
  const integrations = new Integrations(db, secrets);
  integrations.seedFromEnv(config.seed.giteaUrl, config.seed.giteaToken);
  integrations.seedTelegramFromEnv(config.seed.telegramToken, config.seed.telegramChatId);
  hub.integrations = integrations;
  hub.storage = storage;
  hub.content = new Content(db, store, config.projectsDir);
  hub.learning = new Learning(db, store, config.skillsDir);
  // built-in skills (e.g. Editor's short-video-editing): written once; the owner may edit or delete them
  for (const s of BUILTIN_SKILLS) {
    const marker = `seeded.skill.${s.name}`;
    if (db.select({ key: settings.key }).from(settings).where(eq(settings.key, marker)).get()) continue;
    if (!hub.learning.skill(s.name)) hub.learning.writeSkill(s.content);
    db.insert(settings).values({ key: marker, value: true }).run();
  }
  hub.publisher = new Publisher(db, store, secrets, config.filesDir);
  hub.uploadParts = new UploadParts(hub.publisher, config.filesDir);
  hub.studio = new Studio(hub);
  hub.docs = new Docs(db, hub.publisher);
  hub.social = new Social(db, store, secrets, hub.publisher, config.facebookGraphBase, config.threadsGraphBase, undefined, config.zernioApiBase);
  hub.bio = new BioLinksService(db, hub.content, hub.publisher, config.secretsKey, config.publicBaseUrl);
  hub.evergreen = new EvergreenService(hub);
  hub.triggers = new TriggerService(hub);
  hub.mcp = new McpService(db, secrets);
  hub.gmail = new GmailService(hub);
  hub.services = new ServicesManager(hub);
  hub.whatsapp = new WhatsAppService(hub);
  hub.kutipan = new KutipanService(hub);
  hub.booth = new BoothService(hub);
  hub.boothShare = new BoothShare(hub);
  hub.boothShare.boot();
  hub.canary = new CanaryService(hub);
  hub.backups = new Backups(sqlite, { ...config.backup, projectsDir: config.projectsDir, skillsDir: config.skillsDir, filesDir: config.filesDir });
  hub.offsiteBackup = new OffsiteBackup(hub, secrets);
  hub.boot();
  hub.backfillIndex();
  const scheduler = new Scheduler(hub);
  scheduler.start();
  const releases = new ReleaseWatcher(hub, integrations, opts.releasePollMs);
  releases.start();
  const telegram = new TelegramBot(hub, integrations, config.telegramApiBase, config.secretsKey);
  telegram.start();
  hub.whatsapp.telegramFile = (path, name, caption) => telegram.sendFile(path, name, caption);
  hub.kutipan.telegramNotify = (text) => telegram.notify(text).then(() => {});
  hub.canary.telegramNotify = (text) => telegram.notify(text).then(() => {});
  hub.kutipan.transport = createRunnerKutipanTransport(hub);
  hub.kutipan.readReceipt = createReceiptReader(hub);
  hub.kutipan.parseAdminCommand = createAdminCommandParser(hub);
  hub.offsiteBackup.onFailure = (msg) => telegram.notify(msg).then(() => {});
  hub.publicHd = new PublicHd({
    dir: config.publicHdDir,
    secretsKey: config.secretsKey,
    turnstile: config.publicHdTurnstile,
    getSettings: () => publicHdSettings(db).get(),
    onStorageFull: async (used, cap) => {
      const gb = (b: number) => (b / 1024 ** 3).toFixed(1);
      await telegram.notify(`⚠️ Public Video HD: storan penuh (${gb(used)} / ${gb(cap)} GB). Muat naik baharu ditolak.`).catch(() => {});
    },
  });
  const app = createHttpApp(hub, auth, scheduler, integrations, telegram);

  const sendWeb = (ws: ServerWebSocket<SocketData>, msg: HubToWeb) => ws.send(JSON.stringify(msg));

  const server: Server<SocketData> = Bun.serve<SocketData>({
    hostname: config.host,
    port: config.port,
    // Bun's default is 10 s, which cut off slow owner actions (Scan models, Test model, Skills →
    // Browse, Storage sizes, big PDF ingest) with "request timed out". 255 s is Bun's maximum.
    idleTimeout: 255,
    async fetch(req, srv) {
      const url = new URL(req.url);

      if (url.pathname === "/ws/runner") {
        const header = req.headers.get("authorization") ?? "";
        const token = header.startsWith("Bearer ") ? header.slice(7) : "";
        const row = token
          ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get()
          : undefined;
        if (!row) return new Response("unauthorized", { status: 401 });
        if (srv.upgrade(req, { data: { kind: "runner", runnerId: row.id, name: row.name, conn: null } })) return;
        return new Response("upgrade failed", { status: 400 });
      }

      if (url.pathname === "/ws/web") {
        const me = await auth.identify(req);
        if (!me) return new Response("unauthorized", { status: 401 });
        const sinceRaw = url.searchParams.get("since");
        const since = sinceRaw !== null && /^\d+$/.test(sinceRaw) ? Number(sinceRaw) : null;
        if (srv.upgrade(req, { data: { kind: "web", since, unsubscribe: null, workspace: me.workspace_id } })) return;
        return new Response("upgrade failed", { status: 400 });
      }

      return app.fetch(req, { server: srv });
    },
    websocket: {
      idleTimeout: 60,
      open(ws) {
        const d = ws.data;
        if (d.kind === "web") {
          // each person sees their own workspace's office (plus runners and pause)
          if (d.since === null || d.since > store.state.last_event_id) {
            const view = store.stateFor(d.workspace);
            sendWeb(ws, { type: "snapshot", state: view, last_event_id: store.state.last_event_id });
          } else {
            // Resume / replay: everything after `since`, in batches. Synchronous, so no live event can interleave.
            let after = d.since;
            for (;;) {
              const batch = store.list(after, RESUME_BATCH, undefined, d.workspace);
              if (batch.length) sendWeb(ws, { type: "events", events: batch });
              if (batch.length < RESUME_BATCH) break;
              after = batch[batch.length - 1]!.id;
            }
          }
          d.unsubscribe = store.subscribe((event) => {
            if (visibleTo(event, d.workspace)) sendWeb(ws, { type: "event", event });
          });
          return;
        }
        setTimeout(() => {
          if (d.kind === "runner" && !d.conn && ws.readyState === 1) ws.close(4002, "no hello received");
        }, HELLO_TIMEOUT_MS);
      },
      message(ws, raw) {
        const d = ws.data;
        if (d.kind === "web") {
          const msg = parseMessage(WebToHub, raw);
          if (msg?.type === "ping") sendWeb(ws, { type: "pong" });
          return;
        }
        const msg = parseMessage(RunnerToHub, raw);
        if (!msg) {
          console.warn(`[hub] dropped invalid message from runner ${d.name}`);
          ws.send(JSON.stringify({ type: "error", message: "invalid message" } satisfies HubToRunner));
          return;
        }
        if (!d.conn) {
          if (msg.type !== "hello") return void ws.close(4002, "expected hello");
          if (msg.protocol !== PROTOCOL_VERSION) return void ws.close(4004, `protocol ${PROTOCOL_VERSION} required`);
          d.conn = {
            runnerId: d.runnerId,
            name: msg.name,
            maxRuns: msg.capabilities.max_concurrent_runs,
            lastSeen: Date.now(),
            send: (m) => ws.send(JSON.stringify(m)),
            close: (code, reason) => ws.close(code, reason),
          };
          hub.runnerConnected(d.conn, msg);
          return;
        }
        // A replaced or revoked connection may still deliver buffered frames: ignore them.
        if (hub.conns.get(d.runnerId) !== d.conn) return;
        try {
          hub.runnerMessage(d.conn, msg);
        } catch (err) {
          console.error("[hub] failed to handle runner message", err);
        }
      },
      close(ws) {
        const d = ws.data;
        if (d.kind === "web") d.unsubscribe?.();
        else if (d.conn) hub.runnerDisconnected(d.conn);
      },
    },
  });

  const sweep = setInterval(() => hub.sweep(), opts.sweepMs ?? 5_000);
  // nightly backup + public HD sweep/digest: checked every 10 minutes
  const backupTimer = setInterval(() => {
    try {
      hub.publicHd.sweep();
      const digest = hub.publicHd.dailyDigestIfDue();
      if (digest) telegram.notify(digest).catch(() => {});
    } catch (err) {
      console.error(`[hub] public-hd sweep failed: ${(err as Error).message}`);
    }
    if (!hub.backups.due()) return;
    try {
      const b = hub.backups.run();
      console.log(`[hub] backup ${b.date} written (${Math.round(b.size_bytes / 1024)} KB, ${b.files_copied ?? 0} new files mirrored)`);
      if (hub.offsiteBackup.isEnabled()) {
        void hub.offsiteBackup.runNow().catch((err) => console.error(`[hub] offsite backup failed: ${(err as Error).message}`));
      }
    } catch (err) {
      console.error(`[hub] backup failed: ${(err as Error).message}`);
      telegram.notify(`⚠️ Nightly backup failed: ${(err as Error).message}`).catch(() => {});
    }
  }, opts.backupCheckMs ?? 10 * 60_000);

  // social tokens: renew Threads tokens, check Facebook Page tokens; tell the owner once a day per problem
  const tokenWarned = new Map<string, string>();
  const checkTokens = async () => {
    try {
      const day = dayKey(new Date().toISOString());
      const problems = await hub.social.checkTokens();
      db.insert(settings)
        .values({ key: "health.social_tokens", value: { checked_at: new Date().toISOString(), problems } })
        .onConflictDoUpdate({ target: settings.key, set: { value: { checked_at: new Date().toISOString(), problems } } })
        .run();
      for (const p of problems) {
        if (tokenWarned.get(p) === day) continue;
        tokenWarned.set(p, day);
        console.error(`[hub] ${p}`);
        await telegram.notify(`⚠️ ${p}`).catch(() => {});
      }
    } catch (err) {
      console.error(`[hub] token check failed: ${(err as Error).message}`);
    }
  };
  const tokenTimer = setInterval(() => void checkTokens(), opts.tokenCheckMs ?? 6 * 3600_000);
  // project reminders (Project Assistant): every morning from 08:00 KL, actions and dates due within 2 days or overdue
  const remindTimer = setInterval(() => {
    const now = new Date();
    if (Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kuala_Lumpur", hour: "2-digit", hourCycle: "h23" }).format(now)) < 8) return;
    const day = dayKey(now.toISOString());
    const key = "reminders.sent";
    if (db.select().from(settings).where(eq(settings.key, key)).get()?.value === day) return;
    db.insert(settings).values({ key, value: day }).onConflictDoUpdate({ target: settings.key, set: { value: day } }).run();
    const due = hub.docs.dueSoon("owner", 2, now);
    if (!due.length) return;
    const lines = due.map((e) => `${e.due_date! < day ? "🔴" : e.due_date === day ? "🟠" : "🟡"} ${e.due_date} · ${e.text}${e.owner ? ` (${e.owner})` : ""}`);
    const text = ["⏰ Project reminders", "", ...lines, "", "Mark them done in Agent Office → Projects → Log, or tell the Project Assistant."].join("\n");
    telegram.notify(text).catch(() => {});
  }, opts.remindCheckMs ?? 15 * 60_000);

  // drafts posted without approval ("Post without approval" agents): tell the owner how it went
  hub.onAutoPublish = (d, agentName) => {
    const head = d.publish_error ? `⚠️ ${agentName} could not post to ${d.platform}` : `📤 ${agentName} posted to ${d.platform}`;
    const link = d.published_url?.startsWith("http") ? `\n${d.published_url}` : d.publish_error ? "" : "\n(the link arrives in a few minutes: Agent Office → Drafts)";
    const text = `${head}: ${d.title}${link}\n\n${d.body.slice(0, 800)}${d.publish_error ? `\n\n${d.publish_error}\nPublish again from Agent Office → Drafts.` : ""}`;
    telegram.notify(text).catch(() => {});
  };

  // scheduled posts: approved drafts with a publish time go out when it comes (the owner hears how it went)
  let publishing = false;
  const publishTimer = setInterval(() => {
    if (publishing) return;
    publishing = true;
    hub.social.resolvePendingLinks().catch(() => {});
    hub
      .publishDue()
      .then((done) =>
        Promise.all(
          done
            .filter((d) => d.workspace_id === "owner")
            .map(({ draft }) => {
              const name = `${draft.title || draft.kind} (${draft.platform})`;
              const text = draft.publish_error
                ? `⚠️ Scheduled post failed: ${name}\n${draft.publish_error}\nTry again in Agent Office → Drafts.`
                : `📅 Scheduled post is out: ${name}${draft.published_url ? `\n${draft.published_url}` : ""}`;
              return telegram.notify(text).catch(() => {});
            }),
        ),
      )
      .catch((err) => console.error(`[hub] scheduled publish failed: ${(err as Error).message}`))
      .finally(() => {
        publishing = false;
      });
  }, opts.publishCheckMs ?? 60_000);

  // OpenCut watcher: once a day, tell the owner when OpenCut releases or its API plans change
  const opencut = new OpencutWatch(db, config.opencutApiBase);
  hub.opencut = opencut;
  const opencutTimer = setInterval(() => {
    if (!opencut.due()) return;
    opencut
      .check()
      .then((msgs) => Promise.all(msgs.map((m) => telegram.notify(m).catch(() => {}))))
      .catch((err) => console.error(`[hub] OpenCut check failed: ${(err as Error).message}`));
  }, opts.opencutCheckMs ?? 3 * 3600_000);
  const tokenFirst = setTimeout(() => void checkTokens(), opts.tokenCheckMs ? 0 : 60_000);
  // Weekly evergreen repost selector: Sunday 21:30 Asia/Kuala_Lumpur (Task 050)
  const evergreenCron = new Cron("30 21 * * 0", { timezone: TIMEZONE, protect: true }, () => {
    try {
      hub.evergreen.runWeekly();
    } catch (err) {
      console.error(`[hub] weekly evergreen failed: ${(err as Error).message}`);
    }
  });
  // RSS trigger poller: every 15 minutes (Task 054)
  const rssCron = new Cron("*/15 * * * *", { timezone: TIMEZONE, protect: true }, () => {
    void hub.triggers.pollRss().catch((err: Error) => console.error(`[hub] rss poll failed: ${err.message}`));
  });
  // Gmail inbox poller: every 5 minutes (Task 055)
  const gmailCron = new Cron("*/5 * * * *", { timezone: TIMEZONE, protect: true }, () => {
    void hub.gmail.pollInbox("owner").catch((err: Error) => console.error(`[hub] gmail poll failed: ${err.message}`));
  });
  // Kutipan hourly reminders in 09:00–21:00 Asia/Kuala_Lumpur (Task 057)
  const kutipanRemindCron = new Cron("0 9-21 * * *", { timezone: TIMEZONE, protect: true }, () => {
    void hub.kutipan.runReminders().catch((err: Error) => console.error(`[hub] kutipan reminders failed: ${err.message}`));
  });
  // Kutipan 1st of month: create new periods eagerly + send monthly summaries (Task 057)
  const kutipanMonthlyCron = new Cron("5 0 1 * *", { timezone: TIMEZONE, protect: true }, () => {
    try {
      hub.kutipan.ensureAllCurrentPeriods();
    } catch (err) {
      console.error(`[hub] kutipan period rollout failed: ${(err as Error).message}`);
    }
    void hub.kutipan.runMonthlySummaries().catch((err: Error) => console.error(`[hub] kutipan monthly summary failed: ${err.message}`));
  });
  // Kutipan daily 90-day receipt privacy purge at 03:30 KL (Task 057)
  const kutipanPurgeCron = new Cron("30 3 * * *", { timezone: TIMEZONE, protect: true }, () => {
    try {
      hub.kutipan.purgeOldReceipts();
    } catch (err) {
      console.error(`[hub] kutipan purge failed: ${(err as Error).message}`);
    }
  });
  // Daily real-model canary at 04:30 Asia/Kuala_Lumpur (Task 085)
  const canaryCron = new Cron(CANARY_CRON, { timezone: TIMEZONE, protect: true }, () => {
    void hub.canary.runAll().catch((err: Error) => console.error(`[hub] daily canary failed: ${err.message}`));
  });
  hub.canary.nextRunAt = () => canaryCron.nextRun()?.toISOString() ?? null;

  return {
    url: `http://${config.host}:${server.port}`,
    port: server.port ?? config.port,
    hub,
    scheduler,
    releases,
    telegram,
    async stop() {
      clearInterval(sweep);
      clearInterval(backupTimer);
      clearInterval(tokenTimer);
      clearInterval(opencutTimer);
      clearInterval(remindTimer);
      clearInterval(publishTimer);
      clearTimeout(tokenFirst);
      evergreenCron.stop();
      rssCron.stop();
      gmailCron.stop();
      kutipanRemindCron.stop();
      kutipanMonthlyCron.stop();
      kutipanPurgeCron.stop();
      canaryCron.stop();
      scheduler.stop();
      releases.stop();
      telegram.stop();
      hub.publicHd.close();
      hub.boothShare.shutdown();
      hub.shutdown();
      // Bun 1.3.x: stop(true) never resolves once the server itself has closed a WebSocket
      // (revoke / heartbeat timeout). Connections are closed regardless, so cap the wait.
      await Promise.race([server.stop(true), Bun.sleep(500)]);
      await store.flushLogs();
      sqlite.close();
    },
  };
}
