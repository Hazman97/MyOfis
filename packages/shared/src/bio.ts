import { z } from "zod";
import { DESIGN_ICONS } from "./design.ts";
import type { BrandKit } from "./marketing.ts";

/**
 * Link-in-bio page + short links pure helpers (Task 049).
 * Security: strict URL allowlist (https:, tel:, mailto: only), HTML escaping,
 * zero inline scripts, zero owner IDs/emails/upload IDs in rendered HTML.
 */

export const BIO_LINK_KINDS = ["link", "product", "booking", "whatsapp"] as const;
export type BioLinkKind = (typeof BIO_LINK_KINDS)[number];

export const BIO_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;
export const SHORT_ID_RE = /^[0-9A-Za-z]{6}$/;

/** Escape HTML text & attribute values (matches design.ts). */
export function escapeBioHtml(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Strict URL allowlist for bio links and short link targets:
 * ONLY `https:` (including `https://wa.me/`), `tel:`, and `mailto:`.
 * Rejects `javascript:`, `data:`, `http:`, `file:`, whitespace/control chars.
 */
export function isSafeBioUrl(raw: string): boolean {
  const s = (raw ?? "").trim();
  if (!s || s.length > 2000 || /[\u0000-\u001f\u007f]/.test(s)) return false;
  if (/^tel:\+?[0-9\s\-().]{3,30}$/i.test(s)) return true;
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(s)) return true;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !!u.hostname;
  } catch {
    return false;
  }
}

export const BioLinkInput = z.object({
  id: z.string().max(64).optional(),
  label: z.string().trim().min(1).max(120),
  url: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .refine(isSafeBioUrl, "URL mesti menggunakan https://, tel:, atau mailto:"),
  icon: z.string().trim().max(40).default("star"),
  kind: z.enum(BIO_LINK_KINDS).default("link"),
  price_text: z.string().trim().max(40).nullable().optional().default(null),
  image_upload_id: z.string().trim().max(64).nullable().optional().default(null),
  sort: z.number().int().min(0).max(1000).default(0),
  enabled: z.boolean().default(true),
});
export type BioLinkInputType = z.infer<typeof BioLinkInput>;

export const BioPageInput = z.object({
  slug: z.string().trim().toLowerCase().regex(BIO_SLUG_RE, "Slug mesti 3–50 huruf kecil, nombor, atau tanda sempang (-)"),
  title: z.string().trim().min(1).max(120),
  intro: z.string().trim().max(400).default(""),
  avatar_upload_id: z.string().trim().max(64).nullable().optional().default(null),
  published: z.boolean().default(false),
  show_latest_posts: z.boolean().default(true),
  shorten_links: z.boolean().default(true),
  links: z.array(BioLinkInput).max(50).default([]),
});
export type BioPageInputType = z.infer<typeof BioPageInput>;

/** Detect common bots/crawlers from User-Agent so human clicks and bot clicks are counted separately. */
const BOT_UA_RE =
  /bot|crawl|spider|slurp|facebookexternalhit|facebot|whatsapp|telegrambot|slackbot|twitterbot|linkedinbot|discordbot|pinterest|curl\/|wget\/|python-requests|go-http-client|headlesschrome|lighthouse|preview/i;

export function isBotUserAgent(ua: string | null | undefined): boolean {
  const s = (ua ?? "").trim();
  if (!s) return true;
  return BOT_UA_RE.test(s);
}

/** Extract only the hostname from an HTTP Referer header (never stores full URLs or query strings). */
export function extractReferrerHost(referer: string | null | undefined): string {
  const s = (referer ?? "").trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    return u.hostname.toLowerCase().slice(0, 120);
  } catch {
    return "";
  }
}

/**
 * Pure caption URL rewriter: replaces `https://...` URLs in `text` with short URLs returned by `makeShort`.
 * Skips URLs that already contain `/l/s/` to avoid double-shortening.
 */
