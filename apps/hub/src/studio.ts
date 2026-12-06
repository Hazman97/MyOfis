import { join } from "node:path";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  CAPTION_MAX_CHARS,
  ClipCandidateSchema,
  EditPlan,
  EditSuggestionsInput,
  HD_TARGETS,
  RenderInfo,
  StoredHighlights,
  Transcript,
  VIDEO_PRESETS,
  VideoShotIndex,
  WebPost,
  checkTikTokOriginalFit,
  dayKey,
  explainerRevisionFromResearch,
  type ClipCandidate,
  type ContentDraft,
  type EditSuggestions,
  type HdOutputGroup,
  type HdTarget,
  type Job,
  type ResearchImport,
  type SocialPlacement,
  type TikTokHdMode,
} from "@agent-office/shared";
import { ffprobeBin, parseProbe } from "@agent-office/tools";
import { z } from "zod";
import type { Hub } from "./core.ts";
import { contentDrafts, editSuggestions, events, jobs, projects, runs, settings, uploads } from "./db/schema.ts";
import { HttpError, getRun, newId } from "./repo.ts";
import { roomBudgetLeft, visibleAgents } from "./scope.ts";
import { toDraft } from "./content.ts";

export const CAPTION_ONLY_JOB = "caption_only";

export const QuickPostInput = z.object({
  upload_id: z.string().min(1),
  accounts: z.array(z.string().min(1)).min(1).max(20),
  caption: z.string().max(CAPTION_MAX_CHARS.tiktok).default(""),
  compress: z.boolean().default(true),
  brand: z.boolean().optional(),
  when: z.enum(["now", "schedule", "draft", "queue"]).default("now"),
  publish_at: z.string().nullable().optional(),
  project_id: z.string().nullable().optional(),
});
export type QuickPostRequest = z.infer<typeof QuickPostInput>;

/**
 * Video Studio (owner request): open a video, see how Editor made it (clips, captions, preset),
 * change it and render again WITHOUT the AI. A re-render is a `video_render` job that the runner
 * executes directly with the video_edit tool (no LLM, no tokens); when it is done the draft that
 * used the old video switches to the new one.
 */
export const VIDEO_RENDER_JOB = "video_render";
export const VIDEO_TRANSCRIBE_JOB = "video_transcribe";
export const TIKTOK_HD_JOB = "tiktok_hd";
export const VIDEO_HD_JOB = "video_hd";
export const EXPLAINER_VIDEO_JOB = "explainer_video";

export const BulkQuickPostInput = z.object({
  upload_ids: z.array(z.string().min(1)).min(1).max(20),
  accounts: z.array(z.string().min(1)).min(1).max(20),
  compress: z.boolean().default(true),
  brand: z.boolean().optional(),
  ai_caption: z.boolean().default(true),
  notes: z.string().max(1000).optional().default(""),
  /** Optional per-upload owner-typed caption (skips AI caption for that video). */
  captions: z.record(z.string(), z.string().max(CAPTION_MAX_CHARS.tiktok)).optional().default({}),
  when: z.enum(["queue", "daily", "draft"]).default("queue"),
  /** Used when `when === "daily"`: start date YYYY-MM-DD and KL time HH:MM. */
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  daily_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  /** Override 30-day duplicate guard when owner explicitly chooses "post anyway". */
  post_anyway: z.boolean().optional().default(false),
  project_id: z.string().nullable().optional(),
});
export type BulkQuickPostRequest = z.infer<typeof BulkQuickPostInput>;

export interface BulkBatchItem {
  index: number;
  upload_id: string;
  name: string;
  status: "queued" | "compressing" | "caption" | "ready" | "skipped_duplicate" | "failed";
  hd_job_id: string | null;
  hd_upload_id: string | null;
  caption_job_id: string | null;
  caption: string;
  draft_ids: string[];
  /** Accounts that should receive drafts for this item (excludes per-account 30-day duplicates). */
  target_accounts?: string[];
  /** Accounts skipped by the 30-day duplicate guard for this item. */
  skipped_accounts?: string[];
  /** Per-account draft ids persisted as each account succeeds so retries never double-post. */
  draft_by_account?: Record<string, string>;
  error: string | null;
  warning: string | null;
}

export interface BulkBatchRecord {
  id: string;
  workspace_id: string;
  set_id: string;
  created_at: string;
  accounts: string[];
  compress: boolean;
  brand?: boolean;
  ai_caption: boolean;
  notes: string;
  when: "queue" | "daily" | "draft";
  start_date: string | null;
  daily_time: string | null;
  project_id: string | null;
  items: BulkBatchItem[];
}

const BULK_MAX_CONCURRENT_HD = 2;

export class Studio {
  /** Optional hooks registered by TelegramBot for `/post` HD and caption jobs. */
  onTelegramHdDone: ((job: { id: string; workspace_id: string; input: Record<string, unknown> }, uploadId: string) => void) | null = null;
  onTelegramCaptionDone: ((job: { id: string; workspace_id: string; input: Record<string, unknown> }, caption: string, error: string | null) => void) | null = null;
  /** Optional hook registered by TelegramBot to send a set approval card when bulk AI captions finish. */
  onBulkSetReady: ((setId: string, ws: string) => void) | null = null;
  /** Optional hooks registered by TelegramBot for Task 074 two-step explainer_video completion/failure. */
  onExplainerVideoDraftCreated: ((draft: ContentDraft, ws: string) => void) | null = null;
  onExplainerVideoFailed: ((scriptDraft: ContentDraft, reason: string, ws: string) => void) | null = null;

  constructor(private readonly hub: Hub) {}

