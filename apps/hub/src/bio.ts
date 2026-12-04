import { createHash, createHmac, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import {
  BioPageInput,
  DEFAULT_BRAND_KIT,
  SHORT_ID_RE,
  aggregateLinkStats,
  extractReferrerHost,
  isBotUserAgent,
  isSafeBioUrl,
  renderBioPageHtml,
  rewriteCaptionUrls,
  type BrandKit,
} from "@agent-office/shared";
import type { Db } from "./db/client.ts";
import { bioLinks, bioPages, contentDrafts, linkClicks, projects, shortLinks, uploads } from "./db/schema.ts";
import type { Content } from "./content.ts";
import type { Publisher } from "./publisher.ts";
import { HttpError, newId } from "./repo.ts";
import { ownProject } from "./scope.ts";

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const RATE_LIMIT_MAX = 60;
const RATE_LIMIT_WINDOW_MS = 60_000;

export const BIO_CSP_HEADER =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

/**
 * Public Link-in-Bio pages (`/l/:slug`, `/l/:slug/img/:n`) and Short Links (`/l/s/:id`) with click analytics (Task 049).
 */
export class BioLinksService {
  readonly #ipHits = new Map<string, number[]>();

  constructor(
    private readonly db: Db,
    private readonly content: Content,
    private readonly publisher: Publisher,
    private readonly secretsKey: string,
    private readonly publicBaseUrl: string,
  ) {}

  // ---------------------------------------------------------------- rate limit & privacy hash

  /** Per-IP 60 req/min rate limit on `/l/*`. */
  checkRateLimit(ip: string, now = Date.now()): boolean {
    const key = ip || "unknown";
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    const prev = this.#ipHits.get(key) ?? [];
    const recent = prev.filter((t) => t > cutoff);
    if (recent.length >= RATE_LIMIT_MAX) {
      this.#ipHits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.#ipHits.set(key, recent);
    // Keep map bounded
    if (this.#ipHits.size > 5000) {
      for (const [k, v] of this.#ipHits) {
        if (!v.length || v[v.length - 1]! <= cutoff) this.#ipHits.delete(k);
      }
    }
    return true;
  }

  /** Daily-salted SHA-256 visitor hash (IP + UA + daily salt). Salt rotates daily; raw IP is never persisted. */
  visitorHash(ip: string, ua: string, now = new Date()): string {
    const day = now.toISOString().slice(0, 10);
    const salt = createHmac("sha256", this.secretsKey).update(`bio-visitor-salt:${day}`).digest("hex");
    return createHash("sha256").update(`${salt}|${ip}|${ua}`).digest("hex").slice(0, 24);
  }

  #newShortId(): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      const bytes = randomBytes(6);
      let id = "";
      for (let i = 0; i < 6; i++) id += BASE62[bytes[i]! % 62];
      if (!this.db.select({ id: shortLinks.id }).from(shortLinks).where(eq(shortLinks.id, id)).get()) return id;
    }
    throw new Error("could not generate short link id");
  }

  /** Create a short link in `short_links` (validates strict URL allowlist). */
  createShortLink(input: {
    workspace_id: string;
    project_id?: string | null;
    draft_id?: string | null;
    target_url: string;
    label?: string;
  }) {
    const target = input.target_url.trim();
    if (!isSafeBioUrl(target)) throw new HttpError(400, "URL mesti menggunakan https://, tel:, atau mailto:");
    const id = this.#newShortId();
    return this.db
      .insert(shortLinks)
      .values({
        id,
        workspace_id: input.workspace_id,
        project_id: input.project_id ?? null,
        draft_id: input.draft_id ?? null,
        target_url: target,
        label: (input.label ?? "").slice(0, 120),
      })
      .returning()
      .get();
  }

  /** Rewrite `https://` URLs inside a caption into short links tied to `(projectId, draftId)` when enabled. */
  shortenCaptionForDraft(opts: {
    workspace_id: string;
    project_id: string;
    draft_id: string;
    platform: string;
    body: string;
    shorten?: boolean;
  }): string {
    // Respect explicit opt-out, else default to project's bio_pages.shorten_links (default true)
    const page = this.db.select({ shorten_links: bioPages.shorten_links }).from(bioPages).where(eq(bioPages.project_id, opts.project_id)).get();
    const shouldShorten = opts.shorten !== undefined ? opts.shorten : (page?.shorten_links ?? true);
    if (!shouldShorten) return opts.body;
    // TikTok captions are not clickable (owner should use link-in-bio); still allow explicit shorten on all other platforms
    if (opts.platform === "tiktok") return opts.body;

    const base = this.publicBaseUrl.replace(/\/+$/, "");
    if (!base.startsWith("https://") && !base.startsWith("http://")) return opts.body;

    const { text } = rewriteCaptionUrls(opts.body, (url) => {
      const row = this.createShortLink({
        workspace_id: opts.workspace_id,
        project_id: opts.project_id,
        draft_id: opts.draft_id,
        target_url: url,
        label: `${opts.platform} caption`,
      });
      return `${base}/l/s/${row.id}`;
    });
    return text;
  }

  // ---------------------------------------------------------------- owner/room Bio management

  #brandTheme(project: typeof projects.$inferSelect): BrandKit {
    try {
      return this.content.readBrief(project)?.brand ?? DEFAULT_BRAND_KIT;
    } catch {
      return DEFAULT_BRAND_KIT;
    }
  }

  /** Get (or return default draft shape for) a project's bio page (room-scoped). */
  getProjectBio(projectId: string, ws: string) {
    const project = ownProject(this.db, projectId, ws);
    const page = this.db.select().from(bioPages).where(eq(bioPages.project_id, project.id)).get();
    const theme = this.#brandTheme(project);
    if (!page) {
      return {
        exists: false,
        page: {
          id: null as string | null,
          project_id: project.id,
          slug: project.slug.length >= 3 ? project.slug : `${project.slug}-bio`,
          title: project.name,
          intro: "",
          avatar_upload_id: null as string | null,
          published: false,
          show_latest_posts: true,
          shorten_links: true,
          theme,
        },
        links: [] as (typeof bioLinks.$inferSelect)[],
        public_url: `${this.publicBaseUrl.replace(/\/+$/, "")}/l/${project.slug.length >= 3 ? project.slug : `${project.slug}-bio`}`,
      };
    }
    const links = this.db.select().from(bioLinks).where(eq(bioLinks.page_id, page.id)).orderBy(asc(bioLinks.sort)).all();
    return {
      exists: true,
      page: { ...page, theme },
      links,
      public_url: `${this.publicBaseUrl.replace(/\/+$/, "")}/l/${page.slug}`,
    };
  }

  /** Create or update a project's bio page and its links (room-scoped; validates uploads & URL allowlist). */
  saveProjectBio(projectId: string, ws: string, rawInput: unknown) {
    const project = ownProject(this.db, projectId, ws);
    const data = BioPageInput.parse(rawInput);

    // Check slug uniqueness across all pages
    const existingBySlug = this.db.select().from(bioPages).where(eq(bioPages.slug, data.slug)).get();
    if (existingBySlug && existingBySlug.project_id !== project.id) {
      throw new HttpError(409, `slug "${data.slug}" sudah digunakan oleh projek lain`);
    }

    // Validate all referenced uploads belong to this workspace
    const checkUpload = (uid: string | null | undefined) => {
      if (!uid) return;
      const up = this.db.select().from(uploads).where(and(eq(uploads.id, uid), eq(uploads.workspace_id, ws))).get();
      if (!up || !up.content_type.startsWith("image/")) throw new HttpError(400, `gambar tidak dijumpai dalam ruang ini: ${uid}`);
    };
    checkUpload(data.avatar_upload_id);
    for (const l of data.links) checkUpload(l.image_upload_id);

    const theme = this.#brandTheme(project);
    const nowIso = new Date().toISOString();
    const existing = this.db.select().from(bioPages).where(eq(bioPages.project_id, project.id)).get();
    const pageId = existing?.id ?? newId("bio");

    this.db.transaction((tx) => {
      if (existing) {
        tx.update(bioPages)
          .set({
            slug: data.slug,
            title: data.title,
            intro: data.intro,
            avatar_upload_id: data.avatar_upload_id ?? null,
            theme: theme as unknown as Record<string, unknown>,
            published: data.published,
            show_latest_posts: data.show_latest_posts,
            shorten_links: data.shorten_links,
            updated_at: nowIso,
          })
          .where(eq(bioPages.id, pageId))
          .run();
      } else {
        tx.insert(bioPages)
          .values({
            id: pageId,
            workspace_id: ws,
            project_id: project.id,
            slug: data.slug,
            title: data.title,
            intro: data.intro,
            avatar_upload_id: data.avatar_upload_id ?? null,
            theme: theme as unknown as Record<string, unknown>,
            published: data.published,
            show_latest_posts: data.show_latest_posts,
            shorten_links: data.shorten_links,
            updated_at: nowIso,
          })
          .run();
      }

      // Preserve existing short_id when an existing bio_link id is kept (so historical clicks stay linked!)
      const prevLinks = tx.select().from(bioLinks).where(eq(bioLinks.page_id, pageId)).all();
      const prevById = new Map(prevLinks.map((l) => [l.id, l]));
      tx.delete(bioLinks).where(eq(bioLinks.page_id, pageId)).run();

      for (let i = 0; i < data.links.length; i++) {
        const l = data.links[i]!;
        const prev = l.id ? prevById.get(l.id) : undefined;
        let shortId = prev?.short_id ?? "";
        if (shortId) {
          tx.update(shortLinks).set({ target_url: l.url, label: l.label }).where(eq(shortLinks.id, shortId)).run();
        } else {
          shortId = this.#newShortId();
          tx.insert(shortLinks)
            .values({
              id: shortId,
              workspace_id: ws,
              project_id: project.id,
              draft_id: null,
              target_url: l.url,
              label: l.label,
            })
            .run();
        }
        tx.insert(bioLinks)
          .values({
            id: prev?.id ?? newId("blk"),
            page_id: pageId,
            short_id: shortId,
            label: l.label,
            url: l.url,
            icon: l.icon,
            kind: l.kind,
            price_text: l.price_text ?? null,
            image_upload_id: l.image_upload_id ?? null,
            sort: i,
            enabled: l.enabled,
          })
          .run();
      }
    });

    return this.getProjectBio(projectId, ws);
  }

  /** Read-only summary of bio links for an agent (`bio_links_list` tool). */
  agentBioLinksList(projectId: string, ws: string) {
    const bio = this.getProjectBio(projectId, ws);
    return {
      published: bio.page.published,
      public_url: bio.public_url,
      title: bio.page.title,
      links: bio.links
        .filter((l) => l.enabled)
        .map((l) => ({
          label: l.label,
          kind: l.kind,
          price_text: l.price_text,
          short_url: `${this.publicBaseUrl.replace(/\/+$/, "")}/l/s/${l.short_id}`,
        })),
    };
  }

  // ---------------------------------------------------------------- Public /l/* serving

  /** Ordered list of image upload IDs explicitly attached to a published bio page (0 = avatar, 1..N = link thumbnails). */
  #pageImageUploads(page: typeof bioPages.$inferSelect, enabledLinks: (typeof bioLinks.$inferSelect)[]): string[] {
    const out: string[] = [];
    if (page.avatar_upload_id) out.push(page.avatar_upload_id);
    for (const l of enabledLinks) {
      if (l.image_upload_id) out.push(l.image_upload_id);
    }
    return out;
  }

  /** Render public HTML for `GET /l/:slug`. Returns null when unpublished or unknown. */
  renderPublicPage(slug: string): string | null {
    const page = this.db.select().from(bioPages).where(and(eq(bioPages.slug, slug.toLowerCase()), eq(bioPages.published, true))).get();
    if (!page) return null;

    const enabledLinks = this.db
      .select()
      .from(bioLinks)
      .where(and(eq(bioLinks.page_id, page.id), eq(bioLinks.enabled, true)))
      .orderBy(asc(bioLinks.sort))
      .all();

    let imgIdx = 0;
    const avatarImgUrl = page.avatar_upload_id ? `/l/${encodeURIComponent(page.slug)}/img/${imgIdx++}` : null;
    const links = enabledLinks.map((l) => ({
      label: l.label,
      href: `/l/s/${l.short_id}`,
      icon: l.icon,
      kind: l.kind,
      price_text: l.price_text ?? null,
      imgUrl: l.image_upload_id ? `/l/${encodeURIComponent(page.slug)}/img/${imgIdx++}` : null,
    }));

    let latestPosts: { title: string; platform: string; url: string }[] = [];
    if (page.show_latest_posts) {
      const drafts = this.db
        .select({
          title: contentDrafts.title,
          platform: contentDrafts.platform,
          published_url: contentDrafts.published_url,
        })
        .from(contentDrafts)
        .where(and(eq(contentDrafts.project_id, page.project_id), eq(contentDrafts.status, "published")))
        .orderBy(desc(contentDrafts.decided_at), desc(contentDrafts.created_at))
        .limit(12)
        .all();
      latestPosts = drafts
        .filter((d) => d.published_url && isSafeBioUrl(d.published_url))
        .slice(0, 6)
        .map((d) => ({ title: d.title || "Pos terkini", platform: d.platform, url: d.published_url! }));
    }

    const theme = (page.theme && typeof page.theme === "object" && "colors" in page.theme ? page.theme : DEFAULT_BRAND_KIT) as BrandKit;
    return renderBioPageHtml({
      slug: page.slug,
      title: page.title,
      intro: page.intro,
      avatarImgUrl,
      theme,
      links,
      latestPosts,
    });
  }

  /** Serve image slot `:n` for a published bio page (`GET /l/:slug/img/:n`). Never serves unrelated upload IDs. */
  readPublicImage(slug: string, indexStr: string): { bytes: Buffer; content_type: string } | null {
    if (!/^\d{1,3}$/.test(indexStr)) return null;
    const idx = Number(indexStr);
    const page = this.db.select().from(bioPages).where(and(eq(bioPages.slug, slug.toLowerCase()), eq(bioPages.published, true))).get();
    if (!page) return null;
    const enabledLinks = this.db
      .select()
      .from(bioLinks)
      .where(and(eq(bioLinks.page_id, page.id), eq(bioLinks.enabled, true)))
      .orderBy(asc(bioLinks.sort))
      .all();
    const allowed = this.#pageImageUploads(page, enabledLinks);
    const uploadId = allowed[idx];
    if (!uploadId) return null;
    const file = this.publisher.readUpload(uploadId);
    if (!file || !file.row.content_type.startsWith("image/")) return null;
    return { bytes: file.bytes, content_type: file.row.content_type };
  }

  /** Resolve `GET /l/s/:id`, log a privacy-preserving click, and return target URL (or null if unknown/unsafe). */
  resolveAndLogShortLink(
    shortId: string,
    meta: { ip: string; ua: string; country?: string | null; referer?: string | null },
    now = new Date(),
  ): string | null {
    if (!SHORT_ID_RE.test(shortId)) return null;
    const row = this.db.select().from(shortLinks).where(eq(shortLinks.id, shortId)).get();
    if (!row || !isSafeBioUrl(row.target_url)) return null;

    const at_minute = now.toISOString().slice(0, 16);
    const country = (meta.country ?? "").trim().toUpperCase().slice(0, 8);
    const referrer_host = extractReferrerHost(meta.referer);
    const visitor_hash = this.visitorHash(meta.ip, meta.ua, now);
    const is_bot = isBotUserAgent(meta.ua);

    this.db
      .insert(linkClicks)
      .values({ short_id: row.id, at_minute, country, referrer_host, visitor_hash, is_bot })
      .run();

    return row.target_url;
  }

  // ---------------------------------------------------------------- Stats API

  stats(ws: string, opts: { projectId?: string | null; days?: number } = {}, now = new Date()) {
    const days = Math.min(Math.max(Math.floor(opts.days ?? 30), 1), 365);
    const sinceMinute = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 16);

    const conds = [eq(shortLinks.workspace_id, ws)];
    if (opts.projectId) {
      ownProject(this.db, opts.projectId, ws);
      conds.push(eq(shortLinks.project_id, opts.projectId));
    }
    const links = this.db.select().from(shortLinks).where(and(...conds)).orderBy(desc(shortLinks.created_at)).all();
    if (!links.length) {
      return { days, total_clicks: 0, total_unique: 0, by_link: [], by_draft: {} };
    }
    const ids = links.map((l) => l.id);
    const clicks = this.db
      .select()
      .from(linkClicks)
      .where(and(inArray(linkClicks.short_id, ids), gte(linkClicks.at_minute, sinceMinute)))
      .all();

    return {
      days,
      ...aggregateLinkStats(
        links.map((l) => ({ id: l.id, label: l.label, target_url: l.target_url, draft_id: l.draft_id, project_id: l.project_id })),
        clicks,
      ),
    };
  }
}
