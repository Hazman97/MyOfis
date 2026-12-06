import { readFileSync } from "node:fs";
import { join } from "node:path";
import { and, desc, eq, gte } from "drizzle-orm";
import {
  ResearchImport,
  dayKey,
  explainerFromResearch,
  type ReceiptExtraction,
  type RunOutcome,
} from "@agent-office/shared";
import type { Hub } from "./core.ts";
import { agents, canaryResults, contentDrafts, jobs, projects, runs, settings, workspaces } from "./db/schema.ts";
import { newId } from "./repo.ts";
import { OWNER_WORKSPACE, roomBudgetLeft } from "./scope.ts";

export const CANARY_WORKSPACE = "ws_canary";
export const CANARY_PROJECT_ID = "prj_canary";
export const CANARY_CRON = "30 4 * * *"; // 04:30 Asia/Kuala_Lumpur daily
export const CANARY_PER_JOB_TOKEN_CAP = 40_000;
export const CANARY_DAILY_BUDGET = 140_000; // < 150k tokens/day
export const CANARY_ENABLED_KEY = "canary.enabled";
export const CANARY_RECEIPT_FIXTURE_PATH = join(import.meta.dir, "fixtures", "canary-receipt.png");

export const CANARY_C3_EXPECTED = {
  amount: 14.14,
  ref_no: "CANARY20261205",
} as const;

export const CANARY_C1_RESEARCH: ResearchImport = ResearchImport.parse({
  topic: "Program Solar Kediaman Contoh 2026",
  fact_sheet: [
    {
      claim: "Kapasiti solar kediaman contoh mencecah 420 MW pada tahun 2026",
      value: "420 MW",
      title: "Laporan Tenaga Contoh 2026",
      source_url: "https://example.gov.my/statistik-solar-2026",
      quote: "Kapasiti solar kediaman contoh mencecah 420 MW pada tahun 2026",
      verified: true,
    },
    {
      claim: "Rebat pemasangan panel solar contoh ialah RM4,000 setiap rumah",
      value: "RM4,000",
      title: "Insentif Tenaga Hijau Contoh",
      source_url: "https://example.gov.my/insentif-tenaga-2026",
      quote: "Rebat pemasangan panel solar contoh ialah RM4,000 setiap rumah",
      verified: true,
    },
    {
      claim: "Purata penjimatan bil elektrik bulanan dianggarkan 35 peratus",
      value: "35%",
      title: "Panduan Grid Hijau Contoh",
      source_url: "https://example.gov.my/grid-hijau-2026",
      quote: "Purata penjimatan bil elektrik bulanan dianggarkan 35 peratus",
      verified: true,
    },
  ],
});

export const CANARY_C1_ALLOWED_URLS = new Set(CANARY_C1_RESEARCH.fact_sheet.map((f) => f.source_url));

export const CANARY_C2_BRIEF = [
  "Tulis SATU draf hantaran media sosial ringkas (Bahasa Melayu) untuk jenama contoh 'Kedai Kopi Contoh'.",
  "Fokus: promosi kopi latte ais RM8 setiap pagi Jumaat (8 pagi – 11 pagi) di cawangan contoh.",
  "Simpan draf menggunakan tool save_draft untuk projek canary dan berhenti segera selepas berjaya.",
].join("\n");

export interface CanaryDef {
  id: "c1_explainer_script" | "c2_marketing_draft" | "c3_receipt_reader";
  short_id: "C1" | "C2" | "C3";
  label: string;
  token_cap: number;
}

export const CANARY_DEFINITIONS: readonly CanaryDef[] = [
  { id: "c1_explainer_script", short_id: "C1", label: "Skrip Explainer (C1)", token_cap: CANARY_PER_JOB_TOKEN_CAP },
  { id: "c2_marketing_draft", short_id: "C2", label: "Draf Pemasaran (C2)", token_cap: CANARY_PER_JOB_TOKEN_CAP },
  { id: "c3_receipt_reader", short_id: "C3", label: "Baca Resit Kutipan (C3)", token_cap: 15_000 },
] as const;

export interface CanaryRunRecord {
  id: string;
  canary_id: CanaryDef["id"];
  status: "pass" | "fail" | "skipped";
  reason: string;
  run_id: string | null;
  duration_ms: number;
  tokens: number;
  created_at: string;
}