export function rewriteCaptionUrls(
  text: string,
  makeShort: (url: string) => string,
): { text: string; links: { original: string; short: string }[] } {
  if (!text) return { text, links: [] };
  const links: { original: string; short: string }[] = [];
  const seen = new Map<string, string>();
  const rewritten = text.replace(/https:\/\/[^\s<>"{}|\\^`[\]]+/gi, (match) => {
    // Strip trailing sentence punctuation
    let url = match;
    let suffix = "";
    while (url.length > 8 && /[.,!?;:)\]]$/.test(url)) {
      suffix = url[url.length - 1]! + suffix;
      url = url.slice(0, -1);
    }
    if (!isSafeBioUrl(url) || /\/l\/s\/[0-9A-Za-z]{6}(?:$|[/?#])/.test(url)) {
      return match;
    }
    let shortUrl = seen.get(url);
    if (!shortUrl) {
      shortUrl = makeShort(url);
      seen.set(url, shortUrl);
      links.push({ original: url, short: shortUrl });
    }
    return shortUrl + suffix;
  });
  return { text: rewritten, links };
}

export interface ShortLinkMeta {
  id: string;
  label: string;
  target_url: string;
  draft_id: string | null;
  project_id: string | null;
}

export interface LinkClickRow {
  short_id: string;
  at_minute: string;
  country: string;
  referrer_host: string;
  visitor_hash: string;
  is_bot: boolean | number;
}

export interface LinkStatSummary {
  id: string;
  label: string;
  target_url: string;
  draft_id: string | null;
  clicks: number;
  unique: number;
  bot_clicks: number;
  top_countries: { country: string; count: number }[];
}

export interface DraftClickSummary {
  draft_id: string;
  clicks: number;
  unique: number;
}

/** Pure click stats aggregation per short link and per draft (human clicks separate from bots). */
export function aggregateLinkStats(
  links: ShortLinkMeta[],
  clicks: LinkClickRow[],
): { by_link: LinkStatSummary[]; by_draft: Record<string, DraftClickSummary>; total_clicks: number; total_unique: number } {
  const clicksByShort = new Map<string, LinkClickRow[]>();
  for (const c of clicks) {
    const arr = clicksByShort.get(c.short_id);
    if (arr) arr.push(c);
    else clicksByShort.set(c.short_id, [c]);
  }

  const allHumanVisitors = new Set<string>();
  let totalClicks = 0;

  const byDraftVisitors = new Map<string, Set<string>>();
  const byDraftClicks = new Map<string, number>();

  const by_link: LinkStatSummary[] = links.map((l) => {
    const rows = clicksByShort.get(l.id) ?? [];
    const visitors = new Set<string>();
    const countries = new Map<string, number>();
    let humanClicks = 0;
    let botClicks = 0;
    for (const r of rows) {
      if (r.is_bot) {
        botClicks++;
        continue;
      }
      humanClicks++;
      totalClicks++;
      visitors.add(r.visitor_hash);
      allHumanVisitors.add(r.visitor_hash);
      const cc = (r.country || "??").toUpperCase();
      countries.set(cc, (countries.get(cc) ?? 0) + 1);
      if (l.draft_id) {
        byDraftClicks.set(l.draft_id, (byDraftClicks.get(l.draft_id) ?? 0) + 1);
        let dv = byDraftVisitors.get(l.draft_id);
        if (!dv) {
          dv = new Set<string>();
          byDraftVisitors.set(l.draft_id, dv);
        }
        dv.add(r.visitor_hash);
      }
    }
    const top_countries = [...countries.entries()]
      .map(([country, count]) => ({ country, count }))
      .sort((a, b) => b.count - a.count || a.country.localeCompare(b.country))
      .slice(0, 5);
    return {
      id: l.id,
      label: l.label,
      target_url: l.target_url,
      draft_id: l.draft_id,
      clicks: humanClicks,
      unique: visitors.size,
      bot_clicks: botClicks,
      top_countries,
    };
  });

  const by_draft: Record<string, DraftClickSummary> = {};
  for (const [draft_id, count] of byDraftClicks.entries()) {
    by_draft[draft_id] = {
      draft_id,
      clicks: count,
      unique: byDraftVisitors.get(draft_id)?.size ?? 0,
    };
  }

  return { by_link, by_draft, total_clicks: totalClicks, total_unique: allHumanVisitors.size };
}

// ---------------------------------------------------------------- Public Bio Page HTML Renderer (<= 30 KB, zero inline scripts)

