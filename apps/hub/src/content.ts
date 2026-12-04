import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, desc, eq, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
  ProjectBrief,
  TIMEZONE,
  WebPost,
  type ContentDraft,
  type DraftDecision,
  type FeatureNote,
  type FeatureNoteInput,
  type ProjectContext,
  type SelfCheck,
} from "@agent-office/shared";
import type { Db } from "./db/client.ts";
import { contentDrafts, featureLog, projects, uploads } from "./db/schema.ts";
import type { Emit, EventStore } from "./events.ts";
import { HttpError, newId } from "./repo.ts";
import { checkRoomUploads } from "./scope.ts";

type ProjectRow = typeof projects.$inferSelect;
type DraftRow = typeof contentDrafts.$inferSelect;
type FeatureRow = typeof featureLog.$inferSelect;

const PAST_DRAFTS_IN_CONTEXT = 12;
const FEATURES_IN_CONTEXT = 15;

export const toDraft = (r: DraftRow): ContentDraft => ({
  id: r.id,
  project_id: r.project_id,
  agent_id: r.agent_id,
  run_id: r.run_id,
  feature_id: r.feature_id,
  platform: r.platform as ContentDraft["platform"],
  kind: r.kind as ContentDraft["kind"],
  title: r.title,
  body: r.body,
  status: r.status,
  self_check: (r.self_check as SelfCheck | null) ?? null,
  owner_feedback: r.owner_feedback,
  original_body: r.original_body,
  created_at: r.created_at,
  decided_at: r.decided_at,
  meta: r.meta ?? null,
  published_url: r.published_url,
  publish_error: r.publish_error,
  publish_at: r.publish_at,
});

const MAX_SCHEDULE_DAYS = 60;
/** A schedule time as UTC ISO (so it compares as text): at least a minute ahead, at most 60 days. */
function scheduleTime(value: string, now = Date.now()): string {
  const t = Date.parse(value);
  if (Number.isNaN(t)) throw new HttpError(400, "invalid publish time");
  if (t < now + 60_000) throw new HttpError(400, "the publish time must be at least a minute from now");
  if (t > now + MAX_SCHEDULE_DAYS * 86_400_000) throw new HttpError(400, `the publish time must be within ${MAX_SCHEDULE_DAYS} days`);
  return new Date(t).toISOString();
}

export const toFeature = (r: FeatureRow): FeatureNote => ({
  id: r.id,
  project_id: r.project_id,
  title: r.title,
  user_facing_note: r.user_facing_note,
  source_pr_url: r.source_pr_url,
  released_at: r.released_at,
  screenshot_path: r.screenshot_path,
  announced: r.announced,
});

const BRIEF_HEADER = "# Project brief for Agent Office (spec §9). Marketing reads ONLY this, the feature log and past drafts.\n";

/**
 * Project briefs (projects/<slug>/brief.yaml), the feature log
 * (feature_log + projects/<slug>/FEATURES.md) and content drafts.
 */
export class Content {
  constructor(
    private readonly db: Db,
    private readonly store: EventStore,
    readonly projectsDir: string,
  ) {}

  project(id: string): ProjectRow {
    const p = this.db.select().from(projects).where(eq(projects.id, id)).get();
    if (!p) throw new HttpError(404, "project not found");
    return p;
  }

