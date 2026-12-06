import { lookup } from "node:dns/promises";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, desc, eq, inArray } from "drizzle-orm";
import { extractText, getDocumentProxy } from "unpdf";
import { z } from "zod";
import {
  ExplainerScript,
  RESEARCH_LENGTHS,
  checkFactInPageTexts,
  explainerBrief,
  explainerFromResearch,
  freshFetch,
  pageTextsForMatching,
  parseResearchPaste,
  type ResearchImport,
} from "@agent-office/shared";
import { htmlToText, isPrivateAddress, renderScenePreviewMp4 } from "@agent-office/tools";
import { contentDrafts, events, jobs, runs } from "./db/schema.ts";
import { HttpError } from "./repo.ts";
import { visibleAgents } from "./scope.ts";
import type { Hub } from "./core.ts";

const MAX_VERIFY_BYTES = 2 * 1024 * 1024;
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const VERIFY_TIMEOUT_MS = 15_000;
const MAX_VERIFY_CONCURRENCY = 4;
const MAX_REDIRECT_HOPS = 5;

export interface VerifySourcesOptions {
  /** Test-only override so local fake HTTP servers on 127.0.0.1 can be verified in hub tests. Never exposed over HTTP. */
  allowPrivateForTest?: boolean;
}

export interface FactVerifyResult {
  index: number;
  claim: string;
  value: string;
  source_url: string;
  verified: boolean;
  reason: string | null;
}

export interface FailedFactItem {
  index: number;
  claim: string;
  source_url: string;
  reason: string;
}

export interface VerifySourcesResult {
  research: ResearchImport;
  verified: number;
  failed: FailedFactItem[];
  facts: FactVerifyResult[];
}

type FetchPageResult = { ok: true; texts: string[] } | { ok: false; reason: string };

async function readBytesCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  if (!res.body) {
    const ab = await res.arrayBuffer();
    return new Uint8Array(ab.slice(0, maxBytes));
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remain = maxBytes - total;
      if (remain <= 0) break;
      if (value.byteLength > remain) {
        chunks.push(value.subarray(0, remain));
        total += remain;
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.byteLength;
  }
  return combined;
}

function isPdfMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

async function checkPublicHost(url: URL, allowPrivateForTest: boolean): Promise<string | null> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "page not reachable (only http/https allowed)";
  }
  if (allowPrivateForTest) return null;
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) return "page not reachable";
  const addrs = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addrs.length) return "page not reachable";
  if (addrs.some(isPrivateAddress)) return "page not reachable (private address refused)";
  return null;
}

export async function fetchResearchSource(rawUrl: string, opts: VerifySourcesOptions = {}): Promise<FetchPageResult> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "page not reachable" };
  }
  const allowPrivate = opts.allowPrivateForTest === true;
  let res: Response | null = null;
  try {
    for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
      const denied = await checkPublicHost(url, allowPrivate);
      if (denied) return { ok: false, reason: denied };
      res = await freshFetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
        headers: {
          "user-agent": "AgentOffice/0.2 (research-verify)",
          accept: "text/html,application/pdf,text/plain,application/json,text/markdown;q=0.9,*/*;q=0.1",
        },
      });
      const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (!loc) break;
      try {
        url = new URL(loc, url);
      } catch {
        return { ok: false, reason: "page not reachable" };
      }
      res = null;
    }
    if (!res || !res.ok) return { ok: false, reason: "page not reachable" };
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    const looksPdfType = type.includes("application/pdf");
    const looksTextType = !type || /text\/|json|xml|markdown|xhtml/.test(type);
    const maybeOctetPdf = type.includes("octet-stream");
    if (!looksPdfType && !looksTextType && !maybeOctetPdf) {
      return { ok: false, reason: "page not reachable" };
    }
    const cap = looksPdfType || maybeOctetPdf ? MAX_PDF_BYTES : MAX_VERIFY_BYTES;
    const bytes = await readBytesCapped(res, cap);
    if (looksPdfType || isPdfMagic(bytes)) {
      if (!isPdfMagic(bytes)) return { ok: false, reason: "page not reachable" };
      const pdf = await getDocumentProxy(bytes);
      const extracted = await extractText(pdf, { mergePages: true });
      const pdfText = extracted.text ?? "";
      if (!pdfText.trim()) return { ok: false, reason: "page not reachable" };
      return { ok: true, texts: [pdfText] };
    }
    if (!looksTextType) {
      return { ok: false, reason: "page not reachable" };
    }
    const raw = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, MAX_VERIFY_BYTES));
    const isHtml = type.includes("html") || /^\s*<!doctype|^\s*<html/i.test(raw);
    const texts = isHtml ? pageTextsForMatching(raw, htmlToText(raw, url.toString()).text) : [raw];
    return { ok: true, texts };
  } catch {
    return { ok: false, reason: "page not reachable" };
  }
}