export interface RenderBioPageInput {
  slug: string;
  title: string;
  intro: string;
  avatarImgUrl: string | null;
  theme: Pick<BrandKit, "colors">;
  links: {
    label: string;
    href: string; // already `/l/s/<shortId>`
    icon: string;
    kind: BioLinkKind;
    price_text: string | null;
    imgUrl: string | null;
  }[];
  latestPosts: {
    title: string;
    platform: string;
    url: string;
  }[];
}

function safeHex(hex: string | undefined, fallback: string): string {
  return hex && /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : fallback;
}

/**
 * Pure mobile-first public link-in-bio HTML renderer (<= 30 KB).
 * - Escapes every user string with `escapeBioHtml`.
 * - Zero `<script>` tags, zero external URLs, zero owner IDs/emails/upload IDs.
 */
export function renderBioPageHtml(input: RenderBioPageInput): string {
  const primary = safeHex(input.theme.colors?.primary, "#10b981");
  const secondary = safeHex(input.theme.colors?.secondary, "#064e3b");
  const accent = safeHex(input.theme.colors?.accent, "#f59e0b");
  const bg = safeHex(input.theme.colors?.background, "#f8fafc");
  const text = safeHex(input.theme.colors?.text, "#0f172a");

  // Detect dark background luminance for card surface tint
  const r = parseInt(bg.slice(1, 3), 16);
  const g = parseInt(bg.slice(3, 5), 16);
  const b = parseInt(bg.slice(5, 7), 16);
  const isDark = (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.45;
  const cardBg = isDark ? "rgba(255,255,255,0.08)" : "#ffffff";
  const cardBorder = isDark ? "rgba(255,255,255,0.14)" : "rgba(15,23,42,0.10)";
  const mutedText = isDark ? "rgba(255,255,255,0.72)" : "rgba(15,23,42,0.65)";

  const title = escapeBioHtml(input.title);
  const intro = escapeBioHtml(input.intro);
  const initial = escapeBioHtml((input.title.trim()[0] || "B").toUpperCase());

  const avatarHtml = input.avatarImgUrl
    ? `<img class="avatar" src="${escapeBioHtml(input.avatarImgUrl)}" alt="${title}" width="88" height="88" loading="eager">`
    : `<div class="avatar avatar-fallback" aria-hidden="true">${initial}</div>`;

  const linksHtml = input.links
    .map((l) => {
      const iconPath = DESIGN_ICONS[l.icon] ?? DESIGN_ICONS.star!;
      const iconHtml = l.imgUrl
        ? `<img class="thumb" src="${escapeBioHtml(l.imgUrl)}" alt="" width="44" height="44" loading="lazy">`
        : `<span class="ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${iconPath}</svg></span>`;
      const badge = l.price_text
        ? `<span class="price">${escapeBioHtml(l.price_text)}</span>`
        : l.kind === "whatsapp"
          ? `<span class="tag">WhatsApp</span>`
          : l.kind === "booking"
            ? `<span class="tag">Tempah</span>`
            : "";
      return `<a class="link-btn kind-${escapeBioHtml(l.kind)}" href="${escapeBioHtml(l.href)}" rel="noopener noreferrer">${iconHtml}<span class="lbl">${escapeBioHtml(l.label)}</span>${badge}</a>`;
    })
    .join("");

  const postsHtml = input.latestPosts.length
    ? `<section class="posts"><h2>Pos Terkini</h2><div class="post-grid">${input.latestPosts
        .slice(0, 6)
        .map(
          (p) =>
            `<a class="post-card" href="${escapeBioHtml(p.url)}" target="_blank" rel="noopener noreferrer"><span class="plat">${escapeBioHtml(p.platform)}</span><span class="ptitle">${escapeBioHtml(p.title)}</span></a>`,
        )
        .join("")}</div></section>`
    : "";

  return `<!doctype html>
<html lang="ms">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="index,follow">
<title>${title}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{min-height:100vh;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:radial-gradient(circle at top,${primary}22 0%,${bg} 55%);background-color:${bg};color:${text};display:flex;justify-content:center;padding:28px 16px 48px}
main{width:100%;max-width:440px;display:flex;flex-direction:column;align-items:center;gap:18px}
header{display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px}
.avatar{width:88px;height:88px;border-radius:999px;object-fit:cover;border:3px solid ${primary};box-shadow:0 8px 24px ${primary}33}
.avatar-fallback{display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,${primary},${secondary});color:#fff;font-size:34px;font-weight:800}
h1{font-size:22px;font-weight:800;letter-spacing:-0.02em;line-height:1.2}
.intro{font-size:14px;line-height:1.5;color:${mutedText};max-width:36ch}
.links{width:100%;display:flex;flex-direction:column;gap:10px}
.link-btn{display:flex;align-items:center;gap:12px;width:100%;padding:12px 14px;border-radius:16px;background:${cardBg};border:1px solid ${cardBorder};color:${text};text-decoration:none;font-weight:600;font-size:15px;box-shadow:0 2px 10px rgba(0,0,0,0.04);transition:transform .12s ease,border-color .12s ease}
.link-btn:hover,.link-btn:focus-visible{transform:translateY(-1px);border-color:${primary};outline:none}
.link-btn.kind-whatsapp{border-color:${primary}66}
.ico{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;background:${primary}1a;color:${primary};flex-shrink:0}
.thumb{width:44px;height:44px;border-radius:10px;object-fit:cover;flex-shrink:0}
.lbl{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.price{font-size:12px;font-weight:700;padding:4px 9px;border-radius:999px;background:${accent}26;color:${text};flex-shrink:0}
.tag{font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;background:${primary}22;color:${primary};flex-shrink:0}
.posts{width:100%;margin-top:8px;display:flex;flex-direction:column;gap:10px}
.posts h2{font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:${mutedText};text-align:center}
.post-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.post-card{display:flex;flex-direction:column;gap:4px;padding:11px;border-radius:14px;background:${cardBg};border:1px solid ${cardBorder};text-decoration:none;color:${text}}
.post-card:hover{border-color:${primary}}
.plat{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:${primary}}
.ptitle{font-size:12px;font-weight:600;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
</style>
</head>
<body>
<main>
<header>${avatarHtml}<h1>${title}</h1>${intro ? `<p class="intro">${intro}</p>` : ""}</header>
<nav class="links" aria-label="Pautan">${linksHtml || `<p class="intro">Tiada pautan buat masa ini.</p>`}</nav>
${postsHtml}
</main>
</body>
</html>`;
}

// ---------------------------------------------------------------- Pure QR Code Matrix Encoder (ISO/IEC 18004, Byte Mode, EC Level L)

const QR_VERSIONS: { ver: number; size: number; dataCw: number; ecCw: number; align: number[] }[] = [
  { ver: 1, size: 21, dataCw: 19, ecCw: 7, align: [] },
  { ver: 2, size: 25, dataCw: 34, ecCw: 10, align: [6, 18] },
  { ver: 3, size: 29, dataCw: 55, ecCw: 15, align: [6, 22] },
  { ver: 4, size: 33, dataCw: 80, ecCw: 20, align: [6, 26] },
  { ver: 5, size: 37, dataCw: 108, ecCw: 26, align: [6, 30] },
  { ver: 6, size: 41, dataCw: 136, ecCw: 36, align: [6, 34] },
];

// GF(256) with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!;
}

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  let gen = new Uint8Array([1]);
  for (let i = 0; i < ecLen; i++) {
    const next = new Uint8Array(gen.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < gen.length; j++) {
      next[j] = next[j]! ^ gen[j]!;
      next[j + 1] = next[j + 1]! ^ gfMul(gen[j]!, factor);
    }
    gen = next;
  }
  const rem = new Uint8Array(ecLen);
  for (const byte of data) {
    const factor = byte ^ rem[0]!;
    for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1]!;
    rem[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) rem[j] = rem[j]! ^ gfMul(gen[j + 1]!, factor);
  }
  return rem;
}

