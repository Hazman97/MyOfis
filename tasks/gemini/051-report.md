# Task 051 Report: First comment + saved hashtag sets

## Zernio Docs Verification (checked 2026-11-27)
Verified against `docs.zernio.com`:
- **Field name:** `platforms[].platformSpecificData.firstComment` in `POST /v1/posts`.
- **Instagram** (`https://docs.zernio.com/platforms/instagram`): `platformSpecificData.firstComment` supported on feed, carousel, and Reels (not supported on Stories).
- **Facebook** (`https://docs.zernio.com/platforms/facebook`): `platformSpecificData.firstComment` supported on Page feed and Reels (not supported on Stories).
- **YouTube** (`https://docs.zernio.com/platforms/youtube`): `platformSpecificData.firstComment` supported as a top-level comment (up to 10,000 chars; MyOfis caps at 1,000 chars).
- **Threads** (`https://docs.zernio.com/platforms/threads`): `platformSpecificData.firstComment` supported (up to 500 chars; posted immediately as a reply to the root post).
- **TikTok** (`https://docs.zernio.com/platforms/tiktok`): **Not supported** by TikTok Content Posting API. MyOfis hides the first-comment input for TikTok (and IG/FB Stories) and never sends `firstComment` for unsupported platforms/placements.

---

## Step 1: Shared hashtag sets, `applyHashtags`, `renderFirstCommentTemplate` & `buildZernioPostBody`
- Added `HashtagSet`, `ProjectBrief.hashtag_sets`, `ProjectBrief.first_comment_template`, `WebPost.first_comment`, and `WebPost.first_comment_status` in `packages/shared/src/marketing.ts`.
- Added `FIRST_COMMENT_PLATFORMS`, `supportsFirstComment`, `applyHashtags`, `renderFirstCommentTemplate`, and `platformSpecificData.firstComment` support in `buildZernioPostBody` (`packages/shared/src/social.ts`).
- Raw test output (`bun test packages/shared/test/social.test.ts`):
```text
 10 pass
 0 fail
 71 expect() calls
Ran 10 tests across 1 file. [175.00ms]
```


---

## Step 2: Hub Zernio `firstComment` recording, `save_draft` & agent prompts
- Updated `Social.postViaZernio` in `apps/hub/src/social.ts` to record `meta.first_comment_status` (`posted` / `not_supported` / `failed` + error message) on the draft after Zernio `POST /v1/posts`.
- Updated `saveDraftTool` in `packages/tools/src/content.ts` to accept optional `first_comment` and store it in `meta.first_comment`.
- Updated `SOCIAL_MANAGER_PROMPT` in `packages/agents/src/socialManager.ts` to guide agents on using saved `hashtag_sets` and `first_comment` (only on supported platforms).
- Added `apps/hub/test/first-comment.test.ts` (fake Zernio server; no real posting): verifies `platformSpecificData.firstComment` is sent for Instagram feed, omitted for TikTok (recorded as `not_supported`), and records failure messages on the draft.
- Raw test output (`bun test apps/hub/test/first-comment.test.ts`):
```text
 1 pass
 0 fail
 5 expect() calls
Ran 1 test across 1 file. [1.31s]
```

---

## Step 3: Frontend UI (Brief Hashtag section, `# Hashtag` menu, First Comment input) & docs
- Added **Hashtag & Komen Pertama** section in `apps/web/src/components/BriefPanel.vue` (saved hashtag sets editor up to 20 sets / 30 tags each with platform toggles, plus `first_comment_template`).
- Added `# Hashtag` dropdown menu (inserts via `applyHashtags` and shows platform warnings) + **Komen pertama** textarea (hidden for TikTok and Stories via `supportsFirstComment`) + `first_comment_status` badge in `apps/web/src/components/DraftCard.vue`.
- Added `#` hashtag menu button in `apps/web/src/views/QuickPostView.vue` Step 4.
- Documented Task 051 in `CLAUDE.md`.

---

## Step 4: Screenshots (360 px phone) & Final Verification
- Captured on temp DB & dir (never `data/`) with Playwright, verified visually, and confirmed `chrome-headless-shell count: 0`:
  - `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\051\051-brief-hashtags-360.png` — Projects → Brief **Hashtag & Komen Pertama** section at 360×780.
  - `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\051\051-hashtag-menu-360.png` — Drafts Instagram card at 360×780 with `# Hashtag` dropdown open and **Komen pertama** textarea visible.

### Raw command outputs
- `bun run typecheck; if ($LASTEXITCODE -eq 0) { bun run --cwd apps/web build }`:
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
$ vite build
vite v8.3.4 building client environment for production...
transforming...
✓ 4117 modules transformed.
...
✓ built in 3.20s
```

- Full `bun test`:
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 496 pass
 1 skip
 0 fail
 5900 expect() calls
Ran 497 tests across 95 files. [419.80s]
```

- Live posting to Zernio / Instagram / Facebook / YouTube / Threads / TikTok: **NOT RUN** (faked in `apps/hub/test/first-comment.test.ts`).


## Re-check against 042 Review Fixes (2026-12-03)
- **Non-TikTok accounts disabled by default & project mapping:** Updated `apps/hub/test/first-comment.test.ts` to explicitly enable `acc_ig_fc` and map it to `prj_fc` via `PUT /api/projects/prj_fc/social-accounts` after `addZernio` (matching 042 review #2).
- **Verification:** `apps/hub/test/first-comment.test.ts` re-run after adjustment → passes.