/** Pure evaluator for C1: completed outcome, video_script draft saved, all fact_sheet source_urls from fixture. */
export function evaluateC1(input: {
  outcome: RunOutcome | null;
  timedOut?: boolean;
  drafts: readonly { kind: string; meta?: { fact_sheet?: { source_url?: string | null }[] } | null }[];
}): { pass: boolean; reason: string } {
  if (input.timedOut) return { pass: false, reason: "tamat masa (melebihi 10 minit)" };
  if (input.outcome !== "completed") return { pass: false, reason: `larian tidak selesai (${input.outcome ?? "tiada outcome"})` };
  const script = input.drafts.find((d) => d.kind === "video_script");
  if (!script) return { pass: false, reason: "tiada draf video_script disimpan" };
  const sheet = script.meta?.fact_sheet ?? [];
  // 085-review L3: Require >= 1 fact with a source_url from the fixture
  const validFixtureFacts = sheet.filter((f) => Boolean(f.source_url && CANARY_C1_ALLOWED_URLS.has(f.source_url)));
  if (validFixtureFacts.length < 1) {
    return { pass: false, reason: "fact_sheet kosong atau tiada sumber fixture yang sah" };
  }
  for (const f of sheet) {
    if (f.source_url && !CANARY_C1_ALLOWED_URLS.has(f.source_url)) {
      return { pass: false, reason: `sumber luar fixture digunakan: ${f.source_url}` };
    }
  }
  return { pass: true, reason: "skrip disimpan dengan fakta fixture" };
}

/** Pure evaluator for C2: completed outcome and at least one draft saved. */
export function evaluateC2(input: {
  outcome: RunOutcome | null;
  timedOut?: boolean;
  draftCount: number;
}): { pass: boolean; reason: string } {
  if (input.timedOut) return { pass: false, reason: "tamat masa (melebihi 10 minit)" };
  if (input.outcome !== "completed") return { pass: false, reason: `larian tidak selesai (${input.outcome ?? "tiada outcome"})` };
  if (input.draftCount < 1) return { pass: false, reason: "tiada draf disimpan" };
  return { pass: true, reason: "draf pemasaran disimpan" };
}

/** Pure evaluator for C3: amount and ref_no extracted correctly from fixture receipt. */
export function evaluateC3(extracted: ReceiptExtraction | null | undefined): { pass: boolean; reason: string } {
  if (!extracted) return { pass: false, reason: "tiada hasil bacaan resit" };
  const amtOk = typeof extracted.amount === "number" && Math.abs(extracted.amount - CANARY_C3_EXPECTED.amount) <= 0.01;
  const refOk =
    typeof extracted.ref_no === "string" &&
    extracted.ref_no.replace(/\s+/g, "").toUpperCase().includes(CANARY_C3_EXPECTED.ref_no);
  if (!amtOk && !refOk) {
    return { pass: false, reason: `jumlah (${extracted.amount ?? "null"}) & rujukan (${extracted.ref_no ?? "null"}) tidak sepadan` };
  }
  if (!amtOk) return { pass: false, reason: `jumlah tidak sepadan: dapat ${extracted.amount ?? "null"}, patut ${CANARY_C3_EXPECTED.amount}` };
  if (!refOk) return { pass: false, reason: `nombor rujukan tidak sepadan: dapat ${extracted.ref_no ?? "null"}, patut ${CANARY_C3_EXPECTED.ref_no}` };
  return { pass: true, reason: "jumlah & rujukan tepat" };
}

export class CanaryService {
  /** Wired by server.ts; tests can replace with a spy. */
  telegramNotify: ((text: string) => Promise<void>) | null = null;
  /** Default 10 minutes per job; tests can lower this. */
  jobTimeoutMs = 10 * 60_000;
  /** Exposed by server.ts so UI & tests can inspect next scheduled run. */
  nextRunAt: (() => string | null) | null = null;

  #running = false;

  constructor(private readonly hub: Hub) {}

  isEnabled(): boolean {
    const row = this.hub.db.select().from(settings).where(eq(settings.key, CANARY_ENABLED_KEY)).get();
    if (typeof row?.value === "boolean") return row.value;
    const env = (process.env.CANARY_ENABLED ?? "").trim().toLowerCase();
    if (env === "false" || env === "0" || env === "off") return false;
    return true;
  }

  setEnabled(enabled: boolean): boolean {
    this.hub.db
      .insert(settings)
      .values({ key: CANARY_ENABLED_KEY, value: enabled })
      .onConflictDoUpdate({ target: settings.key, set: { value: enabled } })
      .run();
    return enabled;
  }

