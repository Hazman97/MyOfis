import { existsSync } from "node:fs";
import { join } from "node:path";
import { BIO_CSP_HEADER } from "./bio.ts";
import { loadFlowHealth } from "./flowHealth.ts";
import { and, desc, eq, inArray, like, lt, ne } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { serveStatic } from "hono/bun";
import { setCookie, deleteCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { z, ZodError } from "zod";
import {
  AgentInput,
  AgentPatch,
  MAX_SKILL_CHARS,
  MEMORY_LIMITS,
  DraftDecision,
  ZERNIO_PLATFORMS,
  isZernioPlatform,
  placementCheck,
  EXAMPLE_BRIEF,
  FeatureNoteInput,
  JobInput,
  PROVIDER_PRESETS,
  ProjectInput,
  ProviderInput,
  ScheduleInput,
  TIMEZONE,
  RenderInfo,
  AgentConfig,
  rankModels,
  type Agent,
  Transcript,
  StoredHighlights,
  VideoShotIndex,
  BeatAnalysisSchema,
  ClipCandidateSchema,
  UPLOAD_PART_BYTES,
  WebPostEdit,
  HdTarget,
  WA_MAX_SELF_NUMBERS,
  HD_TARGETS,
  PLACEMENT_TARGET,
  SOCIAL_PLACEMENTS,
  SocialPlacement,
  hdOutputsFor,
  TikTokHdMode,
  DesignTemplateId,
  DesignSizeId,
  ImageGenSizeId,
  Platform,
  DraftKind,
  WebPost,
  ExternalActivityInput,
  freshFetch,
  validateNumbersInFactSheet,
  MAX_LEARN_STATE_BYTES,
  emptyLearnState,
  parseLearnState,
} from "@agent-office/shared";
import { BUTTON_ONLY_TOOLS, TOOL_REGISTRY } from "@agent-office/tools";
import { DiskUsage } from "./diskUsage.ts";
import { SESSION_COOKIE, SESSION_TTL_MS, assertAssistantAgentPatch, assistantGuard, isHttps, ownerOnly, requireUser, type Authenticator, type Identity } from "./auth.ts";
import { EXTERNAL_RUNNER_ID, type Hub } from "./core.ts";
import { hashToken, keyHint, normalizeCode, pairingCode, randomToken } from "./crypto.ts";
import { agents, approvals, contentDrafts, jobs, pairingCodes, projects, providers, runners, runs, schedules, settings, uploads } from "./db/schema.ts";
import { assertValidCron, type Scheduler } from "./scheduler.ts";
import { browserWorker, installScript, pairingCodeIsLive, requestBaseUrl, runnerBundle } from "./installer.ts";
import { searchWeb } from "./websearch.ts";
import { importExplainerResearch, listExplainerRequests, previewExplainerMotion, retryExplainerRequest, startExplainerRequest } from "./explainerRequests.ts";
import { listPhotoFolders, listPhotoRequests, openPhotoRequestFolder, startPhotoPickRequest } from "./photoRequests.ts";
import { fileResponse } from "./uploads.ts";
import { SHARE_PAGE_HEADERS, renderSharePage } from "./boothShare.ts";
import { MAX_ASSET_BYTES, MAX_FULL_PHOTO_BYTES, boothActionSchema, boothLogsSchema, boothSyncSchema } from "./booth.ts";
import { imageGenSettings, publicHdSettings } from "./integrations.ts";
import { PublicHdError } from "./publicHd.ts";
import { renderPublicHdHtml } from "./publicHdPage.ts";
import { checkConnection, listModels, scanModels, testModel } from "./modelCheck.ts";
import { systemInfo } from "./systemInfo.ts";
import { SystemHealth } from "./health.ts";
import { Members } from "./members.ts";
import { Rooms } from "./rooms.ts";
import {
  MEMBER_TOOLS,
  OWNER_WORKSPACE,
  aiWorkspace,
  assertMemberTools,
  checkRoomUploads,
  ownAgent,
  ownApproval,
  ownDraft,
  ownJob,
  ownProject,
  ownProvider,
  ownRun,
  ownSchedule,
  ownUpload,
  usableAgent,
  visibleAgents,
  withExternalHint,
} from "./scope.ts";
import { CATALOG_SOURCES, SkillCatalog } from "./skillCatalog.ts";
import type { Integrations } from "./integrations.ts";
import type { TelegramBot } from "./telegram.ts";
import {
  HttpError,
  getAgent,
  getProviderBySlug,
  getJob,
  getRun,
  getRunner,
  newId,
  toAgent,
  toJob,
  toProviderPublic,
  toRun,
  toRunner,
} from "./repo.ts";

const PAIRING_TTL_MS = 10 * 60 * 1000;
const MAX_ARTIFACT_BYTES = 10 * 1024 * 1024;
const MAX_EXTERNAL_BODY_BYTES = 16 * 1024;
const ARTIFACT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.[a-z0-9]{2,4}$/;
/** Only types that cannot run script in the browser. */
const ARTIFACT_TYPES: Record<string, string> = { png: "image/png", md: "text/plain; charset=utf-8", txt: "text/plain; charset=utf-8" };
/** Flat file names only (no dirs, no dot-files), inert types only. */
const OFFICE_ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(png|json|tmj)$/;
const OFFICE_ASSET_TYPES: Record<string, string> = { png: "image/png", json: "application/json", tmj: "application/json" };
const DEV_PORT = process.env.WEB_DEV_PORT ?? "5180";
const DEV_ORIGINS = [`http://localhost:${DEV_PORT}`, `http://127.0.0.1:${DEV_PORT}`];

/** Tiny fixed-window limiter; enough for a single-owner hub. */
function limiter(max: number, windowMs: number) {
  let windowStart = 0;
  let count = 0;
  return () => {
    const now = Date.now();
    if (now - windowStart > windowMs) {
      windowStart = now;
      count = 0;
    }
    return ++count <= max;
  };
}

const intParam = (v: string | undefined, fallback: number, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, max) : fallback;
};

