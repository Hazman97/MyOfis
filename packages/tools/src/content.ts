import { z } from "zod";
import {
  DraftKind,
  DraftPlacement,
  ExplainerScript,
  FeatureNoteInput,
  Platform,
  SelfCheck,
  WebPost,
  formatScriptDraftBody,
  placementCheck,
  validateExplainerFacts,
  ensureSourcesLine,
  factsOutsideVerifiedResearch,
  validateExplainerScript,
  type ProjectContext,
} from "@agent-office/shared";
import { ToolDenied, defineTool, type ToolContext } from "./types.ts";

/**
 * Marketing's tools (spec Â§8.4): it reads ONLY the brief, the feature log and
 * past drafts that the hub put in the run's project context, and it can only
 * write drafts. Plus the Coder's feature note.
 */

type Ctx = ProjectContext["projects"][number];

const projectArg = z.string().max(64).optional().describe("Project slug. Defaults to the job's project.");

function contextOf(ctx: ToolContext): ProjectContext {
  if (!ctx.projectContext) throw new ToolDenied("no project context for this run (only Marketing jobs get briefs)");
  return ctx.projectContext;
}

export function resolveProject(ctx: ToolContext, ref: string | undefined): Ctx {
  const pc = contextOf(ctx);
  const p = ref
    ? pc.projects.find((x) => x.slug === ref || x.id === ref)
    : pc.projects.find((x) => x.id === ctx.projectId) ?? (pc.projects.length === 1 ? pc.projects[0] : undefined);
  if (!p) {
    const names = pc.projects.map((x) => x.slug).join(", ") || "none";
    throw new ToolDenied(ref ? `unknown project "${ref}". Projects: ${names}` : `say which project (one of: ${names})`);
  }
  return p;
}

export function validateDraftAgainstBrief(p: Ctx, body: string, selfCheck: z.infer<typeof SelfCheck>, kind: string): void {
  const failed = (["facts_match_brief", "only_released_features", "no_overclaims", "tone_and_language_match"] as const).filter((k) => !selfCheck[k]);
  if (failed.length) throw new ToolDenied(`self-check failed (${failed.join(", ")}). Fix the draft so every check is true, then save it again.`);
  const lower = body.toLowerCase();
  const banned = forbiddenPhrases(p).find((f) => lower.includes(f));
  if (banned) throw new ToolDenied(`the draft says "${banned}", which the brief forbids. Rewrite without it.`);
  const copied = kind === "style_guide" ? null : copiedFrom(body, p.brief?.good_examples ?? []);
  if (copied) throw new ToolDenied(`the draft copies an example post word for word ("${copied}â€¦"). Learn the style; write new sentences.`);
}

function pickProject(ctx: ToolContext, slug: string | undefined): Ctx {
  return resolveProject(ctx, slug);
}

export const readBriefTool = defineTool({
  name: "read_brief",
  description:
    "Read a project's brief: what it is, who it is for, prices, facts, tone, language per platform, things never to say, the owner's favourite example posts and the style notes. " +
    "Only state facts that are in the brief or the feature log.",
  category: "read_docs",
  input: z.object({ project: projectArg }),
  risk: () => "safe",
  describe: (i) => `read the brief${i.project ? ` of ${i.project}` : ""}`,
  async execute(i, ctx) {
    const p = pickProject(ctx, i.project);
    if (!p.brief) {
      return {
        ok: true,
        summary: `${p.slug} has no brief yet`,
        output: { project: p.slug, name: p.name, brief: null, note: "No brief yet. Write only general copy without prices or claims, and say in the self-check notes that the owner should fill in the brief." },
      };
    }
    return { ok: true, summary: `brief of ${p.slug}`, output: { project: p.slug, name: p.name, live_url: p.live_url, today: contextOf(ctx).today, brief: p.brief } };
  },
});

export const readFeatureLogTool = defineTool({
  name: "read_feature_log",
  description: "Read the project's released features (user-facing notes, newest first). Never announce a feature that is not here or in the brief.",
  category: "read_docs",
  input: z.object({ project: projectArg, limit: z.number().int().min(1).max(15).default(10) }),
  risk: () => "safe",
  describe: (i) => `read the feature log${i.project ? ` of ${i.project}` : ""}`,
  async execute(i, ctx) {
    const p = pickProject(ctx, i.project);
    return { ok: true, summary: `${Math.min(i.limit, p.features.length)} features of ${p.slug}`, output: p.features.slice(0, i.limit) };
  },
});

