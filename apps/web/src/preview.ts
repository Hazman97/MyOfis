import {
  CAPTION_MAX_CHARS,
  defaultPlacementFor,
  isZernioPlatform,
  placementCheck,
  platformTextLength,
  sliceGraphemes,
  withSignature,
  type AccountSignature,
  type DraftPlacement,
  type WebPost,
} from "@agent-office/shared";

/**
 * Pure platform preview view-model (Task 056).
 * Computes final caption (with signature), "see more" cut point per platform,
 * media aspect ratio, safe-area overlay flag (TikTok / Reels), counters, and placement warnings.
 */

export interface PreviewDraftInput {
  platform: string;
  kind?: string;
  title?: string;
  body: string;
  meta?: Partial<WebPost> | null;
}

export interface PreviewAccountInput {
  label?: string;
  username?: string;
  signature?: AccountSignature | null;
}

export interface PostPreviewModel {
  platform: string;
  platformLabel: string;
  placement: DraftPlacement | null;
  displayName: string;
  handle: string;
  title: string;
  fullCaption: string;
  visibleCaption: string;
  hasMore: boolean;
  cutAt: number;
  charCount: number;
  charLimit: number;
  overLimit: boolean;
  aspectClass: "aspect-9/16" | "aspect-4/5" | "aspect-square" | "aspect-video" | "aspect-2/3";
  showVerticalSafeArea: boolean;
  warnings: string[];
}

export const PLATFORM_LABELS: Record<string, string> = {
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  threads: "Threads",
  youtube: "YouTube Shorts",
  linkedin: "LinkedIn",
  twitter: "X (Twitter)",
  bluesky: "Bluesky",
  pinterest: "Pinterest",
  whatsapp: "WhatsApp",
};

/** Character/grapheme cut point before "… see more" on each platform. */
export const SEE_MORE_CUT: Record<string, number> = {
  tiktok: 100,
  instagram: 125,
  facebook: 140,
  threads: 280,
  youtube: 100,
  linkedin: 210,
  twitter: 280,
  bluesky: 300,
  pinterest: 100,
};

function aspectFor(platform: string, placement: DraftPlacement | null): PostPreviewModel["aspectClass"] {
  if (placement === "tiktok" || placement === "ig_reels" || placement === "ig_story" || placement === "fb_reels" || placement === "fb_story" || placement === "yt_shorts" || placement === "whatsapp_status") {
    return "aspect-9/16";
  }
  if (placement === "ig_feed" || placement === "ig_carousel" || placement === "fb_feed") return "aspect-4/5";
  if (platform === "pinterest") return "aspect-2/3";
  if (platform === "linkedin" || platform === "twitter" || platform === "bluesky") return "aspect-video";
  return "aspect-square";
}

export function previewModel(
  draft: PreviewDraftInput,
  platformOverride?: string,
  account?: PreviewAccountInput | null,
): PostPreviewModel {
  const platform = platformOverride || draft.platform;
  const placement = defaultPlacementFor({ ...draft, platform });
  const charLimit = isZernioPlatform(platform) ? CAPTION_MAX_CHARS[platform] : 2200;

  const sigRes = isZernioPlatform(platform)
    ? withSignature(draft.body, account?.signature ?? null, platform)
    : { caption: (draft.body ?? "").trimEnd(), warnings: [] };

  const fullCaption = sigRes.caption;
  const charCount = platformTextLength(fullCaption, platform);
  const cutAt = SEE_MORE_CUT[platform] ?? 140;
  const hasMore = charCount > cutAt;
  const visibleCaption = hasMore ? `${sliceGraphemes(fullCaption, cutAt).trimEnd()}…` : fullCaption;

  const warnings = [
    ...placementCheck({ ...draft, platform, body: fullCaption }),
    ...sigRes.warnings,
  ];

  const aspectClass = aspectFor(platform, placement);
  const showVerticalSafeArea =
    placement === "tiktok" || placement === "ig_reels" || placement === "fb_reels" || placement === "yt_shorts";

  const rawHandle = (account?.username ?? "").replace(/^@/, "").trim();
  return {
    platform,
    platformLabel: PLATFORM_LABELS[platform] ?? platform,
    placement,
    displayName: (account?.label || rawHandle || "Akaun Anda").trim(),
    handle: rawHandle ? `@${rawHandle}` : `@${platform}`,
    title: (draft.title ?? "").trim(),
    fullCaption,
    visibleCaption,
    hasMore,
    cutAt,
    charCount,
    charLimit,
    overLimit: charCount > charLimit,
    aspectClass,
    showVerticalSafeArea,
    warnings,
  };
}