export async function verifyResearchSources(
  research: ResearchImport,
  opts: VerifySourcesOptions = {},
): Promise<VerifySourcesResult> {
  const uniqueUrls = [...new Set(research.fact_sheet.map((f) => f.source_url))];
  const pageCache = new Map<string, FetchPageResult>();

  let cursor = 0;
  const worker = async () => {
    while (true) {
      const i = cursor++;
      if (i >= uniqueUrls.length) return;
      const u = uniqueUrls[i]!;
      pageCache.set(u, await fetchResearchSource(u, opts));
    }
  };
  const workers = Array.from({ length: Math.min(MAX_VERIFY_CONCURRENCY, uniqueUrls.length) }, () => worker());
  await Promise.all(workers);

  const failed: FailedFactItem[] = [];
  const facts: FactVerifyResult[] = [];
  const checkedSheet = research.fact_sheet.map((fact, index) => {
    const fetched = pageCache.get(fact.source_url) ?? { ok: false as const, reason: "page not reachable" };
    if (!fetched.ok) {
      failed.push({ index, claim: fact.claim, source_url: fact.source_url, reason: fetched.reason });
      facts.push({ index, claim: fact.claim, value: fact.value, source_url: fact.source_url, verified: false, reason: fetched.reason });
      return { ...fact, verified: false };
    }
    const match = checkFactInPageTexts(fetched.texts, { quote: fact.quote, value: fact.value });
    if (match.ok) {
      facts.push({ index, claim: fact.claim, value: fact.value, source_url: fact.source_url, verified: true, reason: null });
      return { ...fact, verified: true };
    }
    failed.push({ index, claim: fact.claim, source_url: fact.source_url, reason: match.reason });
    facts.push({ index, claim: fact.claim, value: fact.value, source_url: fact.source_url, verified: false, reason: match.reason });
    return { ...fact, verified: false };
  });

  const verified = checkedSheet.filter((f) => f.verified).length;
  return {
    research: { ...research, fact_sheet: checkedSheet },
    verified,
    failed,
    facts,
  };
}

function pickExplainerAgent(hub: Hub, ws: string) {
  const all = visibleAgents(hub.db, ws).filter((a) => a.enabled && a.tools.includes("save_script_draft"));
  const agent = all.find((a) => a.slug === "cikgu-tech") ?? all[0];
  if (!agent) {
    throw new HttpError(
      409,
      "Tiada ejen aktif yang boleh buat skrip video. Aktifkan Cikgu Tech dan pastikan dia ada alat save_script_draft.",
    );
  }
  return agent;
}

type ResearchLength = (typeof RESEARCH_LENGTHS)[number];
const ResearchLengthSchema = z.union(
  RESEARCH_LENGTHS.map((n) => z.literal(n)) as unknown as [
    z.ZodLiteral<ResearchLength>,
    z.ZodLiteral<ResearchLength>,
    ...z.ZodLiteral<ResearchLength>[],
  ],
);

export const ExplainerImportBody = z.object({
  text: z.string().min(1, "Sila tampal hasil research dulu.").max(200_000, "Teks research terlalu panjang (had 200 KB)."),
  length_s: ResearchLengthSchema.default(60),
  format: z.enum(["short", "story"]).optional(),
  theme: z.enum(["glow", "paper", "clean"]).optional(),
  voice: z.string().trim().max(120).optional(),
  project_id: z.string().trim().max(64).nullish(),
  tiktok_account: z.string().trim().max(120).nullish(),
});