  /** Ensure the hidden canary workspace and its non-publishable fixture project exist. */
  ensureWorkspace(): void {
    this.hub.db
      .insert(workspaces)
      .values({
        id: CANARY_WORKSPACE,
        name: "Canary (Internal)",
        kind: "room",
        daily_token_budget: CANARY_DAILY_BUDGET,
      })
      .onConflictDoNothing()
      .run();
    this.hub.db
      .insert(projects)
      .values({
        id: CANARY_PROJECT_ID,
        workspace_id: CANARY_WORKSPACE,
        slug: "canary-fixture",
        name: "Projek Canary (Contoh)",
        live_url: null,
        repo_url: null,
        publish: null,
        enabled: true,
      })
      .onConflictDoNothing()
      .run();
  }

  /** Tokens already used by canary results today (KL day). */
  tokensUsedToday(now = new Date()): number {
    const today = dayKey(now.toISOString());
    const since = new Date(`${today}T00:00:00+08:00`).toISOString();
    const rows = this.hub.db
      .select({ tokens: canaryResults.tokens })
      .from(canaryResults)
      .where(gte(canaryResults.created_at, since))
      .all();
    return rows.reduce((sum, r) => sum + (r.tokens ?? 0), 0);
  }

  #hasBudget(cap: number, now = new Date()): boolean {
    const roomLeft = roomBudgetLeft(this.hub.db, CANARY_WORKSPACE);
    if (roomLeft !== null && roomLeft < cap) return false;
    const usedToday = this.tokensUsedToday(now);
    return usedToday + cap <= CANARY_DAILY_BUDGET;
  }

  #previousNonSkipped(canaryId: string): { status: "pass" | "fail" } | null {
    const rows = this.hub.db
      .select({ status: canaryResults.status })
      .from(canaryResults)
      .where(eq(canaryResults.canary_id, canaryId))
      .orderBy(desc(canaryResults.created_at))
      .limit(20)
      .all();
    for (const r of rows) {
      if (r.status === "pass" || r.status === "fail") return { status: r.status };
    }
    return null;
  }

  async #record(
    def: CanaryDef,
    status: "pass" | "fail" | "skipped",
    reason: string,
    extra: { run_id?: string | null; duration_ms?: number; tokens?: number; now?: Date } = {},
  ): Promise<CanaryRunRecord> {
    const prev = this.#previousNonSkipped(def.id);
    const createdAt = (extra.now ?? new Date()).toISOString();
    const row = this.hub.db
      .insert(canaryResults)
      .values({
        id: newId("cnr"),
        canary_id: def.id,
        status,
        reason,
        run_id: extra.run_id ?? null,
        duration_ms: Math.max(0, Math.round(extra.duration_ms ?? 0)),
        tokens: Math.max(0, Math.round(extra.tokens ?? 0)),
        created_at: createdAt,
      })
      .returning()
      .get();

    // Telegram ONLY on fail, or on first pass after a fail ("C1 pulih")
    if (this.telegramNotify) {
      if (status === "fail") {
        await this.telegramNotify(`🔴 Canary ${def.short_id} gagal: ${reason}`).catch(() => {});
      } else if (status === "pass" && prev?.status === "fail") {
        await this.telegramNotify(`✅ ${def.short_id} pulih (${reason})`).catch(() => {});
      }
    }

    return {
      id: row.id,
      canary_id: def.id,
      status: row.status,
      reason: row.reason,
      run_id: row.run_id,
      duration_ms: row.duration_ms,
      tokens: row.tokens,
      created_at: row.created_at,
    };
  }

  async #waitForJob(jobId: string, timeoutMs: number): Promise<{
    runId: string | null;
    outcome: RunOutcome | null;
    tokens: number;
    timedOut: boolean;
  }> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const job = this.hub.db.select().from(jobs).where(eq(jobs.id, jobId)).get();
      if (!job) return { runId: null, outcome: "failed", tokens: 0, timedOut: false };
      if (job.status === "done" || job.status === "failed" || job.status === "cancelled") {
        const run = this.hub.db
          .select()
          .from(runs)
          .where(eq(runs.job_id, jobId))
          .orderBy(desc(runs.started_at))
          .get();
        return {
          runId: run?.id ?? null,
          outcome: (run?.outcome as RunOutcome | null) ?? (job.status === "done" ? "completed" : job.status === "cancelled" ? "cancelled" : "failed"),
          tokens: (run?.tokens_in ?? 0) + (run?.tokens_out ?? 0),
          timedOut: false,
        };
      }
      await Bun.sleep(150);
    }
    this.hub.cancelJob(jobId, "canary timeout");
    const run = this.hub.db.select().from(runs).where(eq(runs.job_id, jobId)).orderBy(desc(runs.started_at)).get();
    return {
      runId: run?.id ?? null,
      outcome: "time_limit",
      tokens: (run?.tokens_in ?? 0) + (run?.tokens_out ?? 0),
      timedOut: true,
    };
  }

  async runAll(opts: { force?: boolean; now?: Date; ids?: CanaryDef["id"][] } = {}): Promise<CanaryRunRecord[]> {
    if (!opts.force && !this.isEnabled()) return [];
    if (this.#running) return [];
    this.#running = true;
    const now = opts.now ?? new Date();
    const out: CanaryRunRecord[] = [];
    try {
      this.ensureWorkspace();
      const wanted = opts.ids?.length ? CANARY_DEFINITIONS.filter((d) => opts.ids!.includes(d.id)) : CANARY_DEFINITIONS;

      for (const def of wanted) {
        if (!this.#hasBudget(def.token_cap, now)) {
          out.push(await this.#record(def, "skipped", "skipped: budget", { now }));
          continue;
        }
        if (def.id === "c1_explainer_script") {
          out.push(await this.#runC1(def, now));
        } else if (def.id === "c2_marketing_draft") {
          out.push(await this.#runC2(def, now));
        } else if (def.id === "c3_receipt_reader") {
          out.push(await this.#runC3(def, now));
        }
      }
      return out;
    } finally {
      this.#running = false;
    }
  }

  async #runC1(def: CanaryDef, now: Date): Promise<CanaryRunRecord> {
    const started = Date.now();
    const ownerAgents = this.hub.db
      .select()
      .from(agents)
      .where(and(eq(agents.workspace_id, OWNER_WORKSPACE), eq(agents.enabled, true)))
      .all();
    const agent =
      ownerAgents.find((a) => a.slug === "cikgu-tech" && a.tools.includes("save_script_draft")) ??
      ownerAgents.find((a) => a.tools.includes("save_script_draft"));
    if (!agent) {
      return this.#record(def, "fail", "tiada ejen aktif dengan tool save_script_draft", { duration_ms: Date.now() - started, now });
    }

    const brief = explainerFromResearch(CANARY_C1_RESEARCH, { length_s: 60 });
    const job = this.hub.createJob(
      {
        agent_id: agent.id,
        project_id: CANARY_PROJECT_ID,
        type: "explainer_daily",
        title: `[Canary C1] ${CANARY_C1_RESEARCH.topic}`,
        input: {
          text: brief,
          canary_id: def.id,
          canary_token_cap: def.token_cap,
          research: CANARY_C1_RESEARCH,
        },
        trigger: "schedule",
      },
      CANARY_WORKSPACE,
    );

    const res = await this.#waitForJob(job.id, this.jobTimeoutMs);
    const runDrafts = res.runId
      ? this.hub.db.select().from(contentDrafts).where(eq(contentDrafts.run_id, res.runId)).all()
      : [];
    const verdict = evaluateC1({ outcome: res.outcome, timedOut: res.timedOut, drafts: runDrafts });
    return this.#record(def, verdict.pass ? "pass" : "fail", verdict.reason, {
      run_id: res.runId,
      duration_ms: Date.now() - started,
      tokens: res.tokens,
      now,
    });
  }

  async #runC2(def: CanaryDef, now: Date): Promise<CanaryRunRecord> {
    const started = Date.now();
    const ownerAgents = this.hub.db
      .select()
      .from(agents)
      .where(and(eq(agents.workspace_id, OWNER_WORKSPACE), eq(agents.enabled, true)))
      .all();
    // 085-review L1: No fallback to arbitrary save_draft agents (e.g. Publisher); require marketing agent
    const agent = ownerAgents.find((a) => a.slug === "marketing" && a.tools.includes("save_draft"));
    if (!agent) {
      return this.#record(def, "fail", "tiada ejen pemasaran aktif (marketing) dengan tool save_draft", { duration_ms: Date.now() - started, now });
    }

    const job = this.hub.createJob(
      {
        agent_id: agent.id,
        project_id: CANARY_PROJECT_ID,
        type: "task",
        title: "[Canary C2] Draf Pemasaran Contoh",
        input: {
          text: CANARY_C2_BRIEF,
          canary_id: def.id,
          canary_token_cap: def.token_cap,
        },
        trigger: "schedule",
      },
      CANARY_WORKSPACE,
    );

    const res = await this.#waitForJob(job.id, this.jobTimeoutMs);
    const runDrafts = res.runId
      ? this.hub.db.select().from(contentDrafts).where(eq(contentDrafts.run_id, res.runId)).all()
      : [];
    const verdict = evaluateC2({ outcome: res.outcome, timedOut: res.timedOut, draftCount: runDrafts.length });
    return this.#record(def, verdict.pass ? "pass" : "fail", verdict.reason, {
      run_id: res.runId,
      duration_ms: Date.now() - started,
      tokens: res.tokens,
      now,
    });
  }

  async #runC3(def: CanaryDef, now: Date): Promise<CanaryRunRecord> {
    const started = Date.now();
    if (!this.hub.kutipan?.readReceipt) {
      return this.#record(def, "fail", "readReceipt tidak tersedia pada hub", { duration_ms: Date.now() - started, now });
    }
    try {
      const tokKey = `kutipan.ai_tokens.${CANARY_WORKSPACE}`;
      const today = dayKey(now.toISOString());
      const readTok = () => {
        const r = this.hub.db.select().from(settings).where(eq(settings.key, tokKey)).get();
        const v = r?.value as { day?: string; tokens?: number } | undefined;
        return v?.day === today && typeof v.tokens === "number" ? v.tokens : 0;
      };
      const tokBefore = readTok();
      const bytes = new Uint8Array(readFileSync(CANARY_RECEIPT_FIXTURE_PATH));
      const extracted = await this.hub.kutipan.readReceipt({
        workspace_id: CANARY_WORKSPACE,
        content_type: "image/png",
        bytes,
        name: "canary-receipt.png",
      });
      const tokUsed = Math.max(0, readTok() - tokBefore);
      const verdict = evaluateC3(extracted);
      return this.#record(def, verdict.pass ? "pass" : "fail", verdict.reason, {
        duration_ms: Date.now() - started,
        tokens: tokUsed,
        now,
      });
    } catch (err) {
      return this.#record(def, "fail", `ralat bacaan resit: ${(err as Error).message.slice(0, 160)}`, {
        duration_ms: Date.now() - started,
        now,
      });
    }
  }

  /** Build the 14-day canary grid for `/health/flows`. */
  grid(days = 14, now = new Date()) {
    const dayKeys: string[] = [];
    for (let i = days - 1; i >= 0; i--) {
      dayKeys.push(dayKey(new Date(now.getTime() - i * 86_400_000).toISOString()));
    }
    const cutoffIso = new Date(now.getTime() - (days + 1) * 86_400_000).toISOString();
    const rows = this.hub.db
      .select()
      .from(canaryResults)
      .where(gte(canaryResults.created_at, cutoffIso))
      .orderBy(desc(canaryResults.created_at))
      .all();

    const byCanaryDay = new Map<string, typeof rows[number]>();
    for (const r of rows) {
      const dk = dayKey(r.created_at);
      const k = `${r.canary_id}:${dk}`;
      if (!byCanaryDay.has(k)) byCanaryDay.set(k, r); // newest result for that day
    }

    return {
      enabled: this.isEnabled(),
      running: this.#running,
      next_run_at: this.nextRunAt ? this.nextRunAt() : null,
      days: dayKeys,
      items: CANARY_DEFINITIONS.map((def) => {
        const latest = rows.find((r) => r.canary_id === def.id) ?? null;
        return {
          id: def.id,
          short_id: def.short_id,
          label: def.label,
          latest: latest
            ? {
                id: latest.id,
                status: latest.status,
                reason: latest.reason,
                run_id: latest.run_id,
                duration_ms: latest.duration_ms,
                tokens: latest.tokens,
                created_at: latest.created_at,
              }
            : null,
          cells: dayKeys.map((dk) => {
            const hit = byCanaryDay.get(`${def.id}:${dk}`);
            return {
              day: dk,
              status: hit?.status ?? null,
              reason: hit?.reason ?? null,
              run_id: hit?.run_id ?? null,
              duration_ms: hit?.duration_ms ?? 0,
              tokens: hit?.tokens ?? 0,
            };
          }),
        };
      }),
    };
  }
}
