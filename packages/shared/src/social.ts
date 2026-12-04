import type { ContentDraft, DraftPlacement, WebPost } from "./marketing.ts";

/** Social platforms supported via Zernio POST /v1/posts (verified docs.zernio.com 2026-11-27). */
export const ZERNIO_PLATFORMS = [
  "facebook",
  "instagram",
  "threads",
  "tiktok",
  "youtube",
  "linkedin",
  "twitter",
  "bluesky",
  "pinterest",
] as const;
export type ZernioPlatform = (typeof ZERNIO_PLATFORMS)[number];

/** Non-TikTok platforms start disabled on Zernio add/refresh until the owner enables and maps them to a project (042 review #2). */
export const DEFAULT_DISABLED_ZERNIO_PLATFORMS = new Set<ZernioPlatform>([
  "facebook",
  "instagram",
  "threads",
  "youtube",
  "linkedin",
  "twitter",
  "bluesky",
  "pinterest",
]);

/**
 * Scope an agent-chosen `set_id` to its run so two runs/projects reusing `"week"` never collide (042 review #3 & #4).
 * Keeps the stored id ≤ 48 bytes so Telegram's `s:<id>:y:<12-sig>` callback_data always stays within 64 bytes.
 */
export function scopeSetId(runId: string, agentSetId: string): string {
  const cleanRun = runId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 34) || "run";
  const cleanAgent = agentSetId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "set";
  const raw = `${cleanRun}:${cleanAgent}`;
  if (raw.length <= 48) return raw;
  // Deterministic 48-bit hash (12 hex chars) of the full runId:agentSetId so length is always ≤ 47 bytes
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  const shortHash = (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).slice(0, 12);
  return `${cleanRun}:${shortHash}`;
}

export function isZernioPlatform(p: string): p is ZernioPlatform {
  return (ZERNIO_PLATFORMS as readonly string[]).includes(p);
}

/** Caption/text character limits per platform (verified from Zernio docs 2026-11-27). */
export const CAPTION_MAX_CHARS: Record<ZernioPlatform, number> = {
  tiktok: 2200,
  instagram: 2200,
  facebook: 63206,
  threads: 500,
  youtube: 5000,
  linkedin: 3000,
  twitter: 280,
  bluesky: 300,
  pinterest: 800,
};

const graphemeSeg = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("en", { granularity: "grapheme" }) : null;

/** Grapheme-safe length (used by Bluesky 300-grapheme limit and X/Twitter emoji-safe counting). Pure. */
export function graphemeLength(text: string): number {
  if (!text) return 0;
  if (!graphemeSeg) return Array.from(text).length;
  let n = 0;
  for (const _ of graphemeSeg.segment(text)) n++;
  return n;
}

/** Slice a string to at most `maxGraphemes` grapheme clusters without splitting emoji/ZWJ sequences. Pure. */
export function sliceGraphemes(text: string, maxGraphemes: number): string {
  if (maxGraphemes <= 0 || !text) return "";
  if (!graphemeSeg) return Array.from(text).slice(0, maxGraphemes).join("");
  let out = "";
  let n = 0;
  for (const s of graphemeSeg.segment(text)) {
    if (n >= maxGraphemes) break;
    out += s.segment;
    n++;
  }
  return out;
}

/** Platforms that count limits by grapheme clusters (Bluesky 300 graphemes; X/Twitter emoji-safe). */
export const GRAPHEME_COUNTED_PLATFORMS = new Set<string>(["bluesky", "twitter"]);

export function platformTextLength(text: string, platform: string): number {
  return GRAPHEME_COUNTED_PLATFORMS.has(platform) ? graphemeLength(text) : text.length;
}

export interface AccountSignature {
  text: string;
  platforms_only?: boolean;
  position?: "end";
}

/**
 * Pure signature applier (Task 056):
 * - Appends `\n\n<signature.text>` unless already present (case-insensitive trimmed check).
 * - If over `platformLimit`, trims the caption BODY (never the signature) and adds "…" before `\n\n<signature>`.
 * - Uses grapheme-safe counting for Bluesky & Twitter/X, UTF-16 code units for others.
 */