  /** projects/<slug> for the owner, projects/<workspace>/<slug> for a member (slugs are unique per workspace). */
  #rel(p: { slug: string; workspace_id: string }) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(p.slug)) throw new HttpError(400, "invalid project slug");
    if (p.workspace_id !== "owner" && !/^ws_[a-z0-9]+$/.test(p.workspace_id)) throw new HttpError(400, "invalid workspace");
    return p.workspace_id === "owner" ? p.slug : `${p.workspace_id}/${p.slug}`;
  }

  #dir(p: { slug: string; workspace_id: string }) {
    return join(this.projectsDir, this.#rel(p));
  }

  /** Where the brief lives, relative to the repo (shown to the owner). */
  briefPath(p: { slug: string; workspace_id: string }) {
    return `projects/${this.#rel(p)}/brief.yaml`;
  }

  // ---------------------------------------------------------------- briefs

  /** null when the project has no brief yet. Throws 409 when the file exists but is invalid (owner edited it by hand). */
  readBrief(p: ProjectRow): ProjectBrief | null {
    const file = join(this.#dir(p), "brief.yaml");
    if (!existsSync(file)) return null;
    let raw: unknown;
    try {
      raw = parseYaml(readFileSync(file, "utf8"));
    } catch (err) {
      throw new HttpError(409, `brief.yaml is not valid YAML: ${(err as Error).message}`);
    }
    const parsed = ProjectBrief.safeParse(raw);
    if (!parsed.success) throw new HttpError(409, `brief.yaml does not match the brief format: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    return parsed.data;
  }

  /** Brief for agents: an invalid file counts as missing (logged) rather than failing the run. */
  #briefForAgents(p: ProjectRow): ProjectBrief | null {
    try {
      return this.readBrief(p);
    } catch (err) {
      console.error(`[hub] brief for ${p.slug} skipped: ${(err as Error).message}`);
      return null;
    }
  }

  writeBrief(p: ProjectRow, input: unknown): ProjectBrief {
    const brief = ProjectBrief.parse(input);
    const dir = this.#dir(p);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "brief.yaml");
    // write-then-rename so a crash never leaves half a brief
    writeFileSync(`${file}.tmp`, BRIEF_HEADER + stringifyYaml(brief, { lineWidth: 0 }));
    renameSync(`${file}.tmp`, file);
    const rel = this.briefPath(p);
    if (p.brief_path !== rel) this.db.update(projects).set({ brief_path: rel }).where(eq(projects.id, p.id)).run();
    return brief;
  }

  // ---------------------------------------------------------------- feature log

  features(projectId: string): FeatureNote[] {
    return this.db.select().from(featureLog).where(eq(featureLog.project_id, projectId)).orderBy(desc(featureLog.released_at)).all().map(toFeature);
  }

  /** Insert a feature note and emit feature.released, inside the caller's transaction. Writes FEATURES.md after commit via `appendFeaturesMd`. */
  insertFeature(tx: Db, emit: Emit, projectId: string, note: FeatureNoteInput & { title: string; user_facing_note: string }, meta: { run_id?: string | null; agent_id?: string | null } = {}): FeatureRow {
    const row = tx
      .insert(featureLog)
      .values({ id: newId("fea"), project_id: projectId, title: note.title, user_facing_note: note.user_facing_note, source_pr_url: note.source_pr_url ?? null })
      .returning()
      .get();
    emit({ type: "feature.released", payload: { project_id: projectId, feature_log_id: row.id } }, meta);
    return row;
  }

  appendFeaturesMd(p: ProjectRow, f: FeatureRow): void {
    const dir = this.#dir(p);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "FEATURES.md");
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date(f.released_at));
    if (!existsSync(file)) writeFileSync(file, `# ${p.name}: what's new\n\nUser-facing notes, newest last. Written by Agent Office (Coder) after each release.\n`);
    appendFileSync(file, `\n## ${date} · ${f.title}\n\n${f.user_facing_note}\n${f.source_pr_url ? `\n<sub>Source: ${f.source_pr_url}</sub>\n` : ""}`);
  }

  // ---------------------------------------------------------------- drafts

  draft(id: string): ContentDraft | null {
    const row = this.db.select().from(contentDrafts).where(eq(contentDrafts.id, id)).get();
    return row ? toDraft(row) : null;
  }

  listDrafts(filter: { status?: string; project_id?: string; limit?: number; workspace_id?: string }): ContentDraft[] {
    const conds = [eq(contentDrafts.workspace_id, filter.workspace_id ?? "owner")];
    if (filter.status === "pending") conds.push(eq(contentDrafts.status, "draft"));
    else if (filter.status === "decided") conds.push(ne(contentDrafts.status, "draft"));
    if (filter.project_id) conds.push(eq(contentDrafts.project_id, filter.project_id));
    return this.db
      .select()
      .from(contentDrafts)
      .where(and(...conds))
      .orderBy(desc(contentDrafts.created_at), desc(contentDrafts.id))
      .limit(Math.min(filter.limit ?? 200, 500))
      .all()
      .map(toDraft);
  }

  /** Query all drafts belonging to `setId` directly in SQLite (no 500-row cap; 042 review #8). */
  listDraftsBySet(workspaceId: string, setId: string, projectId?: string): ContentDraft[] {
    const conds = [
      eq(contentDrafts.workspace_id, workspaceId),
      sql`json_extract(${contentDrafts.meta}, '$.set_id') = ${setId}`,
    ];
    if (projectId) conds.push(eq(contentDrafts.project_id, projectId));
    return this.db
      .select()
      .from(contentDrafts)
      .where(and(...conds))
      .orderBy(desc(contentDrafts.created_at), desc(contentDrafts.id))
      .all()
      .map(toDraft);
  }

  insertDraft(
    tx: Db,
    emit: Emit,
    d: { project_id: string; agent_id: string; run_id: string; platform: string; kind: string; title: string; body: string; self_check: SelfCheck; feature_id: string | null; meta?: WebPost | null },
  ): DraftRow {
    // a draft belongs to its project's workspace
    const ws = tx.select({ w: projects.workspace_id }).from(projects).where(eq(projects.id, d.project_id)).get()?.w ?? "owner";
    const row = tx
      .insert(contentDrafts)
      .values({ id: newId("drf"), ...d, workspace_id: ws, original_body: d.body, status: "draft" })
      .returning()
      .get();
    emit(
      { type: "draft.created", payload: { draft_id: row.id, project_id: d.project_id, platform: d.platform, kind: d.kind } },
      { run_id: d.run_id, agent_id: d.agent_id },
    );
    return row;
  }

  /**
   * Owner's decision. Approving with a changed body records "edited" and keeps
   * the original: both are the agent's style memory. An approved style guide
   * becomes the brief's style notes.
   */
  /**
   * Swap a pending draft's video (a new render from the Video Studio, or the owner's own export
   * from OpenCut). Only while the draft waits for a decision, and only for video uploads.
   */
  setDraftVideo(id: string, uploadId: string): ContentDraft {
    const row = this.db.select().from(contentDrafts).where(eq(contentDrafts.id, id)).get();
    if (!row) throw new HttpError(404, "draft not found");
    if (row.status !== "draft") throw new HttpError(409, `draft is already ${row.status}`);
    const up = this.db.select().from(uploads).where(eq(uploads.id, uploadId)).get();
    if (!up?.content_type.startsWith("video/")) throw new HttpError(400, "not a video upload");
    const meta = WebPost.parse({ ...(row.meta ?? { post_type: "social" }), video_upload_id: up.id });
    const updated = this.store.transact((tx, emit) => {
      const r = tx.update(contentDrafts).set({ meta }).where(eq(contentDrafts.id, id)).returning().get()!;
      emit({ type: "draft.updated", payload: { draft_id: id, video_upload_id: up.id } }, { agent_id: row.agent_id });
      return r;
    });
    return toDraft(updated);
  }

  /** Change which social account a draft posts to (before it is posted; a failed post can be retried there). */
  setDraftAccount(id: string, account: string | null, workspaceId: string): ContentDraft {
    const row = this.db.select().from(contentDrafts).where(eq(contentDrafts.id, id)).get();
    if (!row || row.workspace_id !== workspaceId) throw new HttpError(404, "draft not found");
    if (row.status === "published" || row.status === "rejected") throw new HttpError(409, `draft is already ${row.status}`);
    const meta = WebPost.parse({ ...(row.meta ?? { post_type: "social" }), social_account: account });
    const updated = this.store.transact((tx, emit) => {
      const r = tx.update(contentDrafts).set({ meta }).where(eq(contentDrafts.id, id)).returning().get()!;
      emit({ type: "draft.updated", payload: { draft_id: id, video_upload_id: meta.video_upload_id } }, { agent_id: row.agent_id });
      return r;
    });
    return toDraft(updated);
  }

  decideDraft(id: string, decision: DraftDecision): ContentDraft {
    const row = this.db.select().from(contentDrafts).where(eq(contentDrafts.id, id)).get();
    if (!row) throw new HttpError(404, "draft not found");
    if (row.status !== "draft") throw new HttpError(409, `draft is already ${row.status}`);
    const at = new Date().toISOString();
    const approve = decision.decision === "approve" ? decision : null;
    const body = approve?.body ?? row.body;
    const title = approve?.title ?? row.title;
    if (approve && !body.trim()) throw new HttpError(400, "caption cannot be empty");
    // website & social posts: the owner may change fields before approving; every image/cover/video must belong to this room (040 re-review #1)
    let meta = row.meta;
    if (approve?.meta) {
      meta = WebPost.parse({ ...(row.meta ?? { post_type: "social" }), ...approve.meta });
      checkRoomUploads(this.db, row.workspace_id, meta);
    }
    const changed = body.trim() !== row.original_body.trim() || title !== row.title || JSON.stringify(meta) !== JSON.stringify(row.meta);
    const status = !approve ? "rejected" : changed ? "edited" : "approved";
    const updated = this.store.transact((tx, emit) => {
      const r = tx
        .update(contentDrafts)
        .set({ status, body, title, meta, owner_feedback: decision.feedback?.trim() || null, decided_at: at, publish_at: approve?.publish_at ? scheduleTime(approve.publish_at) : null })
        .where(eq(contentDrafts.id, id))
        .returning()
        .get()!;
      if (status !== "rejected" && row.feature_id && row.kind === "announcement") {
        tx.update(featureLog).set({ announced: true }).where(eq(featureLog.id, row.feature_id)).run();
      }
      emit({ type: "draft.decided", payload: { draft_id: id, status } }, { agent_id: row.agent_id });
      return r;
    });
    if (status !== "rejected" && row.kind === "style_guide") {
      const p = this.project(row.project_id);
      const brief = this.readBrief(p) ?? ProjectBrief.parse({ project: p.name });
      this.writeBrief(p, { ...brief, style_notes: body.slice(0, 6000) });
    }
    return toDraft(updated);
  }

  /** Set or clear the time an approved draft goes out. Only before it is published. Clears `meta.queued` (Task 073 L1). */
  scheduleDraft(id: string, publishAt: string | null): ContentDraft {
    const row = this.db.select().from(contentDrafts).where(eq(contentDrafts.id, id)).get();
    if (!row) throw new HttpError(404, "draft not found");
    if (row.status !== "approved" && row.status !== "edited") throw new HttpError(409, row.status === "draft" ? "approve the draft first" : `draft is already ${row.status}`);
    const nextMeta = row.meta?.queued ? { ...row.meta, queued: undefined } : row.meta;
    const r = this.db
      .update(contentDrafts)
      .set({ publish_at: publishAt ? scheduleTime(publishAt) : null, ...(row.meta?.queued ? { meta: nextMeta } : {}) })
      .where(eq(contentDrafts.id, id))
      .returning()
      .get()!;
    return toDraft(r);
  }

  /** Swap `publish_at` between two scheduled drafts in the same project and workspace (Grid Planner drag-swap). */
  swapDraftSchedule(aId: string, bId: string, workspaceId = "owner"): { a: ContentDraft; b: ContentDraft } {
    if (aId === bId) throw new HttpError(400, "cannot swap a draft with itself");
    const rowA = this.db.select().from(contentDrafts).where(eq(contentDrafts.id, aId)).get();
    const rowB = this.db.select().from(contentDrafts).where(eq(contentDrafts.id, bId)).get();
    if (!rowA || !rowB || rowA.workspace_id !== workspaceId || rowB.workspace_id !== workspaceId) {
      throw new HttpError(404, "draft not found");
    }
    if (rowA.project_id !== rowB.project_id) throw new HttpError(400, "both drafts must belong to the same project");
    const isScheduled = (r: DraftRow) => !!r.publish_at && (r.status === "approved" || r.status === "edited");
    if (!isScheduled(rowA) || !isScheduled(rowB)) throw new HttpError(400, "both drafts must be scheduled");
    const [a, b] = this.store.transact((tx) => {
      const metaA = rowA.meta?.queued ? { ...rowA.meta, queued: undefined } : rowA.meta;
      const metaB = rowB.meta?.queued ? { ...rowB.meta, queued: undefined } : rowB.meta;
      const updatedA = tx
        .update(contentDrafts)
        .set({ publish_at: rowB.publish_at, ...(rowA.meta?.queued ? { meta: metaA } : {}) })
        .where(eq(contentDrafts.id, rowA.id))
        .returning()
        .get()!;
      const updatedB = tx
        .update(contentDrafts)
        .set({ publish_at: rowA.publish_at, ...(rowB.meta?.queued ? { meta: metaB } : {}) })
        .where(eq(contentDrafts.id, rowB.id))
        .returning()
        .get()!;
      return [updatedA, updatedB] as const;
    });
    return { a: toDraft(a), b: toDraft(b) };
  }

  /** Scheduled drafts whose time has come (any room). */
  dueScheduled(now = new Date()): { id: string; workspace_id: string }[] {
    return this.db
      .select({ id: contentDrafts.id, workspace_id: contentDrafts.workspace_id })
      .from(contentDrafts)
      .where(and(isNotNull(contentDrafts.publish_at), lte(contentDrafts.publish_at, now.toISOString()), inArray(contentDrafts.status, ["approved", "edited"])))
      .all();
  }

  /** The scheduled time is used once: cleared before the attempt, so a failure is not retried every minute. */
  clearSchedule(id: string): void {
    this.db.update(contentDrafts).set({ publish_at: null }).where(eq(contentDrafts.id, id)).run();
  }

  // ---------------------------------------------------------------- agent context

  /** Everything Marketing may read: briefs, released features and decided drafts (the owner's feedback). */
  context(projectIds: string[] | "all", workspaceId = "owner"): ProjectContext {
    const rows =
      projectIds === "all"
        ? this.db.select().from(projects).where(and(eq(projects.enabled, true), eq(projects.workspace_id, workspaceId))).all()
        : projectIds.length
          ? this.db.select().from(projects).where(and(inArray(projects.id, projectIds), eq(projects.workspace_id, workspaceId))).all()
          : [];
    const today = new Intl.DateTimeFormat("en-GB", { timeZone: TIMEZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
    return {
      today,
      projects: rows.map((p) => ({
        id: p.id,
        slug: p.slug,
        name: p.name,
        live_url: p.live_url,
        publish: p.publish?.url && p.publish.info ? p.publish.info : null,
        social: [],
        published_posts: this.db
          .select()
          .from(contentDrafts)
          .where(and(eq(contentDrafts.project_id, p.id), eq(contentDrafts.kind, "web_post"), eq(contentDrafts.status, "published")))
          .orderBy(desc(contentDrafts.decided_at))
          .limit(20)
          .all()
          .map((d) => ({ draft_id: d.id, title: d.title, post_type: d.meta?.post_type ?? "", event_date: d.meta?.event_date ?? "", url: d.published_url })),
        brief: this.#briefForAgents(p),
        features: this.db
          .select()
          .from(featureLog)
          .where(eq(featureLog.project_id, p.id))
          .orderBy(desc(featureLog.released_at))
          .limit(FEATURES_IN_CONTEXT)
          .all()
          .map((f) => ({ title: f.title, user_facing_note: f.user_facing_note, released_at: f.released_at })),
        past_drafts: this.db
          .select()
          .from(contentDrafts)
          .where(and(eq(contentDrafts.project_id, p.id), ne(contentDrafts.status, "draft")))
          .orderBy(desc(contentDrafts.decided_at))
          .limit(PAST_DRAFTS_IN_CONTEXT)
          .all()
          .map((d) => ({
            platform: d.platform as ProjectContext["projects"][number]["past_drafts"][number]["platform"],
            kind: d.kind as ProjectContext["projects"][number]["past_drafts"][number]["kind"],
            status: d.status,
            body: d.body,
            original_body: d.original_body,
            owner_feedback: d.owner_feedback,
          })),
      })),
    };
  }
}
