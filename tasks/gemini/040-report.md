# 040 report

## Step 1 & 2 (Shared) — Brand Kit, OFL Fonts, Inline Icons & Pure Offline Templates
- Bundled 7 OFL-licensed font families (`poppins`, `montserrat`, `playfair-display`, `dm-serif-display`, `inter`, `nunito`, `bebas-neue`) with `OFL.txt` in `assets/fonts/<family>/`, and Lucide ISC license in `assets/icons/LICENSE`.
- Added `BrandKit`, `BrandColors`, `BrandFonts`, `BrandStyle`, `BrandHighlight`, `BRAND_FONTS`, `contrastRatio()`, `brand` on `ProjectBrief`, and `images` on `WebPost` / `WebPostEdit` in `packages/shared/src/marketing.ts`.
- Added 9 pure offline HTML templates (`quote`, `tip_carousel`, `list_top`, `before_after`, `promo`, `announcement`, `testimonial`, `story_frame`, `highlight_cover`), 3 sizes (`post_4x5`, `square`, `story`), 40 inline SVG icons (`DESIGN_ICONS`), `escapeHtml()`, `fitFontSize()`, and `renderDesignPages()` in `packages/shared/src/design.ts`.
- `bun test packages/shared/test/design.test.ts`:
```text
 4 pass
 0 fail
 190 expect() calls
Ran 4 tests across 1 file. [183.00ms]
```

## Step 3 (Tools & Worker) — `worker.mjs` offline PNG mode + `design_render` tool
- Extended `packages/tools/browser/worker.mjs` with `{ html_path, width, height, out }` mode (`deviceScaleFactor: 1`, blocks all non-`file:`/`data:` requests, awaits `document.fonts.ready`).
- Added `embedBrandFontsCss()`, `renderHtmlToPng()`, and `designRenderTool` (`design_render`) in `packages/tools/src/design.ts`, registered in `packages/tools/src/index.ts`, `packages/shared/src/programs.ts` (`node`), and `apps/hub/src/scope.ts` (`MEMBER_TOOLS`).
- Extended `uploadVideo` on `ToolContext` / runner client with optional `contentType` (`"image/png"` for `design_render`).
- `bun test packages/tools/test/design.test.ts apps/hub/test/manual.test.ts`:
```text
 5 pass
 0 fail
 34 expect() calls
Ran 5 tests across 2 files. [1.90s]
```

## Step 4 (Hub) — Runner PNG parts gate, `meta.images` run scoping, `POST /api/drafts/swap-schedule`
- `apps/hub/src/uploads.ts` & `apps/hub/src/http.ts`: widened `PUT /api/runner/uploads/parts/:key` to accept `image/png`/`image/jpeg`/`image/webp` ONLY when the agent has `design_render` (still 403s other agents and refuses videos for `design_render`-only agents).
- `apps/hub/src/core.ts` & `packages/tools/src/content.ts`: `save_draft` accepts `images?: string[]` and `#draft` drops any `meta.images` or `cover_upload_id` not created by this run or attached to this job.
- `apps/hub/src/content.ts` & `apps/hub/src/http.ts`: added room-scoped `POST /api/drafts/swap-schedule {a, b}` (404 across rooms, requires both drafts scheduled in the same project).
- `bun test apps/hub/test/design.test.ts`:
```text
 3 pass
 0 fail
 11 expect() calls
Ran 3 tests across 1 file. [1.51s]
```

## Step 5 & 6 (Web UI & Docs) — Brand Tab, Carousel Strip, Grid Planner (`/planner`), Manual & CLAUDE.md
- `apps/web/src/components/BriefPanel.vue`: added **Brand** tab with 5 hex colour pickers + WCAG AA contrast warning (`< 4.5:1`), heading/body font selectors + live preview card, logo upload, style, handle, and Highlights list (≤ 12, inline SVG preview).
- `apps/web/src/components/DraftCard.vue`: shows multi-image drafts (`meta.images.length > 1`) as a swipeable horizontal strip with `1/N` slide counters.
- `apps/web/src/views/GridPlannerView.vue`, `apps/web/src/router.ts`, `apps/web/src/components/shell/AppShell.vue`, `apps/web/src/api/http.ts`: added `/planner` (menu **Work → Grid Planner**) with phone-like Instagram profile preview, Brand Kit Highlight covers row + per-cover & bulk 1080×1920 PNG download, 3-column grid (Pending → Scheduled → Posted) with drag-to-swap (`POST /api/drafts/swap-schedule`), and **Story minggu ini** 7-day lane.
- `docs/manual.html` (section 40) & `CLAUDE.md`: documented Brand Kit, offline templates, and Grid Planner.