export const ExplainerStartBody = z.object({
  topic: z.string().trim().max(200).optional(),
  trending: z.boolean().optional(),
  length_s: z.union([z.literal(30), z.literal(60), z.literal(90)]).default(60),
  style: z.literal("2d").default("2d"),
  format: z.enum(["short", "story"]).optional(),
  theme: z.enum(["glow", "paper", "clean"]).optional(),
  voice: z.string().trim().max(120).optional(),
  project_id: z.string().trim().max(64).nullish(),
  tiktok_account: z.string().trim().max(120).nullish(),
  notes: z.string().trim().max(500).optional(),
});

export async function importExplainerResearch(
  hub: Hub,
  ws: string,
  rawBody: unknown,
  opts: VerifySourcesOptions = {},
): Promise<
  | { status: 201; body: { job_id: string; verified: number; failed: FailedFactItem[]; facts: FactVerifyResult[] } }
  | { status: 422; body: { error: string; verified: number; failed: FailedFactItem[]; facts: FactVerifyResult[] } }
> {
  const body = ExplainerImportBody.parse(rawBody);
  const parsed = parseResearchPaste(body.text);
  if (!parsed.ok) throw new HttpError(400, parsed.error);

  const agent = pickExplainerAgent(hub, ws);
  const checked = await verifyResearchSources(parsed.data, opts);

  if (checked.verified < 2) {
    return {
      status: 422,
      body: {
        error: `Hanya ${checked.verified} fakta berjaya disahkan dari sumber (perlu sekurang-kurangnya 2 fakta disahkan). Semak pautan/petikan di bawah dan cuba lagi.`,
        verified: checked.verified,
        failed: checked.failed,
        facts: checked.facts,
      },
    };
  }

  const brief = explainerFromResearch(checked.research, {
    length_s: body.length_s,
    format: body.format,
    theme: body.theme,
    voice: body.voice || undefined,
  });

  const job = hub.createJob(
    {
      agent_id: agent.id,
      project_id: body.project_id || null,
      type: "explainer_daily",
      title: checked.research.topic.slice(0, 200),
      input: {
        text: brief,
        research: checked.research,
        ...(body.format ? { format: body.format } : {}),
        ...(body.theme ? { theme: body.theme } : {}),
        explainer_request: {
          mode: "import",
          topic: checked.research.topic,
          length_s: body.length_s,
          style: "2d",
          format: body.format ?? "short",
          theme: body.theme,
          voice: body.voice || undefined,
          project_id: body.project_id || null,
          tiktok_account: body.tiktok_account || null,
        },
        ...(body.tiktok_account ? { tiktok_account: body.tiktok_account } : {}),
        ...(body.voice ? { voice: body.voice } : {}),
      },
      trigger: "manual",
    },
    ws,
  );

  return {
    status: 201,
    body: {
      job_id: job.id,
      verified: checked.verified,
      failed: checked.failed,
      facts: checked.facts,
    },
  };
}

export function startExplainerRequest(hub: Hub, ws: string, rawBody: unknown): { job_id: string } {
  const body = ExplainerStartBody.parse(rawBody);
  const hasTopic = Boolean(body.topic && body.topic.trim().length > 0);
  const isTrending = body.trending === true;
  if (hasTopic === isTrending) {
    throw new HttpError(400, "Sila isi topik ATAU pilih 'Cari topik trending' (pilih satu sahaja).");
  }

  const agent = pickExplainerAgent(hub, ws);
  const brief = explainerBrief({
    topic: hasTopic ? body.topic : undefined,
    trending: isTrending,
    length_s: body.length_s,
    style: body.style,
    format: body.format,
    theme: body.theme,
    voice: body.voice || undefined,
    notes: body.notes || undefined,
  });

  const job = hub.createJob(
    {
      agent_id: agent.id,
      project_id: body.project_id || null,
      type: "explainer_daily",
      title: (isTrending ? "Topik trending" : body.topic!).slice(0, 200),
      input: {
        text: brief,
        ...(body.format ? { format: body.format } : {}),
        ...(body.theme ? { theme: body.theme } : {}),
        explainer_request: {
          mode: "auto",
          topic: hasTopic ? body.topic : undefined,
          trending: isTrending,
          length_s: body.length_s,
          style: body.style,
          format: body.format ?? "short",
          theme: body.theme,
          voice: body.voice || undefined,
          project_id: body.project_id || null,
          tiktok_account: body.tiktok_account || null,
          notes: body.notes || undefined,
        },
        ...(body.tiktok_account ? { tiktok_account: body.tiktok_account } : {}),
        ...(body.voice ? { voice: body.voice } : {}),
      },
      trigger: "manual",
    },
    ws,
  );

  return { job_id: job.id };
}

