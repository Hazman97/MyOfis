# Task 049 Report: Link-in-bio page + short links with click counts

## Security Review Note
Task 049 exposes unauthenticated public endpoints under `/l/*` (`GET /l/:slug`, `GET /l/:slug/img/:n`, `GET /l/s/:id`). Security controls implemented:
- Strict URL scheme validation (`https:`, `tel:`, `mailto:` only; rejects `javascript:`, `data:`, `http:`, `file:`, etc.).
- All rendered HTML text and attributes escaped via `escapeHtml`.
- Strict `Content-Security-Policy` header (`default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`).
- Public `/l/:slug/img/:n` serves ONLY uploads explicitly attached to that published `bio_page` or its enabled `bio_links` (never arbitrary upload IDs).
- Click analytics store only daily-salted SHA-256 visitor hash (IP+UA+daily salt, salt never stored with raw IP, no cookies), minute-precision timestamp, `CF-IPCountry`, referrer host only, and bot flag.
- Per-IP 60/min rate limit on `/l/*`.
- Owner management routes (`/api/projects/:id/bio`, `/api/links/stats`) are room-scoped (404 for cross-room).

---

## Step 1: Shared pure helpers (`packages/shared/src/bio.ts`)
- Created `packages/shared/src/bio.ts` (exported from `packages/shared/src/index.ts`) with `isSafeBioUrl`, `escapeBioHtml`, `BioPageInput`, `BioLinkInput`, `isBotUserAgent`, `extractReferrerHost`, `rewriteCaptionUrls`, `aggregateLinkStats`, `renderBioPageHtml` (≤ 30 KB, zero inline scripts), and pure TS `encodeQrMatrix` (ISO/IEC 18004 Byte mode EC-L Versions 1–6).
- Raw test output (`bun test packages/shared/test/bio.test.ts`):
```text
 5 pass
 0 fail
 56 expect() calls
Ran 5 tests across 1 file. [239.00ms]
```


## Steps 2–4: Migration `0014_bio_links.sql`, `BioLinksService`, Public `/l/*` Routes, `bio_links_list` Tool & Caption Shortening
- Added Drizzle migration `apps/hub/drizzle/0014_bio_links.sql` (`bio_pages`, `bio_links`, `short_links`, `link_clicks`) and updated `apps/hub/drizzle/meta/_journal.json` and `apps/hub/src/db/schema.ts`.
- Implemented `BioLinksService` (`apps/hub/src/bio.ts`) and mounted unauthenticated `/l/s/:id`, `/l/:slug/img/:n`, and `/l/:slug` routes in `apps/hub/src/http.ts` BEFORE `app.route("/api", api)` with 60 req/min per-IP rate limiting, strict CSP (`BIO_CSP_HEADER`), daily-salted SHA-256 visitor hash (no raw IP, no cookies), and page-scoped image serving.
- Added room-scoped `GET/PUT /api/projects/:id/bio` and `GET /api/links/stats?project=&days=`, read-only agent tool `bio_links_list` (`packages/tools/src/content.ts`, `MEMBER_TOOLS`, `SOCIAL_MANAGER_AGENT`), and automatic non-TikTok caption URL shortening on `save_draft`.
- Raw test output (`bun test apps/hub/test/bio-links.test.ts`):
```text
 2 pass
 0 fail
 102 expect() calls
Ran 2 tests across 1 file. [1.59s]
```


## Steps 5–6: Projects Bio Tab UI, Docs & Screenshots
- Created `apps/web/src/components/BioSettings.vue` and wired it into `apps/web/src/components/BriefPanel.vue` (Bio tab) and `apps/web/src/views/ProjectsView.vue` (Bio button on project cards), with `projectBio`, `saveProjectBio`, and `linkStats` in `apps/web/src/api/http.ts`.
  - Features: slug/title/intro/avatar editor, Publish switch, Show latest posts switch, Pendekkan link switch, Copy URL, QR PNG download (`encodeQrMatrix` → canvas PNG), drag-sortable links with per-link click badges (7/30 days), and live sandboxed mobile preview (`<iframe sandbox="" :srcdoc="...">`).
- Wrote `docs/link-in-bio.md` (setup, separate Cloudflare Access Bypass application for path `l`, privacy & security note) and updated `CLAUDE.md`.
- Updated `apps/hub/test/manual.test.ts` expected tool count from `66` to `67` for the new `bio_links_list` tool.
- Screenshots captured on a temporary preview hub (temp DB & dir, `0` `chrome-headless-shell` processes left) and visually inspected:
  - `screenshots/049/049-public-bio-light-360.png`
  - `screenshots/049/049-public-bio-dark-360.png`
  - `screenshots/049/049-bio-tab-desktop-light.png`
  - `screenshots/049/049-bio-tab-phone-light.png`

## Final Verification (raw output)

### `bun run typecheck`
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
```
Exit code: `0`

### `bun run --cwd apps/web build`
```text
dist/assets/office3d-Ce6K-Ufs.js                                    512.72 kB │ gzip: 132.41 kB
dist/assets/chunk-FOHPRMQF-DD4dKubD.js                              662.08 kB │ gzip: 143.15 kB
dist/assets/game-CM8GfKKr.js                                      1,205.83 kB │ gzip: 322.30 kB

✓ built in 3.48s
```
Exit code: `0`

### `bun test` (full suite)
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 486 pass
 1 skip
 0 fail
 5839 expect() calls
Ran 487 tests across 92 files. [393.49s]
```
Exit code: `0`

### Not run
- Live Cloudflare Access Bypass policy verification & real external traffic: **NOT RUN** (verified locally on temp preview hub; Cloudflare Access Bypass setup documented in `docs/link-in-bio.md`).