export function withSignature(
  caption: string,
  signature: AccountSignature | null | undefined,
  platformOrLimit: ZernioPlatform | number,
): { caption: string; warnings: string[] } {
  const base = (caption ?? "").trimEnd();
  const sig = (signature?.text ?? "").trim().slice(0, 300);
  if (!sig) return { caption: base, warnings: [] };

  const warnings: string[] = [];
  const platform = typeof platformOrLimit === "string" ? platformOrLimit : "twitter";
  const limit = typeof platformOrLimit === "number" ? platformOrLimit : CAPTION_MAX_CHARS[platformOrLimit];
  const useGrapheme = typeof platformOrLimit === "string" ? GRAPHEME_COUNTED_PLATFORMS.has(platformOrLimit) : true;
  const len = (s: string) => (useGrapheme ? graphemeLength(s) : s.length);
  const cut = (s: string, n: number) => (useGrapheme ? sliceGraphemes(s, n) : s.slice(0, Math.max(0, n)));

  // Dedupe: already ends with or contains exact signature text (case-insensitive)
  if (base.toLowerCase().includes(sig.toLowerCase())) {
    if (len(base) > limit) {
      warnings.push(`Kapsyen melebihi had ${limit} aksara.`);
    }
    return { caption: base, warnings };
  }

  if (!base) {
    return { caption: sig, warnings };
  }

  const sep = "\n\n";
  const combined = `${base}${sep}${sig}`;
  if (len(combined) <= limit) {
    return { caption: combined, warnings };
  }

  // Trim body only (never trim the signature)
  const budgetForBody = limit - len(sep) - len(sig) - 1; // -1 for "…"
  if (budgetForBody <= 0) {
    warnings.push(`Tandatangan sahaja sudah memenuhi had ${limit} aksara (${platform}).`);
    return { caption: sig, warnings };
  }
  const trimmedBody = cut(base, budgetForBody).trimEnd();
  warnings.push(`Kapsyen dipendekkan supaya tandatangan kekal dalam had ${limit} aksara.`);
  return { caption: `${trimmedBody}…${sep}${sig}`, warnings };
}

export interface PlacementCheckInput {
  platform: string;
  kind?: string;
  title?: string;
  body: string;
  meta?: Partial<WebPost> | null;
}

/**
 * Infer the effective placement when `meta.placement` is omitted. Pure.
 */
export function defaultPlacementFor(draft: PlacementCheckInput): DraftPlacement | null {
  if (draft.meta?.placement) return draft.meta.placement;
  const hasVideo = !!draft.meta?.video_upload_id;
  const imgs = draft.meta?.images?.length ? draft.meta.images : draft.meta?.cover_upload_id ? [draft.meta.cover_upload_id] : [];
  switch (draft.platform) {
    case "tiktok":
      return "tiktok";
    case "instagram":
      if (imgs.length >= 2) return "ig_carousel";
      if (hasVideo) return "ig_reels";
      return "ig_feed";
    case "facebook":
      return hasVideo ? "fb_reels" : "fb_feed";
    case "threads":
      return "threads";
    case "youtube":
      return "yt_shorts";
    case "linkedin":
      return "linkedin";
    case "twitter":
      return "twitter";
    case "bluesky":
      return "bluesky";
    case "pinterest":
      return "pinterest";
    case "whatsapp":
      return "whatsapp";
    default:
      return null;
  }
}

/**
 * Pure placement & caption validation for social drafts (Task 042).
 * Returns a list of human-readable problems (empty array = valid).
 *
 * Only enforces media rules when `meta.placement` is explicitly set OR for platforms
 * that strictly require specific media (e.g. YouTube Shorts title, Threads 500-char ceiling).
 * Pure text-only captions without `meta.placement` (legacy marketing captions) still check
 * caption length limits without breaking older workflows.
 */