export type ExplainerStep =
  | "research"
  | "script_review"
  | "rendering"
  | "video_review"
  | "done"
  | "failed"
  | "stopped";

const STOPPED_OUTCOMES = new Set(["step_limit", "token_limit", "time_limit", "stuck", "cancelled"]);

/** Task 085: Use structured run.outcome first; fall back to status only for legacy runs with null outcome. */
function isStoppedRun(run: { status?: string | null; outcome?: string | null } | null | undefined): boolean {
  if (!run) return false;
  if (run.outcome) return STOPPED_OUTCOMES.has(run.outcome);
  return run.status === "cancelled";
}

function stoppedOutcomeLabel(outcome: string | null | undefined): string {
  switch (outcome) {
    case "step_limit":
      return "Larian dihentikan kerana mencapai had langkah.";
    case "token_limit":
      return "Larian dihentikan kerana mencapai had token.";
    case "time_limit":
      return "Larian dihentikan kerana mencapai had masa.";
    case "stuck":
      return "Larian dihentikan kerana ejen tersangkut.";
    default:
      return "Larian dihentikan.";
  }
}

/** R4 (081-review): Retry a failed/stopped explainer request keeping the root job's research & brief on the same card. */
export function retryExplainerRequest(hub: Hub, ws: string, jobId: string): { job_id: string } {
  const job = hub.db
    .select()
    .from(jobs)
    .where(and(eq(jobs.id, jobId), eq(jobs.workspace_id, ws), eq(jobs.type, "explainer_daily")))
    .get();
  if (!job) throw new HttpError(404, "Permintaan video tidak ditemui.");

  const rootId =
    typeof job.input?.explainer_root_job_id === "string" && job.input.explainer_root_job_id
      ? job.input.explainer_root_job_id
      : job.id;
  const rootJob =
    rootId !== job.id
      ? hub.db
          .select()
          .from(jobs)
          .where(and(eq(jobs.id, rootId), eq(jobs.workspace_id, ws), eq(jobs.type, "explainer_daily")))
          .get() ?? job
      : job;

  const rootInput = (rootJob.input ?? {}) as Record<string, unknown>;
  // 081-review-2 L1: carry the chain's highest script_round so retry cannot reset the 3-round revision cap.
  const chainJobs = hub.db
    .select({ id: jobs.id, input: jobs.input })
    .from(jobs)
    .where(and(eq(jobs.workspace_id, ws), eq(jobs.type, "explainer_daily")))
    .all()
    .filter((j) => {
      if (j.id === rootId) return true;
      const inp = j.input as Record<string, unknown> | null;
      return inp?.explainer_root_job_id === rootId;
    });
  let maxRound = 1;
  for (const j of chainJobs) {
    const r = Number((j.input as Record<string, unknown> | null)?.script_round ?? 1);
    if (Number.isFinite(r) && r > maxRound) maxRound = r;
  }

  const newInput: Record<string, unknown> = {
    text: rootInput.text,
    explainer_root_job_id: rootId,
    ...(maxRound > 1 ? { script_round: maxRound } : {}),
    ...(rootInput.format !== undefined ? { format: rootInput.format } : {}),
    ...(rootInput.theme !== undefined ? { theme: rootInput.theme } : {}),
    ...(rootInput.research !== undefined ? { research: rootInput.research } : {}),
    ...(rootInput.explainer_request !== undefined ? { explainer_request: rootInput.explainer_request } : {}),
    ...(rootInput.voice !== undefined ? { voice: rootInput.voice } : {}),
    ...(rootInput.tiktok_account !== undefined ? { tiktok_account: rootInput.tiktok_account } : {}),
  };

  const created = hub.createJob(
    {
      agent_id: rootJob.agent_id,
      project_id: rootJob.project_id,
      type: "explainer_daily",
      title: rootJob.title,
      input: newInput,
      trigger: "manual",
    },
    ws,
  );
  return { job_id: created.id };
}