## Real Template Renders (offline Node + Playwright worker, embedded OFL fonts)
All 9 templates rendered to PNG outside the repo:
```text
PNG: C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\040-templates\quote.png (1080x1350, 58889 bytes)
PNG: C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\040-templates\tip_carousel-1.png (1080x1350, 508927 bytes)
PNG: C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\040-templates\tip_carousel-2.png (1080x1350, 38548 bytes)
PNG: C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\040-templates\tip_carousel-3.png (1080x1350, 27997 bytes)
PNG: C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\040-templates\list_top.png (1080x1350, 51361 bytes)
PNG: C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\040-templates\before_after.png (1080x1080, 30117 bytes)
PNG: C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\040-templates\promo.png (1080x1350, 311198 bytes)
PNG: C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\040-templates\announcement.png (1080x1080, 55127 bytes)
PNG: C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\040-templates\testimonial.png (1080x1350, 55216 bytes)
PNG: C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\040-templates\story_frame.png (1080x1920, 609282 bytes)
PNG: C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\040-templates\highlight_cover.png (1080x1920, 640304 bytes)
CONTACT_SHEET: C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\040-contact-sheet.png (185233 bytes)
```

## Screenshots (visually verified; Playwright closed, zero `chrome-headless-shell` processes left)
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/040-contact-sheet.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/040-planner-desktop-light.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/040-planner-desktop-dark.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/040-planner-phone-light.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/040-planner-phone-dark.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/040-brand-desktop-light.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/040-brand-desktop-dark.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/040-brand-phone-light.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/040-brand-phone-dark.png`

## Commands run (final verification)
- `bun run typecheck`:
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
```
(exit 0)
- `bun test`:
```text
 442 pass
 1 skip
 0 fail
 4893 expect() calls
Ran 443 tests across 82 files. [338.00s]
```
- `bun run --cwd apps/web build`:
```text
✓ built in 2.14s
```

## What I did NOT do or could not check, and why
- None (all unit, tool, hub, real offline PNG template renders, contact sheet, UI screenshots, typecheck, full test suite, and web build ran and passed).


## Fixes after review (2026-12-03)

1. **Room check on `decideDraft` `meta.images` & `cover_upload_id`** (`apps/hub/src/content.ts`):
   - `decideDraft` now validates `cover_upload_id` and every id in `meta.images` against `uploads` with `workspace_id === row.workspace_id`, returning `400` on cross-room or unknown upload ids. Tested (cross-room → 400, same-room → 200).
2. **Brand Kit logo served to runner + brief validation + real MIME sniff** (`apps/hub/src/http.ts`, `packages/tools/src/design.ts`):
   - `GET /api/runner/uploads/:id` now also serves an image upload matching `brand.logo_upload_id` of a project in the job's workspace.
   - `PUT /api/projects/:id/brief` validates `brand.logo_upload_id` (must be an image upload in the same room, else 400).
   - `packages/tools/src/design.ts` sniffs actual image magic bytes (`image/png`, `image/jpeg`, `image/webp`) instead of hardcoding `image/png`, and defaults `opts.signal` in `renderHtmlToPng`.
   - Tested in `apps/hub/test/design.test.ts` and real Playwright render in `packages/tools/test/design.test.ts`.
3. **Image parts reject `?attach=1` and cap at 20 MB** (`apps/hub/src/http.ts`, `apps/hub/src/uploads.ts`):
   - `PUT /api/runner/uploads/parts/:key` rejects `attach=1` for image content types (400).
   - `UploadParts.put` enforces `MAX_IMAGE_PART_BYTES = 20 MB` for allowed image types (400). Tested both.
4. **Worker defence in depth** (`packages/tools/browser/worker.mjs`):
   - In `html_path` mode, creates context with `javaScriptEnabled: false` and allows ONLY the exact `targetUrl` (`pathToFileURL(req.html_path).href`) and `data:` URLs; aborts all other requests (including other `file:` paths). Tested with real Playwright worker.
5. **Missing tests added** (`apps/hub/test/design.test.ts`, `packages/tools/test/design.test.ts`):
   - Real (non-fake) Playwright worker render test with logo `<img src="data:image/png;base64,...">` and blocked local `file:` image.
   - Approve with `meta.images` (same room & cross room), brief logo validation, runner logo route, image `attach=1` & 20 MB cap.
6. **043 leftovers** (`packages/shared/src/design.ts`):
   - `quote`: drops duplicate label from `brandFooter` when there is no logo and `author` equals the footer text (keeps the accent dot + accent bar).
   - `testimonial`: vertically centres the quote block inside the card and raises max font size (`82` → `96`) so short testimonials fill the card cleanly.
   - Updated after-contact-sheet (visually inspected; `0` `chrome-headless-shell` left): `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/040/040-043-leftovers-after-sheet.png`.