export function placementCheck(draft: PlacementCheckInput): string[] {
  const problems: string[] = [];
  const platform = draft.platform;
  const meta = draft.meta ?? null;
  const body = draft.body ?? "";
  const title = (draft.title ?? "").trim();

  // Task 074: `video_script` drafts have no rendered video yet; validate their TikTok caption length only.
  if (draft.kind === "video_script") {
    const cap = meta?.caption ?? "";
    if (cap.length > CAPTION_MAX_CHARS.tiktok) {
      problems.push(`Kapsyen TikTok melebihi had ${CAPTION_MAX_CHARS.tiktok} aksara (${cap.length} aksara).`);
    }
    return problems;
  }

  // Caption length check per platform (grapheme-safe for Bluesky & Twitter/X)
  if (isZernioPlatform(platform)) {
    const max = CAPTION_MAX_CHARS[platform];
    const len = platformTextLength(body, platform);
    if (len > max) {
      problems.push(`Kapsyen ${platform} melebihi had ${max} aksara (${len} aksara).`);
    }
  }

  const explicitPlacement = meta?.placement ?? null;
  const placement = explicitPlacement ?? defaultPlacementFor(draft);
  if (!placement) return problems;

  const images = meta?.images?.length ? meta.images : meta?.cover_upload_id ? [meta.cover_upload_id] : [];
  const hasVideo = !!meta?.video_upload_id;
  const duration = meta?.video_duration_s;
  const aspect = meta?.video_aspect;

  // Platform ↔ placement mismatch guard
  const expectedPlatform: Partial<Record<DraftPlacement, string>> = {
    tiktok: "tiktok",
    ig_feed: "instagram",
    ig_carousel: "instagram",
    ig_reels: "instagram",
    ig_story: "instagram",
    fb_feed: "facebook",
    fb_reels: "facebook",
    fb_story: "facebook",
    threads: "threads",
    yt_shorts: "youtube",
    linkedin: "linkedin",
    twitter: "twitter",
    bluesky: "bluesky",
    pinterest: "pinterest",
    whatsapp: "whatsapp",
    whatsapp_status: "whatsapp",
  };
  if (explicitPlacement && expectedPlatform[explicitPlacement] && expectedPlatform[explicitPlacement] !== platform) {
    problems.push(`Placement ${explicitPlacement} tidak sepadan dengan platform ${platform}.`);
  }

  switch (placement) {
    case "ig_story":
    case "fb_story": {
      const mediaCount = images.length + (hasVideo ? 1 : 0);
      if (mediaCount !== 1) {
        problems.push(`${placement === "ig_story" ? "IG Story" : "FB Story"} perlukan tepat 1 gambar ATAU 1 video (sekarang: ${images.length} gambar, ${hasVideo ? 1 : 0} video).`);
      }
      if (hasVideo && duration !== undefined && duration > 60) {
        problems.push(`Video Story mesti ≤ 60 saat (sekarang ${Math.round(duration)} s; guna bahagian Story daripada Video HD).`);
      }
      break;
    }

    case "ig_reels":
    case "fb_reels": {
      if (explicitPlacement || draft.kind === "video") {
        if (!hasVideo) {
          problems.push(`${placement === "ig_reels" ? "IG Reels" : "FB Reels"} perlukan video menegak (9:16).`);
        } else if (aspect && aspect !== "vertical") {
          problems.push(`${placement === "ig_reels" ? "IG Reels" : "FB Reels"} perlukan video menegak (9:16), bukan ${aspect}.`);
        }
      }
      break;
    }

    case "yt_shorts": {
      if (!title) {
        problems.push("YouTube Shorts perlukan tajuk (title).");
      } else if (title.length > 100) {
        problems.push(`Tajuk YouTube Shorts mesti ≤ 100 aksara (sekarang ${title.length}).`);
      }
      if (explicitPlacement || draft.kind === "video") {
        if (!hasVideo) {
          problems.push("YouTube Shorts perlukan video menegak (9:16).");
        } else {
          if (aspect && aspect !== "vertical") {
            problems.push(`YouTube Shorts perlukan video menegak (9:16), bukan ${aspect}.`);
          }
          if (duration !== undefined && duration > 180) {
            problems.push(`YouTube Shorts mesti ≤ 180 saat (sekarang ${Math.round(duration)} s).`);
          }
        }
      }
      break;
    }

    case "ig_carousel": {
      if (images.length < 2 || images.length > 10) {
        problems.push(`IG Carousel perlukan 2–10 gambar (sekarang ${images.length}).`);
      }
      if (hasVideo) {
        problems.push("IG Carousel dalam MyOfis hanya menerima 2–10 gambar (tanpa video).");
      }
      break;
    }

    case "ig_feed": {
      if (explicitPlacement && images.length === 0 && !hasVideo) {
        problems.push("IG Feed perlukan sekurang-kurangnya 1 gambar.");
      }
      break;
    }

    case "tiktok": {
      if ((explicitPlacement || draft.kind === "video") && !hasVideo) {
        problems.push("TikTok perlukan video.");
      }
      break;
    }

    case "threads": {
      if (images.length > 10) {
        problems.push(`Threads menyokong sehingga 10 gambar dalam draf (sekarang ${images.length}).`);
      }
      break;
    }

    case "linkedin": {
      if (images.length > 20) {
        problems.push(`LinkedIn maksimum 20 gambar (sekarang ${images.length}).`);
      }
      if (hasVideo && duration !== undefined && duration > 600) {
        problems.push(`Video LinkedIn mesti ≤ 10 minit (sekarang ${Math.round(duration)} s).`);
      }
      break;
    }

    case "twitter": {
      if (images.length > 4) {
        problems.push(`X / Twitter maksimum 4 gambar (sekarang ${images.length}).`);
      }
      if (hasVideo && duration !== undefined && duration > 140) {
        problems.push(`Video X / Twitter mesti ≤ 140 saat (sekarang ${Math.round(duration)} s).`);
      }
      break;
    }

    case "bluesky": {
      if (images.length > 4) {
        problems.push(`Bluesky maksimum 4 gambar (sekarang ${images.length}).`);
      }
      if (hasVideo && duration !== undefined && duration > 60) {
        problems.push(`Video Bluesky mesti ≤ 60 saat (sekarang ${Math.round(duration)} s).`);
      }
      break;
    }

    case "pinterest": {
      if (!images.length && !hasVideo) {
        problems.push("Pinterest perlukan sekurang-kurangnya 1 gambar atau 1 video.");
      }
      if (!meta?.pinterest_board_id?.trim()) {
        problems.push("Pinterest perlukan boardId (pilih papan Pinterest dahulu).");
      }
      if (!meta?.pinterest_link?.trim()) {
        problems.push("Pinterest perlukan pautan destinasi (https://…).");
      }
      if (title.length > 100) {
        problems.push(`Tajuk Pinterest mesti ≤ 100 aksara (sekarang ${title.length}).`);
      }
      break;
    }

    case "fb_feed":
    case "whatsapp":
    case "whatsapp_status":
      break;
  }

  return problems;
}