export const readPastDraftsTool = defineTool({
  name: "read_past_drafts",
  description:
    "Read drafts the owner already decided on, with their edits and feedback. Approved and edited ones show what the owner likes " +
    "(compare original_body with body to see what they changed); rejected ones with feedback show what to avoid.",
  category: "read_docs",
  input: z.object({ project: projectArg, platform: Platform.optional() }),
  risk: () => "safe",
  describe: (i) => `read past drafts${i.project ? ` of ${i.project}` : ""}`,
  async execute(i, ctx) {
    const p = pickProject(ctx, i.project);
    const list = p.past_drafts.filter((d) => !i.platform || d.platform === i.platform);
    return { ok: true, summary: `${list.length} past drafts of ${p.slug}`, output: list };
  },
});

const COPY_RUN = 12;
const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];

/** Phrases the brief forbids, taken from quoted text in `do_not` (e.g. guna "terbaik di Malaysia"), plus the spec's example. */
function forbiddenPhrases(p: Ctx): string[] {
  const out = new Set(["terbaik di malaysia"]);
  for (const rule of p.brief?.do_not ?? []) for (const m of rule.matchAll(/["â€œâ€']([^"â€œâ€']{3,80})["â€œâ€']/g)) out.add(m[1]!.toLowerCase());
  return [...out];
}

/** A run of COPY_RUN identical words shared with an example post means copying, not learning the style. */
function copiedFrom(body: string, examples: string[]): string | null {
  const shingles = new Set<string>();
  for (const ex of examples) {
    const w = words(ex);
    for (let i = 0; i + COPY_RUN <= w.length; i++) shingles.add(w.slice(i, i + COPY_RUN).join(" "));
  }
  if (!shingles.size) return null;
  const w = words(body);
  for (let i = 0; i + COPY_RUN <= w.length; i++) {
    const s = w.slice(i, i + COPY_RUN).join(" ");
    if (shingles.has(s)) return s;
  }
  return null;
}