  /** Everything the studio page needs about one video upload (of this workspace). */
  info(uploadId: string, ws = "owner") {
    const up = this.hub.publisher.upload(uploadId);
    if (!up || up.workspace_id !== ws || !up.content_type.startsWith("video/")) throw new HttpError(404, "video not found");
    const render = up.render ?? this.#renderFromEvents(up) ?? this.#fresh(up);
    const drafts = this.hub.db
      .select()
      .from(contentDrafts)
      .where(and(eq(contentDrafts.workspace_id, ws), sql`json_extract(${contentDrafts.meta}, '$.video_upload_id') = ${up.id}`))
      .orderBy(desc(contentDrafts.created_at))
      .all()
      .map(toDraft);
    const latest = this.hub.db.select().from(jobs).where(and(eq(jobs.type, VIDEO_RENDER_JOB), sql`json_extract(${jobs.input}, '$.source_upload_id') = ${up.id}`)).orderBy(desc(jobs.created_at)).get();
    const transcribing = this.hub.db.select().from(jobs).where(and(eq(jobs.type, VIDEO_TRANSCRIBE_JOB), sql`json_extract(${jobs.input}, '$.source_upload_id') = ${up.id}`)).orderBy(desc(jobs.created_at)).get();
    return {
      upload: { id: up.id, name: up.name, content_type: up.content_type, size: up.size, run_id: up.run_id, created_at: up.created_at },
      render,
      /** true when we know exactly how it was made; false = a starting plan (whole video) for the owner's own clip */
      known: !!up.render || !!this.#renderFromEvents(up),
      drafts,
      presets: VIDEO_PRESETS,
      last_render_job: latest ? { id: latest.id, status: latest.status, created_at: latest.created_at, result_upload_id: this.#resultOf(latest.id) } : null,
      transcripts: Object.fromEntries(render.attachments.map((a) => [a.id, this.transcript(a.id, ws)])),
      transcribe_job: transcribing ? { id: transcribing.id, status: transcribing.status } : null,
      suggestions: this.latestSuggestions(render.attachments.map((a) => a.id), ws),
      music_beats: render.plan.music?.track ? this.beats(render.plan.music.track, ws) : null,
      highlights: up.highlights ?? null,
    };
  }

  /** The room's videos, newest first (the Video Studio home). */
  list(ws = "owner") {
    return this.hub.db
      .select({ id: uploads.id, name: uploads.name, size: uploads.size, created_at: uploads.created_at, run_id: uploads.run_id, has_transcript: sql<number>`${uploads.transcript} is not null` })
      .from(uploads)
      .where(and(eq(uploads.workspace_id, ws), sql`${uploads.content_type} like 'video/%'`))
      .orderBy(desc(uploads.created_at))
      .limit(60)
      .all()
      .map((v) => ({ ...v, has_transcript: !!v.has_transcript }));
  }

  /** Saved highlight windows for a video upload (Task 053). */
  highlights(uploadId: string, ws = "owner"): StoredHighlights | null {
    const up = this.hub.publisher.upload(uploadId);
    if (!up || up.workspace_id !== ws) return null;
    return up.highlights ?? null;
  }

  /** Save scored highlight windows on a video upload (Task 053). */
  setHighlights(uploadId: string, data: StoredHighlights) {
    this.hub.db.update(uploads).set({ highlights: data }).where(eq(uploads.id, uploadId)).run();
  }

  /** Trigger a small job to find & score highlights in a long video (Task 053). */
  findHighlights(
    uploadId: string,
    opts: { count: number; min_s: number; max_s: number; language?: string },
    ws = "owner",
  ): Job {
    const up = this.hub.publisher.upload(uploadId);
    if (!up || up.workspace_id !== ws || !up.content_type.startsWith("video/")) throw new HttpError(404, "video not found");
    const agent = this.#editor(null, ws, "find_highlights");
    return this.hub.createJob(
      {
        agent_id: agent.id,
        project_id: null,
        type: "task",
        title: `Find highlights: ${up.name}`.slice(0, 200),
        input: {
          text: `Use find_highlights on video 1 with count=${opts.count}, min_s=${opts.min_s}, max_s=${opts.max_s}${opts.language ? `, language="${opts.language}"` : ""}.`,
          attachments: [{ id: up.id, name: up.name, content_type: up.content_type }],
          source_upload_id: up.id,
        },
        trigger: "manual",
      },
      ws,
    );
  }

  /** Direct job (0 tokens) to render 9:16 shorts from highlights (Task 053). */
  makeShorts(
    uploadId: string,
    opts: { highlights: "top" | string[]; count: number; reframe: "auto" | "center" | "blur"; subtitles: boolean; hook_caption: boolean },
    ws = "owner",
  ): Job {
    const up = this.hub.publisher.upload(uploadId);
    if (!up || up.workspace_id !== ws || !up.content_type.startsWith("video/")) throw new HttpError(404, "video not found");
    const agent = this.#editor(null, ws, "make_shorts");
    return this.hub.createJob(
      {
        agent_id: agent.id,
        project_id: null,
        type: "make_shorts",
        title: `Make shorts: ${up.name}`.slice(0, 200),
        input: {
          text: `Render shorts from "${up.name}"`,
          attachments: [{ id: up.id, name: up.name, content_type: up.content_type }],
          source_upload_id: up.id,
          params: opts,
        },
        trigger: "manual",
      },
      ws,
    );
  }

  /** "Transcribe": whisper on the runner PC for the video's source files (no AI). Returns the job. */
  transcribe(uploadId: string, ws = "owner"): Job {
    const info = this.info(uploadId, ws);
    const files = info.render.attachments.filter((a) => a.content_type.startsWith("video/"));
    if (!files.length) throw new HttpError(400, "this video has no source video to transcribe");
    const agent = this.#editor(info.upload.run_id, ws, "video_transcribe");
    return this.hub.createJob(
      {
        agent_id: agent.id,
        project_id: null,
        type: VIDEO_TRANSCRIBE_JOB,
        title: `Transcribe: ${info.upload.name}`.slice(0, 200),
        input: { text: `Transcribe "${info.upload.name}" for the Video Studio`, attachments: files, source_upload_id: info.upload.id },
        trigger: "manual",
      },
      ws,
    );
  }

  transcript(uploadId: string, ws = "owner"): Transcript | null {
    const row = this.hub.db.select({ t: uploads.transcript, ws: uploads.workspace_id }).from(uploads).where(eq(uploads.id, uploadId)).get();
    return row && row.ws === ws ? (row.t ?? null) : null;
  }

  setTranscript(uploadId: string, t: Transcript): void {
    this.hub.db.update(uploads).set({ transcript: Transcript.parse(t) }).where(eq(uploads.id, uploadId)).run();
  }

  shotIndex(uploadId: string, ws = "owner"): VideoShotIndex | null {
    const row = this.hub.db.select({ ws: uploads.workspace_id }).from(uploads).where(eq(uploads.id, uploadId)).get();
    if (!row || row.ws !== ws) return null;
    const raw = this.hub.db.select({ value: settings.value }).from(settings).where(eq(settings.key, `video.index.${uploadId}`)).get()?.value;
    if (!raw) return null;
    const parsed = VideoShotIndex.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }

  setShotIndex(uploadId: string, idx: VideoShotIndex): void {
    const value = VideoShotIndex.parse(idx);
    const key = `video.index.${uploadId}`;
    this.hub.db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  }

  clipResults(uploadId: string, ws = "owner"): ClipCandidate[] | null {
    const row = this.hub.db.select({ ws: uploads.workspace_id }).from(uploads).where(eq(uploads.id, uploadId)).get();
    if (!row || row.ws !== ws) return null;
    const raw = this.hub.db.select({ value: settings.value }).from(settings).where(eq(settings.key, `video.clips.${uploadId}`)).get()?.value;
    if (!raw) return null;
    const parsed = z.array(ClipCandidateSchema).safeParse(raw);
    return parsed.success ? parsed.data : null;
  }

  setClipResults(uploadId: string, clips: ClipCandidate[]): void {
    const value = z.array(ClipCandidateSchema).parse(clips);
    const key = `video.clips.${uploadId}`;
    this.hub.db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  }

  beats(
    track: string,
    ws = "owner",
    meta?: { size?: number; mtime_ms?: number },
  ): { bpm: number; beats: number[]; bars: number[]; confidence: number } | null {
    const safe = track.trim();
    if (!safe) return null;
    const raw = this.hub.db.select({ value: settings.value }).from(settings).where(eq(settings.key, `music.beats.${ws}.${safe}`)).get()?.value as
      | ({ bpm: number; beats: number[]; bars: number[]; confidence: number; size?: number; mtime_ms?: number } | undefined);
    if (!raw) return null;
    // Treat file size / mtime mismatch as a cache miss so replaced tracks never serve stale beat ticks
    if (meta?.size !== undefined && raw.size !== undefined && raw.size !== meta.size) return null;
    if (meta?.mtime_ms !== undefined && raw.mtime_ms !== undefined && Math.round(raw.mtime_ms) !== Math.round(meta.mtime_ms)) return null;
    return { bpm: raw.bpm, beats: raw.beats, bars: raw.bars, confidence: raw.confidence };
  }

  setBeats(
    track: string,
    data: { bpm: number; beats: number[]; bars: number[]; confidence: number },
    ws = "owner",
    meta?: { size?: number; mtime_ms?: number },
  ): void {
    const safe = track.trim();
    if (!safe) return;
    const value = {
      ...data,
      ...(meta?.size !== undefined ? { size: meta.size } : {}),
      ...(meta?.mtime_ms !== undefined ? { mtime_ms: Math.round(meta.mtime_ms) } : {}),
    };
    this.hub.db
      .insert(settings)
      .values({ key: `music.beats.${ws}.${safe}`, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } })
      .run();
  }

  saveSuggestions(runId: string, ws: string, attachments: EditSuggestions["attachments"], data: unknown): EditSuggestions {
    const parsed = EditSuggestionsInput.parse(data);
    const row = this.hub.db.insert(editSuggestions).values({ id: newId("sug"), workspace_id: ws, run_id: runId, attachments, data: parsed }).returning().get();
    return this.#toSuggestions(row);
  }

  /** The newest options for a run (the chat shows them under that reply). */
  suggestionsForRuns(runIds: string[]): EditSuggestions | null {
    if (!runIds.length) return null;
    const row = this.hub.db.select().from(editSuggestions).where(inArray(editSuggestions.run_id, runIds)).orderBy(desc(editSuggestions.created_at)).get();
    return row ? this.#toSuggestions(row) : null;
  }

  /** The newest options that use any of these source videos (the studio shows them). */
  latestSuggestions(uploadIds: string[], ws: string): EditSuggestions | null {
    if (!uploadIds.length) return null;
    const ids = sql.join(uploadIds.map((id) => sql`${id}`), sql`, `);
    const row = this.hub.db
      .select()
      .from(editSuggestions)
      .where(and(eq(editSuggestions.workspace_id, ws), sql`exists (select 1 from json_each(${editSuggestions.attachments}) where json_extract(value, '$.id') in (${ids}))`))
      .orderBy(desc(editSuggestions.created_at))
      .get();
    return row ? this.#toSuggestions(row) : null;
  }