export function listExplainerRequests(hub: Hub, ws: string) {
  const jobRows = hub.db
    .select()
    .from(jobs)
    .where(and(eq(jobs.workspace_id, ws), eq(jobs.type, "explainer_daily")))
    .orderBy(desc(jobs.created_at))
    .limit(200)
    .all();

  if (!jobRows.length) return [];

  // R3 (081-review): Group jobs by explainer_root_job_id ?? id so revisions & retries stay on ONE card (last 30 roots).
  const groupOrder: string[] = [];
  const groups = new Map<string, typeof jobRows>();
  for (const j of jobRows) {
    const rootId =
      typeof j.input?.explainer_root_job_id === "string" && j.input.explainer_root_job_id
        ? j.input.explainer_root_job_id
        : j.id;
    let arr = groups.get(rootId);
    if (!arr) {
      if (groupOrder.length >= 30) continue;
      arr = [];
      groups.set(rootId, arr);
      groupOrder.push(rootId);
    }
    arr.push(j);
  }

  const keptJobs = groupOrder.flatMap((id) => groups.get(id)!);
  const jobIds = keptJobs.map((j) => j.id);
  const runRows = hub.db
    .select()
    .from(runs)
    .where(inArray(runs.job_id, jobIds))
    .orderBy(desc(runs.started_at))
    .all();

  const runsByJob = new Map<string, typeof runRows>();
  for (const r of runRows) {
    const arr = runsByJob.get(r.job_id) ?? [];
    arr.push(r);
    runsByJob.set(r.job_id, arr);
  }

  // Load recent drafts in this workspace to link scripts & rendered videos without N+1 queries.
  const wsDrafts = hub.db
    .select()
    .from(contentDrafts)
    .where(eq(contentDrafts.workspace_id, ws))
    .orderBy(desc(contentDrafts.created_at))
    .limit(300)
    .all();

  const renderJobIds = new Set<string>();
  for (const d of wsDrafts) {
    if (d.kind === "video_script" && d.meta?.render_job_id) {
      renderJobIds.add(d.meta.render_job_id);
    }
  }
  const renderJobRows = renderJobIds.size
    ? hub.db.select().from(jobs).where(inArray(jobs.id, [...renderJobIds])).all()
    : [];
  const renderJobMap = new Map(renderJobRows.map((j) => [j.id, j]));

  const renderRunRows = renderJobIds.size
    ? hub.db.select().from(runs).where(inArray(runs.job_id, [...renderJobIds])).orderBy(desc(runs.started_at)).all()
    : [];
  const latestRenderRunByJob = new Map<string, (typeof renderRunRows)[number]>();
  for (const r of renderRunRows) {
    if (!latestRenderRunByJob.has(r.job_id)) latestRenderRunByJob.set(r.job_id, r);
  }

  // Resolve run errors from live store state, falling back to failure/cancel events in DB.
  const allRunIds = [...new Set([...runRows.map((r) => r.id), ...renderRunRows.map((r) => r.id)])];
  const runErrorMap = new Map<string, string>();
  for (const rid of allRunIds) {
    const stateErr = hub.store.state.runs[rid]?.error;
    if (stateErr) runErrorMap.set(rid, stateErr);
  }
  const missingErrRunIds = allRunIds.filter((rid) => !runErrorMap.has(rid));
  if (missingErrRunIds.length) {
    const errEvents = hub.db
      .select({ run_id: events.run_id, type: events.type, payload: events.payload })
      .from(events)
      .where(and(inArray(events.run_id, missingErrRunIds), inArray(events.type, ["run.failed", "job.cancelled"])))
      .orderBy(desc(events.id))
      .all();
    for (const ev of errEvents) {
      if (!ev.run_id || runErrorMap.has(ev.run_id)) continue;
      const p = ev.payload as Record<string, unknown> | null;
      const msg =
        (typeof p?.error === "string" && p.error.trim()) ||
        (typeof p?.reason === "string" && p.reason.trim()) ||
        "";
      if (msg) runErrorMap.set(ev.run_id, msg);
    }
  }
  const runError = (rid: string | null | undefined): string | null => (rid ? runErrorMap.get(rid) ?? null : null);

  return groupOrder.map((rootId) => {
    const chainJobs = groups.get(rootId)!; // newest first
    const job = chainJobs[0]!;
    const rootJob = chainJobs.find((j) => j.id === rootId) ?? chainJobs[chainJobs.length - 1]!;

    const jobRuns = runsByJob.get(job.id) ?? [];
    const latestRun = jobRuns[0] ?? null;
    const jobRunIds = new Set(jobRuns.map((r) => r.id));

    // Look for a script draft produced by the newest job in the chain.
    const scriptDraft =
      wsDrafts.find(
        (d) =>
          d.kind === "video_script" &&
          (d.meta?.explainer_job_id === job.id || (d.run_id !== null && jobRunIds.has(d.run_id))),
      ) ?? null;

    const renderJob = scriptDraft?.meta?.render_job_id ? renderJobMap.get(scriptDraft.meta.render_job_id) ?? null : null;
    const renderRun = renderJob ? latestRenderRunByJob.get(renderJob.id) ?? null : null;

    const videoDraft =
      (scriptDraft
        ? wsDrafts.find(
            (d) =>
              d.kind === "video" &&
              (d.meta?.script_draft_id === scriptDraft.id || (renderRun && d.run_id === renderRun.id)),
          )
        : wsDrafts.find((d) => d.kind === "video" && d.run_id !== null && jobRunIds.has(d.run_id))) ?? null;

    const reqMeta = ((rootJob.input?.explainer_request && typeof rootJob.input.explainer_request === "object"
      ? rootJob.input.explainer_request
      : job.input?.explainer_request && typeof job.input.explainer_request === "object"
        ? job.input.explainer_request
        : null) as Record<string, unknown> | null);
    const researchMeta = ((rootJob.input?.research && typeof rootJob.input.research === "object"
      ? rootJob.input.research
      : job.input?.research && typeof job.input.research === "object"
        ? job.input.research
        : null) as Record<string, unknown> | null);

    const topic =
      (typeof reqMeta?.topic === "string" && reqMeta.topic.trim()) ||
      (typeof researchMeta?.topic === "string" && researchMeta.topic.trim()) ||
      rootJob.title ||
      scriptDraft?.title ||
      job.title;

    const round =
      typeof job.input?.script_round === "number" && job.input.script_round >= 1
        ? job.input.script_round
        : typeof scriptDraft?.meta?.script_round === "number" && scriptDraft.meta.script_round >= 1
          ? scriptDraft.meta.script_round
          : 1;

    let step: ExplainerStep = "research";
    let error: string | null = null;

    if (videoDraft) {
      if (videoDraft.status === "draft") {
        step = "video_review";
      } else if (videoDraft.status === "approved" || videoDraft.status === "edited" || videoDraft.status === "published") {
        step = "done";
      } else {
        step = "failed";
        error = videoDraft.publish_error || "Video ditolak oleh pemilik.";
      }
    } else if (renderJob) {
      const renderErr = runError(renderRun?.id);
      if (renderJob.status === "queued" || renderJob.status === "running") {
        step = "rendering";
      } else if (renderJob.status === "cancelled" || isStoppedRun(renderRun)) {
        step = "stopped";
        error = renderErr || scriptDraft?.publish_error || stoppedOutcomeLabel(renderRun?.outcome);
      } else if (renderJob.status === "failed") {
        step = "failed";
        error = renderErr || scriptDraft?.publish_error || "Render video gagal.";
      } else {
        step = "failed";
        error = scriptDraft?.publish_error || "Render selesai tetapi tiada draf video ditemui.";
      }
    } else if (scriptDraft) {
      if (scriptDraft.status === "draft") {
        step = "script_review";
      } else if (scriptDraft.status === "approved" || scriptDraft.status === "edited" || scriptDraft.status === "published") {
        if (scriptDraft.publish_error) {
          step = "failed";
          error = scriptDraft.publish_error;
        } else {
          step = "rendering";
        }
      } else {
        step = "failed";
        error =
          round >= 3
            ? "Had maksimum 3 pusingan semakan skrip untuk topik ini telah dicapai — topik dihentikan."
            : "Skrip ditolak oleh pemilik.";
      }
    } else {
      const latestErr = runError(latestRun?.id);
      if (job.status === "queued" || job.status === "running") {
        step = "research";
      } else if (job.status === "cancelled" || isStoppedRun(latestRun)) {
        step = "stopped";
        error = latestErr || stoppedOutcomeLabel(latestRun?.outcome);
      } else if (job.status === "failed") {
        step = "failed";
        error = latestErr || "Larian gagal sebelum skrip disimpan.";
      } else {
        step = "failed";
        error = latestErr || "Ejen selesai tetapi tiada draf skrip disimpan.";
      }
    }

    return {
      job_id: job.id,
      root_job_id: rootId,
      round,
      revising: step === "research" && round > 1,
      topic,
      created_at: rootJob.created_at,
      step,
      run_id: renderRun?.id ?? latestRun?.id ?? null,
      run_outcome: renderRun?.outcome ?? latestRun?.outcome ?? null,
      script_run_id: latestRun?.id ?? null,
      render_run_id: renderRun?.id ?? null,
      error,
      request: reqMeta,
      script_draft_id: scriptDraft?.id ?? null,
      video_draft_id: videoDraft?.id ?? null,
      script_draft: scriptDraft
        ? {
            id: scriptDraft.id,
            status: scriptDraft.status,
            title: scriptDraft.title,
            body: scriptDraft.body,
            publish_error: scriptDraft.publish_error,
            meta: scriptDraft.meta,
          }
        : null,
      video_draft: videoDraft
        ? {
            id: videoDraft.id,
            status: videoDraft.status,
            title: videoDraft.title,
            body: videoDraft.body,
            publish_at: videoDraft.publish_at,
            published_url: videoDraft.published_url,
            publish_error: videoDraft.publish_error,
            video_upload_id: videoDraft.meta?.video_upload_id ?? null,
            render_mode: videoDraft.meta?.render_mode ?? null,
            has_voice: videoDraft.meta?.has_voice ?? null,
          }
        : null,
    };
  });
}