export const saveDraftTool = defineTool({
  name: "save_draft",
  description:
    "Save ONE content draft for the owner to review (one per variant). Nothing is ever published; the owner approves, edits or rejects it. " +
    "Before saving, review it yourself and fill self_check honestly: if a check would be false, fix the draft first.",
  category: "write",
  input: z.object({
    project: projectArg,
    platform: Platform,
    kind: DraftKind,
    title: z.string().min(1).max(200).describe('Short label, e.g. "Caption A: cuti sekolah"'),
    body: z.string().min(1).max(20_000).describe("The full draft, ready to paste"),
    self_check: SelfCheck,
    cover_photo: z.number().int().min(1).max(10).optional().describe("A photo the owner sent (1 = first file) to post with this caption, e.g. on Facebook"),
    images: z.array(z.string().max(64)).max(10).optional().describe("Image upload ids rendered by design_render (or attached), in carousel order"),
    video: z.string().max(64).optional().describe('A video to post with this caption: a video_id from video_edit, "last" (the newest video_edit render), or the id of a video the owner sent'),
    placement: DraftPlacement.optional().describe("Social placement: tiktok, ig_feed, ig_carousel, ig_reels, ig_story, fb_feed, fb_reels, fb_story, threads, yt_shorts"),
    set_id: z.string().regex(/^[A-Za-z0-9_-]{3,40}$/).optional().describe("Group ID shared across all platform drafts of one post idea (3â€“40 chars: letters, digits, _, -)"),
    proposed_publish_at: z.string().datetime({ offset: true }).max(40).optional().describe("Optional proposed publish ISO timestamp with offset (e.g. from content_week)"),
    first_comment: z.string().trim().max(1000).optional().describe("Optional first comment to post automatically where supported (IG/FB/YouTube/Threads, not TikTok or Stories)"),
  }),
  risk: () => "safe",
  describe: (i) => `save a ${i.platform} ${i.kind} draft: ${i.title}`,
  async execute(i, ctx) {
    const p = pickProject(ctx, i.project);
    validateDraftAgainstBrief(p, i.body, i.self_check, i.kind);
    let meta: WebPost | undefined;
    let cover: string | null = null;
    if (i.cover_photo) {
      const a = ctx.attachments[i.cover_photo - 1];
      if (!a) throw new ToolDenied(`there is no photo ${i.cover_photo}; the owner sent ${ctx.attachments.length}`);
      if (!a.content_type.startsWith("image/")) throw new ToolDenied(`file ${i.cover_photo} is a video, not a photo: pass it as video instead`);
      cover = a.id;
    }
    let video: string | null = null;
    let factSheet: { claim: string; value: string; source_url?: string; title?: string; published_at?: string; verified: boolean }[] | undefined;
    let pillar: "tech" | "general" | "money" | "trend" | undefined;
    let unverified: boolean | undefined;
    let renderMode: "hyperframes" | "frames" | "static" | undefined;
    if (i.video) {
      const v = i.video === "last" ? ctx.renders.at(-1) : [...ctx.renders, ...ctx.attachments].find((f) => f.id === i.video && f.content_type.startsWith("video/"));
      if (!v) throw new ToolDenied(`unknown video "${i.video}": use the video_id that video_edit returned`);
      video = v.id;
      const rv = ctx.renders.find((r) => r.id === v.id);
      const fallbackRender = [...ctx.renders].reverse().find((r) => r.fact_sheet?.length || r.pillar || r.render_mode);
      if (rv?.fact_sheet?.length) factSheet = rv.fact_sheet;
      else if (fallbackRender?.fact_sheet?.length) factSheet = fallbackRender.fact_sheet;
      pillar = rv?.pillar ?? fallbackRender?.pillar;
      if (rv?.unverified ?? fallbackRender?.unverified) unverified = true;
      renderMode = rv?.render_mode ?? fallbackRender?.render_mode;
    }
    const images = i.images?.length ? i.images : [];
    if (cover || video || images.length || i.placement || i.set_id || i.proposed_publish_at || i.first_comment) {
      meta = WebPost.parse({
        post_type: "social",
        cover_upload_id: cover ?? (images[0] ?? null),
        video_upload_id: video,
        images,
        ...(i.placement ? { placement: i.placement } : {}),
        ...(i.set_id ? { set_id: i.set_id } : {}),
        ...(i.proposed_publish_at ? { proposed_publish_at: i.proposed_publish_at } : {}),
        ...(i.first_comment ? { first_comment: i.first_comment } : {}),
        ...(factSheet ? { fact_sheet: factSheet } : {}),
        ...(pillar ? { pillar } : {}),
        ...(unverified ? { unverified } : {}),
        ...(renderMode ? { render_mode: renderMode } : {}),
      });
    }
    const problems = placementCheck({ platform: i.platform, kind: i.kind, title: i.title, body: i.body, meta });
    if (problems.length) {
      throw new ToolDenied(`Draft tidak memenuhi syarat placement: ${problems.join(" ")}`);
    }
    const ack = await ctx.saveDraft({ project_id: p.id, platform: i.platform, kind: i.kind, title: i.title, body: i.body, self_check: i.self_check, ...(meta ? { meta } : {}) });
    if (ack && !ack.ok) throw new ToolDenied(`hub refused draft: ${ack.error || "unknown error"}`);
    return { ok: true, summary: `draft saved: ${i.platform} ${i.kind}`, output: { saved: true, project: p.slug, status: "waiting for the owner" } };
  },
});