export function createHttpApp(hub: Hub, auth: Authenticator, scheduler: Scheduler, integrations: Integrations, telegram: TelegramBot): Hono {
  const { db, store, secrets, config } = hub;
  const app = new Hono();
  const publicOrigin = new URL(config.publicBaseUrl).origin;
  const pairLimit = limiter(20, 60_000);
  const boothPairLimit = limiter(20, 60_000);
  const sharePageLimit = limiter(1200, 60_000);
  const members = new Members(hub);
  const rooms = new Rooms(hub);
  const disk = new DiskUsage(db, config);
  const health = new SystemHealth(hub, integrations, telegram, disk);
  const loginLimit = limiter(20, 60_000);

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    if (err instanceof HTTPException) return err.getResponse();
    if (err instanceof ZodError) return c.json({ error: "validation failed", issues: err.issues }, 400);
    if (err instanceof SyntaxError) return c.json({ error: "invalid JSON body" }, 400);
    console.error("[hub] unhandled error", err);
    return c.json({ error: "internal error" }, 500);
  });

  /** Outside AI workers (Claude Code, Gemini CLI, etc.) report live activity with their external token. */
  const externalLimits = new Map<string, () => boolean>();
  app.post("/api/external/activity", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) throw new HttpError(401, "unauthorized");
    const tokenHash = hashToken(token);
    const tokenRow = db
      .select()
      .from(settings)
      .where(like(settings.key, "external.token.%"))
      .all()
      .map((r) => r.value as { agent_id?: string; token_hash?: string } | null)
      .find((v) => v?.token_hash === tokenHash);
    if (!tokenRow?.agent_id) throw new HttpError(401, "unauthorized");

    const len = Number(c.req.header("content-length") ?? 0);
    if (len > MAX_EXTERNAL_BODY_BYTES) throw new HttpError(400, "body too large");
    const rawBytes = new Uint8Array(await c.req.arrayBuffer());
    if (rawBytes.byteLength > MAX_EXTERNAL_BODY_BYTES) throw new HttpError(400, "body too large");

    let checkLimit = externalLimits.get(tokenHash);
    if (!checkLimit) {
      checkLimit = limiter(20, 1000);
      externalLimits.set(tokenHash, checkLimit);
    }
    if (!checkLimit()) throw new HttpError(429, "rate limit exceeded");

    const body = ExternalActivityInput.parse(JSON.parse(new TextDecoder().decode(rawBytes)));
    return c.json(hub.externalActivity(tokenRow.agent_id, body));
  });

  // Same-origin check for state-changing requests (cookie auth is SameSite=Strict too).
  app.use(
    "/api/*",
    csrf({
      origin: (origin, c) =>
        origin === publicOrigin || origin === new URL(c.req.url).origin || DEV_ORIGINS.includes(origin),
    }),
  );

  // ------------------------------------------------------------ public

  app.get("/api/health", (c) => c.json({ ok: true }));
  /** The login page asks which way to sign in. */
  app.get("/api/auth/mode", (c) => c.json({ mode: auth.mode }));

  // ------------------------------------------------------------ public Video HD (no login, isolated storage)
  const pubHd = publicHdSettings(db);
  const imgGen = imageGenSettings(db);
  const publicHdPartQuery = z.object({
    name: z.string().max(200).default("video.mp4"),
    total: z.coerce.number().int().positive(),
    offset: z.coerce.number().int().min(0),
    targets: z.string().max(200).optional(),
    placements: z.string().max(300).optional(),
    mode: TikTokHdMode.default("auto"),
  });

  app.get("/api/public/hd/config", (c) => {
    const s = pubHd.get();
    return c.json({
      enabled: s.enabled,
      targets: HD_TARGETS,
      placements: SOCIAL_PLACEMENTS,
      placement_target: PLACEMENT_TARGET,
      limits: s,
      turnstile_site_key: config.publicHdTurnstile.siteKey,
    });
  });

  app.put("/api/public/hd/parts/:key", async (c) => {
    const key = c.req.param("key");
    const q = publicHdPartQuery.parse(c.req.query());
    const maxFiles = pubHd.get().max_files;
    let targets: HdTarget[] = [];
    let coversByTarget: Partial<Record<HdTarget, SocialPlacement[]>> | undefined;
    if (q.placements?.trim()) {
      const parsed = q.placements
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => SocialPlacement.parse(p));
      const groups = hdOutputsFor(parsed);
      targets = groups.map((g) => g.target);
      coversByTarget = Object.fromEntries(groups.map((g) => [g.target, g.covers]));
    } else if (q.targets?.trim()) {
      const rawTargets = q.targets
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => HdTarget.parse(t));
      // 039 review #4: deduplicate tiktok and vertical (identical 1080x1920 H.264 output)
      const hasVertical = rawTargets.includes("vertical");
      targets = [...new Set(rawTargets.map((t) => (t === "tiktok" && hasVertical ? "vertical" : t)))];
    }
    if (!targets.length || targets.length > maxFiles) throw new HttpError(400, `invalid targets (1..${maxFiles} files)`);
    const bytes = await partBytes(c);
    // a body sent without content-length is only measured after reading
    if (bytes.byteLength > UPLOAD_PART_BYTES) throw new HttpError(400, "part too large");
    // Cloudflare sets CF-Connecting-IP (a visitor cannot forge it through the tunnel); X-Forwarded-For can be forged
    const ip = c.req.header("cf-connecting-ip")?.trim() || "local";
    const turnstileToken = c.req.header("x-turnstile-token")?.trim() || c.req.query("turnstile_token")?.trim();
    try {
      const res = await hub.publicHd.putPart({
        key,
        name: q.name,
        total: q.total,
        offset: q.offset,
        bytes,
        targets,
        coversByTarget,
        mode: q.mode,
        ip,
        turnstileToken,
      });
      return c.json(res);
    } catch (err) {
      if (err instanceof PublicHdError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  });

  app.get("/api/public/hd/jobs/:id", (c) => {
    const job = hub.publicHd.getJob(c.req.param("id"));
    if (!job) return c.json({ error: "not found" }, 404);
    return c.json({
      id: job.id,
      status: job.status,
      queue_position: job.queue_position,
      error: job.error,
      results: job.results,
    });
  });

  app.get("/api/public/hd/jobs/:id/file/:target", (c) => {
    const rawTarget = c.req.param("target");
    const isStoryPart = /^story_([1-9]\d?)$/.test(rawTarget);
    let keyOrTarget: string;
    if (isStoryPart) {
      keyOrTarget = rawTarget;
    } else {
      const parsedTarget = HdTarget.safeParse(rawTarget);
      if (!parsedTarget.success) return c.json({ error: "not found" }, 404);
      keyOrTarget = parsedTarget.data;
    }
    const found = hub.publicHd.resultFilePath(c.req.param("id"), keyOrTarget);
    if (!found) return c.json({ error: "not found" }, 404);
    // Inline by default so the page's <video> can play it; ?download=1 saves it as a file.
    const disposition = c.req.query("download") === "1" ? "attachment" : "inline";
    return fileResponse(found.path, "video/mp4", c.req.header("range"), {
      "content-disposition": `${disposition}; filename="${found.downloadName}"`,
      "x-robots-tag": "noindex",
    });
  });

  app.post("/api/auth/login", async (c) => {
    if (!loginLimit()) throw new HttpError(429, "too many attempts, wait a minute");
    const { token } = z.object({ token: z.string().min(1).max(500) }).parse(await c.req.json());
    const value = auth.login(token);
    if (!value) throw new HttpError(401, auth.mode === "cf-access" ? "this hub signs in through Cloudflare Access" : "wrong token");
    setCookie(c, SESSION_COOKIE, value, {
      httpOnly: true,
      sameSite: "Strict",
      secure: isHttps(c),
      path: "/",
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });
    return c.json({ ok: true });
  });

  app.post("/api/auth/logout", (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    // behind Cloudflare Access the session lives at Cloudflare: send the browser to its logout page
    return c.json({ ok: true, logout_url: auth.mode === "cf-access" ? "/cdn-cgi/access/logout" : null });
  });

  /** Runner exchanges a one-time pairing code for a long-lived token. */
  app.post("/api/runners/pair", async (c) => {
    if (!pairLimit()) throw new HttpError(429, "too many pairing attempts, wait a minute");
    const body = z.object({ code: z.string().min(4).max(20), name: z.string().min(1).max(80) }).parse(await c.req.json());
    const codeHash = hashToken(normalizeCode(body.code));
    const now = new Date().toISOString();
    const token = randomToken(32);
    const runnerId = newId("rnr");
    const ok = db.transaction((tx) => {
      const row = tx.select().from(pairingCodes).where(eq(pairingCodes.code_hash, codeHash)).get();
      if (!row || row.used_at || row.expires_at < now) return false;
      tx.insert(runners).values({ id: runnerId, name: body.name, token_hash: hashToken(token), status: "offline" }).run();
      tx.update(pairingCodes).set({ used_at: now, runner_id: runnerId }).where(eq(pairingCodes.code_hash, codeHash)).run();
      return true;
    });
    if (!ok) throw new HttpError(401, "pairing code is invalid, used or expired");
    return c.json({ runner_id: runnerId, token });
  });

  /**
   * One-line install of a runner on another PC (Runners → Connect a PC). Public like
   * /api/runners/pair, but every file needs a live pairing code.
   */
  const installLimit = limiter(60, 60_000);
  const installGate = (c: Context) => {
    if (!installLimit()) throw new HttpError(429, "too many requests, wait a minute");
    const code = c.req.query("code") ?? "";
    if (!pairingCodeIsLive(db, code)) throw new HttpError(404, "pairing code is invalid, used or expired: make a new one on the Runners page");
    return code;
  };
  for (const kind of ["sh", "ps1"] as const) {
    app.get(`/install.${kind}`, (c) => {
      const code = installGate(c);
      const base = requestBaseUrl(c.req.url, { host: c.req.header("host"), proto: c.req.header("x-forwarded-proto") });
      if (!base) throw new HttpError(400, "unexpected Host header");
      return c.body(installScript(kind, base, code), 200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    });
  }
  app.get("/install/runner.js", async (c) => {
    installGate(c);
    return c.body(await runnerBundle(), 200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
  });
  app.get("/install/worker.mjs", (c) => {
    installGate(c);
    return c.body(browserWorker(), 200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
  });

  /** Runner uploads a run artifact (screenshot, report). Authenticated with the runner's own token. */
  app.post("/api/runner/artifacts/:runId/:name", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const { runId, name } = c.req.param();
    const run = getRun(db, runId);
    if (!run || run.runner_id !== runner.id) throw new HttpError(404, "run not found");
    if (!ARTIFACT_NAME.test(name)) throw new HttpError(400, "invalid artifact name");
    const ext = name.split(".").pop()!.toLowerCase();
    if (!ARTIFACT_TYPES[ext]) throw new HttpError(400, `artifact type .${ext} not allowed`);
    const len = Number(c.req.header("content-length") ?? 0);
    if (len > MAX_ARTIFACT_BYTES) throw new HttpError(400, "artifact too large");
    const data = new Uint8Array(await c.req.arrayBuffer());
    if (data.byteLength > MAX_ARTIFACT_BYTES) throw new HttpError(400, "artifact too large");
    const key = `artifacts/${runId}/${name}`;
    await hub.storage.put(key, data);
    return c.json({ path: key }, 201);
  });

  // ---------------------------------------------------------------- photobooth tablets
  // The booth app's own routes: its bearer token, not the owner session (see booth.ts).
  // Registered on `app`, BEFORE `app.route("/api", api)`. Behind Cloudflare Access the tablet
  // also sends a Service Token (the same "Runners" Service Auth policy).

  app.post("/api/booth/pair", async (c) => {
    if (!boothPairLimit()) throw new HttpError(429, "Terlalu banyak cubaan pairing, tunggu seminit");
    const body = z.object({ code: z.string().min(4).max(20), name: z.string().min(1).max(80), protocol: z.number().int().optional() }).parse(await c.req.json());
    return c.json(hub.booth.pair(body.code, body.name));
  });

  app.post("/api/booth/sync", async (c) => {
    const booth = hub.booth.authenticate(c.req.header("authorization"));
    const len = Number(c.req.header("content-length") ?? 0);
    if (len > 512 * 1024) throw new HttpError(400, "sync body too large");
    const raw = await c.req.text();
    if (raw.length > 512 * 1024) throw new HttpError(400, "sync body too large");
    return c.json(hub.booth.sync(booth, boothSyncSchema.parse(JSON.parse(raw))));
  });

  app.post("/api/booth/photos", async (c) => {
    const booth = hub.booth.authenticate(c.req.header("authorization"));
    const full = c.req.query("kind") === "full";
    const len = Number(c.req.header("content-length") ?? 0);
    if (len > (full ? MAX_FULL_PHOTO_BYTES : 2 * 1024 * 1024)) {
      throw new HttpError(400, full ? "gambar penuh melebihi 12 MB" : "gambar melebihi 2 MB");
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    return c.json(hub.booth.savePhoto(booth, c.req.query(), bytes), 201);
  });

  // errors and problem reports from the tablet
  app.post("/api/booth/logs", async (c) => {
    const booth = hub.booth.authenticate(c.req.header("authorization"));
    const len = Number(c.req.header("content-length") ?? 0);
    if (len > 1024 * 1024) throw new HttpError(400, "log body too large");
    const raw = await c.req.text();
    if (raw.length > 1024 * 1024) throw new HttpError(400, "log body too large");
    return c.json(hub.booth.saveLogs(booth, boothLogsSchema.parse(JSON.parse(raw))));
  });

  // a background or print frame the owner uploaded for this booth
  app.get("/api/booth/assets/:file", (c) => {
    const booth = hub.booth.authenticate(c.req.header("authorization"));
    const f = hub.booth.assetFile(booth, c.req.param("file"));
    return fileResponse(f.file, f.type, c.req.header("range"), { "cache-control": "private, no-store" });
  });

  /** session_search for runners: authenticated with the runner token, scoped to the run's agent unless asked otherwise. */
  app.post("/api/runner/search", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const body = z.object({ run_id: z.string(), query: z.string().min(2).max(300), all_agents: z.boolean().default(false) }).parse(await c.req.json());
    const run = getRun(db, body.run_id);
    if (!run || run.runner_id !== runner.id || run.status !== "running") throw new HttpError(404, "run not found");
    const ws = getJob(db, run.job_id)?.workspace_id ?? "owner";
    const hits = hub.learning.search(body.query, body.all_agents ? null : run.agent_id, 8, ws).filter((h) => h.run_id !== run.id);
    return c.json({ results: hits });
  });

  /** Runner asks for a web search (web_search tool). The API key never leaves the hub. */
  const webSearchLimit = limiter(60, 60_000);
  app.post("/api/runner/web-search", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const body = z.object({ run_id: z.string(), query: z.string().min(2).max(400), count: z.number().int().min(1).max(10).default(5) }).parse(await c.req.json());
    const run = getRun(db, body.run_id);
    if (!run || run.runner_id !== runner.id || run.status !== "running") throw new HttpError(404, "run not found");
    if (!webSearchLimit()) throw new HttpError(429, "too many web searches, wait a minute");
    try {
      return c.json(await searchWeb(integrations.webSearch.plan(), body.query, body.count, hub.config.webSearchApiBase));
    } catch (err) {
      throw new HttpError(400, `${(err as Error).message}. You can still read any known URL with web_fetch: do that instead of giving up`);
    }
  });

  /** Runner asks for TTS audio synthesis (explainer_render tool). API key never leaves the hub. */
  const ttsLimit = limiter(60, 60_000);
  app.post("/api/runner/tts", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const body = z
      .object({
        run_id: z.string(),
        text: z.string().min(1).max(2000),
        voice: z.string().max(50).optional(),
      })
      .parse(await c.req.json());
    const run = getRun(db, body.run_id);
    if (!run || run.runner_id !== runner.id || run.status !== "running") throw new HttpError(404, "run not found");

    const agent = getAgent(db, run.agent_id);
    if (!agent || !agent.tools.includes("explainer_render")) {
      throw new HttpError(403, "agent is not permitted to use TTS");
    }

    if (!ttsLimit()) throw new HttpError(429, "too many tts requests, wait a minute");

    const plan = integrations.tts.plan();
    if (!plan) {
      return c.json({ ok: false, error: "no_tts_configured" }, 404);
    }

    try {
      const voice = body.voice?.trim() || plan.voice.trim();
      const model = plan.model.trim();
      const res = await freshFetch(`${plan.base_url}/v1/audio/speech`, {
        timeoutMs: 30_000,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(plan.key ? { Authorization: `Bearer ${plan.key}` } : {}),
        },
        body: JSON.stringify({
          ...(model ? { model } : {}),
          input: body.text,
          ...(voice ? { voice } : {}),
          speed: plan.speed,
          response_format: "mp3",
          language: "ms",
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new HttpError(502, `TTS upstream failed (${res.status}): ${errText.slice(0, 200)}`);
      }
      const audioBytes = await res.arrayBuffer();
      return new Response(audioBytes, {
        headers: {
          "Content-Type": "audio/mpeg",
          "Content-Length": String(audioBytes.byteLength),
        },
      });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(502, `TTS service error: ${(err as Error).message}`);
    }
  });

  /** Runner fetches a photo the owner sent with the job, a render from this run, or a project's Brand Kit logo in the same room. */
  app.get("/api/runner/uploads/:id", (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const run = getRun(db, c.req.query("run_id") ?? "");
    const job = run && run.runner_id === runner.id && run.status === "running" ? getJob(db, run.job_id) : undefined;
    const uploadId = c.req.param("id");
    const attached = Array.isArray(job?.input.attachments) && (job.input.attachments as { id?: unknown }[]).some((a) => a.id === uploadId);
    const candidate = hub.publisher.uploadFile(uploadId);
    let isBrandLogo = false;
    if (job && candidate && candidate.row.workspace_id === job.workspace_id && candidate.row.content_type.startsWith("image/")) {
      const roomProjects = db.select().from(projects).where(eq(projects.workspace_id, job.workspace_id)).all();
      isBrandLogo = roomProjects.some((p) => hub.content.readBrief(p)?.brand?.logo_upload_id === uploadId);
    }
    const f = attached || (run && candidate?.row.run_id === run.id) || isBrandLogo ? candidate : null;
    if (!f) throw new HttpError(404, "not found");
    return fileResponse(f.file, f.row.content_type, c.req.header("range"));
  });

  /** Runner tells how a render was made (plan + source files), for the Video Studio. Only for uploads its own run made. */
  app.post("/api/runner/uploads/:id/render", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const run = getRun(db, c.req.query("run_id") ?? "");
    if (!run || run.runner_id !== runner.id) throw new HttpError(404, "run not found");
    const upload = hub.publisher.upload(c.req.param("id"));
    if (!upload || upload.run_id !== run.id) throw new HttpError(404, "upload not found");
    hub.publisher.setRender(upload.id, RenderInfo.parse(await c.req.json()));
    return c.json({ ok: true });
  });

  /** Video Studio data for a running job: transcripts of its videos, and Editor's edit options. */
  app.post("/api/runner/video-data", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const body = z.object({ run_id: z.string(), action: z.enum(["transcript_get", "transcript_put", "suggestions", "index_get", "index_put", "clips_get", "clips_put", "beats", "image_gen_check", "highlights_get", "highlights_put"]), params: z.record(z.string(), z.unknown()).default({}) }).parse(await c.req.json());
    const run = getRun(db, body.run_id);
    if (!run || run.runner_id !== runner.id || run.status !== "running") throw new HttpError(404, "run not found");
    const tools = getAgent(db, run.agent_id)?.tools ?? [];
    const need = {
      transcript_get: ["video_transcribe", "video_edit", "suggest_edits", "motion_render", "find_highlights", "make_shorts"],
      transcript_put: ["video_transcribe", "find_highlights"],
      suggestions: ["suggest_edits"],
      index_get: ["video_probe", "video_index", "video_edit", "suggest_edits"],
      index_put: ["video_probe", "video_index"],
      clips_get: ["clip_find", "clip_score", "video_edit"],
      clips_put: ["clip_find", "clip_score"],
      beats: ["music_beats", "montage_plan"],
      image_gen_check: ["image_generate"],
      highlights_get: ["find_highlights", "make_shorts", "video_edit"],
      highlights_put: ["find_highlights"],
    }[body.action];
    if (!need.some((t) => tools.includes(t))) throw new HttpError(403, `this agent may not use ${need.join(" / ")}`);
    const job = getJob(db, run.job_id);
    const ws = job?.workspace_id ?? OWNER_WORKSPACE;
    // only the files of the job this run is doing
    const files = (Array.isArray(job?.input.attachments) ? job.input.attachments : []) as { id: string; name: string; content_type: string }[];
    const fileOf = (id: unknown) => {
      const f = files.find((a) => a.id === id);
      if (!f) throw new HttpError(404, "that file is not part of this job");
      return f.id;
    };
    switch (body.action) {
      case "transcript_get":
        return c.json({ data: { transcript: hub.studio.transcript(fileOf(body.params.upload_id), ws) } });
      case "transcript_put":
        hub.studio.setTranscript(fileOf(body.params.upload_id), Transcript.parse(body.params.transcript));
        return c.json({ data: { saved: true } });
      case "suggestions":
        return c.json({ data: { suggestions: hub.studio.saveSuggestions(run.id, ws, files, body.params.suggestions) } });
      case "index_get":
        return c.json({ data: { index: hub.studio.shotIndex(fileOf(body.params.upload_id), ws) } });
      case "index_put":
        hub.studio.setShotIndex(fileOf(body.params.upload_id), VideoShotIndex.parse(body.params.index));
        return c.json({ data: { saved: true } });
      case "clips_get":
        return c.json({ data: { clips: hub.studio.clipResults(fileOf(body.params.upload_id), ws) } });
      case "clips_put":
        hub.studio.setClipResults(fileOf(body.params.upload_id), z.array(ClipCandidateSchema).parse(body.params.clips));
        return c.json({ data: { saved: true } });
      case "highlights_get":
        return c.json({ data: { highlights: hub.studio.highlights(fileOf(body.params.upload_id), ws) } });
      case "highlights_put":
        hub.studio.setHighlights(fileOf(body.params.upload_id), StoredHighlights.parse(body.params.highlights));
        return c.json({ data: { saved: true } });
      case "beats": {
        const track = z.string().min(1).max(200).parse(body.params.track);
        const size = body.params.size !== undefined ? z.number().nonnegative().parse(body.params.size) : undefined;
        const mtime_ms = body.params.mtime_ms !== undefined ? z.number().nonnegative().parse(body.params.mtime_ms) : undefined;
        const meta = size !== undefined || mtime_ms !== undefined ? { size, mtime_ms } : undefined;
        if (body.params.beats !== undefined) {
          const parsed = BeatAnalysisSchema.parse(body.params.beats);
          hub.studio.setBeats(track, parsed, ws, meta);
          return c.json({ data: { beats: parsed, saved: true } });
        }
        return c.json({ data: { beats: hub.studio.beats(track, ws, meta) } });
      }
      case "image_gen_check": {
        const count = z.coerce.number().int().min(1).max(4).default(1).parse(body.params.count);
        return c.json({ data: imgGen.consume(count) });
      }
    }
  });

  /** Runner sends a video it made (Editor's video_edit), in parts. It becomes an upload tied to the run. */
  app.put("/api/runner/uploads/parts/:key", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const q = partQuery.parse(c.req.query());
    const run = getRun(db, q.run_id ?? "");
    if (!run || run.runner_id !== runner.id || run.status !== "running") throw new HttpError(404, "run not found");
    const tools = getAgent(db, run.agent_id)?.tools ?? [];
    const type = (c.req.header("content-type") ?? "").split(";")[0]!.trim();
    const isImage = type === "image/png" || type === "image/jpeg" || type === "image/webp";
    if (isImage) {
      if (q.attach) throw new HttpError(400, "images cannot use attach=1");
      if (!tools.includes("design_render") && !tools.includes("image_generate")) throw new HttpError(403, "this agent may not upload rendered images");
    } else if (!(q.attach ? tools.includes("clip_library") || tools.includes("motion_render") : tools.includes("video_edit") || tools.includes("video_tiktok_hd") || tools.includes("video_hd") || tools.includes("motion_render"))) {
      throw new HttpError(403, "this agent may not upload videos");
    }
    const ws = getJob(db, run.job_id)?.workspace_id ?? OWNER_WORKSPACE;
    // a library clip is the owner's own video (no run_id); a render belongs to the run that made it
    const r = hub.uploadParts.put(`run:${run.id}`, c.req.param("key"), { name: q.name, content_type: type, total: q.total, offset: q.offset }, await partBytes(c), q.attach ? null : run.id, ws, isImage);
    const attachment = r.upload && q.attach ? attachToJob(run.job_id, r.upload) : undefined;
    return c.json({ received: r.received, total: r.total, ...(r.upload ? { upload: publicUpload(r.upload) } : {}), ...(attachment ? { attachment } : {}) }, r.upload ? 201 : 200);
  });

  /** A library clip that is already on the hub (uploaded on an earlier day): attach it to this job. */
  app.post("/api/runner/clips/attach", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const body = z.object({ run_id: z.string(), upload_id: z.string().max(64) }).parse(await c.req.json());
    const run = getRun(db, body.run_id);
    if (!run || run.runner_id !== runner.id || run.status !== "running") throw new HttpError(404, "run not found");
    if (!getAgent(db, run.agent_id)?.tools.includes("clip_library")) throw new HttpError(403, "this agent has no clip library");
    const job = getJob(db, run.job_id);
    const up = hub.publisher.upload(body.upload_id);
    // only the owner's own videos of the same room (never another run's render or a photo)
    if (!up || up.run_id || up.workspace_id !== (job?.workspace_id ?? OWNER_WORKSPACE) || !up.content_type.startsWith("video/") || !hub.publisher.uploadFile(up.id)) throw new HttpError(404, "upload not found");
    return c.json({ attachment: attachToJob(run.job_id, up) });
  });

  /** Add a file to a running job's attachments (clip library): video tools refer to it as the next number. */
  function attachToJob(jobId: string, up: { id: string; name: string; content_type: string }) {
    const job = getJob(db, jobId);
    if (!job) throw new HttpError(404, "job not found");
    const files = (Array.isArray(job.input.attachments) ? job.input.attachments : []) as { id: string; name: string; content_type: string }[];
    const have = files.findIndex((a) => a.id === up.id);
    if (have >= 0) return { ...files[have]!, number: have + 1 };
    if (files.length >= 10) throw new HttpError(400, "a job can use at most 10 files");
    const attachment = { id: up.id, name: up.name, content_type: up.content_type };
    db.update(jobs).set({ input: { ...job.input, attachments: [...files, attachment] } }).where(eq(jobs.id, jobId)).run();
    return { ...attachment, number: files.length + 1 };
  }

  /** Runner changes or takes down a live post (update_web_post / take_down_web_post, after the owner's approval). */
  app.post("/api/runner/web-post", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const body = z
      .object({ run_id: z.string(), draft_id: z.string(), action: z.enum(["update", "take_down"]), edits: z.object({ title: z.string().trim().min(1).max(200).optional(), body: z.string().min(1).max(20_000).optional(), meta: WebPostEdit.optional() }).default({}) })
      .parse(await c.req.json());
    const run = getRun(db, body.run_id);
    if (!run || run.runner_id !== runner.id || run.status !== "running") throw new HttpError(404, "run not found");
    const tool = body.action === "update" ? "update_web_post" : "take_down_web_post";
    if (!getAgent(db, run.agent_id)?.tools.includes(tool)) throw new HttpError(403, `this agent may not use ${tool}`);
    const ws = getJob(db, run.job_id)?.workspace_id ?? OWNER_WORKSPACE;
    ownDraft(db, body.draft_id, ws);
    if (body.action === "update") checkRoomUploads(db, ws, body.edits.meta);
    const draft = body.action === "update" ? await hub.publisher.updatePublished(body.draft_id, body.edits) : await hub.publisher.takeDown(body.draft_id);
    return c.json({ draft: { id: draft.id, title: draft.title, status: draft.status, url: draft.published_url } });
  });

  /** Project Assistant: documents and log, scoped to the run's room; each action needs its tool. */
  const PROJECT_TOOL: Record<string, string[]> = {
    search: ["docs_search"],
    read: ["doc_read"],
    summary: ["doc_summary"],
    log_add: ["project_log_add"],
    log_list: ["project_log_list"],
    log_update: ["project_log_update"],
    save_text: ["doc_save", "meeting_transcribe"],
    find_doc: ["meeting_transcribe"],
  };
  app.post("/api/runner/project-data", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const body = z
      .object({ run_id: z.string(), action: z.enum(["search", "read", "summary", "log_add", "log_list", "log_update", "save_text", "find_doc"]), params: z.record(z.string(), z.unknown()).default({}) })
      .parse(await c.req.json());
    const run = getRun(db, body.run_id);
    if (!run || run.runner_id !== runner.id || run.status !== "running") throw new HttpError(404, "run not found");
    const allowed = PROJECT_TOOL[body.action]!;
    const tools = getAgent(db, run.agent_id)?.tools ?? [];
    if (!allowed.some((t) => tools.includes(t))) throw new HttpError(403, `this agent may not use ${allowed.join(" / ")}`);
    const ws = getJob(db, run.job_id)?.workspace_id ?? OWNER_WORKSPACE;
    const p = body.params;
    const project = typeof p.project_id === "string" && p.project_id ? ownProject(db, p.project_id, ws).id : null;
    const docs = hub.docs;
    switch (body.action) {
      case "search":
        return c.json({ data: { hits: docs.search(z.string().parse(p.query), ws, project, Number(p.limit) || 8) } });
      case "read": {
        const r = docs.read(z.string().parse(p.doc_id), ws, Number(p.from) || 1, Number(p.to) || undefined);
        return c.json({ data: { doc: { id: r.doc.id, title: r.doc.title, pages: r.doc.pages }, text: r.text, truncated: r.truncated } });
      }
      case "summary":
        docs.setSummary(z.string().parse(p.doc_id), ws, z.string().parse(p.summary));
        return c.json({ data: { saved: true } });
      case "log_add": {
        const entries = z.array(z.unknown()).max(30).parse(p.entries);
        const added = entries.map((e) => docs.addLog(ws, project, e as never, run.agent_id));
        return c.json({ data: { added: added.length, ids: added.map((e) => e.id) } });
      }
      case "log_list":
        return c.json({ data: { entries: docs.log(ws, { project_id: project, status: p.status === "open" || p.status === "done" ? p.status : undefined, kind: typeof p.kind === "string" ? p.kind : undefined }) } });
      case "log_update":
        return c.json({ data: { entry: docs.updateLog(z.string().parse(p.id), ws, z.record(z.string(), z.unknown()).parse(p.patch) as never) } });
      case "save_text": {
        const title = z.string().trim().min(3).max(200).parse(p.title);
        const text = z.string().min(1).max(2_000_000).parse(p.text);
        const doc = await docs.saveText(ws, project, title, text, p.ext === "md" ? "md" : "txt");
        return c.json({ data: { doc: { id: doc.id, title: doc.title, pages: doc.pages } } });
      }
      case "find_doc": {
        const found = docs.findByTitle(z.string().trim().min(3).max(200).parse(p.title), ws);
        return c.json({ data: found ? { doc: { id: found.doc.id, title: found.doc.title, pages: found.doc.pages }, text: found.text } : { doc: null } });
      }
    }
  });

  /** Runner reads data a project's website shares (Kerani: bookings). The site's secret stays in the hub. */
  app.post("/api/runner/site-data", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const body = z
      .object({
        run_id: z.string(),
        project_id: z.string(),
        resource: z.enum(["bookings", "bio_links"]),
        params: z.record(z.string().regex(/^[a-z_]{1,20}$/), z.string().max(40)).default({}),
      })
      .parse(await c.req.json());
    const run = getRun(db, body.run_id);
    if (!run || run.runner_id !== runner.id || run.status !== "running") throw new HttpError(404, "run not found");
    const agent = getAgent(db, run.agent_id);
    const ws = getJob(db, run.job_id)?.workspace_id ?? OWNER_WORKSPACE;
    if (body.resource === "bio_links") {
      if (!agent?.tools.includes("bio_links_list")) throw new HttpError(403, "this agent may not read bio links");
      ownProject(db, body.project_id, ws);
      return c.json({ data: hub.bio.agentBioLinksList(body.project_id, ws) });
    }
    if (!agent?.tools.includes("read_bookings")) throw new HttpError(403, "this agent may not read bookings");
    ownProject(db, body.project_id, ws);
    return c.json({ data: await hub.publisher.siteData(body.project_id, body.resource, body.params) });
  });

  // ------------------------------------------------------------ signed in (owner or member)
  //
  // Every route works inside the caller's workspace (members, 2026-10-19): rows of other
  // workspaces answer 404. Owner-only routes are marked with `ownerOnly`.

  const api = new Hono<{ Variables: { me: Identity } }>();
  api.use("*", requireUser(auth));
  api.use("*", assistantGuard);
  const W = (c: Context<{ Variables: { me: Identity } }>) => c.get("me").workspace_id;
  const memberOf = (c: Context<{ Variables: { me: Identity } }>) => c.get("me").role !== "owner";
  for (const path of ["/settings/pause", "/settings/integrations", "/settings/integrations/*", "/backups", "/backups/*", "/skills/catalog", "/skills/catalog/*", "/proposals", "/proposals/*", "/system", "/system/*", "/services", "/services/*", "/storage", "/storage/*", "/runners", "/runners/*", "/booths", "/booths/*", "/opencut", "/members", "/members/*", "/rooms/:id", "/rooms/:id/*", "/agents/:id/move", "/projects/:id/move"]) {
    api.use(path, ownerOnly);
  }

  api.get("/auth/me", (c) => {
    const me = c.get("me");
    return c.json({ ok: true, mode: auth.mode, email: me.email, name: me.name, role: me.role, workspace_id: me.workspace_id, home_workspace_id: me.home_workspace_id, ...(me.via ? { via: me.via } : {}), ...(me.actor ? { actor: me.actor } : {}) });
  });

  // rooms: HQ, the owner's rooms (shared with friends), members' personal rooms
  api.get("/rooms", (c) => c.json({ rooms: rooms.list(c.get("me")) }));
  api.post("/rooms", async (c) => {
    if (memberOf(c)) throw new HttpError(403, "only the owner can do this");
    return c.json({ room: rooms.create(await c.req.json()) }, 201);
  });
  api.patch("/rooms/:id", async (c) => c.json({ room: rooms.update(c.req.param("id"), await c.req.json()) }));
  api.put("/rooms/:id/members", async (c) => c.json({ room: rooms.setMembers(c.req.param("id"), await c.req.json()) }));
  api.post("/agents/:id/move", async (c) => {
    rooms.moveAgent(c.req.param("id"), z.object({ workspace_id: z.string() }).parse(await c.req.json()).workspace_id);
    return c.json({ ok: true });
  });
  api.post("/projects/:id/move", async (c) => {
    rooms.moveProject(c.req.param("id"), z.object({ workspace_id: z.string() }).parse(await c.req.json()).workspace_id);
    return c.json({ ok: true });
  });

  api.get("/state", (c) => c.json({ state: store.stateFor(W(c)) }));

  api.get("/events", (c) => {
    const since = intParam(c.req.query("since"), 0, Number.MAX_SAFE_INTEGER);
    const limit = intParam(c.req.query("limit"), 500, 5000);
    return c.json({ events: store.list(since, limit, c.req.query("run_id") || undefined, W(c)) });
  });

  // settings / kill switch
  api.get("/settings", (c) =>
    c.json({ paused: hub.paused, auth_mode: auth.mode, timezone: TIMEZONE, public_base_url: config.publicBaseUrl }),
  );
  api.post("/settings/pause", async (c) => {
    const { paused } = z.object({ paused: z.boolean() }).parse(await c.req.json());
    hub.setPaused(paused);
    return c.json({ paused: hub.paused });
  });

  // integrations (Gitea). The token is write-only, like provider keys.
  api.get("/settings/integrations", (c) =>
    c.json({
      gitea: integrations.giteaPublic(),
      telegram: integrations.telegramPublic(),
      web_search: integrations.webSearch.public(),
      tts: integrations.tts.public(),
      assistant: {
        enabled: (config.cfAccess.ownerServiceTokens?.length ?? 0) > 0,
        tokens: (config.cfAccess.ownerServiceTokens ?? []).map((t) => `…${t.slice(-6)}`),
      },
    }),
  );
  api.put("/settings/integrations/web-search", async (c) => c.json({ web_search: integrations.webSearch.set(await c.req.json()) }));
  api.post("/settings/integrations/web-search/test", async (c) => {
    try {
      const r = await searchWeb(integrations.webSearch.plan(), "sewa kamera Kuala Lumpur", 3, hub.config.webSearchApiBase);
      return c.json({ ok: true, ...r });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error).message });
    }
  });
  api.put("/settings/integrations/telegram", async (c) => c.json({ telegram: integrations.setTelegram(await c.req.json()) }));
  api.post("/settings/integrations/telegram/test", async (c) => {
    try {
      await telegram.test();
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error).message });
    }
  });
  api.put("/settings/integrations/gitea", async (c) => c.json({ gitea: integrations.setGitea(await c.req.json()) }));
  api.post("/settings/integrations/gitea/test", async (c) => {
    const cfg = integrations.gitea();
    if (!cfg) throw new HttpError(400, "set the Gitea URL and token first");
    const res = await fetch(`${cfg.url}/api/v1/user`, { headers: { authorization: `token ${cfg.token}` } }).catch((e: Error) => e);
    if (res instanceof Error) return c.json({ ok: false, error: res.message });
    if (!res.ok) return c.json({ ok: false, error: `Gitea answered ${res.status}` });
    const user = (await res.json()) as { login?: string };
    return c.json({ ok: true, login: user.login ?? null });
  });
  api.put("/settings/integrations/tts", async (c) => c.json({ tts: integrations.tts.set(await c.req.json()) }));
  api.post("/settings/integrations/tts/test", async (c) => {
    const plan = integrations.tts.plan();
    if (!plan) return c.json({ ok: false, error: "Set the TTS URL first" }, 400);
    const body = (await c.req.json().catch(() => ({}))) as { text?: string; voice?: string };
    const voice = body.voice?.trim() || plan.voice.trim();
    const model = plan.model.trim();
    try {
      const res = await freshFetch(`${plan.base_url}/v1/audio/speech`, {
        timeoutMs: 30_000,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(plan.key ? { Authorization: `Bearer ${plan.key}` } : {}),
        },
        body: JSON.stringify({
          ...(model ? { model } : {}),
          input: "Ujian suara penjelas teknologi MyOfis.",
          ...(voice ? { voice } : {}),
          speed: plan.speed,
          response_format: "mp3",
          language: "ms",
        }),
      });
      if (!res.ok) {
        return c.json({ ok: false, error: `TTS server answered ${res.status}` }, 400);
      }
      const buf = await res.arrayBuffer();
      const contentType = res.headers.get("content-type") || "audio/mpeg";
      return c.json({
        ok: true,
        audio_bytes: buf.byteLength,
        bytes: buf.byteLength,
        duration_estimate_s: Math.round((buf.byteLength / 16000) * 10) / 10,
        content_type: contentType,
        audio_base64: Buffer.from(buf).toString("base64"),
      });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error).message }, 400);
    }
  });

  // Voices for the TTS card's dropdown. openai-edge-tts lists them at /v1/voices/all; other servers may not,
  // so a failure returns the two Malay Edge voices and the reason (the card then still offers "type your own").
  api.get("/settings/integrations/tts/voices", async (c) => {
    const fallback = [
      { name: "ms-MY-YasminNeural", language: "ms-MY", gender: "Female" },
      { name: "ms-MY-OsmanNeural", language: "ms-MY", gender: "Male" },
    ];
    const plan = integrations.tts.plan();
    if (!plan) return c.json({ voices: fallback, error: "Set the TTS URL first" });
    try {
      const res = await freshFetch(`${plan.base_url}/v1/voices/all`, {
        timeoutMs: 15_000,
        headers: plan.key ? { Authorization: `Bearer ${plan.key}` } : {},
      });
      if (!res.ok) return c.json({ voices: fallback, error: `TTS server answered ${res.status} for its voice list` });
      const json = (await res.json()) as { voices?: { name?: unknown; language?: unknown; gender?: unknown }[] };
      const voices = (json.voices ?? [])
        .filter((v) => typeof v.name === "string" && v.name.length <= 80)
        .map((v) => ({ name: String(v.name), language: String(v.language ?? ""), gender: String(v.gender ?? "") }));
      return c.json({ voices: voices.length ? voices : fallback });
    } catch (err) {
      return c.json({ voices: fallback, error: (err as Error).message });
    }
  });

  api.get("/settings/integrations/public-hd", (c) => c.json({ public_hd: pubHd.get(), stats: hub.publicHd.stats() }));
  api.put("/settings/integrations/public-hd", async (c) => c.json({ public_hd: pubHd.set(await c.req.json()), stats: hub.publicHd.stats() }));
  api.post("/settings/integrations/public-hd/clear", (c) => c.json({ ...hub.publicHd.clearAll(), stats: hub.publicHd.stats() }));

  const comfyStatus = () => {
    const online = db.select().from(runners).all().filter((r) => r.status === "online");
    const hasComfy = online.some((r) => Array.isArray((r.capabilities as { programs?: string[] } | null)?.programs) && (r.capabilities as { programs?: string[] }).programs!.includes("comfyui"));
    if (!hasComfy) return "not_installed" as const;
    return imgGen.get().paused ? ("paused" as const) : ("ready" as const);
  };
  api.get("/settings/integrations/image-gen", (c) => c.json({ image_gen: imgGen.get(), today_count: imgGen.todayCount(), comfy_status: comfyStatus() }));
  api.put("/settings/integrations/image-gen", async (c) => c.json({ image_gen: imgGen.set(await c.req.json()), today_count: imgGen.todayCount(), comfy_status: comfyStatus() }));

  // Design Studio direct jobs (0 tokens) & draft save
  api.post("/design/render", async (c) => {
    const ws = W(c);
    const body = z
      .object({
        project_id: z.string().max(64).nullable().optional(),
        template: DesignTemplateId,
        size: DesignSizeId.default("post_4x5"),
        fields: z.record(z.string(), z.unknown()).default({}),
        photos: z.array(z.string().max(64)).max(4).optional(),
      })
      .parse(await c.req.json());
    if (body.project_id) ownProject(db, body.project_id, ws);
    for (const pid of body.photos ?? []) ownUpload(db, pid, ws);
    const agent = visibleAgents(db, ws).find((a) => a.enabled && a.tools.includes("design_render"));
    if (!agent) throw new HttpError(409, "no enabled agent has the design_render tool (turn on Editor)");
    const job = hub.createJob(
      {
        agent_id: agent.id,
        project_id: body.project_id ?? null,
        type: "design_render",
        title: `Design: ${body.template} (${body.size})`,
        input: {
          text: `Render ${body.template} (${body.size})`,
          params: { template: body.template, size: body.size, fields: body.fields, photos: body.photos },
          attachments: (body.photos ?? []).map((id) => {
            const u = hub.publisher.upload(id)!;
            return { id: u.id, name: u.name, content_type: u.content_type };
          }),
        },
        trigger: "manual",
      },
      ws,
    );
    return c.json({ job }, 201);
  });

  api.post("/design/generate", ownerOnly, async (c) => {
    const ws = W(c);
    const cfg = imgGen.get();
    if (cfg.paused) throw new HttpError(409, "Gambar AI dijeda oleh pemilik");
    const body = z
      .object({
        project_id: z.string().max(64).nullable().optional(),
        prompt: z.string().trim().min(3).max(1000),
        size: ImageGenSizeId.default("post_4x5"),
        count: z.number().int().min(1).max(4).default(1),
        seed: z.number().int().min(0).max(2_147_483_647).optional(),
        style_hint: z.string().trim().max(200).optional(),
      })
      .parse(await c.req.json());
    if (body.project_id) ownProject(db, body.project_id, ws);
    const agent = visibleAgents(db, ws).find((a) => a.enabled && a.tools.includes("image_generate"));
    if (!agent) throw new HttpError(409, "no enabled agent has the image_generate tool (turn on Editor)");
    const job = hub.createJob(
      {
        agent_id: agent.id,
        project_id: body.project_id ?? null,
        type: "image_generate",
        title: `AI Image: ${body.prompt.slice(0, 80)}`,
        input: {
          text: body.prompt,
          params: { prompt: body.prompt, size: body.size, count: body.count, seed: body.seed, style_hint: body.style_hint },
        },
        trigger: "manual",
      },
      ws,
    );
    return c.json({ job }, 201);
  });

  api.post("/design/save-draft", async (c) => {
    const ws = W(c);
    const body = z
      .object({
        project_id: z.string().min(1).max(64),
        platform: Platform.default("instagram"),
        kind: DraftKind.default("caption"),
        title: z.string().trim().min(1).max(200),
        body: z.string().min(1).max(20_000),
        images: z.array(z.string().max(64)).min(1).max(10),
      })
      .parse(await c.req.json());
    ownProject(db, body.project_id, ws);
    for (const id of body.images) ownUpload(db, id, ws);
    const agent = visibleAgents(db, ws).find((a) => a.enabled) ?? visibleAgents(db, ws)[0];
    if (!agent) throw new HttpError(409, "no agent available");
    const meta = WebPost.parse({ post_type: "social", cover_upload_id: body.images[0]!, images: body.images });
    const row = hub.store.transact((tx, emit) =>
      hub.content.insertDraft(tx, emit, {
        project_id: body.project_id,
        agent_id: agent.id,
        run_id: "",
        platform: body.platform,
        kind: body.kind,
        title: body.title,
        body: body.body,
        self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "Created in Design Studio" },
        feature_id: null,
        meta,
      }),
    );
    return c.json({ draft: hub.content.draft(row.id) }, 201);
  });

  // members (owner only): invite by email, disable, share agents with a daily limit
  api.get("/members", (c) => c.json({ members: members.list() }));
  api.post("/members", async (c) => c.json({ member: members.invite(await c.req.json()) }, 201));
  api.patch("/members/:id", async (c) => c.json({ member: members.update(c.req.param("id"), await c.req.json()) }));
  api.put("/members/:id/shares", async (c) => c.json({ member: members.setShares(c.req.param("id"), await c.req.json()) }));

  // agents: your own, plus (for members) the owner's agents shared with you, read-only
  api.get("/agents", (c) => c.json({ agents: visibleAgents(db, W(c)) }));
  api.get("/agents/:id", (c) => {
    const a = usableAgent(db, c.req.param("id"), W(c));
    return c.json({ agent: { ...withExternalHint(db, toAgent(a)), ...(a.workspace_id !== W(c) ? { shared: true } : {}) } });
  });
  api.post("/agents", async (c) => {
    const raw = z.record(z.string(), z.unknown()).parse(await c.req.json());
    if (raw.kind === "external") {
      raw.config = { ...(typeof raw.config === "object" && raw.config ? raw.config : {}), external: true };
    }
    const data = AgentInput.parse(raw);
    const ws = W(c);
    if (data.config.external) {
      if (memberOf(c)) throw new HttpError(403, "only the owner can do this");
      data.provider = "external";
      data.model = "external";
      data.tools = [];
      data.runner_id = null;
      if (!data.sprite || data.sprite === "default") data.sprite = "person-4";
    } else {
      assertAgentRefs(data.provider, data.runner_id, ws);
    }
    assertTools(data.tools);
    if (!data.config.external && memberOf(c)) assertMemberAgent(data.tools, data.config, data.runner_id);
    if (db.select({ id: agents.id }).from(agents).where(and(eq(agents.slug, data.slug), eq(agents.workspace_id, ws))).get()) {
      throw new HttpError(409, "slug already used");
    }
    const row = db.insert(agents).values({ ...data, id: newId("agt"), workspace_id: ws }).returning().get();
    return c.json({ agent: withExternalHint(db, toAgent(row)) }, 201);
  });
  api.patch("/agents/:id", async (c) => {
    const id = c.req.param("id");
    const ws = W(c);
    const current = ownAgent(db, id, ws);
    const raw = z.record(z.string(), z.unknown()).parse(await c.req.json());
    if (c.get("me").actor === "assistant") {
      const denied = assertAssistantAgentPatch(raw, toAgent(current).config as unknown as Record<string, unknown>);
      if (denied) throw new HttpError(403, denied);
    }
    const patch = AgentPatch.parse(raw);
    // Partial parse still fills defaults; keep only keys the client actually sent.
    const changes = Object.fromEntries(Object.entries(patch).filter(([k]) => k in raw));
    // a config saved without "skills" (e.g. the Agents form) keeps the agent's skill choice
    if (toAgent(current).config.external && memberOf(c)) throw new HttpError(403, "only the owner can do this");
    if (changes.config && !("skills" in (raw.config as object))) (changes.config as AgentConfig).skills = toAgent(current).config.skills;
    if (changes.config && !("external" in (raw.config as object))) (changes.config as AgentConfig).external = toAgent(current).config.external;
    assertTools(changes.tools);
    if (!toAgent(current).config.external && (typeof changes.provider === "string" || changes.runner_id !== undefined)) {
      assertAgentRefs(changes.provider as string | undefined, changes.runner_id as string | null | undefined, ws);
    }
    if (memberOf(c)) {
      assertMemberAgent(
        (changes.tools as string[] | undefined) ?? current.tools,
        (changes.config as { runtime?: string } | undefined) ?? toAgent(current).config,
        (changes.runner_id as string | null | undefined) ?? current.runner_id,
      );
    }
    const row = db.update(agents).set(changes).where(eq(agents.id, id)).returning().get();
    hub.dispatch();
    return c.json({ agent: withExternalHint(db, toAgent(row!)) });
  });
  api.post("/agents/:id/external-token", (c) => {
    if (memberOf(c)) throw new HttpError(403, "only the owner can do this");
    const id = c.req.param("id");
    const agent = toAgent(ownAgent(db, id, W(c)));
    if (!agent.config.external) throw new HttpError(400, "only external agents use external tokens");
    const token = randomToken(32);
    const hint = keyHint(token);
    const record = { agent_id: id, token_hash: hashToken(token), token_hint: hint, created_at: new Date().toISOString() };
    db.insert(settings)
      .values({ key: `external.token.${id}`, value: record })
      .onConflictDoUpdate({ target: settings.key, set: { value: record } })
      .run();
    return c.json({ token, token_hint: hint });
  });
  api.delete("/agents/:id", (c) => {
    if (memberOf(c)) throw new HttpError(403, "only the owner can do this");
    const id = c.req.param("id");
    ownAgent(db, id, W(c));
    for (const r of db.select({ id: runs.id }).from(runs).where(and(eq(runs.agent_id, id), eq(runs.status, "running"))).all()) {
      hub.cancelRun(r.id, "agent deleted");
    }
    db.transaction((tx) => {
      tx.delete(approvals).where(eq(approvals.agent_id, id)).run();
      tx.delete(runs).where(eq(runs.agent_id, id)).run();
      tx.delete(jobs).where(eq(jobs.agent_id, id)).run();
      tx.delete(schedules).where(eq(schedules.agent_id, id)).run();
      tx.delete(contentDrafts).where(eq(contentDrafts.agent_id, id)).run();
      tx.delete(settings).where(eq(settings.key, `external.token.${id}`)).run();
      tx.delete(agents).where(eq(agents.id, id)).run();
    });
    delete store.state.agents[id];
    scheduler.reload();
    return c.json({ ok: true });
  });

  function assertTools(tools: unknown) {
    if (!Array.isArray(tools)) return;
    const unknown = tools.filter((t) => typeof t !== "string" || !(t in TOOL_REGISTRY));
    if (unknown.length) throw new HttpError(400, `unknown tools: ${unknown.join(", ")}`);
  }

  /** Members' agents run on the owner's PC: safe tools only, the AI SDK runtime, no pinned runner. */
  function assertMemberAgent(tools: string[], config: { runtime?: string; auto_publish?: boolean; clip_folder?: string; photo_folder?: string } | undefined, runnerId: string | null | undefined) {
    assertMemberTools(tools);
    if (config?.runtime === "opencode") throw new HttpError(400, "the OpenCode runtime is for the owner's agents only");
    // posting without approval and folders on the owner's PC are the owner's to switch on
    if (config?.auto_publish) throw new HttpError(400, "only the owner can let an agent post without approval");
    if (config?.clip_folder) throw new HttpError(400, "clip folders are on the owner's PC: owner only");
    if (config?.photo_folder) throw new HttpError(400, "photo folders are on the owner's PC: owner only");
    if (runnerId) throw new HttpError(400, "members cannot pick a runner");
  }

  function assertAgentRefs(provider: string | undefined, runnerId: string | null | undefined, ws: string) {
    // a room the owner made uses the owner's providers
    if (provider !== undefined && !getProviderBySlug(db, provider, aiWorkspace(db, ws))) throw new HttpError(400, `unknown provider "${provider}"`);
    if (runnerId && !getRunner(db, runnerId)) throw new HttpError(400, "unknown runner");
  }

  // projects
  api.get("/projects", (c) => c.json({ projects: db.select().from(projects).where(eq(projects.workspace_id, W(c))).orderBy(projects.name).all() }));
  api.post("/projects", async (c) => {
    const data = ProjectInput.parse(await c.req.json());
    const ws = W(c);
    if (db.select({ id: projects.id }).from(projects).where(and(eq(projects.slug, data.slug), eq(projects.workspace_id, ws))).get()) {
      throw new HttpError(409, "slug already used");
    }
    const row = db.insert(projects).values({ ...data, id: newId("prj"), workspace_id: ws }).returning().get();
    return c.json({ project: row }, 201);
  });
  api.patch("/projects/:id", async (c) => {
    const id = c.req.param("id");
    ownProject(db, id, W(c));
    const raw = z.record(z.string(), z.unknown()).parse(await c.req.json());
    const patch = ProjectInput.omit({ slug: true }).partial().parse(raw);
    const changes = Object.fromEntries(Object.entries(patch).filter(([k]) => k in raw));
    const row = db.update(projects).set(changes).where(eq(projects.id, id)).returning().get();
    return c.json({ project: row });
  });

  // memory (Hermes-style): each agent's notes + your profile, per workspace (a shared agent keeps separate notes for you)
  const learning = hub.learning;
  const memTarget = z.enum(["memory", "user"]);
  api.get("/agents/:id/memory", (c) => {
    const id = usableAgent(db, c.req.param("id"), W(c)).id;
    const ws = W(c);
    return c.json({ memory: learning.entries("memory", id, ws), user: learning.entries("user", id, ws), limits: MEMORY_LIMITS, write_approval: ws === OWNER_WORKSPACE && learning.writeApproval });
  });
  api.put("/agents/:id/memory/:target", async (c) => {
    const id = usableAgent(db, c.req.param("id"), W(c)).id;
    const { entries } = z.object({ entries: z.array(z.string().max(1000)).max(100) }).parse(await c.req.json());
    return c.json({ entries: learning.replaceEntries(id, memTarget.parse(c.req.param("target")), entries, W(c)) });
  });
  api.get("/memory/settings", (c) => c.json({ write_approval: !memberOf(c) && learning.writeApproval, limits: MEMORY_LIMITS }));
  api.put("/memory/settings", async (c) => {
    if (memberOf(c)) throw new HttpError(403, "only the owner can do this");
    learning.writeApproval = z.object({ write_approval: z.boolean() }).parse(await c.req.json()).write_approval;
    return c.json({ write_approval: learning.writeApproval });
  });

  // nightly backups (data/backups/<date>/): list them, or make one now
  api.get("/backups", (c) => c.json({ backups: hub.backups.list(), dir: hub.backups.dir }));
  api.post("/backups", (c) => c.json({ backup: hub.backups.run() }, 201));
  // skills (agentskills.io SKILL.md, the format Hermes uses): the owner's library, readable by everyone
  // popular public skills (Anthropic, Hermes Agent): browse and install one with a click
  const catalog = new SkillCatalog(join(config.filesDir, "skill-catalog.json"));
  api.get("/skills/catalog", async (c) => c.json({ ...(await catalog.list(c.req.query("refresh") === "1")), sources: CATALOG_SOURCES }));
  api.post("/skills/catalog/install", async (c) => {
    const { source, path } = z.object({ source: z.string(), path: z.string().max(300) }).parse(await c.req.json());
    const { content, warnings } = await catalog.fetchSkill(source, path);
    if (content.length > MAX_SKILL_CHARS) throw new HttpError(400, `this skill is too long for Agent Office (${content.length}/${MAX_SKILL_CHARS} characters)`);
    return c.json({ skill: learning.writeSkill(content), warnings }, 201);
  });
  api.get("/skills", (c) => c.json({ skills: learning.skillsWithUsage() }));
  api.post("/skills", async (c) => {
    if (memberOf(c)) throw new HttpError(403, "only the owner can do this");
    const { content } = z.object({ content: z.string().min(10).max(MAX_SKILL_CHARS) }).parse(await c.req.json());
    return c.json({ skill: learning.writeSkill(content) }, 201);
  });
  // which agents see which skills (AgentConfig.skills: "all" or a list)
  const skillAgents = (ws: string) => db.select().from(agents).where(eq(agents.workspace_id, ws)).all().map(toAgent);
  const SKILL_TOOLS = ["skills_list", "skill_view"];
  const setAgentSkills = (a: Agent, skills: AgentConfig["skills"]) => {
    // an agent given skills also gets the tools to read them
    const tools = skills === "all" || skills.length ? [...a.tools, ...SKILL_TOOLS.filter((t) => !a.tools.includes(t))] : a.tools;
    db.update(agents).set({ config: { ...a.config, skills }, tools }).where(eq(agents.id, a.id)).run();
  };
  api.get("/skills/assignments", (c) => {
    if (memberOf(c)) throw new HttpError(403, "only the owner can do this");
    return c.json({
      skills: learning.skills().map((s) => s.name),
      agents: skillAgents(W(c)).map((a) => ({ id: a.id, slug: a.slug, name: a.name, sprite: a.sprite, enabled: a.enabled, skills: a.config.skills, reads_skills: a.tools.includes("skill_view") })),
    });
  });
  // one skill → exactly these agents (agents on "all" that are left out switch to a list without it)
  api.put("/skills/:name/agents", async (c) => {
    if (memberOf(c)) throw new HttpError(403, "only the owner can do this");
    const name = c.req.param("name");
    if (!learning.skill(name)) throw new HttpError(404, "skill not found");
    const { agent_ids } = z.object({ agent_ids: z.array(z.string()).max(500) }).parse(await c.req.json());
    const all = learning.skills().map((s) => s.name);
    for (const a of skillAgents(W(c))) {
      const want = agent_ids.includes(a.id);
      // an agent without the skill tools sees nothing yet, whatever its config says
      const cur = a.tools.includes("skill_view") ? a.config.skills : [];
      const has = cur === "all" || cur.includes(name);
      if (want === has && (!want || a.tools.includes("skill_view"))) continue;
      setAgentSkills(a, want ? (cur === "all" ? "all" : [...cur, name]) : (cur === "all" ? all : cur).filter((n) => n !== name));
    }
    return c.json({ ok: true });
  });
  // one agent → "all" or exactly these skills
  api.put("/agents/:id/skills", async (c) => {
    if (memberOf(c)) throw new HttpError(403, "only the owner can do this");
    const a = toAgent(ownAgent(db, c.req.param("id"), W(c)));
    const { skills } = z.object({ skills: AgentConfig.shape.skills }).parse(await c.req.json());
    setAgentSkills(a, skills === "all" ? "all" : [...new Set(skills)]);
    return c.json({ ok: true });
  });
  api.delete("/skills/:name", (c) => {
    if (memberOf(c)) throw new HttpError(403, "only the owner can do this");
    learning.deleteSkill(c.req.param("name"));
    return c.json({ ok: true });
  });
  api.get("/proposals", (c) => c.json({ proposals: learning.proposals(c.req.query("status") === "pending" ? "pending" : undefined) }));
  api.post("/proposals/:id/decide", async (c) => {
    const { decision } = z.object({ decision: z.enum(["approve", "reject"]) }).parse(await c.req.json());
    return c.json({ proposal: learning.decide(c.req.param("id"), decision) });
  });

  // Publisher: photos and videos sent in chat, website publishing per project, publishing approved posts
  api.post("/uploads", async (c) => {
    const type = (c.req.header("content-type") ?? "").split(";")[0]!.trim();
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const u = hub.publisher.saveUpload(c.req.query("name") ?? "image", type, bytes, W(c));
    return c.json({ upload: publicUpload(u) }, 201);
  });
  // videos come in parts (Cloudflare refuses bodies over 100 MB); see UploadParts
  api.put("/uploads/parts/:key", async (c) => {
    const q = partQuery.parse(c.req.query());
    const type = (c.req.header("content-type") ?? "").split(";")[0]!.trim();
    const r = hub.uploadParts.put(`ws:${W(c)}`, c.req.param("key"), { name: q.name, content_type: type, total: q.total, offset: q.offset }, await partBytes(c), null, W(c));
    return c.json({ received: r.received, total: r.total, ...(r.upload ? { upload: publicUpload(r.upload) } : {}) }, r.upload ? 201 : 200);
  });
  api.get("/uploads/:id", (c) => {
    ownUpload(db, c.req.param("id"), W(c));
    const f = hub.publisher.uploadFile(c.req.param("id"));
    if (!f) throw new HttpError(404, "upload not found");
    const download: Record<string, string> = c.req.query("download") === "1" ? { "content-disposition": `attachment; filename="${f.row.name.replace(/"/g, "")}"` } : {};
    return fileResponse(f.file, f.row.content_type, c.req.header("range"), { "cache-control": "private, max-age=86400", ...download });
  });
  // everything under /projects/:id/ is the caller's own project
  api.use("/projects/:id/*", async (c, next) => {
    ownProject(db, c.req.param("id"), W(c));
    await next();
  });
  api.post("/drafts/swap-schedule", async (c) => {
    const { a, b } = z.object({ a: z.string().min(1).max(64), b: z.string().min(1).max(64) }).parse(await c.req.json());
    return c.json(hub.content.swapDraftSchedule(a, b, W(c)));
  });
  api.post("/drafts/sets/:setId/decide", async (c) => {
    const body = z
      .object({
        decision: z.enum(["approve", "reject"]),
        publish_at: z.string().datetime({ offset: true }).nullable().optional(),
        post_now: z.boolean().optional(),
        feedback: z.string().max(2000).optional(),
      })
      .parse(await c.req.json());
    const res = await hub.decideDraftSet(c.req.param("setId"), W(c), body);
    return c.json({
      drafts: res.drafts.map((d) => ({ ...d, can_publish: hub.canPublish(d), placement_problems: placementCheck(d) })),
      decided_count: res.decided_count,
      past_time_count: res.past_time_count,
      empty_body_count: res.empty_body_count,
      queue_failed_count: res.queue_failed_count,
      queue_failed_reason: res.queue_failed_reason,
    });
  });
  api.post("/drafts/sets/:setId/schedule", async (c) => {
    const { publish_at } = z.object({ publish_at: z.string().datetime({ offset: true }).nullable() }).parse(await c.req.json());
    const drafts = hub.scheduleDraftSet(c.req.param("setId"), W(c), publish_at);
    return c.json({ drafts: drafts.map((d) => ({ ...d, can_publish: hub.canPublish(d), placement_problems: placementCheck(d) })) });
  });
  // and everything under /drafts/:id/ is the caller's own draft
  api.use("/drafts/:id/*", async (c, next) => {
    ownDraft(db, c.req.param("id"), W(c));
    await next();
  });
  api.get("/projects/:id/publish", (c) => c.json({ publish: hub.publisher.settings(c.req.param("id")) }));
  api.put("/projects/:id/publish", async (c) => c.json({ publish: hub.publisher.setSettings(c.req.param("id"), await c.req.json()) }));
  api.post("/projects/:id/publish/test", async (c) => c.json({ publish: await hub.publisher.refresh(c.req.param("id")) }));
  // move or cancel a scheduled post (null = cancel: it stays approved and is not posted)
  api.post("/drafts/:id/schedule", async (c) => {
    const { publish_at } = z.object({ publish_at: z.string().datetime({ offset: true }).nullable() }).parse(await c.req.json());
    const d = hub.content.draft(c.req.param("id"));
    if (d && publish_at && !hub.canPublish(d)) throw new HttpError(400, "this draft has nowhere to be posted: connect its website or social account first");
    return c.json({ draft: hub.content.scheduleDraft(c.req.param("id"), publish_at) });
  });
  api.post("/drafts/:id/publish", async (c) => {
    // "Publish now / again": a website post goes to its site, a Facebook caption to the Page
    const d = hub.content.draft(c.req.param("id"));
    if (d?.kind === "video_script") throw new HttpError(400, "video_script drafts cannot be published directly; approve to render the video first");
    if (d?.publish_at) hub.content.clearSchedule(c.req.param("id"));
    if (d && d.kind !== "web_post" && isZernioPlatform(d.platform)) return c.json({ draft: await hub.social.post(d.id) });
    return c.json({ draft: await hub.publisher.publish(c.req.param("id")) });
  });
  api.get("/projects/:id/facebook", (c) => c.json({ facebook: hub.social.facebook(c.req.param("id")) }));
  api.put("/projects/:id/facebook", async (c) => c.json({ facebook: hub.social.setFacebook(c.req.param("id"), await c.req.json()) }));
  api.post("/projects/:id/facebook/test", async (c) => c.json({ facebook: await hub.social.testFacebook(c.req.param("id")) }));
  api.get("/projects/:id/tiktok", (c) => c.json({ tiktok: hub.social.tiktok(c.req.param("id")) }));
  api.put("/projects/:id/tiktok", async (c) => c.json({ tiktok: await hub.social.setTikTok(c.req.param("id"), await c.req.json()) }));
  api.post("/projects/:id/tiktok/test", async (c) => c.json({ tiktok: await hub.social.testTikTok(c.req.param("id")) }));
  api.get("/projects/:id/instagram", (c) => c.json({ instagram: hub.social.instagram(c.req.param("id")) }));
  api.post("/projects/:id/instagram/connect", async (c) => c.json({ instagram: await hub.social.connectInstagram(c.req.param("id")) }));
  api.put("/projects/:id/instagram", async (c) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(await c.req.json());
    return c.json({ instagram: hub.social.setInstagramEnabled(c.req.param("id"), enabled) });
  });
  api.get("/projects/:id/threads", (c) => c.json({ threads: hub.social.threads(c.req.param("id")) }));
  api.put("/projects/:id/threads", async (c) => c.json({ threads: await hub.social.setThreads(c.req.param("id"), await c.req.json()) }));
  const PublishedEdit = z.object({ title: z.string().trim().min(1).max(200).optional(), body: z.string().min(1).max(20_000).optional(), meta: WebPostEdit.optional() });
  api.post("/drafts/:id/update-published", async (c) => c.json({ draft: await hub.publisher.updatePublished(c.req.param("id"), PublishedEdit.parse(await c.req.json())) }));
  api.post("/drafts/:id/take-down", async (c) => c.json({ draft: await hub.publisher.takeDown(c.req.param("id")) }));
  api.get("/projects/:id/brief", (c) => {
    const p = hub.content.project(c.req.param("id"));
    return c.json({ brief: hub.content.readBrief(p), example: EXAMPLE_BRIEF, path: hub.content.briefPath(p) });
  });
  api.put("/projects/:id/brief", async (c) => {
    const p = hub.content.project(c.req.param("id"));
    const body = (await c.req.json()) as { brand?: { logo_upload_id?: string | null } };
    const logoId = body?.brand?.logo_upload_id;
    if (typeof logoId === "string" && logoId.trim()) {
      const up = hub.publisher.upload(logoId.trim());
      if (!up || up.workspace_id !== p.workspace_id || !up.content_type.startsWith("image/")) {
        throw new HttpError(400, "brand logo_upload_id must be an image upload in this room");
      }
    }
    return c.json({ brief: hub.content.writeBrief(p, body) });
  });
  api.get("/projects/:id/features", (c) => {
    const p = hub.content.project(c.req.param("id"));
    return c.json({ features: hub.content.features(p.id) });
  });
  api.post("/projects/:id/features", async (c) => {
    // a release note starts the owner's Tester and Marketing: owner projects only
    if (memberOf(c)) throw new HttpError(403, "only the owner can do this");
    const p = hub.content.project(c.req.param("id"));
    const note = FeatureNoteInput.parse(await c.req.json());
    return c.json({ feature: hub.addFeature(p.id, { title: note.title, user_facing_note: note.user_facing_note, source_pr_url: note.source_pr_url ?? null }) }, 201);
  });

  api.get("/projects/:id/social-accounts", (c) => c.json({ accounts: hub.social.projectAccounts(c.req.param("id")) }));
  api.put("/projects/:id/social-accounts", async (c) =>
    c.json({ accounts: hub.social.setProjectAccounts(c.req.param("id"), await c.req.json()) }),
  );

  // Link-in-bio & short link analytics (Task 049, room-scoped)
  api.get("/projects/:id/bio", (c) => c.json(hub.bio.getProjectBio(c.req.param("id"), W(c))));
  api.put("/projects/:id/bio", async (c) => c.json(hub.bio.saveProjectBio(c.req.param("id"), W(c), await c.req.json())));
  api.get("/links/stats", (c) => {
    const projectId = c.req.query("project") || null;
    const days = intParam(c.req.query("days"), 30, 365);
    return c.json(hub.bio.stats(W(c), { projectId, days }));
  });

  // content drafts: approved by their owner; website / social posts go out on approval
  api.get("/drafts", (c) => {
    const status = c.req.query("status");
    const drafts = hub.content.listDrafts({ status: status === "pending" || status === "decided" ? status : undefined, project_id: c.req.query("project_id") || undefined, workspace_id: W(c) });
    // the web shows "Schedule…" / "posts when approved" only where a post can really go
    return c.json({ drafts: drafts.map((d) => ({ ...d, can_publish: hub.canPublish(d), placement_problems: placementCheck(d) })) });
  });
  // which social account a draft goes to (Settings → Social accounts)
  api.patch("/drafts/:id/account", async (c) => {
    const body = z.object({ account: z.string().max(100).nullable() }).parse(await c.req.json());
    const existing = hub.content.draft(c.req.param("id"));
    const plat = existing && isZernioPlatform(existing.platform) ? existing.platform : undefined;
    if (body.account && !hub.social.socialTargets(W(c), plat).some((t) => t.id === body.account)) {
      throw new HttpError(400, "that account is not connected (or is switched off) in Settings → Social accounts");
    }
    const d = hub.content.setDraftAccount(c.req.param("id"), body.account, W(c));
    return c.json({ draft: { ...d, can_publish: hub.canPublish(d), placement_problems: placementCheck(d) } });
  });

  // Settings → Social accounts: Zernio connections and their accounts across all platforms (per room)
  api.get("/social-accounts", (c) =>
    c.json({
      connections: hub.social.zernioConnections(W(c)),
      targets: hub.social.socialTargets(W(c)),
      tiktok: hub.social.tiktokTargets(W(c)),
    }),
  );
  api.post("/social-accounts/zernio", async (c) => c.json({ connection: await hub.social.addZernio(W(c), await c.req.json()) }, 201));
  api.get("/social-accounts/link/callback", async (c) => {
    const allowed = new Set(rooms.list(c.get("me")).map((r) => r.id));
    const redirectTo = await hub.social.handleLinkCallback(
      {
        state: c.req.query("state"),
        error: c.req.query("error"),
        accountId: c.req.query("accountId"),
        connected: c.req.query("connected"),
        username: c.req.query("username"),
      },
      (ws) => allowed.has(ws),
    );
    return c.redirect(redirectTo, 302);
  });
  api.post("/social-accounts/:id/link", async (c) => {
    const { platform } = z.object({ platform: z.enum(ZERNIO_PLATFORMS) }).parse(await c.req.json());
    return c.json(await hub.social.startLink(W(c), c.req.param("id"), platform, config.publicBaseUrl));
  });
  api.post("/social-accounts/:id/refresh", async (c) => c.json({ connection: await hub.social.refreshZernio(W(c), c.req.param("id")) }));
  api.patch("/social-accounts/:id", async (c) => c.json({ connection: hub.social.patchZernio(W(c), c.req.param("id"), await c.req.json()) }));
  api.delete("/social-accounts/:id", (c) => {
    hub.social.removeZernio(W(c), c.req.param("id"));
    return c.json({ ok: true });
  });

  // Quick Post (Task 047 & 048): compress -> caption -> post / bulk
  api.post("/quick-post", async (c) => c.json(await hub.studio!.quickPost(await c.req.json(), W(c)), 201));
  api.post("/quick-post/bulk", async (c) => c.json(await hub.studio!.bulkQuickPost(await c.req.json(), W(c)), 201));
  api.get("/quick-post/bulk/:batchId", (c) => c.json(hub.studio!.bulkStatus(c.req.param("batchId"), W(c))));
  api.post("/quick-post/bulk/:batchId/retry/:index", async (c) =>
    c.json(await hub.studio!.retryBulkItem(c.req.param("batchId"), Number(c.req.param("index")), W(c))),
  );
  api.post("/quick-post/caption", async (c) => {
    const body = z.object({ upload_id: z.string().min(1), notes: z.string().max(1000).optional() }).parse(await c.req.json());
    const job = hub.studio!.captionOnly(body.upload_id, body.notes ?? "", W(c));
    return c.json({ job_id: job.id }, 201);
  });
  api.get("/quick-post/caption/:jobId", (c) => c.json(hub.studio!.captionStatus(c.req.param("jobId"), W(c))));
  api.get("/quick-post/:jobId", (c) => c.json(hub.studio!.quickPostStatus(c.req.param("jobId"), W(c))));

  // Posting queues (Task 048 Part A): per-account weekly/daily posting slots
  api.get("/queues/:accountId", (c) => c.json(hub.social.getQueue(W(c), c.req.param("accountId"))));
  api.put("/queues/:accountId", async (c) => c.json(hub.social.setQueue(W(c), c.req.param("accountId"), await c.req.json())));
  api.post("/queues/:accountId/compact", (c) => c.json(hub.social.compactQueue(W(c), c.req.param("accountId"))));
  api.post("/drafts/:id/queue", (c) => c.json({ draft: hub.queueDraft(c.req.param("id"), W(c)) }));

  // Evergreen repost settings & summary (Task 050)
  api.get("/evergreen/:accountId", (c) => c.json(hub.evergreen.getConfig(W(c), c.req.param("accountId"), c.get("me").role)));
  api.put("/evergreen/:accountId", async (c) =>
    c.json(hub.evergreen.setConfig(W(c), c.req.param("accountId"), await c.req.json(), c.get("me").role)),
  );
  api.get("/evergreen/:accountId/summary", (c) => c.json(hub.evergreen.performanceSummary(W(c), c.req.param("accountId"))));

  api.post("/drafts/:id/decide", async (c) => {
    const id = c.req.param("id");
    const decision = DraftDecision.parse(await c.req.json());
    const existing = hub.content.draft(id);
    if (decision.decision === "approve" && decision.publish_at) {
      if (existing && !hub.canPublish(existing)) throw new HttpError(400, "this draft has nowhere to be posted: connect its website or social account first");
    }

    // Task 074 Step 1: `video_script` draft -> approve starts direct `explainer_video` job; reject with feedback starts revision (max 3 rounds).
    if (existing?.kind === "video_script") {
      if (decision.decision === "approve" && decision.publish_at) {
        throw new HttpError(400, "video_script drafts cannot be scheduled; approve the script first to render the video");
      }
      let nextDecision = decision;
      if (decision.decision === "approve" && decision.meta?.script) {
        const numCheck = validateNumbersInFactSheet(decision.meta.script);
        if (!numCheck.ok && !decision.meta.owner_override) {
          nextDecision = {
            ...decision,
            meta: {
              ...decision.meta,
              owner_override: `Nombor belum disahkan dalam fact_sheet: ${numCheck.unverifiedNumbers.join(", ")}`.slice(0, 500),
            },
          };
        }
      }
      const draft = hub.content.decideDraft(id, nextDecision);
      if (draft.status === "rejected") {
        await hub.afterReject(draft);
        const fb = decision.feedback?.trim();
        if (fb && hub.studio) {
          const rev = hub.studio.reviseExplainerScript(draft, fb);
          return c.json({ draft, revision_job_id: rev.job?.id ?? null, revision_refused: rev.refused ?? null });
        }
        return c.json({ draft });
      }
      const { job } = hub.studio!.startExplainerVideo(draft.id, W(c));
      return c.json({ draft: hub.content.draft(draft.id) ?? draft, render_job_id: job.id });
    }

    // Task 073/074: drafts with meta.bulk_when === "queue" go into the account's next queue slot on approve (never post immediately)
    if (decision.decision === "approve" && !decision.publish_at && existing?.status === "draft" && existing.meta?.bulk_when === "queue" && hub.canPublish(existing)) {
      if (decision.body !== undefined || decision.title !== undefined || decision.meta !== undefined) {
        const nextBody = decision.body ?? existing.body;
        if (!nextBody.trim()) throw new HttpError(400, "caption cannot be empty");
        const nextTitle = decision.title ?? existing.title;
        const nextMeta = decision.meta ? WebPost.parse({ ...existing.meta, ...decision.meta }) : existing.meta;
        if (decision.meta) checkRoomUploads(db, W(c), nextMeta);
        db.update(contentDrafts).set({ body: nextBody, title: nextTitle, meta: nextMeta }).where(eq(contentDrafts.id, id)).run();
      }
      const queued = hub.queueDraft(id, W(c));
      return c.json({ draft: queued, queued: true });
    }
    // Task 073 H1: single approval of a `bulk_when === "daily"` draft honours its planned `proposed_publish_at`
    let effectiveDecision = decision;
    if (
      decision.decision === "approve" &&
      !decision.publish_at &&
      existing?.status === "draft" &&
      existing.meta?.bulk_when === "daily" &&
      existing.meta.proposed_publish_at &&
      hub.canPublish(existing)
    ) {
      const candMs = Date.parse(existing.meta.proposed_publish_at);
      if (Number.isFinite(candMs) && candMs >= Date.now() + 60_000 && candMs <= Date.now() + 60 * 86_400_000) {
        effectiveDecision = { ...decision, publish_at: new Date(candMs).toISOString() };
      }
    }
    const draft = hub.content.decideDraft(id, effectiveDecision);
    if (draft.status === "rejected") {
      await hub.afterReject(draft);
      return c.json({ draft });
    }
    // a video upload (TikTok through Zernio, Reels…) can take minutes, longer than Cloudflare's
    // 100 s: answer now and post in the background; the draft list reloads when it is done or fails
    if (draft.kind === "video" && !draft.publish_at && hub.canPublish(draft)) {
      void hub.afterApprove(draft).catch((err) => console.error(`[drafts] posting ${draft.id} failed: ${(err as Error).message}`));
      return c.json({ draft, posting: true });
    }
    // a website post goes live once the owner approves it (the result or error is kept on the draft)
    return c.json({ draft: await hub.afterApprove(draft) });
  });

  /** Task 074: retry rendering a failed `video_script` draft. */
  api.post("/drafts/:id/retry-render", (c) => {
    const id = c.req.param("id");
    const { job } = hub.studio!.startExplainerVideo(id, W(c), { retry: true });
    return c.json({ job_id: job.id, draft: hub.content.draft(id) });
  });

  /** Task 081: Video Infografik page endpoints (room-scoped). */
  api.post("/explainer/import", async (c) => {
    const res = await importExplainerResearch(hub, W(c), await c.req.json());
    return c.json(res.body, res.status);
  });
  api.post("/explainer/start", async (c) => {
    const res = startExplainerRequest(hub, W(c), await c.req.json());
    return c.json(res, 201);
  });
  api.get("/explainer/requests", (c) => {
    return c.json({ requests: listExplainerRequests(hub, W(c)) });
  });
  api.post("/explainer/requests/:job_id/retry", (c) => {
    const res = retryExplainerRequest(hub, W(c), c.req.param("job_id"));
    return c.json(res, 201);
  });
  api.post("/explainer/drafts/:id/preview-motion", async (c) => {
    const res = await previewExplainerMotion(hub, W(c), c.req.param("id"), { signal: c.req.raw.signal });
    return c.json(res, 201);
  });

  // Task 082: "Pilih Gambar" page (/photos)
  api.get("/photos/folders", async (c) => {
    const res = await listPhotoFolders(hub, W(c));
    return c.json(res);
  });
  api.post("/photos/pick", async (c) => {
    const res = startPhotoPickRequest(hub, W(c), await c.req.json());
    return c.json(res, 201);
  });
  api.get("/photos/requests", (c) => {
    return c.json({ requests: listPhotoRequests(hub, W(c)) });
  });
  api.post("/photos/requests/:id/open-folder", async (c) => {
    const res = await openPhotoRequestFolder(hub, W(c), c.req.param("id"));
    return c.json(res);
  });

  // chat with an agent (each message is a "chat" job; replies are the run's text)
  api.post("/chat", async (c) => {
    const body = z
      .object({
        agent_id: z.string().min(1),
        text: z.string().trim().min(1).max(8000),
        thread_id: z.string().regex(/^cht_[a-z0-9]+$/).nullish(),
        project_id: z.string().nullish(),
        attachments: z.array(z.string().max(64)).max(10).optional(),
      })
      .parse(await c.req.json());
    // documents in the message are read and indexed first (into the chat's project, if any)
    await hub.ingestAttachments(body.attachments ?? [], W(c), body.project_id ?? null);
    const { job, thread_id } = hub.chat({ ...body, ...(c.get("me").actor === "assistant" ? { created_by: "assistant" as const } : {}) }, W(c));
    return c.json({ job, thread_id }, 201);
  });
  api.get("/chat/threads", (c) => {
    const agentId = c.req.query("agent_id");
    if (!agentId) throw new HttpError(400, "agent_id is required");
    const rows = db
      .select({ input: jobs.input, title: jobs.title, created_at: jobs.created_at })
      .from(jobs)
      .where(and(eq(jobs.agent_id, agentId), eq(jobs.type, "chat"), eq(jobs.workspace_id, W(c))))
      .orderBy(desc(jobs.created_at))
      .limit(500)
      .all();
    const threads = new Map<string, { thread_id: string; title: string; last_at: string; first_at: string; messages: number }>();
    for (const r of rows) {
      const id = typeof r.input.thread_id === "string" ? r.input.thread_id : null;
      if (!id) continue;
      const t = threads.get(id);
      if (t) {
        t.messages++;
        t.first_at = r.created_at;
        t.title = r.title;
      } else threads.set(id, { thread_id: id, title: r.title, last_at: r.created_at, first_at: r.created_at, messages: 1 });
    }
    return c.json({ threads: [...threads.values()].slice(0, 50) });
  });
  api.get("/chat/threads/:id", (c) => {
    const rows = hub.chatJobs(c.req.param("id")).filter((j) => j.workspace_id === W(c));
    return c.json({
      messages: rows.map((j) => ({
        job_id: j.id,
        agent_id: j.agent_id,
        text: String(j.input.text ?? j.title),
        created_at: j.created_at,
        status: j.status,
        ...(j.input.created_by === "assistant" ? { created_by: "assistant" as const } : {}),
        run_id: hub.store.state.jobs[j.id]?.run_ids.at(-1) ?? null,
        reply: hub.chatReply(j),
        attachments: Array.isArray(j.input.attachments) && !j.input.attachments_carried ? j.input.attachments : [],
        // Editor's edit options from this message's runs (tool suggest_edits)
        suggestions: hub.studio.suggestionsForRuns(hub.store.state.jobs[j.id]?.run_ids ?? []),
        // videos the agent made in this message's runs (Editor), so the chat can open them in the studio
        renders: hub.store.state.jobs[j.id]?.run_ids.length
          ? db
              .select({ id: uploads.id, name: uploads.name, content_type: uploads.content_type })
              .from(uploads)
              .where(inArray(uploads.run_id, hub.store.state.jobs[j.id]!.run_ids))
              .all()
          : [],
      })),
    });
  });

  // project documents (read on this PC) and the project log: the Project Assistant's memory of a project
  api.get("/docs", (c) => {
    const project = c.req.query("project_id") || null;
    if (project) ownProject(db, project, W(c));
    return c.json({ docs: hub.docs.list(W(c), project) });
  });
  api.post("/docs", async (c) => {
    const body = z.object({ upload_id: z.string(), project_id: z.string().nullable().default(null) }).parse(await c.req.json());
    return c.json({ doc: await hub.docs.ingest(body.upload_id, W(c), body.project_id) }, 201);
  });
  api.get("/docs/search", (c) => c.json({ hits: hub.docs.search(c.req.query("q") ?? "", W(c), c.req.query("project_id") || null, 20) }));
  api.get("/docs/:id/text", (c) => {
    const from = intParam(c.req.query("from"), 1, 100_000) || 1;
    const r = hub.docs.read(c.req.param("id"), W(c), from, intParam(c.req.query("to"), from + 4, 100_000));
    return c.json(r);
  });
  api.get("/log", (c) => {
    const status = c.req.query("status");
    return c.json({ entries: hub.docs.log(W(c), { project_id: c.req.query("project_id") || null, status: status === "open" || status === "done" ? status : undefined }) });
  });
  api.post("/log", async (c) => {
    const body = z.object({ project_id: z.string().nullable().default(null) }).passthrough().parse(await c.req.json());
    if (body.project_id) ownProject(db, body.project_id, W(c));
    return c.json({ entry: hub.docs.addLog(W(c), body.project_id, body as never) }, 201);
  });
  api.patch("/log/:id", async (c) => c.json({ entry: hub.docs.updateLog(c.req.param("id"), W(c), (await c.req.json()) as never) }));

  // Video Studio: how a video was made, render it again without the AI, or use your own edit
  api.get("/videos", (c) => c.json({ videos: hub.studio.list(W(c)) }));
  api.get("/videos/:id", (c) => c.json(hub.studio.info(c.req.param("id"), W(c))));
  api.get("/videos/:id/clips", (c) => c.json({ clips: hub.studio.clipResults(c.req.param("id"), W(c)) }));
  api.post("/videos/:id/transcribe", (c) => c.json({ job: hub.studio.transcribe(c.req.param("id"), W(c)) }, 201));
  api.post("/videos/:id/highlights", async (c) => {
    const body = z
      .object({
        count: z.number().int().min(1).max(10).default(5),
        min_s: z.number().min(5).max(120).default(15),
        max_s: z.number().min(10).max(180).default(60),
        language: z.string().max(16).optional(),
      })
      .parse(await c.req.json().catch(() => ({})));
    return c.json({ job: hub.studio.findHighlights(c.req.param("id"), body, W(c)) }, 201);
  });
  api.post("/videos/:id/shorts", async (c) => {
    const body = z
      .object({
        highlights: z.union([z.literal("top"), z.array(z.string().min(1)).min(1).max(10)]).default("top"),
        count: z.number().int().min(1).max(10).default(5),
        reframe: z.enum(["auto", "center", "blur"]).default("auto"),
        subtitles: z.boolean().default(true),
        hook_caption: z.boolean().default(true),
      })
      .parse(await c.req.json().catch(() => ({})));
    return c.json({ job: hub.studio.makeShorts(c.req.param("id"), body, W(c)) }, 201);
  });
  // Video HD (TikTok HD + WhatsApp HD + WhatsApp Status): remux or re-encode a finished video, no AI
  api.get("/video-hd", (c) => c.json({ items: hub.studio.videoHdList(W(c)) }));
  api.post("/videos/:id/hd", async (c) => {
    const body = z
      .object({
        targets: z.array(HdTarget).min(1).max(7).optional(),
        placements: z.array(SocialPlacement).min(1).max(11).optional(),
        mode: TikTokHdMode.default("auto"),
        brand: z.boolean().default(false),
        project_id: z.string().nullable().optional(),
      })
      .parse(await c.req.json().catch(() => ({})));
    const items = body.placements?.length ? hdOutputsFor(body.placements) : (body.targets ?? ["tiktok"]);
    return c.json({ jobs: hub.studio.videoHd(c.req.param("id"), items, body.mode, W(c), { brand: body.brand, project_id: body.project_id ?? null }) }, 201);
  });
  // ---- Task 085: Flow health & daily real-model canary (owner room only)
  api.get("/health/flows", ownerOnly, (c) =>
    c.json({
      ...loadFlowHealth(hub),
      canaries: hub.canary.grid(),
    }),
  );
  api.post("/health/flows/canary/run", ownerOnly, async (c) => {
    const sync = c.req.query("sync") === "1";
    if (sync) {
      const results = await hub.canary.runAll({ force: true });
      return c.json({ ok: true, results });
    }
    void hub.canary.runAll({ force: true }).catch((err: Error) => console.error(`[hub] manual canary failed: ${err.message}`));
    return c.json({ ok: true, started: true }, 202);
  });
  api.put("/health/flows/canary/settings", ownerOnly, async (c) => {
    const body = z.object({ enabled: z.boolean() }).parse(await c.req.json());
    const enabled = hub.canary.setEnabled(body.enabled);
    return c.json({ enabled });
  });

  // ---- Task 090: Belajar (learning state in settings table under learn:<userId>, owner only)
  api.get("/learn/state", ownerOnly, (c) => {
    const me = c.get("me");
    const key = `learn:${me.user_id}`;
    const row = db.select().from(settings).where(eq(settings.key, key)).get();
    if (!row) return c.json({ state: emptyLearnState() });
    try {
      return c.json({ state: parseLearnState(row.value) });
    } catch {
      return c.json({ state: emptyLearnState() });
    }
  });
  api.put("/learn/state", ownerOnly, async (c) => {
    const cl = Number(c.req.header("content-length") ?? "0");
    if (Number.isFinite(cl) && cl > MAX_LEARN_STATE_BYTES) {
      return c.json({ error: "Payload terlalu besar (had 512 KB)." }, 413);
    }
    const rawText = await c.req.text();
    if (Buffer.byteLength(rawText, "utf8") > MAX_LEARN_STATE_BYTES) {
      return c.json({ error: "Payload terlalu besar (had 512 KB)." }, 413);
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      return c.json({ error: "JSON tidak sah." }, 400);
    }
    let validated;
    try {
      validated = parseLearnState(parsedJson);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Format data belajar tidak sah." }, 400);
    }
    const me = c.get("me");
    const key = `learn:${me.user_id}`;
    db.insert(settings)
      .values({ key, value: validated })
      .onConflictDoUpdate({ target: settings.key, set: { value: validated } })
      .run();
    return c.json({ state: validated });
  });

  // ---- Task 071: the owner's own WhatsApp (bot number → owner's phone; owner only, never groups or Status)
  api.get("/whatsapp", ownerOnly, (c) => c.json(hub.whatsapp.view()));
  api.put("/whatsapp/settings", ownerOnly, async (c) => {
    const body = z
      .object({
        numbers: z.array(z.string().max(30)).max(WA_MAX_SELF_NUMBERS).optional(),
        auto: z.object({ enabled: z.boolean().optional(), targets: z.array(HdTarget).max(12).optional() }).optional(),
      })
      .parse(await c.req.json());
    return c.json({ settings: hub.whatsapp.saveSettings(body) });
  });
  api.post("/whatsapp/link", ownerOnly, async (c) => {
    const body = z
      .object({ phone: z.string().min(6).max(30).optional(), method: z.enum(["code", "qr"]).default("code") })
      .parse(await c.req.json());
    return c.json({ job: hub.whatsapp.link(body.phone, W(c), body.method) }, 201);
  });
  api.post("/whatsapp/check", ownerOnly, (c) => c.json({ job: hub.whatsapp.check(W(c)) }, 201));
  api.post("/whatsapp/unlink", ownerOnly, (c) => c.json({ job: hub.whatsapp.unlink(W(c)) }, 201));
  api.post("/whatsapp/send", ownerOnly, async (c) => {
    const body = z
      .object({ job_id: z.string().optional(), upload_ids: z.array(z.string()).min(1).max(20).optional(), label: z.string().max(80).optional() })
      .refine((b) => !!b.job_id !== !!b.upload_ids, "give job_id or upload_ids")
      .parse(await c.req.json());
    const { files } = body.job_id ? hub.whatsapp.hdResults(body.job_id, W(c)) : { files: hub.whatsapp.filesOf(body.upload_ids ?? [], W(c)) };
    return c.json({ job: hub.whatsapp.send(files, W(c), { label: body.label, source_job_id: body.job_id ?? null }) }, 201);
  });
  api.get("/whatsapp/jobs/:id", ownerOnly, (c) => c.json(hub.whatsapp.jobState(c.req.param("id"), W(c))));

  // ---- Task 057: Kutipan (WhatsApp monthly shared-payment collection bot, room-scoped)
  api.get("/kutipan", (c) => {
    const isOwner = !memberOf(c);
    const waRaw = hub.whatsapp.status();
    const whatsapp = isOwner ? waRaw : { ...waRaw, qr: null, code: null };
    return c.json({ ...hub.kutipan.list(W(c), new Date(), { isOwner }), whatsapp });
  });
  api.get("/kutipan/groups", async (c) =>
    c.json({ groups: await hub.kutipan.listGroups(W(c), { isOwner: !memberOf(c) }) }),
  );
  api.post("/kutipan/collections", async (c) =>
    c.json({ collection: await hub.kutipan.create(W(c), await c.req.json(), { isOwner: !memberOf(c) }) }, 201),
  );
  api.patch("/kutipan/collections/:id", async (c) =>
    c.json({ collection: await hub.kutipan.update(W(c), c.req.param("id"), await c.req.json(), { isOwner: !memberOf(c) }) }),
  );
  api.delete("/kutipan/collections/:id", (c) => {
    hub.kutipan.remove(W(c), c.req.param("id"));
    return c.json({ ok: true });
  });
  api.post("/kutipan/collections/:id/qr", async (c) => {
    const form = await c.req.formData().catch(() => null);
    if (!form) throw new HttpError(400, "Sila muat naik gambar QR sebagai multipart form-data.");
    let file: File | null = null;
    const isFile = (x: unknown): x is File => Boolean(x && typeof x === "object" && typeof (x as File).arrayBuffer === "function");
    const named = form.get("file");
    if (isFile(named)) {
      file = named;
    } else {
      for (const v of form.values()) {
        if (isFile(v)) {
          file = v;
          break;
        }
      }
    }
    if (!file) throw new HttpError(400, "Tiada fail gambar QR ditemui.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const res = hub.kutipan.uploadQr(W(c), c.req.param("id"), {
      name: file.name || "qr.png",
      contentType: file.type || "",
      bytes,
    });
    return c.json(res, 201);
  });
  api.post("/kutipan/collections/:id/members", async (c) =>
    c.json({ member: await hub.kutipan.addMember(W(c), c.req.param("id"), await c.req.json(), { isOwner: !memberOf(c) }) }, 201),
  );
  api.post("/kutipan/collections/:id/members/import", async (c) => {
    const body = z.object({ members: z.array(z.unknown()).max(100) }).parse(await c.req.json());
    return c.json({ members: await hub.kutipan.importMembers(W(c), c.req.param("id"), body.members, { isOwner: !memberOf(c) }) }, 201);
  });
  api.patch("/kutipan/collections/:id/members/:memberId", async (c) =>
    c.json({ member: await hub.kutipan.updateMember(W(c), c.req.param("id"), c.req.param("memberId"), await c.req.json(), { isOwner: !memberOf(c) }) }),
  );
  api.delete("/kutipan/collections/:id/members/:memberId", (c) => {
    hub.kutipan.removeMember(W(c), c.req.param("id"), c.req.param("memberId"));
    return c.json({ ok: true });
  });
  api.post("/kutipan/collections/:id/payments/:paymentId/decide", async (c) => {
    const body = z
      .object({
        status: z.enum(["paid", "rejected", "waived"]),
        months: z.number().int().min(1).max(24).optional(),
        for_next_month: z.boolean().optional(),
        note: z.string().max(300).optional(),
        link_member_id: z.string().min(1).max(64).optional(),
      })
      .parse(await c.req.json());
    return c.json({ payment: hub.kutipan.decidePayment(W(c), c.req.param("id"), c.req.param("paymentId"), body) });
  });
  api.post("/kutipan/collections/:id/intro", async (c) => {
    const raw = await c.req.json().catch(() => ({}));
    const body = z.object({ force: z.boolean().optional() }).parse(raw ?? {});
    return c.json(await hub.kutipan.sendIntro(W(c), c.req.param("id"), new Date(), { force: body.force }));
  });
  api.post("/kutipan/collections/:id/send-list", async (c) => {
    const col = hub.kutipan.list(W(c)).collections.find((x) => x.id === c.req.param("id"));
    if (!col) throw new HttpError(404, "kutipan not found");
    return c.json(await hub.kutipan.flushStatusList(col.id, Date.now(), true));
  });
  api.get("/kutipan/collections/:id/history", (c) => c.json({ history: hub.kutipan.history(W(c), c.req.param("id")) }));
  api.get("/kutipan/collections/:id/export.csv", (c) => {
    const csv = hub.kutipan.exportCsv(W(c), c.req.param("id"));
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="kutipan-${c.req.param("id")}.csv"`,
      },
    });
  });

  // Legacy TikTok HD aliases
  api.get("/tiktok-hd", (c) => c.json({ items: hub.studio.tiktokHdList(W(c)) }));
  api.post("/videos/:id/tiktok-hd", async (c) => {
    const body = z.object({ mode: TikTokHdMode.default("auto") }).parse(await c.req.json().catch(() => ({})));
    return c.json({ job: hub.studio.tiktokHd(c.req.param("id"), body.mode, W(c)) }, 201);
  });
  api.post("/videos/:id/render", async (c) => {
    const body = z.object({ plan: z.unknown(), draft_id: z.string().nullable().optional() }).parse(await c.req.json());
    return c.json({ job: hub.studio.render(c.req.param("id"), body, W(c)) }, 201);
  });
  api.get("/opencut", (c) => c.json({ opencut: hub.opencut?.last() ?? null }));
  api.patch("/drafts/:id/video", async (c) => {
    const { upload_id } = z.object({ upload_id: z.string().max(64) }).parse(await c.req.json());
    ownUpload(db, upload_id, W(c));
    return c.json({ draft: hub.content.setDraftVideo(c.req.param("id"), upload_id) });
  });

  // schedules
  api.get("/schedules", (c) => {
    const agentId = c.req.query("agent_id");
    const mine = eq(schedules.workspace_id, W(c));
    const rows = db.select().from(schedules).where(agentId ? and(mine, eq(schedules.agent_id, agentId)) : mine).all();
    return c.json({ schedules: rows.map((r) => scheduler.toSchedule(r)) });
  });
  api.post("/schedules", async (c) => {
    const data = ScheduleInput.parse(await c.req.json());
    const agent = usableAgent(db, data.agent_id, W(c));
    if (toAgent(agent).config.external) throw new HttpError(400, "external agents cannot be scheduled");
    assertValidCron(data.cron);
    const row = db.insert(schedules).values({ ...data, id: newId("sch"), workspace_id: W(c) }).returning().get();
    scheduler.reload();
    return c.json({ schedule: scheduler.toSchedule(row) }, 201);
  });
  api.patch("/schedules/:id", async (c) => {
    const id = c.req.param("id");
    ownSchedule(db, id, W(c));
    const raw = z.record(z.string(), z.unknown()).parse(await c.req.json());
    const patch = ScheduleInput.omit({ agent_id: true }).partial().parse(raw);
    const changes = Object.fromEntries(Object.entries(patch).filter(([k]) => k in raw));
    if (typeof changes.cron === "string") assertValidCron(changes.cron);
    // a template sent without its job type keeps the stored one: the Schedules form has no type
    // field, and the zod default "task" broke built-in schedules (briefing facts, Telegram reports)
    const sentTemplate = raw.job_template as Record<string, unknown> | undefined;
    if (changes.job_template && sentTemplate && typeof sentTemplate === "object" && !("type" in sentTemplate)) {
      const stored = db.select({ t: schedules.job_template }).from(schedules).where(eq(schedules.id, id)).get()?.t as { type?: string } | undefined;
      if (stored?.type) changes.job_template = { ...(changes.job_template as { title: string; type: string; input: Record<string, unknown>; project_id: string | null }), type: stored.type };
    }
    const row = db.update(schedules).set(changes).where(eq(schedules.id, id)).returning().get();
    scheduler.reload();
    return c.json({ schedule: scheduler.toSchedule(row!) });
  });
  api.delete("/schedules/:id", (c) => {
    const id = c.req.param("id");
    ownSchedule(db, id, W(c));
    db.delete(schedules).where(eq(schedules.id, id)).run();
    scheduler.reload();
    return c.json({ ok: true });
  });
  api.post("/schedules/:id/run-now", (c) => {
    ownSchedule(db, c.req.param("id"), W(c));
    const jobId = scheduler.fire(c.req.param("id"), { force: true });
    if (!jobId) throw new HttpError(409, "could not start: the agent is disabled");
    return c.json({ job_id: jobId });
  });

  // run artifacts (screenshots, reports) uploaded by runners
  api.get("/artifacts/:runId/:name", async (c) => {
    const { runId, name } = c.req.param();
    if (!ARTIFACT_NAME.test(name) || !/^[a-z0-9_]+$/.test(runId)) throw new HttpError(400, "invalid path");
    ownRun(db, runId, W(c));
    const ext = name.split(".").pop()!.toLowerCase();
    const type = ARTIFACT_TYPES[ext];
    if (!type) throw new HttpError(404, "not found");
    const data = await hub.storage.get(`artifacts/${runId}/${name}`);
    if (!data) throw new HttpError(404, "not found");
    return new Response(data, {
      headers: {
        // Only inert types are served (see ARTIFACT_TYPES): markdown and text render as plain text, never as a page.
        "content-type": type,
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; img-src 'self'",
        "cache-control": "private, max-age=3600",
      },
    });
  });

  // the owner's manual (docs/manual.html), shown in the app at /manual; its office picture comes from MAPS_DIR
  api.get("/manual", async (c) => {
    const file = Bun.file(config.manualPath);
    if (!(await file.exists())) throw new HttpError(404, "manual not found");
    const html = (await file.text()).replaceAll('src="../maps/', 'src="/api/office/assets/');
    return c.html(html, 200, { "cache-control": "private, no-cache", "x-content-type-options": "nosniff" });
  });

  // office view art: Tiled map, tileset and sprite atlases from MAPS_DIR (swappable without a rebuild)
  api.get("/office/assets/:name", async (c) => {
    const name = c.req.param("name");
    if (!OFFICE_ASSET_NAME.test(name)) throw new HttpError(400, "invalid asset name");
    const type = OFFICE_ASSET_TYPES[name.split(".").pop()!.toLowerCase()]!;
    const file = Bun.file(join(config.mapsDir, name));
    if (!(await file.exists())) throw new HttpError(404, "not found");
    return new Response(file, {
      headers: { "content-type": type, "x-content-type-options": "nosniff", "cache-control": "private, no-cache" },
    });
  });

  // the System page: versions, schema (ERD), counts, connected integrations (no secrets)
  // ---------------------------------------------------------------- Offsite encrypted backup (task 068, ownerOnly)
  api.get("/backups/offsite", (c) =>
    c.json({
      config: hub.offsiteBackup.publicConfig(),
      last: hub.offsiteBackup.lastStatus(),
      backup_hour: config.backup.hour,
    }),
  );
  api.put("/backups/offsite", async (c) => c.json({ config: hub.offsiteBackup.setConfig(await c.req.json()) }));
  api.post("/backups/offsite/test", async (c) => c.json(await hub.offsiteBackup.testConnection()));
  api.post("/backups/offsite/run", async (c) => c.json({ status: await hub.offsiteBackup.runNow() }));

  api.get("/system", (c) => c.json(systemInfo(hub, integrations)));
  api.get("/system/health", async (c) => c.json(await health.snapshot(c.req.query("fresh") === "1")));

  // ---------------------------------------------------------------- PM2 Services (task 064, ownerOnly)
  api.get("/services", async (c) => c.json(await hub.services.list()));
  api.put("/services/config", async (c) => c.json({ config: hub.services.setConfig(await c.req.json()) }));
  api.get("/services/:name/logs", async (c) => {
    const stream = c.req.query("stream") === "err" ? "err" : "out";
    return c.json(await hub.services.logs(c.req.param("name"), stream, c.req.query("lines")));
  });
  api.post("/services/:name/:action", async (c) =>
    c.json(await hub.services.act(c.req.param("name"), c.req.param("action"), "web")),
  );
  // Settings → Storage: where the office keeps data on this PC, sizes, and "open the folder"
  api.get("/storage", async (c) => c.json(await disk.list(c.req.query("wait") === "1")));
  api.post("/storage/open", async (c) => {
    const body = z.object({ key: z.string().min(1).max(40) }).parse(await c.req.json());
    return c.json(disk.open(body.key));
  });
  // tools catalog (for the agent editor); members see which ones they may use
  api.get("/tools", (c) =>
    c.json({
      tools: Object.values(TOOL_REGISTRY)
        .filter((t) => !memberOf(c) || MEMBER_TOOLS.has(t.name))
        // owner-button tools (WhatsApp) are never given to agents
        .filter((t) => !BUTTON_ONLY_TOOLS.has(t.name))
        .map((t) => ({ name: t.name, description: t.description, category: t.category })),
    }),
  );

  // approvals (of your workspace's runs)
  api.get("/approvals", (c) => {
    const status = z.enum(["pending", "approved", "rejected", "expired", "all"]).catch("pending").parse(c.req.query("status"));
    const mine = eq(jobs.workspace_id, W(c));
    const rows = db
      .select({ a: approvals })
      .from(approvals)
      .innerJoin(runs, eq(runs.id, approvals.run_id))
      .innerJoin(jobs, eq(jobs.id, runs.job_id))
      .where(status === "all" ? mine : and(mine, eq(approvals.status, status)))
      .orderBy(desc(approvals.created_at))
      .limit(200)
      .all()
      .map((r) => r.a);
    return c.json({ approvals: rows });
  });
  api.post("/approvals/:id/decide", async (c) => {
    const { decision } = z.object({ decision: z.enum(["approved", "rejected"]) }).parse(await c.req.json());
    ownApproval(db, c.req.param("id"), W(c));
    hub.decideApproval(c.req.param("id"), decision, "web");
    return c.json({ ok: true });
  });

  // jobs
  api.get("/jobs", (c) => {
    const limit = intParam(c.req.query("limit"), 100, 500);
    const rows = db.select().from(jobs).where(eq(jobs.workspace_id, W(c))).orderBy(desc(jobs.created_at)).limit(limit).all();
    return c.json({ jobs: rows.map(toJob) });
  });
  api.post("/jobs", async (c) => {
    const parsed = JobInput.parse(await c.req.json());
    if (c.get("me").actor === "assistant") parsed.input = { ...parsed.input, created_by: "assistant" };
    const job = hub.createJob(parsed, W(c));
    return c.json({ job }, 201);
  });
  api.post("/jobs/:id/cancel", (c) => {
    const job = ownJob(db, c.req.param("id"), W(c));
    if (c.get("me").actor === "assistant" && job.input?.created_by !== "assistant") {
      throw new HttpError(403, "assistant may only cancel jobs it started");
    }
    hub.cancelJob(c.req.param("id"));
    return c.json({ ok: true });
  });

  // runs
  api.get("/runs", (c) => {
    const jobId = c.req.query("job_id");
    const limit = intParam(c.req.query("limit"), 100, 500);
    const mine = eq(jobs.workspace_id, W(c));
    const rows = db
      .select({ r: runs })
      .from(runs)
      .innerJoin(jobs, eq(jobs.id, runs.job_id))
      .where(jobId ? and(mine, eq(runs.job_id, jobId)) : mine)
      .orderBy(desc(runs.started_at))
      .limit(limit)
      .all()
      .map((x) => x.r);
    return c.json({ runs: rows.map(toRun) });
  });
  api.get("/runs/:id", (c) => {
    const run = ownRun(db, c.req.param("id"), W(c));
    return c.json({ run: toRun(run), events: store.list(0, 5000, run.id) });
  });
  api.post("/runs/:id/cancel", (c) => {
    const run = ownRun(db, c.req.param("id"), W(c));
    if (c.get("me").actor === "assistant" && getJob(db, run.job_id)?.input?.created_by !== "assistant") {
      throw new HttpError(403, "assistant may only cancel runs it started");
    }
    hub.cancelRun(c.req.param("id"));
    return c.json({ ok: true });
  });

  // photobooth tablets (owner only; the tablet's own routes are /api/booth/* above)
  api.get("/booths", (c) => c.json({ booths: hub.booth.list(W(c)) }));
  api.post("/booths/pairing-code", (c) => c.json(hub.booth.createPairingCode(W(c))));
  api.get("/booths/pairing-code/:code", (c) => c.json(hub.booth.pairingState(W(c), c.req.param("code"))));
  // how guests get their photo (web link, WhatsApp): see boothShare.ts
  api.get("/booths/guest-delivery", (c) => c.json(hub.boothShare.view()));
  api.put("/booths/guest-delivery", async (c) => c.json(await hub.boothShare.update(await c.req.json())));
  api.post("/booths/guest-delivery/whatsapp/link", async (c) => c.json(await hub.boothShare.link()));
  api.post("/booths/guest-delivery/whatsapp/unlink", async (c) => c.json(await hub.boothShare.unlink()));
  api.get("/booths/:id", (c) => c.json(hub.booth.detail(W(c), c.req.param("id"))));
  api.get("/booths/share/:code", (c) => c.json({ photo: hub.booth.photoByCode(W(c), c.req.param("code")) }));
  api.get("/booths/:id/photos", (c) =>
    c.json({
      photos: hub.booth.photos(W(c), c.req.param("id"), {
        limit: intParam(c.req.query("limit"), 48, 200) || 48,
        before: c.req.query("before") || undefined,
        eventId: c.req.query("event") || undefined,
      }),
    }),
  );
  api.put("/booths/:id/settings", async (c) => {
    const body = z.object({ settings: z.record(z.string(), z.unknown()), baseRev: z.number().int().min(0) }).parse(await c.req.json());
    return c.json(hub.booth.saveSettings(W(c), c.req.param("id"), body));
  });
  api.patch("/booths/:id", async (c) => {
    const body = z.object({ name: z.string().trim().min(1).max(80) }).parse(await c.req.json());
    hub.booth.rename(W(c), c.req.param("id"), body.name);
    return c.json({ ok: true });
  });
  api.post("/booths/:id/actions", async (c) => {
    return c.json(hub.booth.queueAction(W(c), c.req.param("id"), boothActionSchema.parse(await c.req.json())), 201);
  });
  api.get("/booths/:id/assets", (c) => c.json({ assets: hub.booth.assets(W(c), c.req.param("id")) }));
  api.post("/booths/:id/assets", async (c) => {
    if (Number(c.req.header("content-length") ?? 0) > MAX_ASSET_BYTES) throw new HttpError(400, "gambar melebihi 8 MB");
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    return c.json({ asset: hub.booth.addAsset(W(c), c.req.param("id"), c.req.query("name") ?? "", bytes) }, 201);
  });
  api.delete("/booths/:id/assets/:asset", (c) => {
    hub.booth.removeAsset(W(c), c.req.param("id"), c.req.param("asset"));
    return c.json({ ok: true });
  });
  api.get("/booths/:id/logs", (c) =>
    c.json({ logs: hub.booth.logs(W(c), c.req.param("id"), { limit: intParam(c.req.query("limit"), 100, 500) || 100, all: c.req.query("all") === "1" }) }),
  );
  api.post("/booths/:id/logs/resolve", async (c) => {
    const body = z.object({ ids: z.array(z.string().max(64)).max(500).optional() }).parse(await c.req.json());
    hub.booth.resolveLogs(W(c), c.req.param("id"), body.ids);
    return c.json({ ok: true });
  });
  api.delete("/booths/:id", (c) => {
    hub.booth.remove(W(c), c.req.param("id"));
    return c.json({ ok: true });
  });

  // runners (owner only: they are the owner's machines)
  api.get("/runners", (c) => c.json({ runners: db.select().from(runners).where(ne(runners.id, EXTERNAL_RUNNER_ID)).orderBy(runners.created_at).all().map(toRunner) }));
  api.post("/runners/pairing-code", (c) => {
    const code = pairingCode();
    const expires = new Date(Date.now() + PAIRING_TTL_MS).toISOString();
    db.delete(pairingCodes).where(lt(pairingCodes.expires_at, new Date().toISOString())).run();
    db.insert(pairingCodes).values({ code_hash: hashToken(normalizeCode(code)), expires_at: expires }).run();
    return c.json({ code, expires_at: expires });
  });
  api.post("/runners/:id/revoke", (c) => {
    const id = c.req.param("id");
    if (!getRunner(db, id)) throw new HttpError(404, "runner not found");
    // A random hash nobody has the token for; keeps run history (FKs) intact.
    db.update(runners).set({ token_hash: `revoked:${randomToken(16)}` }).where(eq(runners.id, id)).run();
    const conn = hub.conns.get(id);
    if (conn) {
      conn.close(4003, "revoked");
      hub.runnerDisconnected(conn);
    }
    return c.json({ ok: true });
  });

  // providers (each workspace has its own; a member's own agents use the member's keys)
  api.get("/providers/presets", (c) => c.json({ presets: PROVIDER_PRESETS }));
  api.get("/providers", (c) => {
    // a room the owner made shows the owner's providers (its agents run on them); keys never leave the hub
    const ws = aiWorkspace(db, W(c));
    return c.json({ providers: db.select().from(providers).where(eq(providers.workspace_id, ws)).orderBy(providers.created_at).all().map(toProviderPublic), read_only: ws !== W(c) });
  });
  api.post("/providers", async (c) => {
    const data = ProviderInput.parse(await c.req.json());
    const ws = W(c);
    if (aiWorkspace(db, ws) !== ws) throw new HttpError(400, "this room runs on the owner's AI: add providers in HQ");
    if (getProviderBySlug(db, data.slug, ws)) throw new HttpError(409, "slug already used");
    if (data.kind === "openai_compatible" && !data.base_url) throw new HttpError(400, "base_url is required for OpenAI-compatible providers");
    if (memberOf(c) && data.kind === "mock") throw new HttpError(400, "the mock provider is for tests");
    const { api_key, ...rest } = data;
    const row = db
      .insert(providers)
      .values({
        ...rest,
        id: newId("prv"),
        workspace_id: ws,
        api_key_enc: api_key ? secrets.encrypt(api_key) : null,
        api_key_hint: api_key ? keyHint(api_key) : null,
      })
      .returning()
      .get();
    return c.json({ provider: toProviderPublic(row) }, 201);
  });
  api.patch("/providers/:id", async (c) => {
    const id = c.req.param("id");
    ownProvider(db, id, W(c));
    const raw = z.record(z.string(), z.unknown()).parse(await c.req.json());
    const patch = ProviderInput.omit({ slug: true }).partial().parse(raw);
    const changes: Partial<typeof providers.$inferInsert> = {};
    for (const k of ["name", "kind", "base_url", "models", "pricing", "enabled"] as const) {
      if (k in raw) (changes as Record<string, unknown>)[k] = patch[k];
    }
    if (typeof patch.api_key === "string") {
      changes.api_key_enc = patch.api_key ? secrets.encrypt(patch.api_key) : null;
      changes.api_key_hint = patch.api_key ? keyHint(patch.api_key) : null;
    }
    const row = db.update(providers).set(changes).where(eq(providers.id, id)).returning().get();
    return c.json({ provider: toProviderPublic(row!) });
  });
  // list a provider's models, and test one: does it answer, and does it call tools? (keys stay here)
  const providerForCheck = (row: typeof providers.$inferSelect) => ({ kind: row.kind, base_url: row.base_url, api_key: row.api_key_enc ? secrets.decrypt(row.api_key_enc) : null });
  api.post("/providers/:id/models", async (c) => {
    const row = ownProvider(db, c.req.param("id"), aiWorkspace(db, W(c)));
    const { save } = z.object({ save: z.boolean().default(false) }).parse(await c.req.json().catch(() => ({})));
    const models = await listModels(providerForCheck(row));
    if (save && aiWorkspace(db, W(c)) === W(c)) db.update(providers).set({ models: models.slice(0, 500) }).where(eq(providers.id, row.id)).run();
    return c.json({ models });
  });
  api.post("/providers/:id/test", async (c) => {
    const row = ownProvider(db, c.req.param("id"), aiWorkspace(db, W(c)));
    const { model } = z.object({ model: z.string().trim().min(1).max(200) }).parse(await c.req.json());
    return c.json({ test: await testModel(providerForCheck(row), model) });
  });
  // test every model and keep the ones that work with tools (9Router: only upstreams you connected)
  api.post("/providers/:id/scan", async (c) => {
    const ws = aiWorkspace(db, W(c));
    const row = ownProvider(db, c.req.param("id"), ws);
    const results = await scanModels(providerForCheck(row));
    // models the scan had no time for keep their place if they worked before
    const untested = new Set(results.filter((r) => r.error?.startsWith("not tested") || r.error?.startsWith("too slow")).map((r) => r.model));
    const kept = (row.models ?? []).filter((m) => untested.has(m));
    const working = rankModels([...new Set([...results.filter((r) => r.tool_calls).map((r) => r.model), ...kept])]);
    if (ws === W(c) && working.length) db.update(providers).set({ models: working }).where(eq(providers.id, row.id)).run();
    return c.json({ results, working });
  });
  // before saving: is the endpoint there? (works for local and outside endpoints)
  api.post("/providers/check", async (c) => {
    const body = z.object({ kind: z.enum(["openai", "openai_compatible", "anthropic", "google"]), base_url: z.string().url().nullable().default(null), api_key: z.string().max(400).nullable().default(null), provider_id: z.string().optional() }).parse(await c.req.json());
    // editing an existing provider without retyping the key: use the saved one
    let key = body.api_key;
    if (!key && body.provider_id) {
      const row = ownProvider(db, body.provider_id, aiWorkspace(db, W(c)));
      key = row.api_key_enc ? secrets.decrypt(row.api_key_enc) : null;
    }
    return c.json({ check: await checkConnection({ kind: body.kind, base_url: body.base_url, api_key: key }) });
  });
  api.delete("/providers/:id", (c) => {
    const id = c.req.param("id");
    const existing = ownProvider(db, id, W(c));
    if (db.select({ id: agents.id }).from(agents).where(and(eq(agents.provider, existing.slug), eq(agents.workspace_id, existing.workspace_id))).get()) {
      throw new HttpError(409, "provider is used by an agent; switch those agents first");
    }
    db.delete(providers).where(eq(providers.id, id)).run();
    return c.json({ ok: true });
  });

  // Task 054: Triggers (webhook / RSS / email) & MCP servers (room-scoped via W(c))
  api.get("/triggers", (c) => c.json({ triggers: hub.triggers.list(W(c), c.req.query("agent_id") || undefined) }));
  api.post("/triggers", async (c) => c.json({ trigger: hub.triggers.create(W(c), await c.req.json()) }, 201));
  api.patch("/triggers/:id", async (c) => c.json({ trigger: hub.triggers.update(W(c), c.req.param("id"), await c.req.json()) }));
  api.delete("/triggers/:id", (c) => {
    hub.triggers.remove(W(c), c.req.param("id"));
    return c.json({ ok: true });
  });
  api.post("/triggers/:id/test", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { payload?: string };
    return c.json(hub.triggers.testFire(W(c), c.req.param("id"), typeof body.payload === "string" ? body.payload : '{"test":true}'), 201);
  });

  api.get("/mcp/servers", (c) => c.json({ servers: hub.mcp.list(W(c)), member_allowlist: c.get("me").role === "owner" ? hub.mcp.getMemberAllowlist() : undefined }));
  api.post("/mcp/servers", async (c) => c.json({ server: hub.mcp.upsert(W(c), await c.req.json()) }, 201));
  api.delete("/mcp/servers/:id", (c) => {
    hub.mcp.remove(W(c), c.req.param("id"));
    return c.json({ ok: true });
  });
  api.post("/mcp/servers/:id/test", async (c) => c.json(await hub.mcp.test(W(c), c.req.param("id"))));
  api.put("/mcp/allowlist", async (c) => {
    if (c.get("me").role !== "owner") throw new HttpError(403, "owner only");
    const { urls } = z.object({ urls: z.array(z.string().max(500)).max(100) }).parse(await c.req.json());
    return c.json({ urls: hub.mcp.setMemberAllowlist(urls) });
  });

  // Task 055: Runner Gmail tool bridge (guarded by runner token + running run + agent tool list)
  // Task 071: the runner that holds the WhatsApp session reports the link state (pairing code, linked…)
  app.post("/api/runner/whatsapp", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const body = z
      .object({
        run_id: z.string(),
        state: z.string().max(20),
        me: z.string().max(40).nullable().optional(),
        code: z.string().max(16).nullable().optional(),
        qr: z.string().max(1000).nullable().optional(),
        error: z.string().max(500).nullable().optional(),
      })
      .parse(await c.req.json());
    hub.whatsapp.report(runner.id, body.run_id, body);
    return c.json({ ok: true });
  });

  // Task 057: Runner -> Hub Kutipan incoming message & worker state bridge
  app.post("/api/runner/kutipan/incoming", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    if (!hub.isOpenWaRunner(runner.id)) throw new HttpError(403, "runner WhatsApp session is not open");
    const body = z
      .object({
        chat_jid: z.string().min(1).max(200),
        is_group: z.boolean(),
        message_id: z.string().max(200),
        message_key: z.record(z.string(), z.unknown()).default({}),
        sender_phone: z.string().max(40).nullable(),
        sender_lid: z.string().max(120).nullable(),
        push_name: z.string().max(120).nullable(),
        text: z.string().max(4000).default(""),
        quoted_id: z.string().max(200).nullable(),
        media: z
          .object({
            content_type: z.string().max(100),
            name: z.string().max(200),
            base64: z.string().max(15_000_000),
            size: z.number().int().nonnegative(),
          })
          .nullable(),
        ts: z.number().default(() => Date.now()),
      })
      .parse(await c.req.json());
    // N11 + 057-review-3 #3: Return 202 immediately and process in a serial queue so order & budgets are preserved
    void hub.kutipan.enqueueIncoming(body);
    return c.json({ ok: true }, 202);
  });

  app.post("/api/runner/kutipan/state", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    if (!hub.isWaCapableRunner(runner.id)) throw new HttpError(403, "runner does not have whatsapp capability");
    const body = z.object({ state: z.string().max(40), deliberate: z.boolean().optional() }).parse(await c.req.json());
    hub.reportWaRunnerState(runner.id, body.state);
    if (body.state === "logged_out" && !body.deliberate && hub.kutipan.telegramNotify) {
      await hub.kutipan.telegramNotify("⚠️ WhatsApp bot telah log keluar (logged_out). Buka Settings → Integrations → WhatsApp untuk paut semula.").catch(() => {});
    }
    return c.json({ ok: true });
  });

  app.post("/api/runner/gmail", async (c) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const runner = token ? db.select().from(runners).where(eq(runners.token_hash, hashToken(token))).get() : undefined;
    if (!runner) throw new HttpError(401, "unauthorized");
    const body = z
      .object({
        run_id: z.string(),
        action: z.enum(["read", "search", "label", "draft_reply"]),
        params: z.record(z.string(), z.unknown()).default({}),
      })
      .parse(await c.req.json());
    const run = getRun(db, body.run_id);
    if (!run || run.runner_id !== runner.id || run.status !== "running") throw new HttpError(404, "run not found");
    const tools = getAgent(db, run.agent_id)?.tools ?? [];
    const needTool = { read: "email_read", search: "email_search", label: "email_label", draft_reply: "email_draft_reply" }[body.action];
    if (!tools.includes(needTool)) throw new HttpError(403, `this agent may not use ${needTool}`);
    const ws = getJob(db, run.job_id)?.workspace_id ?? OWNER_WORKSPACE;
    switch (body.action) {
      case "read":
        return c.json({ data: await hub.gmail.readMessage(ws, String(body.params.id ?? "")) });
      case "search":
        return c.json({ data: await hub.gmail.searchMessages(ws, String(body.params.query ?? ""), Number(body.params.max ?? 10)) });
      case "label":
        return c.json({
          data: await hub.gmail.labelMessage(
            ws,
            String(body.params.id ?? ""),
            Array.isArray(body.params.add) ? (body.params.add as string[]) : [],
            Array.isArray(body.params.remove) ? (body.params.remove as string[]) : [],
          ),
        });
      case "draft_reply":
        return c.json({
          data: await hub.gmail.draftReply(
            ws,
            {
              id: String(body.params.id ?? ""),
              body: String(body.params.body ?? ""),
              to: typeof body.params.to === "string" ? body.params.to : undefined,
              tone: typeof body.params.tone === "string" ? body.params.tone : undefined,
            },
            run.agent_id,
          ),
        });
    }
  });

  // Task 055: Google / Gmail OAuth settings & callback (owner rooms only)
  api.get("/google", (c) => c.json({ google: hub.gmail.status(W(c)) }));
  api.put("/google", async (c) => {
    const body = z.object({ client_id: z.string().min(1).max(200), client_secret: z.string().max(200).optional() }).parse(await c.req.json());
    return c.json({ google: hub.gmail.saveConfig(W(c), body) });
  });
  api.post("/google/connect", (c) => c.json(hub.gmail.startConnect(W(c))));
  api.post("/google/disconnect", async (c) => {
    await hub.gmail.disconnect(W(c));
    return c.json({ ok: true });
  });
  app.get("/api/google/callback", async (c) => {
    const code = c.req.query("code") ?? "";
    const state = c.req.query("state") ?? "";
    if (!code || !state) throw new HttpError(400, "missing code or state");
    const res = await hub.gmail.handleCallback(code, state);
    return c.redirect(`/settings/integrations?gmail=connected&email=${encodeURIComponent(res.email)}`);
  });

  // Public Webhook receiver `/hooks/:id` (Task 054; own Cloudflare Access Bypass app for path `hooks`).
  // Registered BEFORE `app.route("/api", api)`.
  app.post("/hooks/:id", async (c) => {
    const rawBuf = new Uint8Array(await c.req.arrayBuffer());
    const rawBody = new TextDecoder().decode(rawBuf);
    const res = hub.triggers.fireWebhook(c.req.param("id"), {
      rawBody,
      byteLength: rawBuf.byteLength,
      signatureHeader: c.req.header("x-myofis-signature") ?? null,
      timestampHeader: c.req.header("x-myofis-timestamp") ?? null,
      tokenQuery: c.req.query("token") ?? null,
    });
    return c.json({ ok: true, job_id: res.job_id }, 202);
  });

  // Public Link-in-Bio & Short Links under `/l/*` (Task 049; no login, strict CSP, per-IP 60/min rate limit).
  // Registered BEFORE `app.route("/api", api)` so Cloudflare Access Bypass path `l` opens only `/l/*`.
  const bioIp = (c: Context) =>
    c.req.header("cf-connecting-ip")?.trim() ||
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    "127.0.0.1";
  const bio404 = (c: Context) =>
    c.html(
      `<!doctype html><html lang="ms"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tidak dijumpai</title><style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;color:#334155;background:#f8fafc}main{text-align:center;padding:24px}</style></head><body><main><h1>404</h1><p>Pautan tidak dijumpai.</p></main></body></html>`,
      404,
      { "content-security-policy": BIO_CSP_HEADER, "x-content-type-options": "nosniff", "cache-control": "no-store" },
    );
  app.use("/l/*", async (c, next) => {
    if (!hub.bio.checkRateLimit(bioIp(c))) {
      return c.text("Too Many Requests", 429, { "retry-after": "60", "cache-control": "no-store" });
    }
    return next();
  });
  app.get("/l/s/:id", (c) => {
    const target = hub.bio.resolveAndLogShortLink(c.req.param("id"), {
      ip: bioIp(c),
      ua: c.req.header("user-agent") ?? "",
      country: c.req.header("cf-ipcountry") ?? "",
      referer: c.req.header("referer") ?? "",
    });
    if (!target) return bio404(c);
    c.header("cache-control", "no-store");
    c.header("referrer-policy", "no-referrer");
    return c.redirect(target, 302);
  });
  app.get("/l/:slug/img/:n", (c) => {
    const img = hub.bio.readPublicImage(c.req.param("slug"), c.req.param("n"));
    if (!img) return c.text("Not found", 404, { "cache-control": "no-store" });
    return c.body(new Uint8Array(img.bytes), 200, {
      "content-type": img.content_type,
      "x-content-type-options": "nosniff",
      "cache-control": "public, max-age=300",
    });
  });
  app.get("/l/:slug", (c) => {
    const html = hub.bio.renderPublicPage(c.req.param("slug"));
    if (!html) return bio404(c);
    return c.html(html, 200, {
      "content-security-policy": BIO_CSP_HEADER,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
    });
  });

  // A guest's own photobooth print (no login; the key in the link is the secret). Behind Cloudflare Access only
  // /foto gets its own Bypass application; see docs/photobooth.md.
  app.get("/foto/:key", (c) => {
    if (!sharePageLimit()) throw new HttpError(429, "Terlalu ramai serentak, cuba lagi sekejap");
    const r = hub.boothShare.byKey(c.req.param("key"));
    return c.html(renderSharePage(c.req.param("key"), r), r.status === "ready" ? 200 : r.status === "expired" ? 410 : 404, SHARE_PAGE_HEADERS);
  });
  app.get("/foto/:key/gambar.jpg", (c) => {
    if (!sharePageLimit()) throw new HttpError(429, "Terlalu ramai serentak, cuba lagi sekejap");
    const r = hub.boothShare.byKey(c.req.param("key"));
    if (r.status !== "ready") return c.text("Not found", 404, SHARE_PAGE_HEADERS);
    return fileResponse(r.file, "image/jpeg", c.req.header("range"), {
      ...SHARE_PAGE_HEADERS,
      ...(c.req.query("download") === "1" ? { "content-disposition": 'attachment; filename="photobooth.jpg"' } : {}),
    });
  });

  app.route("/api", api);
  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

  // The system overview (SYSTEM.md) as plain text, so the owner can give another AI one link.
  // No login: it is the same text as the public repo, with no secrets. Behind Cloudflare Access,
  // only this path is opened (a Bypass application for /aitext); the rest of the domain stays locked.
  app.get("/aitext", async (c) => {
    const file = Bun.file(config.systemDocPath);
    if (!(await file.exists())) throw new HttpError(404, "not found");
    return c.body(await file.text(), 200, { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "public, max-age=300", "x-robots-tag": "noindex" });
  });

  // Self-contained public Video HD page (no login, no Vite bundle, no /assets).
  app.get("/video-hd/public", (c) => {
    return c.html(renderPublicHdHtml(), 200, {
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
      "cache-control": "no-store",
    });
  });

  // ------------------------------------------------------------ web app (production build)

  if (existsSync(join(config.webDistDir, "index.html"))) {
    const root = config.webDistDir;
    app.use("/*", serveStatic({ root }));
    app.get("*", serveStatic({ path: join(root, "index.html") }));
  } else {
    app.get("/", (c) =>
      c.text("Agent Office hub is running. Web UI not built: run `bun run dev` (Vite on :5180) or `bun run build`."),
    );
  }

  return app;
}

const partQuery = z.object({
  run_id: z.string().optional(),
  /** "1": a clip from the agent's clip folder (the owner's own video): attached to the job, not a render. */
  attach: z.literal("1").optional(),
  name: z.string().max(200).default("video.mp4"),
  total: z.coerce.number().int().positive(),
  offset: z.coerce.number().int().min(0),
});

async function partBytes(c: Context): Promise<Uint8Array> {
  const len = Number(c.req.header("content-length") ?? 0);
  if (len > UPLOAD_PART_BYTES) throw new HttpError(400, "part too large");
  return new Uint8Array(await c.req.arrayBuffer());
}

const publicUpload = (u: { id: string; name: string; content_type: string; size: number }) => ({ id: u.id, name: u.name, content_type: u.content_type, size: u.size });