let previewInFlight = false;

/** Task 086: Render Scene 1 only (<= 5 s, silent) for the "Pratonton gerakan" button on script-review cards. */
export async function previewExplainerMotion(
  hub: Hub,
  ws: string,
  draftId: string,
  opts: { signal?: AbortSignal } = {},
): Promise<{ upload_id: string; render_mode: "hyperframes" | "frames" | "static"; duration: number }> {
  if (previewInFlight) {
    throw new HttpError(429, "Pratonton lain sedang berjalan. Sila tunggu sebentar dan cuba lagi.");
  }
  const row = hub.db
    .select()
    .from(contentDrafts)
    .where(and(eq(contentDrafts.id, draftId), eq(contentDrafts.workspace_id, ws), eq(contentDrafts.kind, "video_script")))
    .get();
  if (!row) throw new HttpError(404, "Draf skrip tidak ditemui.");
  const parsed = ExplainerScript.safeParse(row.meta?.script);
  if (!parsed.success || !parsed.data.scenes.length) {
    throw new HttpError(400, "Draf skrip ini tidak mempunyai babak visual untuk pratonton.");
  }
  const scene1 = parsed.data.scenes[0]!;
  const dir = mkdtempSync(join(tmpdir(), "myofis-preview-"));
  const outMp4 = join(dir, "preview-scene-1.mp4");
  previewInFlight = true;
  try {
    const res = await renderScenePreviewMp4({
      scene: scene1,
      workDir: dir,
      outMp4,
      duration: 4.5,
      signal: opts.signal,
    });
    const bytes = new Uint8Array(readFileSync(res.mp4Path));
    const saved = hub.publisher.saveUpload(`pratonton-${draftId.slice(-6)}.mp4`, "video/mp4", bytes, ws);
    return { upload_id: saved.id, render_mode: res.renderMode, duration: res.duration };
  } finally {
    previewInFlight = false;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}