export const draftWebPostTool = defineTool({
  name: "draft_web_post",
  description:
    "Write a post for a project's own website (news, event, tournament, vlogâ€¦). It waits in the owner's Drafts inbox; when the owner approves it, " +
    "Agent Office publishes it to the site. Use the project's post types (see read_brief: website publishing). Body is Markdown. " +
    "Use the owner's photo as the cover with cover_photo (1 = the first photo they sent with this message). Never invent prices, dates or prizes: ask the owner if a fact is missing.",
  category: "write",
  input: z.object({
    project: projectArg,
    post_type: z.string().min(1).max(40),
    title: z.string().trim().min(3).max(140),
    excerpt: z.string().trim().min(10).max(300).describe("One or two sentences shown on the post card"),
    body: z.string().min(20).max(20_000).describe("The full post in Markdown"),
    tags: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
    event_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD, for events and tournaments"),
    event_time: z.string().regex(/^\d{2}:\d{2}$/).optional().describe("HH:MM, 24-hour"),
    location: z.string().max(200).optional(),
    video_url: z.string().url().optional().describe("For vlogs: a YouTube/TikTok link the owner gave"),
    cover_photo: z.number().int().min(1).max(10).optional().describe("Which photo the owner sent to use as the cover (1 = first file)"),
    self_check: SelfCheck,
  }),
  risk: () => "safe",
  describe: (i) => `draft a ${i.post_type} post: ${i.title}`,
  async execute(i, ctx) {
    const p = pickProject(ctx, i.project);
    if (!p.publish) throw new ToolDenied(`${p.name} has no website publishing set up. Tell the owner to set it in Projects â†’ Website publishing, or write the post with save_draft instead.`);
    if (!p.publish.post_types.includes(i.post_type)) throw new ToolDenied(`post_type must be one of: ${p.publish.post_types.join(", ")}`);
    const failed = (["facts_match_brief", "only_released_features", "no_overclaims", "tone_and_language_match"] as const).filter((k) => !i.self_check[k]);
    if (failed.length) throw new ToolDenied(`self-check failed (${failed.join(", ")}). Fix the post so every check is true, then save it again.`);
    const banned = forbiddenPhrases(p).find((f) => `${i.title} ${i.body}`.toLowerCase().includes(f));
    if (banned) throw new ToolDenied(`the post says "${banned}", which the brief forbids. Rewrite without it.`);
    let cover: string | null = null;
    if (i.cover_photo) {
      const a = ctx.attachments[i.cover_photo - 1];
      if (!a) throw new ToolDenied(`there is no photo ${i.cover_photo}; the owner sent ${ctx.attachments.length}`);
      if (!a.content_type.startsWith("image/")) throw new ToolDenied(`file ${i.cover_photo} is a video; the cover must be a photo`);
      cover = a.id;
    }
    const meta = WebPost.parse({
      post_type: i.post_type,
      excerpt: i.excerpt,
      tags: i.tags,
      event_date: i.event_date ?? "",
      event_time: i.event_time ?? "",
      location: i.location ?? "",
      video_url: i.video_url ?? "",
      cover_upload_id: cover,
    });
    ctx.saveDraft({ project_id: p.id, platform: "website", kind: "web_post", title: i.title, body: i.body, self_check: i.self_check, meta });
    return { ok: true, summary: `website post drafted: ${i.title}`, output: { saved: true, project: p.slug, status: "waiting for the owner; it is published when they approve it" } };
  },
});

export const readBookingsTool = defineTool({
  name: "read_bookings",
  description:
    "Read a project's bookings from its website (e.g. SmashPoint's courts): who plays when, payment status, weekly regulars, opening hours and free slots. " +
    "Dates are YYYY-MM-DD in Malaysia time; up to 14 days. The data has customers' names and phone numbers: use it only in reports for the owner, never in public posts.",
  category: "read_docs",
  input: z.object({
    project: projectArg,
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("First day (default: today)"),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Last day (default: same as from)"),
  }),
  risk: () => "safe",
  describe: (i) => `read bookings ${i.from ?? "today"}${i.to ? ` to ${i.to}` : ""}`,
  async execute(i, ctx) {
    const p = pickProject(ctx, i.project);
    if (!p.publish) throw new ToolDenied(`${p.name} is not connected to Agent Office (Projects â†’ Website).`);
    const params: Record<string, string> = {};
    if (i.from) params.from = i.from;
    if (i.to) params.to = i.to;
    const data = (await ctx.siteData(p.id, "bookings", params)) as { bookings?: unknown[] } | null;
    return { ok: true, summary: `${data?.bookings?.length ?? 0} bookings from ${p.name}`, output: data };
  },
});

/** A live post this project's website got from Agent Office, found by draft id. */
function livePost(ctx: ToolContext, project: string | undefined, draftId: string) {
  const p = pickProject(ctx, project);
  const post = p.published_posts.find((x) => x.draft_id === draftId);
  if (!post) {
    const list = p.published_posts.map((x) => `${x.draft_id} "${x.title}"`).join("; ") || "none";
    throw new ToolDenied(`no live post ${draftId} on ${p.name}. Live posts: ${list}`);
  }
  return post;
}