export interface DraftSetGroup<T extends { id: string; meta?: { set_id?: string | null } | null } = ContentDraft> {
  /** Non-null when this group is a multi-platform post set; null for standalone drafts. */
  set_id: string | null;
  drafts: T[];
}

/**
 * Group drafts by `meta.set_id`, preserving first-seen order.
 * Drafts without `set_id` (or sets with only 1 draft when `keepSingletonSets` is false) remain standalone.
 */
export function groupDraftSets<T extends { id: string; meta?: { set_id?: string | null } | null }>(
  drafts: T[],
  opts: { keepSingletonSets?: boolean } = {},
): DraftSetGroup<T>[] {
  const bySet = new Map<string, DraftSetGroup<T>>();
  const out: DraftSetGroup<T>[] = [];
  for (const d of drafts) {
    const sid = d.meta?.set_id?.trim() || null;
    if (!sid) {
      out.push({ set_id: null, drafts: [d] });
      continue;
    }
    const existing = bySet.get(sid);
    if (existing) {
      existing.drafts.push(d);
    } else {
      const group: DraftSetGroup<T> = { set_id: sid, drafts: [d] };
      bySet.set(sid, group);
      out.push(group);
    }
  }
  if (!opts.keepSingletonSets) {
    for (const g of out) {
      if (g.set_id && g.drafts.length < 2) g.set_id = null;
    }
  }
  return out;
}

export interface ZernioMediaItem {
  type: "image" | "video";
  url: string;
  thumbnail?: string;
}

/** Platforms where Zernio POST /v1/posts supports `platformSpecificData.firstComment` (verified docs.zernio.com). */
export const FIRST_COMMENT_PLATFORMS = ["instagram", "facebook", "youtube", "threads"] as const;
export type FirstCommentPlatform = (typeof FIRST_COMMENT_PLATFORMS)[number];