### Targeted Test Output (raw)
```text
$ $env:BUN_RUNTIME_TRANSPILER_CACHE_PATH="0"; bun test packages/shared/test/design.test.ts packages/tools/test/design.test.ts apps/hub/test/design.test.ts
bun test v1.3.13 (bf2e2cec)

apps\hub\test\design.test.ts:
(pass) Task 040 Step 4: Hub parts PNG gate, swap-schedule, and meta.images scoping > parts route accepts PNG only for design_render, refuses other agents (403), and refuses video for design_render-only [437.00ms]
(pass) Task 040 Step 4: Hub parts PNG gate, swap-schedule, and meta.images scoping > swap-schedule swaps publish_at within same project/room and 404s across rooms [422.00ms]
(pass) Task 040 Step 4: Hub parts PNG gate, swap-schedule, and meta.images scoping > meta.images from another run is dropped while images rendered in the same run are kept in order [453.00ms]
(pass) Task 040 Step 4: Hub parts PNG gate, swap-schedule, and meta.images scoping > 040 review fixes #1, #2, #3: approve room-checks meta.images/cover, runner serves brand.logo_upload_id, brief validates logo, images reject attach=1 & >20MB [531.00ms]

packages\shared\test\design.test.ts:
(pass) Task 040 & 043: Brand Kit & Pure Offline Design Templates > BrandKit validates hex colours and contrastRatio computes WCAG contrast
(pass) Task 040 & 043: Brand Kit & Pure Offline Design Templates > every template x size renders cleanly without overflow warnings for normal text and contains no http URL or script
(pass) Task 040 & 043: Brand Kit & Pure Offline Design Templates > Task 043 font-size minima: every font-size:Npx across all 9 templates (short + long, all sizes) is >= 26px and body/list/author >= 34px [16.00ms]
(pass) Task 040 & 043: Brand Kit & Pure Offline Design Templates > Task 043 brand footer fallback, full-bleed photo support, and no lone placeholder icon in promo
(pass) Task 040 & 043: Brand Kit & Pure Offline Design Templates > 600-character quote produces an overflow warning and <script> in fields is escaped
(pass) Task 040 & 043: Brand Kit & Pure Offline Design Templates > story_frame keeps text outside top 250px and bottom 340px safe areas

packages\tools\test\design.test.ts:
(pass) Task 040 Step 3: design_render tool (fake worker) > embedBrandFontsCss embeds bundled OFL woff2 fonts as base64 data URLs with zero http URLs
(pass) Task 040 Step 3: design_render tool (fake worker) > design_render invokes worker with exact viewport, uploads PNGs in carousel order, and returns warnings [406.00ms]
(pass) Task 040 Step 3: design_render tool (fake worker) > 040 review fixes #2, #4, #5, #6: real worker renders logo data-URL, aborts other file:// loads, and fixes quote/testimonial leftovers [3594.00ms]

 13 pass
 0 fail
 746 expect() calls
Ran 13 tests across 3 files. [6.85s]
```

## Re-review (Claude, 2026-12-04) — 039 + 040 fixes pass, follow-ups (one High)
All items addressed; tests 54/54. Do these together with `047-048-review.md`:
1. **High — cross-room video on approve.** `WebPostEdit.video_upload_id` (`packages/shared/src/marketing.ts:326`) is
   merged in `decideDraft` (`content.ts:277`) without a room check, and `Social` uploads it (`social.ts:1276-1277`):
   a member could post an HQ video. Same gap for `cover_upload_id` in `Publisher.updatePublished`
   (`publisher.ts:297-299`, reachable from `/drafts/:id/update-published` and the runner update action `http.ts:675`).
   One helper (`checkRoomUpload` for every upload id in an edit: images, cover, video) used in all three places + tests.
2. **Medium — public ffmpeg gets the hub env** (`publicHd.ts:130` `spawnLogged`, no `env`): pass `scrubbedEnv()`;
   run the public cut-detection passes at low priority too.
3. Low — `max_files`: run `detectStoryCutPoints` + `storyParts` before the check and count real segments
   (`publicHd.ts:534-536`); the page's plan line counts Story parts too (`publicHdPage.ts:474`).
4. Low — reserve an output estimate (maxrate × duration) before each public encode (`publicHd.ts:558`).
5. Low — `storyParts` tries silences first, then scene changes (`packages/shared/src/video.ts:328-341`); silent
   videos still get scene cut points (`tools/src/video.ts:1343`).