/**
 * Pure TypeScript QR Code encoder (Byte mode, Error Correction Level L, Versions 1–6).
 * Returns a square `boolean[][]` matrix (`true` = dark module), scannable by phone cameras.
 */
export function encodeQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = QR_VERSIONS.find((v) => bytes.length + 2 <= v.dataCw);
  if (!spec) throw new Error(`QR text too long (${bytes.length} bytes, max 134)`);

  // Build bit stream: 0100 (byte mode), 8-bit length, payload, terminator, pad bytes
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = spec.dataCw * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const data = new Uint8Array(spec.dataCw);
  for (let i = 0; i < bits.length / 8; i++) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i * 8 + j]!;
    data[i] = v;
  }
  let padToggle = 0;
  for (let i = bits.length / 8; i < spec.dataCw; i++) {
    data[i] = padToggle++ % 2 === 0 ? 0xec : 0x11;
  }

  // Version 6 EC-L uses 2 RS blocks of 68 data + 18 EC; Versions 1-5 use 1 RS block
  const codewords: number[] = [];
  if (spec.ver === 6) {
    const b1 = data.subarray(0, 68);
    const b2 = data.subarray(68, 136);
    const e1 = rsRemainder(b1, 18);
    const e2 = rsRemainder(b2, 18);
    for (let i = 0; i < 68; i++) {
      codewords.push(b1[i]!, b2[i]!);
    }
    for (let i = 0; i < 18; i++) {
      codewords.push(e1[i]!, e2[i]!);
    }
  } else {
    const ec = rsRemainder(data, spec.ecCw);
    for (const d of data) codewords.push(d);
    for (const e of ec) codewords.push(e);
  }

  const N = spec.size;
  const grid: (boolean | null)[][] = Array.from({ length: N }, () => Array<boolean | null>(N).fill(null));
  const reserved: boolean[][] = Array.from({ length: N }, () => Array<boolean>(N).fill(false));

  const setFixed = (r: number, c: number, val: boolean) => {
    if (r >= 0 && r < N && c >= 0 && c < N) {
      grid[r]![c] = val;
      reserved[r]![c] = true;
    }
  };

  // Finder patterns + separators
  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= N || c < 0 || c >= N) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inOuter &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFixed(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, N - 7);
  drawFinder(N - 7, 0);

  // Alignment patterns
  for (const ar of spec.align) {
    for (const ac of spec.align) {
      if (reserved[ar]![ac]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFixed(ar + dr, ac + dc, dark);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < N - 8; i++) {
    setFixed(6, i, i % 2 === 0);
    setFixed(i, 6, i % 2 === 0);
  }

  // Dark module & reserve format info areas
  setFixed(N - 8, 8, true);
  for (let i = 0; i <= 8; i++) {
    if (!reserved[8]![i]) reserved[8]![i] = true;
    if (!reserved[i]![8]) reserved[i]![8] = true;
  }
  for (let i = N - 8; i < N; i++) {
    if (!reserved[8]![i]) reserved[8]![i] = true;
    if (!reserved[i]![8]) reserved[i]![8] = true;
  }

  // Place data bits in upward/downward zigzag with mask 0: (r + c) % 2 === 0
  let bitIdx = 0;
  let upward = true;
  for (let right = N - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < N; step++) {
      const r = upward ? N - 1 - step : step;
      for (const c of [right, right - 1]) {
        if (reserved[r]![c]) continue;
        const cwIdx = bitIdx >> 3;
        const bit = cwIdx < codewords.length ? (codewords[cwIdx]! >> (7 - (bitIdx & 7))) & 1 : 0;
        bitIdx++;
        const masked = ((r + c) & 1) === 0 ? bit ^ 1 : bit;
        grid[r]![c] = masked === 1;
      }
    }
    upward = !upward;
  }

  // Format info for EC Level L (01) + Mask 0 (000) -> 15-bit BCH + mask 0x5412 = 0x77C4 (111011111000100)
  const formatBits = 0x77c4;
  for (let i = 0; i < 6; i++) setFixed(8, i, ((formatBits >> (14 - i)) & 1) === 1);
  setFixed(8, 7, ((formatBits >> 8) & 1) === 1);
  setFixed(8, 8, ((formatBits >> 7) & 1) === 1);
  setFixed(7, 8, ((formatBits >> 6) & 1) === 1);
  for (let i = 0; i < 6; i++) setFixed(5 - i, 8, ((formatBits >> (5 - i)) & 1) === 1);
  for (let i = 0; i < 7; i++) setFixed(N - 1 - i, 8, ((formatBits >> (14 - i)) & 1) === 1);
  for (let i = 0; i < 8; i++) setFixed(8, N - 8 + i, ((formatBits >> (7 - i)) & 1) === 1);

  return grid.map((row) => row.map((cell) => !!cell));
}