/** True when Zernio supports `platformSpecificData.firstComment` for this platform & placement (excludes TikTok and IG/FB Stories). */
export function supportsFirstComment(platform: string, placement?: DraftPlacement | null): boolean {
  if (!(FIRST_COMMENT_PLATFORMS as readonly string[]).includes(platform)) return false;
  if (placement === "ig_story" || placement === "fb_story") return false;
  return true;
}

/**
 * Pure hashtag applier (Task 051):
 * - Case-insensitively dedupes against tags already in `caption` and within `tags`.
 * - Enforces platform limits: IG <= 30 tags, YouTube <= 15 tags (cuts with warning),
 *   Threads recommends <= 1 tag (warns) & <= 500 chars, TikTok <= 2,200 chars, FB <= 63,206 chars.
 */
export function applyHashtags(
  caption: string,
  tags: string[],
  platform: ZernioPlatform | string,
): { caption: string; added: string[]; warnings: string[] } {
  const base = (caption ?? "").trimEnd();
  const warnings: string[] = [];

  // Extract existing hashtags in caption (case-insensitive)
  const existing = new Set<string>();
  for (const m of base.matchAll(/#([\p{L}\p{N}_]{1,50})/gu)) {
    existing.add(m[1]!.toLowerCase());
  }

  // Dedupe incoming tags
  const candidates: string[] = [];
  const seenNew = new Set<string>();
  for (const raw of tags) {
    const clean = raw.trim().replace(/^#/, "");
    if (!clean || !/^[\p{L}\p{N}_]{1,50}$/u.test(clean)) continue;
    const lower = clean.toLowerCase();
    if (existing.has(lower) || seenNew.has(lower)) continue;
    seenNew.add(lower);
    candidates.push(clean);
  }

  if (!candidates.length) {
    return { caption: base, added: [], warnings };
  }

  // Per-platform count cap
  let allowed = candidates;
  if (platform === "instagram") {
    const room = Math.max(0, 30 - existing.size);
    if (allowed.length > room) {
      warnings.push(`Instagram terhad kepada 30 hashtag — ${allowed.length - room} hashtag dipotong.`);
      allowed = allowed.slice(0, room);
    }
  } else if (platform === "youtube") {
    const room = Math.max(0, 15 - existing.size);
    if (allowed.length > room) {
      warnings.push(`YouTube terhad kepada 15 hashtag — ${allowed.length - room} hashtag dipotong.`);
      allowed = allowed.slice(0, room);
    }
  } else if (platform === "threads" && existing.size + allowed.length > 1) {
    warnings.push("Threads mengesyorkan 1 hashtag sahaja untuk jangkauan terbaik.");
  }

  // Per-platform character ceiling
  const maxChars = isZernioPlatform(platform) ? CAPTION_MAX_CHARS[platform] : 5000;
  const sep = base ? "\n\n" : "";
  const added: string[] = [];
  let out = base;
  for (const tag of allowed) {
    const piece = `${added.length === 0 ? sep : " "}#${tag}`;
    if (out.length + piece.length > maxChars) {
      warnings.push(`Had ${maxChars} aksara ${platform} dicapai — baki hashtag tidak dimasukkan.`);
      break;
    }
    out += piece;
    added.push(tag);
  }

  return { caption: out, added, warnings };
}

/**
 * Pure first-comment template renderer (Task 051):
 * Supports ONLY `{bio_link}`, `{short_link}`, and `{hashtags:<set name>}`.
 * Unknown placeholders are stripped cleanly.
 */
export function renderFirstCommentTemplate(
  template: string,
  ctx: {
    bio_link?: string | null;
    short_link?: string | null;
    hashtag_sets?: { name: string; tags: string[] }[];
  },
): string {
  if (!template) return "";
  const sets = ctx.hashtag_sets ?? [];
  const rendered = template.replace(/\{([^{}]+)\}/g, (_match, rawKey: string) => {
    const key = rawKey.trim();
    if (key === "bio_link") return (ctx.bio_link ?? "").trim();
    if (key === "short_link") return (ctx.short_link ?? "").trim();
    if (key.startsWith("hashtags:")) {
      const want = key.slice("hashtags:".length).trim().toLowerCase();
      const found = sets.find((s) => s.name.trim().toLowerCase() === want);
      if (!found || !found.tags.length) return "";
      return found.tags.map((t) => `#${t.replace(/^#/, "")}`).join(" ");
    }
    // Unknown placeholder -> leave out
    return "";
  });
  return rendered.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 1000);
}

/**
 * Build the exact `POST /v1/posts` JSON payload for Zernio using verified `docs.zernio.com` field names:
 * - Instagram Story: `platformSpecificData: { contentType: "story" }`
 * - Instagram Reel: `platformSpecificData: { contentType: "reel", shareToFeed: true }`
 * - Instagram Feed / Carousel: `mediaItems` in order (no `contentType`)
 * - Facebook Story: `platformSpecificData: { contentType: "story" }`
 * - Facebook Reel: `platformSpecificData: { contentType: "reel" }`
 * - YouTube Shorts: `platformSpecificData: { title, visibility: "public" }` (auto-detected by vertical ≤ 3 min)
 * - Threads: `content` ≤ 500 chars, optional `mediaItems`
 * - TikTok: `tiktokSettings` (existing fields)
 */
export function buildZernioPostBody(
  draft: { platform: ZernioPlatform; title: string; body: string; meta?: Partial<WebPost> | null },
  opts: {
    accountId: string;
    mediaItems: ZernioMediaItem[];
    tiktokPrivacy?: string;
  },
): Record<string, unknown> {
  const max = CAPTION_MAX_CHARS[draft.platform];
  const content = GRAPHEME_COUNTED_PLATFORMS.has(draft.platform) ? sliceGraphemes(draft.body, max) : draft.body.slice(0, max);
  const placement = defaultPlacementFor(draft);

  const platformEntry: Record<string, unknown> = {
    platform: draft.platform,
    accountId: opts.accountId,
  };

  if (draft.platform === "instagram") {
    if (placement === "ig_story") {
      platformEntry.platformSpecificData = { contentType: "story" };
    } else if (placement === "ig_reels") {
      platformEntry.platformSpecificData = { contentType: "reel", shareToFeed: true };
    }
  } else if (draft.platform === "facebook") {
    if (placement === "fb_story") {
      platformEntry.platformSpecificData = { contentType: "story" };
    } else if (placement === "fb_reels") {
      platformEntry.platformSpecificData = { contentType: "reel" };
    }
  } else if (draft.platform === "youtube") {
    platformEntry.platformSpecificData = {
      title: (draft.title.trim() || content.split(/\r?\n/)[0] || "Short").slice(0, 100),
      visibility: "public",
    };
  } else if (draft.platform === "linkedin") {
    if (draft.meta?.linkedin_org_urn?.trim()) {
      platformEntry.platformSpecificData = { organizationUrn: draft.meta.linkedin_org_urn.trim() };
    }
  } else if (draft.platform === "pinterest") {
    platformEntry.platformSpecificData = {
      boardId: draft.meta?.pinterest_board_id?.trim() ?? "",
      title: (draft.title.trim() || content.split(/\r?\n/)[0] || "Pin").slice(0, 100),
      ...(draft.meta?.pinterest_link?.trim() ? { link: draft.meta.pinterest_link.trim() } : {}),
    };
  }

  const firstComment = (draft.meta?.first_comment ?? "").trim();
  if (firstComment && supportsFirstComment(draft.platform, placement)) {
    const maxFc = draft.platform === "threads" ? 500 : 1000;
    const prevPsd = (platformEntry.platformSpecificData as Record<string, unknown> | undefined) ?? {};
    platformEntry.platformSpecificData = { ...prevPsd, firstComment: firstComment.slice(0, maxFc) };
  }

  const body: Record<string, unknown> = {
    content,
    platforms: [platformEntry],
    publishNow: true,
  };

  if (opts.mediaItems.length > 0) {
    body.mediaItems = opts.mediaItems;
  }

  if (draft.platform === "tiktok") {
    body.tiktokSettings = {
      privacy_level: opts.tiktokPrivacy || "PUBLIC_TO_EVERYONE",
      allow_comment: true,
      allow_duet: true,
      allow_stitch: true,
      content_preview_confirmed: true,
      express_consent_given: true,
      video_cover_timestamp_ms: 1000,
    };
  }

  return body;
}

// ---------------------------------------------------------------- Task 047 pure helpers

export const TIKTOK_MAX_BYTES = 4 * 1024 * 1024 * 1024; // 4 GB
export const TIKTOK_MIN_DURATION_S = 3;
export const TIKTOK_MAX_DURATION_S = 600; // 10 min

export interface LinkResultMessage {
  kind: "success" | "error";
  text: string;
}

const PLATFORM_LABELS: Record<string, string> = {
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  threads: "Threads",
  youtube: "YouTube",
};

/**
 * Pure helper for Settings → Social accounts redirect query (`?linked=...` or `?link=failed&reason=...`).
 * Never echoes raw query strings into the returned text.
 */
export function linkResultMessage(
  query: { linked?: string | null; link?: string | null; reason?: string | null },
  accounts: { id: string; platform: string; username?: string; display_name?: string; label?: string }[] = [],
): LinkResultMessage | null {
  const linked = (query.linked ?? "").trim();
  if (linked) {
    const acc = accounts.find((a) => a.id === linked);
    if (acc) {
      const plat = PLATFORM_LABELS[acc.platform] ?? acc.platform;
      const handle = acc.username ? `@${acc.username.replace(/^@/, "")}` : acc.label || acc.display_name || "";
      return { kind: "success", text: handle ? `${plat} ${handle} dah disambung` : `${plat} dah disambung` };
    }
    return { kind: "success", text: "Akaun sosial dah disambung" };
  }
  if (query.link === "failed") {
    const reason = (query.reason ?? "").trim().toLowerCase();
    const map: Record<string, string> = {
      denied: "Sambungan dibatalkan — tiada kebenaran diberikan.",
      expired: "Pautan sambungan dah tamat tempoh (15 minit). Cuba tekan Link semula.",
      used: "Pautan sambungan ini dah digunakan. Cuba tekan Link semula.",
      invalid: "Sesi sambungan tidak sah. Cuba tekan Link semula.",
      forbidden: "Anda tiada akses ke ruang ini untuk menyambung akaun.",
      missing_state: "Sesi sambungan tidak lengkap. Cuba tekan Link semula.",
      failed: "Sambungan akaun gagal. Cuba lagi sebentar.",
    };
    return { kind: "error", text: map[reason] ?? map.failed! };
  }
  return null;
}

export interface CaptionCounterResult {
  count: number;
  max: number;
  remaining: number;
  over: boolean;
}

/** Pure caption length counter for Quick Post and draft forms. */
export function captionCounter(text: string, max = CAPTION_MAX_CHARS.tiktok): CaptionCounterResult {
  const count = (text ?? "").length;
  const remaining = max - count;
  return { count, max, remaining, over: count > max };
}

export interface TikTokOriginalFitInput {
  codec?: string | null;
  duration_s?: number | null;
  size_bytes?: number | null;
}

/**
 * Pure check for Quick Post "Hantar fail asal" (skip compression):
 * TikTok requires H.264, 3 s – 10 min (600 s), and ≤ 4 GB.
 */
export function checkTikTokOriginalFit(info: TikTokOriginalFitInput): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const codec = (info.codec ?? "").trim().toLowerCase();
  if (!codec || (codec !== "h264" && !codec.startsWith("avc"))) {
    reasons.push(`Codec video mesti H.264 (fail ini: ${codec || "tidak diketahui"}).`);
  }
  if (info.duration_s === null || info.duration_s === undefined || !Number.isFinite(info.duration_s)) {
    reasons.push("Durasi video tidak dapat dibaca.");
  } else if (info.duration_s < TIKTOK_MIN_DURATION_S) {
    reasons.push(`Video terlalu pendek (${info.duration_s.toFixed(1)} s; minimum ${TIKTOK_MIN_DURATION_S} s).`);
  } else if (info.duration_s > TIKTOK_MAX_DURATION_S) {
    reasons.push(`Video terlalu panjang (${Math.round(info.duration_s)} s; maksimum 10 minit).`);
  }
  if (info.size_bytes !== null && info.size_bytes !== undefined && info.size_bytes > TIKTOK_MAX_BYTES) {
    reasons.push("Saiz fail melebihi had 4 GB TikTok.");
  }
  return { ok: reasons.length === 0, reasons };
}