## Fixes after review (2026-12-04 — Re-review follow-ups #1–5)
- **Item 1 (High — security-sensitive: cross-room upload guard on approve & updatePublished):**
  - `apps/hub/src/scope.ts:97-112`: added shared `checkRoomUploads(db, ws, meta)` checking `cover_upload_id`, `video_upload_id`, and every `images[]` entry against `ws` (throwing HTTP 400 on mismatch).
  - Used in all three entry points: `apps/hub/src/content.ts:278` (`decideDraft`), `apps/hub/src/publisher.ts:295` (`Publisher.updatePublished` — covers `/drafts/:id/update-published`), and `apps/hub/src/http.ts:683` (`/api/runner/web-post` update action).
- **Item 2 (Medium — security-sensitive: scrubbed env & low priority for public ffmpeg):**
  - `apps/hub/src/publicHd.ts:141-143`: `spawnLogged` passes `env: scrubbedEnv()` from `@agent-office/tools`.
  - `packages/tools/src/video.ts:336-352, 960-1015` & `apps/hub/src/publicHd.ts:547`: `detectStoryCutPoints` accepts `{ lowerPriority, hasAudio }` and applies `PRIORITY_LOW` to public cut-detection passes as well.
- **Item 3 (Low — real Story segment count for `max_files` & plan line):**
  - `apps/hub/src/publicHd.ts:545-561`: runs `detectStoryCutPoints` + `storyParts` before the `max_files` check and counts `storySegs.length` in `realFiles`.
  - `apps/hub/src/publicHdPage.ts:460-489, 585-605`: reads selected video duration via `<video>` `loadedmetadata` and counts Story parts (`Math.ceil(duration / 60)`) in the plan line and over-limit indicator.
- **Item 4 (Low — reserve output estimate before each public encode):**
  - `apps/hub/src/publicHd.ts:129-140, 567-588, 639`: added `estimateOutputBytes(target, durationSec)` (`maxrate × duration × 1.1`) and reserved it via `assertStorageCap(reserveBytes)` before every Story part and single-target encode.
- **Item 5 (Low — `storyParts` silence-first, then scene changes; silent videos get scene cuts):**
  - `packages/shared/src/video.ts:314-354`: `storyParts` accepts `number[] | { silences?: number[]; scenes?: number[] }`, checking silences first in each window before falling back to scene changes.
  - `packages/tools/src/video.ts:960-1025, 1343-1350`: `detectStoryCutPoints` returns `{ silences, scenes }`, skips only the silence pass when `hasAudio === false`, and `video_hd` always runs it so silent videos still get scene cut points.
- **New tests added:**
  - `apps/hub/test/design.test.ts`: `040 re-review #1 (High): cross-room video_upload_id on decideDraft and cover_upload_id on updatePublished + /api/runner/web-post are refused with 400`.
  - `packages/shared/test/video.test.ts`: `040 re-review #5: storyParts tries silences first, then falls back to scene changes`.
- **Raw verification output:**
```text
$ bun test apps/hub/test/design.test.ts
 5 pass, 0 fail (26 expect() calls) [2.79s]

$ bun test apps/hub/test/public-hd.test.ts packages/shared/test/video.test.ts
 11 pass, 0 fail (7 in public-hd.test.ts, 4 in packages/shared/test/video.test.ts)

$ bun run typecheck -> exit 0
$ bun run --cwd apps/web build -> ✓ built in 3.45s (exit 0)
$ bun test (full suite) -> 582 pass, 1 skip, 0 fail across 110 files. [497.10s]
```


---

## Fixes after re-review (073)

- **L5 (040 #4 — Public HD output reserve uses target `max_mbps`):**
  - `apps/hub/src/publicHd.ts`: replaced fixed `10_000` kbps reserve map with `HD_TARGETS[target].max_mbps` (`30` Mbit/s for TikTok/vertical, `25` Mbit/s for Story/feed_4x5/square, `2.5` Mbit/s for WhatsApp/Status) in `estimateOutputBytes`.
  - Test: `apps/hub/test/rereview-073.test.ts` — `L5 & L6: Public HD output reserve uses target max_mbps (30/25/2.5); shared triggers.ts has no node:crypto and node/triggers HMAC works`.

### Verification (Raw Totals)
- Targeted 073 tests: `30 pass, 0 fail, 256 expect() calls` (`16.80s`, exit `0`).
- `bun run typecheck`: exit `0`.
- `bun run --cwd apps/web build`: `✓ built in 5.46s` (exit `0`).
- Full `bun test`: `609 pass, 1 skip, 1 fail` across `112` files (`7007 expect() calls`, `509.54s`; single transient failure in `content.test.ts > feature log` passed on re-run: `6 pass, 0 fail, 5.43s`).