export const updateWebPostTool = defineTool({
  name: "update_web_post",
  description:
    "Change a post that is already live on a project's website (e.g. new date, fixed price, extra details). Find it in the projects' published_posts by draft_id. " +
    "Send only the fields that change; body is the full new Markdown body. The owner approves the change before the website is updated.",
  category: "write",
  input: z.object({
    project: projectArg,
    draft_id: z.string().min(4).max(64),
    title: z.string().trim().min(3).max(140).optional(),
    excerpt: z.string().trim().max(300).optional(),
    body: z.string().min(20).max(20_000).optional(),
    post_type: z.string().max(40).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(8).optional(),
    event_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    event_time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    location: z.string().max(200).optional(),
    reason: z.string().min(3).max(300).describe("One line for the owner: what changes and why"),
  }),
  risk: () => "review",
  describe: (i) => {
    const changes = (["title", "excerpt", "post_type", "event_date", "event_time", "location"] as const).filter((k) => i[k] !== undefined).map((k) => `${k} â†’ ${i[k]}`);
    if (i.tags) changes.push(`tags â†’ ${i.tags.join(", ")}`);
    if (i.body) changes.push("new body text");
    return `update the live post ${i.draft_id}: ${changes.join("; ") || "no changes"} (${i.reason})`;
  },
  async execute(i, ctx) {
    const post = livePost(ctx, i.project, i.draft_id);
    const meta: Record<string, unknown> = {};
    for (const k of ["excerpt", "post_type", "tags", "event_date", "event_time", "location"] as const) if (i[k] !== undefined) meta[k] = i[k];
    const out = (await ctx.webPost("update", post.draft_id, { title: i.title, body: i.body, meta })) as { url?: string | null };
    return { ok: true, summary: `updated "${i.title ?? post.title}" on the website`, output: { updated: true, url: out?.url ?? post.url } };
  },
});

export const takeDownWebPostTool = defineTool({
  name: "take_down_web_post",
  description: "Remove a live post from a project's website (e.g. a cancelled event). The owner approves first. It can be published again later from Drafts.",
  category: "write",
  input: z.object({ project: projectArg, draft_id: z.string().min(4).max(64), reason: z.string().min(3).max(300) }),
  risk: () => "review",
  describe: (i) => `take the live post ${i.draft_id} off the website (${i.reason})`,
  async execute(i, ctx) {
    const post = livePost(ctx, i.project, i.draft_id);
    await ctx.webPost("take_down", post.draft_id, {});
    return { ok: true, summary: `took "${post.title}" off the website`, output: { removed: true } };
  },
});

export const addFeatureNoteTool = defineTool({
  name: "add_feature_note",
  description:
    "Record a released change in the project's feature log, in plain customer language (no jargon, no file names, no ticket numbers). " +
    "This tells Marketing and Tester about it. Only call it when the change is merged and its CI passed.",
  category: "write",
  input: FeatureNoteInput.extend({ source_pr_url: z.string().url().optional() }),
  risk: () => "safe",
  describe: (i) => `add a feature note: ${i.title}`,
  async execute(i, ctx) {
    if (!ctx.projectId) throw new ToolDenied("this job has no project; feature notes belong to a project");
    ctx.addFeatureNote({ project_id: ctx.projectId, note: { title: i.title, user_facing_note: i.user_facing_note, source_pr_url: i.source_pr_url ?? null } });
    return { ok: true, summary: `feature note: ${i.title}`, output: { recorded: true } };
  },
});

export const bioLinksListTool = defineTool({
  name: "bio_links_list",
  description:
    "Read-only list of a project's published link-in-bio page URL and active bio links (products, booking, WhatsApp). " +
    "Use this so social captions say 'link in bio' accurately without guessing URLs.",
  category: "read_docs",
  input: z.object({
    project: projectArg,
  }),
  risk: () => "safe",
  describe: (i) => `list bio links for ${i.project ?? "project"}`,
  async execute(i, ctx) {
    const p = pickProject(ctx, i.project);
    const data = (await ctx.siteData(p.id, "bio_links", {})) as { published?: boolean; public_url?: string; links?: unknown[] } | null;
    return {
      ok: true,
      summary: `${data?.links?.length ?? 0} bio link(s) on ${p.name}`,
      output: data,
    };
  },
});