  #toSuggestions(r: typeof editSuggestions.$inferSelect): EditSuggestions {
    return { id: r.id, run_id: r.run_id, attachments: r.attachments, created_at: r.created_at, ...r.data };
  }

  /** Queue a re-render with the owner's plan. Returns the job. */
  render(uploadId: string, input: { plan: unknown; draft_id?: string | null }, ws = "owner"): Job {
    const info = this.info(uploadId, ws);
    const plan = EditPlan.parse(input.plan);
    const files = info.render.attachments;
    for (const [i, c] of plan.clips.entries()) {
      const f = files[c.video - 1];
      if (!f?.content_type.startsWith("video/")) throw new HttpError(400, `clip ${i + 1}: file ${c.video} is not one of this video's source clips`);
      if (c.end !== undefined && c.end <= c.start) throw new HttpError(400, `clip ${i + 1}: end must be after start`);
    }
    for (const cap of plan.captions) if (cap.end <= cap.start) throw new HttpError(400, `caption "${cap.text.slice(0, 30)}": end must be after start`);
    const draft = input.draft_id ? info.drafts.find((d) => d.id === input.draft_id) : null;
    if (input.draft_id && !draft) throw new HttpError(400, "that draft does not use this video");
    const agent = this.#editor(info.upload.run_id, ws);
    return this.hub.createJob(
      {
      agent_id: agent.id,
      project_id: draft?.project_id ?? null,
      type: VIDEO_RENDER_JOB,
      title: `Render again: ${plan.name} (${plan.preset})`,
      input: { text: `Render "${plan.name}" again from the Video Studio`, plan, attachments: files, draft_id: draft?.id ?? null, source_upload_id: info.upload.id },
      trigger: "manual",
      },
      ws,
    );
  }

  /** "Video HD": remux or re-encode a finished video for one or more targets (no AI). Returns created jobs. */
  videoHd(
    uploadId: string,
    targets: (HdTarget | HdOutputGroup)[],
    mode: TikTokHdMode,
    ws = "owner",
    opts?: { brand?: boolean; project_id?: string | null },
  ): Job[] {
    const up = this.hub.publisher.upload(uploadId);
    if (!up || up.workspace_id !== ws || !up.content_type.startsWith("video/")) throw new HttpError(404, "video not found");
    const agent = this.#editor(null, ws, "video_hd");
    const byTarget = new Map<HdTarget, SocialPlacement[]>();
    const hasVertical = targets.some((item) => (typeof item === "string" ? item : item.target) === "vertical");
    for (const item of targets) {
      const rawTarget = typeof item === "string" ? item : item.target;
      // 039 review #4: deduplicate tiktok and vertical when both are requested
      const target: HdTarget = rawTarget === "tiktok" && hasVertical ? "vertical" : rawTarget;
      const covers = typeof item === "string" ? [] : item.covers;
      const existing = byTarget.get(target);
      if (existing) {
        for (const c of covers) if (!existing.includes(c)) existing.push(c);
      } else {
        byTarget.set(target, [...covers]);
      }
    }
    return [...byTarget.entries()].map(([target, covers]) => {
      const label = HD_TARGETS[target].label;
      return this.hub.createJob(
        {
          agent_id: agent.id,
          project_id: opts?.project_id ?? null,
          type: VIDEO_HD_JOB,
          title: `${label}: ${up.name}`.slice(0, 200),
          input: {
            text: `Prepare "${up.name}" for ${label}`,
            attachments: [{ id: up.id, name: up.name, content_type: up.content_type }],
            source_upload_id: up.id,
            target,
            ...(covers.length ? { covers } : {}),
            mode,
            ...(opts?.brand ? { brand: true } : {}),
          },
          trigger: "manual",
        },
        ws,
      );
    });
  }

  /** "TikTok HD": remux or re-encode a finished video for TikTok on the runner PC (no AI). Returns the job. */
  tiktokHd(uploadId: string, mode: TikTokHdMode, ws = "owner"): Job {
    const up = this.hub.publisher.upload(uploadId);
    if (!up || up.workspace_id !== ws || !up.content_type.startsWith("video/")) throw new HttpError(404, "video not found");
    const agent = this.#editor(null, ws, "video_tiktok_hd");
    return this.hub.createJob(
      {
        agent_id: agent.id,
        project_id: null,
        type: TIKTOK_HD_JOB,
        title: `TikTok HD: ${up.name}`.slice(0, 200),
        input: { text: `Prepare "${up.name}" for TikTok in HD`, attachments: [{ id: up.id, name: up.name, content_type: up.content_type }], source_upload_id: up.id, mode },
        trigger: "manual",
      },
      ws,
    );
  }

  /** The Video HD page: recent `video_hd` and legacy `tiktok_hd` jobs with their target, source, result, and note. */
  videoHdList(ws = "owner") {
    const rows = this.hub.db
      .select()
      .from(jobs)
      .where(and(inArray(jobs.type, [VIDEO_HD_JOB, TIKTOK_HD_JOB]), eq(jobs.workspace_id, ws)))
      .orderBy(desc(jobs.created_at))
      .limit(60)
      .all();
    return rows.map((j) => {
      const input = j.input as { source_upload_id?: string; target?: HdTarget; covers?: SocialPlacement[]; mode?: string; attachments?: { name: string }[] };
      const runIds = this.hub.db.select({ id: runs.id }).from(runs).where(eq(runs.job_id, j.id)).all().map((r) => r.id);
      const evs = runIds.length
        ? this.hub.db
            .select({ type: events.type, payload: events.payload })
            .from(events)
            .where(and(inArray(events.run_id, runIds), inArray(events.type, ["agent.message", "run.failed"])))
            .orderBy(events.id)
            .all()
        : [];
      const text = evs.map((e) => (e.type === "agent.message" ? String((e.payload as { text?: string }).text ?? "") : "")).join("");
      const failed = evs.filter((e) => e.type === "run.failed").map((e) => String((e.payload as { error?: string }).error ?? "")).pop() ?? null;
      const resultIds = this.#resultsOf(j.id);
      const results = resultIds
        .map((rid) => this.hub.publisher.upload(rid))
        .filter((u): u is NonNullable<typeof u> => !!u)
        .map((u) => ({ id: u.id, name: u.name, size: u.size }));
      const made = results[0] ?? null;
      return {
        job_id: j.id,
        status: j.status,
        created_at: j.created_at,
        target: input.target ?? ("tiktok" as HdTarget),
        covers: input.covers ?? [],
        mode: input.mode ?? "auto",
        source: { id: input.source_upload_id ?? null, name: input.attachments?.[0]?.name ?? "" },
        result: made,
        results,
        note: text.trim(),
        error: j.status === "failed" ? failed : j.status === "cancelled" ? this.#cancelReason(j.id) : null,
      };
    });
  }

  /** Legacy alias for TikTok HD list. */
  tiktokHdList(ws = "owner") {
    return this.videoHdList(ws);
  }

  /** Why a job was stopped (time limit, the owner, pause), from its job.cancelled event. */
  #cancelReason(jobId: string): string | null {
    const e = this.hub.db
      .select({ payload: events.payload })
      .from(events)
      .where(and(eq(events.type, "job.cancelled"), sql`json_extract(${events.payload}, '$.job_id') = ${jobId}`))
      .orderBy(desc(events.id))
      .get();
    return (e?.payload as { reason?: string } | undefined)?.reason ?? "stopped";
  }

  /** The video a render job made (newest), if it is done. */
  #resultOf(jobId: string): string | null {
    const runIds = this.hub.db.select({ id: runs.id }).from(runs).where(eq(runs.job_id, jobId)).all().map((r) => r.id);
    if (!runIds.length) return null;
    return this.hub.db.select({ id: uploads.id }).from(uploads).where(inArray(uploads.run_id, runIds)).orderBy(desc(uploads.created_at)).get()?.id ?? null;
  }

  /** All videos a render job made (oldest first, so Story parts stay in order 1..N). */
  #resultsOf(jobId: string): string[] {
    const runIds = this.hub.db.select({ id: runs.id }).from(runs).where(eq(runs.job_id, jobId)).all().map((r) => r.id);
    if (!runIds.length) return [];
    return this.hub.db.select({ id: uploads.id }).from(uploads).where(inArray(uploads.run_id, runIds)).orderBy(uploads.created_at, uploads.id).all().map((u) => u.id);
  }

  /** A video_render run finished: point the draft at the new video. */
  afterRender(runId: string, job: { input: Record<string, unknown> }): void {
    const draftId = job.input.draft_id;
    const made = this.hub.db.select().from(uploads).where(eq(uploads.run_id, runId)).orderBy(desc(uploads.created_at)).get();
    if (!made || typeof draftId !== "string") return;
    try {
      this.hub.content.setDraftVideo(draftId, made.id);
    } catch (err) {
      // decided meanwhile: the new video stays in the studio, the draft keeps its old one
      console.error(`[studio] draft ${draftId} not updated: ${(err as Error).message}`);
    }
  }

  // ---------------------------------------------------------------- Quick Post (Task 047)

  async #probeLocalVideo(pathOnDisk: string): Promise<{ codec: string; duration: number }> {
    const bin = ffprobeBin();
    if (!bin) throw new HttpError(400, "ffprobe tiada pada pelayan; aktifkan Compress untuk semak & tukar video");
    const proc = Bun.spawn(
      [bin, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", pathOnDisk],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    if (code !== 0) throw new HttpError(400, `ffprobe gagal membaca video: ${err.trim().slice(0, 160) || `exit ${code}`}`);
    try {
      const probe = parseProbe(JSON.parse(out));
      return { codec: probe.video_codec, duration: probe.duration };
    } catch (e) {
      throw new HttpError(400, `Fail video tidak sah: ${(e as Error).message}`);
    }
  }

  #pickQuickPostProject(ws: string, accountId: string, explicitProjectId?: string | null): string {
    const all = this.hub.db.select().from(projects).where(eq(projects.workspace_id, ws)).all();
    if (explicitProjectId) {
      const hit = all.find((p) => p.id === explicitProjectId);
      if (!hit) throw new HttpError(404, "project not found");
      return hit.id;
    }
    for (const p of all) {
      if (this.hub.social.projectAccounts(p.id).tiktok === accountId) return p.id;
    }
    const first = all.find((p) => p.enabled) ?? all[0];
    if (!first) throw new HttpError(400, "cipta sekurang-kurangnya satu projek dahulu sebelum Quick Post");
    return first.id;
  }

  #pickQuickPostAgent(ws: string, strict = false): string {
    const all = visibleAgents(this.hub.db, ws);
    const pick =
      all.find((a) => a.slug === "tiktok-poster" && a.enabled) ??
      all.find((a) => a.slug === "pengurus-sosial" && a.enabled);
    if (pick) return pick.id;
    if (strict) {
      throw new HttpError(409, "tiada ejen TikTok Poster atau Pengurus Sosial yang aktif dalam ruang ini");
    }
    const fallback = all.find((a) => a.enabled) ?? all[0];
    if (!fallback) {
      throw new HttpError(409, "tiada ejen aktif dalam ruang ini");
    }
    return fallback.id;
  }

  #validateScheduleTime(publishAt: string): string {
    const t = Date.parse(publishAt);
    if (Number.isNaN(t)) throw new HttpError(400, "masa jadual tidak sah");
    if (t < Date.now() + 60_000) throw new HttpError(400, "masa jadual mesti sekurang-kurangnya 1 minit dari sekarang");
    if (t > Date.now() + 60 * 86_400_000) throw new HttpError(400, "masa jadual mesti dalam tempoh 60 hari");
    return new Date(t).toISOString();
  }

  #createQuickPostDrafts(
    ws: string,
    videoUploadId: string,
    data: Pick<QuickPostRequest, "accounts" | "caption" | "when" | "publish_at" | "project_id">,
    runId: string | null,
    opts: { sourceUploadId?: string | null; errors?: { account_id: string; error: string }[] } = {},
  ): ContentDraft[] {
    const up = this.hub.publisher.upload(videoUploadId);
    const agentId = this.#pickQuickPostAgent(ws);
    const title = (data.caption.split(/\r?\n/)[0] || up?.name || "Quick Post").trim().slice(0, 120);
    const body = data.caption.trim() || title;
    const sourceUploadId = opts.sourceUploadId ?? videoUploadId;
    const out: ContentDraft[] = [];

    for (const accId of data.accounts) {
      try {
        const projectId = this.#pickQuickPostProject(ws, accId, data.project_id);
        const row = this.hub.store.transact((tx, emit) =>
          this.hub.content.insertDraft(tx, emit, {
            project_id: projectId,
            agent_id: agentId,
            run_id: runId ?? "",
            platform: "tiktok",
            kind: "video",
            title,
            body,
            self_check: {
              facts_match_brief: true,
              only_released_features: true,
              no_overclaims: true,
              tone_and_language_match: true,
              notes: "Quick Post (owner)",
            },
            feature_id: null,
            meta: WebPost.parse({
              post_type: "social",
              video_upload_id: videoUploadId,
              source_upload_id: sourceUploadId,
              social_account: accId,
              placement: "tiktok",
              source: "owner",
            }),
          }),
        );
        let draft = toDraft(row);
        if (data.when === "now") {
          draft = this.hub.content.decideDraft(draft.id, { decision: "approve" });
          void this.hub.afterApprove(draft).catch((err) => console.error(`[quick-post] posting ${draft.id} failed: ${(err as Error).message}`));
        } else if (data.when === "schedule" && data.publish_at) {
          draft = this.hub.content.decideDraft(draft.id, { decision: "approve", publish_at: data.publish_at });
        } else if (data.when === "queue") {
          draft = this.hub.queueDraft(draft.id, ws);
        }
        out.push(draft);
      } catch (err) {
        if (opts.errors) {
          opts.errors.push({ account_id: accId, error: (err as Error).message });
        } else {
          throw err;
        }
      }
    }
    return out;
  }

  /** Create a pending owner-authored TikTok video draft (used by Telegram /post after HD). */
  createOwnerDraft(ws: string, videoUploadId: string, accountId: string, caption: string, runId: string | null = null): ContentDraft {
    return this.#createQuickPostDrafts(
      ws,
      videoUploadId,
      { accounts: [accountId], caption, when: "draft", publish_at: null, project_id: null },
      runId,
    )[0]!;
  }

  /**
   * Quick Post (Part C): upload/recent video -> optional TikTok HD compress -> 1 video draft per account -> now / schedule / draft.
   */
  async quickPost(
    input: z.input<typeof QuickPostInput>,
    ws = "owner",
  ): Promise<{ job_id?: string; drafts?: ContentDraft[]; posting?: boolean }> {
    const data = QuickPostInput.parse(input);
    const up = this.hub.publisher.upload(data.upload_id);
    if (!up || up.workspace_id !== ws || !up.content_type.startsWith("video/")) {
      throw new HttpError(404, "video not found");
    }
    const targets = this.hub.social.tiktokTargets(ws);
    const validIds = new Set(targets.map((t) => t.id));
    for (const acc of data.accounts) {
      if (!validIds.has(acc)) throw new HttpError(400, `akaun TikTok "${acc}" tidak disambung atau dimatikan`);
    }
    let publishAt: string | null = null;
    if (data.when === "schedule") {
      if (!data.publish_at) throw new HttpError(400, "pilih tarikh dan masa jadual dahulu");
      publishAt = this.#validateScheduleTime(data.publish_at);
    } else if (data.when === "queue") {
      for (const acc of data.accounts) {
        const q = this.hub.social.getQueue(ws, acc);
        if (!q.queue.slots.length) throw new HttpError(400, "set posting times first");
        if (q.queue.paused) throw new HttpError(400, "posting queue is paused for this account");
        if (!q.next.length) throw new HttpError(400, "no free posting slots in the next 60 days");
      }
    }
    // Validate project & agent exist before doing work
    const projId = this.#pickQuickPostProject(ws, data.accounts[0]!, data.project_id);
    this.#pickQuickPostAgent(ws);

    const resolveBrandDefault = (): boolean => {
      if (typeof data.brand === "boolean") return data.brand;
      try {
        const pr = this.hub.content.project(projId);
        const brief = this.hub.content.readBrief(pr);
        const v = brief?.brand?.video;
        return Boolean(v?.watermark?.enabled || v?.intro?.enabled || v?.outro?.enabled);
      } catch {
        return false;
      }
    };

    if (!data.compress) {
      const fullPath = join(this.hub.config.filesDir, up.path);
      const probed = await this.#probeLocalVideo(fullPath);
      const fit = checkTikTokOriginalFit({ codec: probed.codec, duration_s: probed.duration, size_bytes: up.size });
      if (!fit.ok) {
        throw new HttpError(400, `Fail asal tidak sesuai untuk TikTok: ${fit.reasons.join(" ")}`);
      }
      const drafts = this.#createQuickPostDrafts(ws, up.id, { ...data, publish_at: publishAt }, null);
      return { drafts, posting: data.when === "now" };
    }

    const useBrand = resolveBrandDefault();
    const agent = this.#editor(null, ws, "video_hd");
    const job = this.hub.createJob(
      {
        agent_id: agent.id,
        project_id: projId,
        type: VIDEO_HD_JOB,
        title: `Quick Post HD: ${up.name}`.slice(0, 200),
        input: {
          text: `Prepare "${up.name}" for TikTok HD (Quick Post)`,
          attachments: [{ id: up.id, name: up.name, content_type: up.content_type }],
          source_upload_id: up.id,
          target: "tiktok",
          mode: "auto",
          ...(useBrand ? { brand: true } : {}),
          quick_post: {
            accounts: data.accounts,
            caption: data.caption,
            when: data.when,
            publish_at: publishAt,
            project_id: projId,
          },
        },
        trigger: "manual",
      },
      ws,
    );
    return { job_id: job.id };
  }

  /** Called by Hub.#afterRun when a video_hd / tiktok_hd run finishes. */
  afterHd(runId: string, job: { id: string; workspace_id: string; input: Record<string, unknown> }): void {
    const made = this.hub.db.select().from(uploads).where(eq(uploads.run_id, runId)).orderBy(desc(uploads.created_at)).get();
    if (!made) return;

    const qp = job.input.quick_post as
      | { accounts?: string[]; caption?: string; when?: "now" | "schedule" | "draft" | "queue"; publish_at?: string | null; project_id?: string | null }
      | undefined;
    if (qp && Array.isArray(qp.accounts) && qp.accounts.length > 0) {
      const errors: { account_id: string; error: string }[] = [];
      let drafts: ContentDraft[] = [];
      try {
        const sourceUploadId = typeof job.input.source_upload_id === "string" ? job.input.source_upload_id : made.id;
        drafts = this.#createQuickPostDrafts(
          job.workspace_id,
          made.id,
          {
            accounts: qp.accounts,
            caption: qp.caption ?? "",
            when: qp.when ?? "now",
            publish_at: qp.publish_at ?? null,
            project_id: qp.project_id ?? null,
          },
          runId,
          { sourceUploadId, errors },
        );
      } catch (err) {
        errors.push({ account_id: "*", error: (err as Error).message });
        console.error(`[studio] afterHd quick_post for ${job.id} failed: ${(err as Error).message}`);
      }
      const k = `quickpost.job.${job.id}`;
      const val = { draft_ids: drafts.map((d) => d.id), upload_id: made.id, ...(errors.length ? { errors } : {}) };
      this.hub.db
        .insert(settings)
        .values({ key: k, value: val })
        .onConflictDoUpdate({ target: settings.key, set: { value: val } })
        .run();
    }

    const bb = job.input.bulk_batch as { batch_id?: string; index?: number } | undefined;
    if (bb?.batch_id && typeof bb.index === "number") {
      this.#onBulkHdDone(bb.batch_id, bb.index, made.id, runId);
    }

    // task 071: send to the owner's own WhatsApp when switched on for this target
    this.hub.whatsapp?.autoAfterHd(runId, job);

    if (job.input.telegram_post) {
      try {
        this.onTelegramHdDone?.(job, made.id);
      } catch (err) {
        console.error(`[studio] onTelegramHdDone for ${job.id} failed: ${(err as Error).message}`);
      }
    }
  }

  /** Called by Hub.#afterRun when a video_hd / tiktok_hd run fails or is cancelled. */
  afterHdFailed(job: { id: string; workspace_id: string; input: Record<string, unknown> }, status: string, error?: string): void {
    const msg = error?.trim() || (status === "cancelled" ? "Kerja HD dibatalkan" : `Kerja HD ${status}`);
    const bb = job.input.bulk_batch as { batch_id?: string; index?: number } | undefined;
    if (bb?.batch_id && typeof bb.index === "number") {
      const batch = this.#readBulk(bb.batch_id);
      const item = batch?.items[bb.index];
      if (batch && item) {
        item.status = "failed";
        item.error = msg;
        this.#saveBulk(batch);
        this.#advanceBulk(bb.batch_id);
      }
    }
    const qp = job.input.quick_post as { accounts?: string[] } | undefined;
    if (qp && Array.isArray(qp.accounts) && qp.accounts.length > 0) {
      const k = `quickpost.job.${job.id}`;
      const val = { draft_ids: [], upload_id: null, errors: [{ account_id: "*", error: msg }] };
      this.hub.db
        .insert(settings)
        .values({ key: k, value: val })
        .onConflictDoUpdate({ target: settings.key, set: { value: val } })
        .run();
    }
  }

  /** Status of a Quick Post HD job and any drafts created when it finished. */
  quickPostStatus(jobId: string, ws = "owner") {
    const job = this.hub.db.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.workspace_id, ws))).get();
    if (!job) throw new HttpError(404, "job not found");
    const rec = this.hub.db.select().from(settings).where(eq(settings.key, `quickpost.job.${job.id}`)).get()?.value as
      | { draft_ids?: string[]; upload_id?: string | null; errors?: { account_id: string; error: string }[] }
      | undefined;
    const drafts = (rec?.draft_ids ?? [])
      .map((id) => this.hub.content.draft(id))
      .filter((d): d is ContentDraft => !!d);
    const runIds = this.hub.db.select({ id: runs.id }).from(runs).where(eq(runs.job_id, job.id)).all().map((r) => r.id);
    const failed = runIds.length
      ? this.hub.db
          .select({ payload: events.payload })
          .from(events)
          .where(and(inArray(events.run_id, runIds), eq(events.type, "run.failed")))
          .orderBy(desc(events.id))
          .get()
      : undefined;
    const errors = rec?.errors ?? [];
    const perAccountSummary = errors.length
      ? errors.map((e) => (e.account_id === "*" ? e.error : `${e.account_id}: ${e.error}`)).join("; ")
      : null;
    return {
      job_id: job.id,
      status: job.status,
      upload_id: rec?.upload_id ?? null,
      drafts,
      errors,
      error:
        perAccountSummary ??
        (job.status === "failed"
          ? String((failed?.payload as { error?: string } | undefined)?.error ?? "gagal")
          : job.status === "cancelled"
            ? "dibatalkan"
            : null),
    };
  }

  /** Start a chat-less `caption_only` job on `tiktok-poster` that returns only caption text (never calls save_draft). */
  captionOnly(uploadId: string, notes = "", ws = "owner", extraInput: Record<string, unknown> = {}): Job {
    const up = this.hub.publisher.upload(uploadId);
    if (!up || up.workspace_id !== ws || !up.content_type.startsWith("video/")) {
      throw new HttpError(404, "video not found");
    }
    const agentId = this.#pickQuickPostAgent(ws, true);
    return this.hub.createJob(
      {
        agent_id: agentId,
        project_id: null,
        type: CAPTION_ONLY_JOB,
        title: `Caption: ${up.name}`.slice(0, 200),
        input: {
          text: `Write a TikTok caption for video "${up.name}".${notes.trim() ? `\nOwner notes: ${notes.trim()}` : ""}`,
          upload_id: up.id,
          notes: notes.trim(),
          attachments: [{ id: up.id, name: up.name, content_type: up.content_type }],
          ...extraInput,
        },
        trigger: "manual",
      },
      ws,
    );
  }

  /** Called by Hub.#afterRun when a `caption_only` run finishes. */
  afterCaption(runId: string, job: { id: string; workspace_id: string; input: Record<string, unknown> }, status: string, error?: string): void {
    const text = (this.hub.store.state.runs[runId]?.output ?? "").trim();
    const bb = job.input.bulk_batch as { batch_id?: string; index?: number } | undefined;
    if (bb?.batch_id && typeof bb.index === "number") {
      this.#onBulkCaptionDone(bb.batch_id, bb.index, text, status === "done" ? null : (error ?? status), runId);
    }
    if (job.input.evergreen_pick && this.hub.evergreen) {
      this.hub.evergreen.onCaptionDone(job, text, status === "done" ? null : (error ?? status), runId);
    }
    if (!job.input.telegram_post) return;
    this.onTelegramCaptionDone?.(job, text, status === "done" ? null : (error ?? status));
  }

  // ---------------------------------------------------------------- Bulk Quick Post (Task 048 Part B)

  #bulkKey(batchId: string) {
    return `bulk.batch.${batchId}`;
  }

  #readBulk(batchId: string): BulkBatchRecord | null {
    const row = this.hub.db.select().from(settings).where(eq(settings.key, this.#bulkKey(batchId))).get();
    return (row?.value as BulkBatchRecord | undefined) ?? null;
  }

  #saveBulk(batch: BulkBatchRecord): void {
    const k = this.#bulkKey(batch.id);
    this.hub.db.insert(settings).values({ key: k, value: batch }).onConflictDoUpdate({ target: settings.key, set: { value: batch } }).run();
  }

  /** Estimate remaining AI token budget for `caption_only` in `ws`. Returns <= 0 when exhausted. */
  #captionBudgetLeft(ws: string): number {
    const agentId = this.#pickQuickPostAgent(ws, true);
    const agent = visibleAgents(this.hub.db, ws).find((a) => a.id === agentId);
    const since = new Date(`${dayKey(new Date().toISOString())}T00:00:00+08:00`).toISOString();
    let agentLeft = Number.MAX_SAFE_INTEGER;
    if (agent && agent.daily_token_budget > 0) {
      const used =
        this.hub.db
          .select({ n: sql<number>`coalesce(sum(${runs.tokens_in} + ${runs.tokens_out}), 0)` })
          .from(runs)
          .where(and(eq(runs.agent_id, agent.id), sql`${runs.started_at} >= ${since}`))
          .get()?.n ?? 0;
      agentLeft = Math.max(0, agent.daily_token_budget - used);
    }
    const rLeft = roomBudgetLeft(this.hub.db, ws);
    return rLeft === null ? agentLeft : Math.min(agentLeft, rLeft);
  }

  /** Start a bulk upload batch (up to 20 videos): max 2 concurrent HD jobs, AI captions obeying budget, duplicate guard. */
  async bulkQuickPost(input: z.input<typeof BulkQuickPostInput>, ws = "owner"): Promise<{ batch: BulkBatchRecord }> {
    const data = BulkQuickPostInput.parse(input);
    const targets = this.hub.social.tiktokTargets(ws);
    const validIds = new Set(targets.map((t) => t.id));
    for (const acc of data.accounts) {
      if (!validIds.has(acc)) throw new HttpError(400, `akaun TikTok "${acc}" tidak disambung atau dimatikan`);
    }
    if (data.when === "queue") {
      for (const acc of data.accounts) {
        const q = this.hub.social.getQueue(ws, acc);
        if (!q.queue.slots.length) throw new HttpError(400, "set posting times first");
        if (q.queue.paused) throw new HttpError(400, "posting queue is paused for this account");
      }
    } else if (data.when === "daily") {
      if (!data.start_date || !data.daily_time) throw new HttpError(400, "pilih tarikh mula dan masa harian dahulu");
    }
    this.#pickQuickPostProject(ws, data.accounts[0]!, data.project_id);
    this.#pickQuickPostAgent(ws);

    // Task 073 L3: refuse a second batch with the same file set & accounts made in the last 10 minutes (guards against Cloudflare 100s retries).
    if (!data.post_anyway) {
      const sig = `${[...data.upload_ids].sort().join(",")}|${[...data.accounts].sort().join(",")}`;
      const cutoff = Date.now() - 10 * 60_000;
      const recentRows = this.hub.db
        .select({ key: settings.key, value: settings.value })
        .from(settings)
        .all()
        .filter((r) => r.key.startsWith("bulk.batch."));
      for (const r of recentRows) {
        const b = r.value as BulkBatchRecord | undefined;
        if (!b || b.workspace_id !== ws) continue;
        const ts = Date.parse(b.created_at);
        if (!Number.isFinite(ts) || ts < cutoff) continue;
        const bSig = `${b.items.map((i) => i.upload_id).sort().join(",")}|${[...b.accounts].sort().join(",")}`;
        if (bSig === sig) {
          throw new HttpError(409, "batch dengan senarai fail sama baru sahaja dimulakan dalam 10 minit lepas (aktifkan 'Post anyway' jika mahu ulang)");
        }
      }
    }

    const uploadRows = data.upload_ids.map((uid) => {
      const up = this.hub.publisher.upload(uid);
      if (!up || up.workspace_id !== ws || !up.content_type.startsWith("video/")) {
        throw new HttpError(404, `video not found: ${uid}`);
      }
      return up;
    });

    const batchId = newId("blk");
    const items: BulkBatchItem[] = [];
    for (let index = 0; index < uploadRows.length; index++) {
      const up = uploadRows[index]!;
      const hash = await this.hub.social.uploadHash(up.id);
      const dupAccs = !data.post_anyway && hash ? data.accounts.filter((a) => this.hub.social.hasRecentHash(ws, a, hash)) : [];
      const targetAccs = data.accounts.filter((a) => !dupAccs.includes(a));
      if (targetAccs.length === 0) {
        items.push({
          index,
          upload_id: up.id,
          name: up.name,
          status: "skipped_duplicate",
          hd_job_id: null,
          hd_upload_id: null,
          caption_job_id: null,
          caption: (data.captions[up.id] ?? "").trim(),
          draft_ids: [],
          target_accounts: [],
          skipped_accounts: dupAccs,
          draft_by_account: {},
          error: null,
          warning: "Video sama sudah disiarkan ke akaun ini dalam 30 hari lepas (dilangkau; aktifkan 'Post anyway' jika mahu siar juga).",
        });
        continue;
      }
      if (!data.compress) {
        const fitErr = await this.#checkOriginalFit(up);
        if (fitErr) {
          items.push({
            index,
            upload_id: up.id,
            name: up.name,
            status: "failed",
            hd_job_id: null,
            hd_upload_id: null,
            caption_job_id: null,
            caption: (data.captions[up.id] ?? "").trim(),
            draft_ids: [],
            target_accounts: targetAccs,
            skipped_accounts: dupAccs,
            draft_by_account: {},
            error: fitErr,
            warning: dupAccs.length ? `Video sama sudah disiarkan ke ${dupAccs.length} akaun (dilangkau untuk akaun tersebut).` : null,
          });
          continue;
        }
      }
      items.push({
        index,
        upload_id: up.id,
        name: up.name,
        status: "queued",
        hd_job_id: null,
        hd_upload_id: null,
        caption_job_id: null,
        caption: (data.captions[up.id] ?? "").trim(),
        draft_ids: [],
        target_accounts: targetAccs,
        skipped_accounts: dupAccs,
        draft_by_account: {},
        error: null,
        warning: dupAccs.length ? `Video sama sudah disiarkan ke ${dupAccs.length} akaun dalam 30 hari lepas (dilangkau untuk akaun tersebut).` : null,
      });
    }

    const batch: BulkBatchRecord = {
      id: batchId,
      workspace_id: ws,
      set_id: `bulk:${batchId}`,
      created_at: new Date().toISOString(),
      accounts: data.accounts,
      compress: data.compress,
      ai_caption: data.ai_caption,
      notes: data.notes,
      when: data.when,
      start_date: data.start_date ?? null,
      daily_time: data.daily_time ?? null,
      project_id: data.project_id ?? null,
      brand: data.brand,
      items,
    };
    this.#saveBulk(batch);
    this.#advanceBulk(batchId);
    return { batch: this.#readBulk(batchId)! };
  }

  /** Run ffprobe + TikTok fit check for an uncompressed bulk item (returns error message or null when valid). */
  async #checkOriginalFit(up: { path: string; size: number }): Promise<string | null> {
    try {
      const fullPath = join(this.hub.config.filesDir, up.path);
      const probed = await this.#probeLocalVideo(fullPath);
      const fit = checkTikTokOriginalFit({ codec: probed.codec, duration_s: probed.duration, size_bytes: up.size });
      if (!fit.ok) return `Fail asal tidak sesuai untuk TikTok: ${fit.reasons.join(" ")}`;
      return null;
    } catch (err) {
      return (err as Error).message;
    }
  }

  #advanceBulk(batchId: string): void {
    const batch = this.#readBulk(batchId);
    if (!batch) return;
    let activeHd = batch.items.filter((i) => i.status === "compressing").length;
    let changed = false;

    for (const item of batch.items) {
      if (item.status !== "queued") continue;
      if (item.hd_upload_id) {
        // Retry after HD already finished: proceed directly to caption/draft creation.
        this.#proceedAfterBulkHd(batch, item, null);
        changed = true;
        continue;
      }
      if (batch.compress) {
        if (activeHd >= BULK_MAX_CONCURRENT_HD) break;
        try {
          const up = this.hub.publisher.upload(item.upload_id);
          if (!up) throw new Error("video not found");
          const projId = this.#pickQuickPostProject(batch.workspace_id, batch.accounts[0]!, batch.project_id);
          let useBrand = typeof batch.brand === "boolean" ? batch.brand : false;
          if (batch.brand === undefined) {
            try {
              const pr = this.hub.content.project(projId);
              const v = this.hub.content.readBrief(pr)?.brand?.video;
              useBrand = Boolean(v?.watermark?.enabled || v?.intro?.enabled || v?.outro?.enabled);
            } catch {
              useBrand = false;
            }
          }
          const agent = this.#editor(null, batch.workspace_id, "video_hd");
          const job = this.hub.createJob(
            {
              agent_id: agent.id,
              project_id: projId,
              type: VIDEO_HD_JOB,
              title: `Bulk HD (${item.index + 1}/${batch.items.length}): ${up.name}`.slice(0, 200),
              input: {
                text: `Prepare "${up.name}" for TikTok HD (Bulk ${batch.id})`,
                attachments: [{ id: up.id, name: up.name, content_type: up.content_type }],
                source_upload_id: up.id,
                target: "tiktok",
                mode: "auto",
                ...(useBrand ? { brand: true } : {}),
                bulk_batch: { batch_id: batch.id, index: item.index },
              },
              trigger: "manual",
            },
            batch.workspace_id,
          );
          item.hd_job_id = job.id;
          item.status = "compressing";
          activeHd++;
          changed = true;
        } catch (err) {
          item.status = "failed";
          item.error = (err as Error).message;
          changed = true;
        }
      } else {
        // Compress OFF -> move directly to caption or draft creation
        item.hd_upload_id = item.upload_id;
        this.#proceedAfterBulkHd(batch, item, null);
        changed = true;
      }
    }
    if (changed) this.#saveBulk(batch);
  }

  #onBulkHdDone(batchId: string, index: number, hdUploadId: string, runId: string): void {
    const batch = this.#readBulk(batchId);
    const item = batch?.items[index];
    if (!batch || !item) return;
    item.hd_upload_id = hdUploadId;
    this.#proceedAfterBulkHd(batch, item, runId);
    this.#saveBulk(batch);
    this.#advanceBulk(batchId);
  }

  #proceedAfterBulkHd(batch: BulkBatchRecord, item: BulkBatchItem, runId: string | null): void {
    const videoId = item.hd_upload_id ?? item.upload_id;
    if (batch.ai_caption && !item.caption.trim()) {
      const left = this.#captionBudgetLeft(batch.workspace_id);
      if (left <= 0) {
        // Over daily AI budget -> save pending drafts with empty caption and a clear note
        item.warning = "Bajet token AI harian tamat — draf disimpan sebagai draf tanpa kapsyen.";
        this.#finalizeBulkDrafts(batch, item, videoId, "", runId, true, "Melebihi had bajet token harian — tulis kapsyen sebelum luluskan.");
        this.#maybeNotifyBulkSet(batch);
        return;
      }
      try {
        const capJob = this.captionOnly(videoId, batch.notes, batch.workspace_id, {
          bulk_batch: { batch_id: batch.id, index: item.index },
        });
        item.caption_job_id = capJob.id;
        item.status = "caption";
      } catch (err) {
        item.warning = `Kapsyen AI gagal dimulakan (${(err as Error).message}) — draf disimpan sebagai draf.`;
        this.#finalizeBulkDrafts(batch, item, videoId, "", runId, true, `Kapsyen AI gagal: ${(err as Error).message}`);
        this.#maybeNotifyBulkSet(batch);
      }
      return;
    }
    // Owner-typed caption (non-empty) can proceed to queue/daily; empty caption stays pending.
    const forcePending = !item.caption.trim();
    this.#finalizeBulkDrafts(batch, item, videoId, item.caption.trim(), runId, forcePending, "Bulk Quick Post (owner)");
    this.#maybeNotifyBulkSet(batch);
  }

  #onBulkCaptionDone(batchId: string, index: number, caption: string, error: string | null, runId: string): void {
    const batch = this.#readBulk(batchId);
    const item = batch?.items[index];
    if (!batch || !item) return;
    const videoId = item.hd_upload_id ?? item.upload_id;
    if (error) {
      item.warning = `Kapsyen AI gagal (${error}) — draf disimpan sebagai draf tanpa kapsyen.`;
      this.#finalizeBulkDrafts(batch, item, videoId, "", runId, true, `Kapsyen AI gagal: ${error}`);
    } else {
      item.caption = caption.slice(0, CAPTION_MAX_CHARS.tiktok);
      // Approve-first: AI-generated captions always stay pending for owner review (never queued unseen).
      this.#finalizeBulkDrafts(batch, item, videoId, item.caption, runId, true, "Bulk Quick Post (AI caption — semak sebelum luluskan)");
    }
    this.#saveBulk(batch);
    this.#maybeNotifyBulkSet(batch);
  }

  #maybeNotifyBulkSet(batch: BulkBatchRecord): void {
    if (!this.onBulkSetReady) return;
    const stillWorking = batch.items.some((i) => i.status === "queued" || i.status === "compressing" || i.status === "caption");
    if (stillWorking) return;
    const hasDrafts = batch.items.some((i) => i.draft_ids.length > 0);
    if (!hasDrafts) return;
    try {
      this.onBulkSetReady(batch.set_id, batch.workspace_id);
    } catch (err) {
      console.error(`[studio] onBulkSetReady for ${batch.id} failed: ${(err as Error).message}`);
    }
  }

  #finalizeBulkDrafts(
    batch: BulkBatchRecord,
    item: BulkBatchItem,
    videoUploadId: string,
    caption: string,
    runId: string | null,
    forcePending: boolean,
    note: string,
  ): void {
    try {
      const agentId = this.#pickQuickPostAgent(batch.workspace_id);
      const trimmedCaption = caption.trim();
      const pendingOnly = forcePending || !trimmedCaption;
      const title = (trimmedCaption.split(/\r?\n/)[0] || item.name || "Bulk Post").trim().slice(0, 120);
      const targetAccounts = item.target_accounts ?? batch.accounts;
      const draftByAcc: Record<string, string> = { ...(item.draft_by_account ?? {}) };

      const dailyIso =
        batch.when === "daily" && batch.start_date && batch.daily_time
          ? new Date(Date.parse(`${batch.start_date}T${batch.daily_time}:00+08:00`) + item.index * 86_400_000).toISOString()
          : undefined;

      for (const accId of targetAccounts) {
        if (draftByAcc[accId]) continue;
        const projectId = this.#pickQuickPostProject(batch.workspace_id, accId, batch.project_id);
        // Task 073 M4: insert + queue/schedule in ONE transaction so a queue failure rolls back both DB row and events (no orphan, no ghost pending count).
        const row = this.hub.store.transact((tx, emit) => {
          const inserted = this.hub.content.insertDraft(tx, emit, {
            project_id: projectId,
            agent_id: agentId,
            run_id: runId ?? "",
            platform: "tiktok",
            kind: "video",
            title,
            body: trimmedCaption,
            self_check: {
              facts_match_brief: true,
              only_released_features: true,
              no_overclaims: true,
              tone_and_language_match: true,
              notes: note,
            },
            feature_id: null,
            meta: WebPost.parse({
              post_type: "social",
              video_upload_id: videoUploadId,
              source_upload_id: item.upload_id,
              social_account: accId,
              placement: "tiktok",
              set_id: batch.set_id,
              source: "owner",
              ...(batch.when === "queue" || batch.when === "daily" ? { bulk_when: batch.when } : {}),
              ...(dailyIso ? { proposed_publish_at: dailyIso } : {}),
            }),
          });
          if (!pendingOnly) {
            if (batch.when === "queue") {
              this.hub.social.queueDraftInTx(tx, emit, inserted.id, batch.workspace_id, (d) => this.hub.canPublish(d));
            } else if (dailyIso) {
              const at = new Date().toISOString();
              tx.update(contentDrafts)
                .set({ status: "approved", decided_at: at, publish_at: dailyIso })
                .where(eq(contentDrafts.id, inserted.id))
                .run();
              emit({ type: "draft.decided", payload: { draft_id: inserted.id, status: "approved" } }, { agent_id: inserted.agent_id });
            }
          }
          return inserted;
        });
        draftByAcc[accId] = row.id;
        item.draft_by_account = draftByAcc;
        item.draft_ids = Object.values(draftByAcc);
        this.#saveBulk(batch);
      }
      item.draft_by_account = draftByAcc;
      item.draft_ids = Object.values(draftByAcc);
      item.status = "ready";
      item.error = null;
    } catch (err) {
      item.status = "failed";
      item.error = (err as Error).message;
    }
  }

  /** Read bulk batch progress (room-scoped) including current draft objects. */
  bulkStatus(batchId: string, ws = "owner") {
    const batch = this.#readBulk(batchId);
    if (!batch || batch.workspace_id !== ws) throw new HttpError(404, "batch not found");
    const drafts = batch.items
      .flatMap((i) => i.draft_ids)
      .map((id) => this.hub.content.draft(id))
      .filter((d): d is ContentDraft => !!d);
    return { batch, drafts };
  }

  /** Retry a single failed or skipped_duplicate item in a bulk batch. */
  async retryBulkItem(batchId: string, index: number, ws = "owner") {
    const initial = this.#readBulk(batchId);
    if (!initial || initial.workspace_id !== ws) throw new HttpError(404, "batch not found");
    const initItem = initial.items[index];
    if (!initItem) throw new HttpError(404, "item not found");
    if (initItem.status !== "failed" && initItem.status !== "skipped_duplicate") {
      throw new HttpError(409, `item is already ${initItem.status}`);
    }
    const wasSkippedDup = initItem.status === "skipped_duplicate";
    let fitErr: string | null = null;
    if (!initial.compress && !initItem.hd_upload_id) {
      const up = this.hub.publisher.upload(initItem.upload_id);
      if (!up) throw new HttpError(404, "video not found");
      fitErr = await this.#checkOriginalFit(up);
    }
    // Task 073 M2: re-read batch after await so concurrent caption/HD updates to other items are never overwritten.
    const batch = this.#readBulk(batchId);
    if (!batch || batch.workspace_id !== ws) throw new HttpError(404, "batch not found");
    const item = batch.items[index];
    if (!item) throw new HttpError(404, "item not found");
    if (wasSkippedDup) {
      item.target_accounts = [...batch.accounts];
      item.skipped_accounts = [];
    }
    if (fitErr) {
      item.status = "failed";
      item.error = fitErr;
      this.#saveBulk(batch);
      return this.bulkStatus(batchId, ws);
    }
    item.status = "queued";
    item.error = null;
    item.warning = null;
    this.#saveBulk(batch);
    this.#advanceBulk(batchId);
    return this.bulkStatus(batchId, ws);
  }

  /** Read the generated caption text for a `caption_only` job. */
  captionStatus(jobId: string, ws = "owner") {
    const job = this.hub.db.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.workspace_id, ws))).get();
    if (!job) throw new HttpError(404, "job not found");
    const runIds = this.hub.db.select({ id: runs.id }).from(runs).where(eq(runs.job_id, job.id)).all().map((r) => r.id);
    const evs = runIds.length
      ? this.hub.db
          .select({ type: events.type, payload: events.payload })
          .from(events)
          .where(and(inArray(events.run_id, runIds), inArray(events.type, ["agent.message", "run.failed"])))
          .orderBy(events.id)
          .all()
      : [];
    const caption = evs
      .filter((e) => e.type === "agent.message")
      .map((e) => String((e.payload as { text?: string }).text ?? ""))
      .join("")
      .trim()
      .slice(0, CAPTION_MAX_CHARS.tiktok);
    const err = evs
      .filter((e) => e.type === "run.failed")
      .map((e) => String((e.payload as { error?: string }).error ?? ""))
      .pop() ?? null;
    return { job_id: job.id, status: job.status, caption, error: job.status === "failed" ? err : null };
  }

  // ---------------------------------------------------------------- Task 074: two-step video_script -> explainer_video -> video draft

  /** Start ONE direct `explainer_video` job (0 LLM tokens) for an approved `video_script` draft. Idempotent unless `retry: true`. */
  startExplainerVideo(scriptDraftId: string, ws = "owner", opts: { retry?: boolean } = {}): { job: Job; already_started?: boolean } {
    const row = this.hub.db.select().from(contentDrafts).where(eq(contentDrafts.id, scriptDraftId)).get();
    if (!row || row.workspace_id !== ws) throw new HttpError(404, "draft not found");
    if (row.kind !== "video_script") throw new HttpError(400, "draft is not a video_script");
    if (row.status !== "approved" && row.status !== "edited") {
      throw new HttpError(409, "script must be approved before rendering");
    }
    const meta = row.meta;
    if (!meta?.script) throw new HttpError(400, "video_script draft is missing meta.script");

    if (meta.render_job_id) {
      const existing = this.hub.db.select().from(jobs).where(eq(jobs.id, meta.render_job_id)).get();
      if (existing) {
        if (!opts.retry) {
          return { job: existing as unknown as Job, already_started: true };
        }
        if (existing.status === "queued" || existing.status === "running" || existing.status === "waiting_approval") {
          throw new HttpError(409, "a render job for this script is already queued or running");
        }
      }
    }

    const pr = this.hub.content.project(row.project_id);
    let useBrand = false;
    try {
      const v = this.hub.content.readBrief(pr)?.brand?.video;
      useBrand = Boolean(v?.watermark?.enabled || v?.intro?.enabled || v?.outro?.enabled);
    } catch {
      useBrand = false;
    }

    const agent = this.#editor(row.run_id || null, ws, "explainer_render");
    const scriptToRender = meta.owner_override ? { ...meta.script, pasted: true } : meta.script;
    const job = this.hub.createJob(
      {
        agent_id: agent.id,
        project_id: row.project_id,
        type: EXPLAINER_VIDEO_JOB,
        title: `Render infografik: ${row.title}`.slice(0, 200),
        input: {
          text: `Render approved explainer script "${row.title}"`,
          script: scriptToRender,
          script_draft_id: row.id,
          brand: useBrand,
          project: pr.slug,
        },
        trigger: "manual",
      },
      ws,
    );

    const nextMeta = WebPost.parse({ ...meta, render_job_id: job.id });
    this.hub.db
      .update(contentDrafts)
      .set({ meta: nextMeta, publish_error: null })
      .where(eq(contentDrafts.id, row.id))
      .run();

    return { job };
  }

  /** Called by Hub.#afterRun when a direct `explainer_video` job finishes: creates the pending `video` draft for owner approval. */
  afterExplainerVideo(runId: string, job: { id: string; workspace_id: string; input: Record<string, unknown> }): ContentDraft | null {
    const scriptDraftId = typeof job.input.script_draft_id === "string" ? job.input.script_draft_id : null;
    if (!scriptDraftId) return null;
    const scriptRow = this.hub.db.select().from(contentDrafts).where(eq(contentDrafts.id, scriptDraftId)).get();
    if (!scriptRow || !scriptRow.meta) return null;

    let parsedOut: { video_id?: string; voice_synthesized?: boolean; hd_failed?: string; render_mode?: "hyperframes" | "frames" | "static" } = {};
    const rawOut = this.hub.store.state.runs[runId]?.output?.trim();
    if (rawOut) {
      try {
        parsedOut = JSON.parse(rawOut) as { video_id?: string; voice_synthesized?: boolean; hd_failed?: string; render_mode?: "hyperframes" | "frames" | "static" };
      } catch {
        /* ignore non-json output */
      }
    }

    const latestUpload = this.hub.db.select().from(uploads).where(eq(uploads.run_id, runId)).orderBy(desc(uploads.created_at)).get();
    const finalUploadId = parsedOut.video_id || latestUpload?.id || null;
    if (!finalUploadId) {
      this.afterExplainerVideoFailed(job, "failed", "Render selesai tetapi tiada fail video dimuat naik");
      return null;
    }

    const acc = scriptRow.meta.tiktok_account ?? scriptRow.meta.social_account ?? null;
    const caption = (scriptRow.meta.caption ?? "").trim() || scriptRow.title;
    const noteParts: string[] = [];
    if (parsedOut.voice_synthesized === false) {
      noteParts.push(
        this.hub.integrations?.tts.plan()
          ? "TTS tidak menjawab — video dirender tanpa suara (teks atas skrin sahaja). Semak servis edge-tts di Sistem → Servis, kemudian render semula."
          : "Suara belum disambung — video dirender tanpa suara. Isi Tetapan → Integrasi → TTS (panduan: docs/edge-tts.md), kemudian render semula.",
      );
    }
    if (parsedOut.hd_failed) {
      noteParts.push(`Video HD gagal (${parsedOut.hd_failed}) — menggunakan video render asal.`);
    }
    if (scriptRow.meta.owner_override) {
      noteParts.push(`Amaran suntingan pemilik: ${scriptRow.meta.owner_override}`);
    }

    const created = this.hub.store.transact((tx, emit) =>
      this.hub.content.insertDraft(tx, emit, {
        project_id: scriptRow.project_id,
        agent_id: scriptRow.agent_id,
        run_id: runId,
        platform: "tiktok",
        kind: "video",
        title: scriptRow.title,
        body: caption,
        self_check: {
          facts_match_brief: true,
          only_released_features: true,
          no_overclaims: true,
          tone_and_language_match: true,
          notes: noteParts.join(" ") || "Dirender daripada skrip yang diluluskan pemilik.",
        },
        feature_id: null,
        meta: WebPost.parse({
          post_type: "social",
          video_upload_id: finalUploadId,
          social_account: acc,
          tiktok_account: acc,
          placement: "tiktok",
          fact_sheet: scriptRow.meta?.fact_sheet,
          pillar: scriptRow.meta?.pillar,
          script_draft_id: scriptRow.id,
          ...(parsedOut.render_mode ? { render_mode: parsedOut.render_mode } : {}),
          ...(typeof parsedOut.voice_synthesized === "boolean" ? { has_voice: parsedOut.voice_synthesized } : {}),
          bulk_when: "queue",
        }),
      }),
    );

    const draft = toDraft(created);
    try {
      this.onExplainerVideoDraftCreated?.(draft, scriptRow.workspace_id);
    } catch (err) {
      console.error(`[studio] onExplainerVideoDraftCreated failed: ${(err as Error).message}`);
    }
    return draft;
  }

  /** Called by Hub.#afterRun when a direct `explainer_video` job fails or is cancelled. */
  afterExplainerVideoFailed(job: { id: string; workspace_id: string; input: Record<string, unknown> }, status: string, error?: string): void {
    const scriptDraftId = typeof job.input.script_draft_id === "string" ? job.input.script_draft_id : null;
    if (!scriptDraftId) return;
    const reason = error?.trim() || (status === "cancelled" ? "Render video dibatalkan" : `Render video ${status}`);
    const updated = this.hub.db
      .update(contentDrafts)
      .set({ publish_error: reason.slice(0, 400) })
      .where(eq(contentDrafts.id, scriptDraftId))
      .returning()
      .get();
    if (updated) {
      try {
        this.onExplainerVideoFailed?.(toDraft(updated), reason, updated.workspace_id);
      } catch (err) {
        console.error(`[studio] onExplainerVideoFailed failed: ${(err as Error).message}`);
      }
    }
  }

  /**
   * Reject-with-feedback on a `video_script` draft: starts a new `explainer_daily` revision run
   * with `input.feedback` + `input.previous_script`. Refused after 3 rounds per topic.
   */
  reviseExplainerScript(scriptDraft: ContentDraft, feedback: string, ws = "owner"): { job?: Job; refused?: string } {
    if (scriptDraft.kind !== "video_script") return {};
    const round = scriptDraft.meta?.script_round ?? 1;
    if (round >= 3) {
      return { refused: "Had maksimum 3 pusingan semakan skrip untuk topik ini telah dicapai — topik dihentikan." };
    }
    const nextRound = round + 1;
    const acc = scriptDraft.meta?.tiktok_account ?? scriptDraft.meta?.social_account ?? "";
    const rowWs = this.hub.db.select({ ws: contentDrafts.workspace_id }).from(contentDrafts).where(eq(contentDrafts.id, scriptDraft.id)).get()?.ws ?? ws;

    // R3 (081-review): Carry root job context (research, explainer_request, explainer_root_job_id) into the revision job
    const originJobId =
      scriptDraft.meta?.explainer_job_id ||
      (scriptDraft.run_id ? getRun(this.hub.db, scriptDraft.run_id)?.job_id : null) ||
      null;
    const originJob = originJobId
      ? this.hub.db.select().from(jobs).where(eq(jobs.id, originJobId)).get() ?? null
      : null;
    const originInput = (originJob?.input ?? {}) as Record<string, unknown>;
    const rootJobId =
      (typeof originInput.explainer_root_job_id === "string" && originInput.explainer_root_job_id) ||
      originJob?.id ||
      null;
    const originResearch =
      originInput.research && typeof originInput.research === "object" && Array.isArray((originInput.research as ResearchImport).fact_sheet)
        ? (originInput.research as ResearchImport)
        : null;
    const originReq =
      originInput.explainer_request && typeof originInput.explainer_request === "object"
        ? (originInput.explainer_request as Record<string, unknown>)
        : null;
    const lengthS = typeof originReq?.length_s === "number" ? originReq.length_s : 60;
    const voice = typeof originInput.voice === "string" ? originInput.voice : typeof originReq?.voice === "string" ? originReq.voice : undefined;
    const rawFormat = originInput.format ?? originReq?.format;
    const format = rawFormat === "short" || rawFormat === "story" ? rawFormat : undefined;
    const rawTheme = originInput.theme ?? originReq?.theme;
    const theme = rawTheme === "glow" || rawTheme === "paper" || rawTheme === "clean" ? rawTheme : undefined;

    const revisionText = originResearch
      ? explainerRevisionFromResearch(originResearch, {
          previousScript: scriptDraft.meta?.script ?? null,
          feedback,
          length_s: lengthS,
          voice,
          format,
          theme,
        })
      : [
          `Baiki skrip untuk topik "${scriptDraft.title}" mengikut komen pemilik dan simpan semula melalui save_script_draft:`,
          ...(format ? [`FORMAT: ${format}`] : []),
          ...(theme ? [`TEMA VISUAL: ${theme}`] : []),
          "",
          `Komen pemilik: ${feedback}`,
          ...(typeof originInput.text === "string" && originInput.text.trim()
            ? ["", "PERATURAN FAKTA ASAL (WAJIB IKUT):", originInput.text.slice(0, 2500)]
            : []),
        ].join("\n");

    const job = this.hub.createJob(
      {
        agent_id: scriptDraft.agent_id,
        project_id: scriptDraft.project_id,
        type: "explainer_daily",
        title: `Semakan skrip (${nextRound}/3): ${scriptDraft.title}`.slice(0, 200),
        input: {
          text: revisionText,
          feedback,
          previous_script: scriptDraft.meta?.script ?? null,
          script_round: nextRound,
          tiktok_account: acc,
          ...(format ? { format } : {}),
          ...(theme ? { theme } : {}),
          ...(rootJobId ? { explainer_root_job_id: rootJobId } : {}),
          ...(originResearch ? { research: originResearch } : {}),
          ...(originReq ? { explainer_request: originReq } : {}),
          ...(voice ? { voice } : {}),
        },
        trigger: "manual",
      },
      rowWs,
    );
    return { job };
  }

  /** The agent that runs it: the one that made the video, else any enabled agent with the tool (Editor first). */
  #editor(runId: string | null, ws: string, tool = "video_edit") {
    const from = runId ? getRun(this.hub.db, runId)?.agent_id : null;
    const all = visibleAgents(this.hub.db, ws).filter((a) => a.enabled && a.tools.includes(tool));
    const agent = all.find((a) => a.id === from) ?? all.find((a) => a.slug === "editor") ?? all[0];
    if (!agent) throw new HttpError(409, `no enabled agent has the ${tool} tool (turn on Editor and give it ${tool})`);
    return agent;
  }

  /** Renders made before uploads.render existed: rebuild the plan from the run's video_edit tool call. */
  #renderFromEvents(up: { name: string; run_id: string | null }): RenderInfo | null {
    if (!up.run_id) return null;
    const run = getRun(this.hub.db, up.run_id);
    const job = run ? this.hub.db.select().from(jobs).where(eq(jobs.id, run.job_id)).get() : undefined;
    const calls = this.hub.db
      .select({ payload: events.payload })
      .from(events)
      .where(and(eq(events.run_id, up.run_id), eq(events.type, "agent.tool_call")))
      .all()
      .map((e) => e.payload as { tool?: string; args?: Record<string, unknown> })
      .filter((p) => p.tool === "video_edit" && p.args);
    for (const c of calls.reverse()) {
      const plan = EditPlan.safeParse(c.args);
      if (!plan.success) continue;
      if (`${plan.data.name.replace(/\s+/g, "_")}-${plan.data.preset}.mp4` !== up.name) continue;
      const parsed = RenderInfo.safeParse({ plan: plan.data, attachments: Array.isArray(job?.input.attachments) ? job.input.attachments : [] });
      if (parsed.success) return parsed.data;
    }
    return null;
  }

  /** The owner's own clip, never edited: start from the whole video in TikTok FHD. */
  #fresh(up: { id: string; name: string; content_type: string }): RenderInfo {
    return { plan: EditPlan.parse({ clips: [{ video: 1 }], name: up.name.replace(/\.[^.]+$/, "").replace(/[^\w\- ]+/g, "_").slice(0, 60) || "edit" }), attachments: [{ id: up.id, name: up.name, content_type: up.content_type }] };
  }
}