export const saveScriptDraftTool = defineTool({
  name: "save_script_draft",
  description:
    "Save a `video_script` draft (facts + scenes + caption) for the owner to review BEFORE any video is rendered. " +
    "Refused unless every number in narration and scenes is in fact_sheet with a source_url and all pillar rules pass.",
  category: "write",
  input: z.object({
    project: projectArg,
    script: ExplainerScript,
    caption: z.string().trim().min(1).max(2200).describe("Final TikTok caption ending with 'Sumber: <sources>' (<= 2,200 chars)"),
    tiktok_account: z.string().max(100).optional().describe("Optional target TikTok account id"),
    self_check: SelfCheck,
  }),
  risk: () => "safe",
  describe: (i) => `save video_script draft: "${i.script.topic}"`,
  async execute(i, ctx) {
    const p = pickProject(ctx, i.project);
    // Task 074 M3: model may never bypass fact rules with pasted: true; only owner override at approve time sets it.
    // 087-review H1: inherit format/theme from job.input (or explainer_request) when the model omitted them.
    const ji = ctx.jobInput ?? {};
    const jReq = ji.explainer_request && typeof ji.explainer_request === "object" ? (ji.explainer_request as Record<string, unknown>) : null;
    const rawFmt = ji.format ?? jReq?.format;
    const inheritedFormat = rawFmt === "short" || rawFmt === "story" ? rawFmt : undefined;
    const rawThm = ji.theme ?? jReq?.theme;
    const inheritedTheme = rawThm === "glow" || rawThm === "paper" || rawThm === "clean" ? rawThm : undefined;
    const script = {
      ...i.script,
      format: i.script.format ?? inheritedFormat,
      theme: i.script.theme ?? inheritedTheme,
      pasted: false,
    };
    const scriptRes = validateExplainerScript(script);
    if (!scriptRes.valid) {
      throw new ToolDenied(`Script validation failed: ${scriptRes.errors.join("; ")}`);
    }
    // The "Sumber:" line is mechanical: build/move it ourselves instead of failing the whole script.
    const caption = ensureSourcesLine(i.caption, script.fact_sheet ?? []);
    const factRes = validateExplainerFacts(script, { extraText: caption });
    if (!factRes.ok) {
      throw new ToolDenied(`Fact/policy check failed: ${factRes.errors.join("; ")}`);
    }
    // Import mode: only facts that passed the hub's source check may be cited.
    const researchSheet = (ji.research as { fact_sheet?: unknown } | undefined)?.fact_sheet;
    if (Array.isArray(researchSheet)) {
      const bad = factsOutsideVerifiedResearch(script.fact_sheet ?? [], researchSheet as Parameters<typeof factsOutsideVerifiedResearch>[1]);
      if (bad.length) {
        throw new ToolDenied(
          `Fact/policy check failed: these facts did not pass the source check and may not be used: ${bad.join("; ")}. ` +
            "Use only the FAKTA DISAHKAN list from the brief (same source_url), then save again.",
        );
      }
    }
    const body = formatScriptDraftBody(script, caption);
    const meta = WebPost.parse({
      post_type: "social",
      script,
      fact_sheet: script.fact_sheet,
      caption,
      pillar: script.pillar ?? "tech",
      tiktok_account: i.tiktok_account ?? null,
      social_account: i.tiktok_account ?? null,
      placement: "tiktok",
    });
    const ack = await ctx.saveDraft({
      project_id: p.id,
      platform: "tiktok",
      kind: "video_script",
      title: i.script.topic.slice(0, 200),
      body,
      self_check: i.self_check,
      meta,
    });
    if (ack && !ack.ok) throw new ToolDenied(`hub refused script draft: ${ack.error || "unknown error"}`);
    return {
      ok: true,
      summary: `video_script draft saved: "${i.script.topic}" (waiting for owner review before rendering)`,
      output: { saved: true, kind: "video_script", project: p.slug, topic: i.script.topic, pillar: i.script.pillar ?? "tech" },
    };
  },
});

export const CONTENT_TOOLS = [readBriefTool, readFeatureLogTool, readPastDraftsTool, saveDraftTool, saveScriptDraftTool, draftWebPostTool, readBookingsTool, bioLinksListTool, updateWebPostTool, takeDownWebPostTool];
