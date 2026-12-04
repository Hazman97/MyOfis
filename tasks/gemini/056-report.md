# Task 056 Report — Platform Preview, Caption Signature & More Zernio Platforms

Date: 2026-11-27

## Verified Zernio Docs (`docs.zernio.com`, checked 2026-11-27)
- `https://docs.zernio.com/platforms/linkedin` — platform id `"linkedin"`, text limit 3,000 chars, supports personal profile and company page (`platformSpecificData.organizationUrn`).
- `https://docs.zernio.com/platforms/twitter` — platform id `"twitter"`, text limit 280 chars, up to 4 images, video up to 140 s.
- `https://docs.zernio.com/platforms/bluesky` — platform id `"bluesky"`, text limit 300 graphemes (counted with `Intl.Segmenter` grapheme segmentation so emoji clusters count as 1 grapheme), up to 4 images, video up to 60 s.
- `https://docs.zernio.com/platforms/pinterest` — platform id `"pinterest"`, description limit 800 chars, title ≤ 100 chars, requires image or video media + `platformSpecificData.boardId` + `platformSpecificData.link`.
- Billing note added to `CLAUDE.md` and Settings → Social accounts (`SocialAccountsView.vue`): each connected social account counts toward Zernio plan billing.

## Summary of Changes

### Part A — More Platforms (LinkedIn, X/Twitter, Bluesky, Pinterest)
- `packages/shared/src/marketing.ts`: added `"linkedin" | "twitter" | "bluesky" | "pinterest"` to `Platform`, `DraftPlacement`, and `HashtagSet.platforms`; added `pinterest_board_id`, `pinterest_link`, and `linkedin_org_urn` fields to `WebPost`.
- `packages/shared/src/social.ts`:
  - Expanded `ZERNIO_PLATFORMS` with `"linkedin"`, `"twitter"`, `"bluesky"`, `"pinterest"`; defined `DEFAULT_DISABLED_ZERNIO_PLATFORMS`.
  - Added `CAPTION_MAX_CHARS` entries (`linkedin: 3000`, `twitter: 280`, `bluesky: 300`, `pinterest: 800`).
  - Added grapheme helpers `graphemeLength()`, `sliceGraphemes()`, `platformTextLength()` (`bluesky` uses grapheme length).
  - Updated `placementCheck()` and `buildZernioPostBody()` for all 4 new platforms.
- `apps/hub/src/social.ts`: new LinkedIn/X/Bluesky/Pinterest accounts start `enabled: false` on both initial add and refresh; only used when enabled and mapped to a project.
- `apps/web/src/api/http.ts`: re-exported `ZernioPlatform` and `AccountSignature` from `@agent-office/shared` and included `signature` on `ZernioAccount` and `SocialTarget`.
- `apps/web/src/views/SocialAccountsView.vue`: added Link buttons, project mapping dropdowns, and Zernio billing note for all 9 platforms.
- `skills/social-captions-multi/SKILL.md`: added BM caption sections for LinkedIn, X/Twitter, Bluesky, and Pinterest.
- `CLAUDE.md`: documented the 4 new platforms, signature behaviour, preview component, and Zernio billing note.

### Part B — Account Signature
- `packages/shared/src/social.ts`: `AccountSignature` (`{ text (≤ 300), platforms_only?, position: "end" }`) and pure `withSignature(caption, signature, limit, opts)` — appends `\n\n<text>` unless already present, trims only the caption body (never the signature) with `"…"` to fit the platform limit, uses grapheme-safe slicing when `useGraphemes: true` (Bluesky), and returns warnings.
- `apps/hub/src/social.ts`: persisted `signature` on `ZernioAccount` via `PATCH /api/social-accounts/:id` and applied `withSignature()` at **post time** in `postViaZernio()` so editing a signature updates queued posts automatically.
- `apps/web/src/views/SocialAccountsView.vue`: added inline `Tandatangan` editor per account row (≤ 300 chars).

### Part C — Platform Preview
- `apps/web/src/preview.ts`: pure `previewModel(draft, platform, account)` computing final caption (with signature), platform-specific `"lihat lagi"` cut points, media aspect classes, TikTok/IG Reels vertical safe-area overlay flag, character/grapheme counters, and `placementCheck()` warnings.
- `apps/web/src/components/PostPreview.vue`: phone-frame mock with neutral lucide icons and platform name as text (no third-party logos), safe-area overlay for TikTok/Reels, and expandable `"lihat lagi"` / `"ringkaskan"` toggle.
- Mounted in `DraftCard.vue` (`Pratonton` button), `QuickPostView.vue` (Single tab and Bulk tab).

## Verification

### 1. New Task 056 Tests (raw output)
```text
$ bun test apps/web/test/preview-signature.test.ts apps/hub/test/more-platforms.test.ts
bun test v1.3.13 (bf2e2cec)

apps\hub\test\more-platforms.test.ts:
(pass) Task 056: New Zernio platforms start disabled & signature applied at post time > LinkedIn/X/Bluesky/Pinterest start disabled on add & refresh; signature is appended at post time [407.00ms]

apps\web\test\preview-signature.test.ts:
(pass) Task 056: More platforms, signature, and platform preview > placementCheck enforces limits for LinkedIn, X/Twitter, Bluesky, and Pinterest
(pass) Task 056: More platforms, signature, and platform preview > buildZernioPostBody emits verified fields for LinkedIn, X, Bluesky, and Pinterest
(pass) Task 056: More platforms, signature, and platform preview > withSignature dedupes, trims body while keeping signature, and counts emoji graphemes accurately
(pass) Task 056: More platforms, signature, and platform preview > previewModel computes platform-specific see-more cut points, aspect classes, and safe areas [15.00ms]

 5 pass
 0 fail
 43 expect() calls
Ran 5 tests across 2 files. [1193.00ms]
```

### 2. Typecheck & Web Build (raw output)
```text
$ bun run typecheck; if ($LASTEXITCODE -eq 0) { bun run --cwd apps/web build }
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
$ vite build
vite v8.3.4 building client environment for production...
transforming...
✓ 4131 modules transformed.
...
dist/assets/QuickPostView-CDBuzKrv.js                                32.92 kB │ gzip:   8.95 kB
dist/assets/DraftsView-BqirH0rm.js                                   36.08 kB │ gzip:  10.88 kB
dist/assets/SocialAccountsView-CUwLmWuN.js                           26.67 kB │ gzip:   8.11 kB
...
✓ built in 3.98s
```

### 3. Full Repository `bun test` (raw summary + fix for Task 055 schedule list)
Initial full run:
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

1 tests failed:
(fail) schedules > built-in schedules (Pak Guard 08:00 weekdays, Tester 02:00 nightly, Marketing Monday 09:00, Kerani 08:00 daily, Ketua 07:30 briefing, Project Assistant Monday status, TikTok 20:00) are seeded switched off [313.00ms]

 515 pass
 1 skip
 1 fail
 6141 expect() calls
Ran 517 tests across 101 files. [423.96s]
```
Root cause: Task 055 added Setiausaha's `0 8 * * *` (`enabled: false`) `email_digest` built-in schedule. Updated the exact expected list in `apps/hub/test/schedules.test.ts` to include that seeded schedule and re-ran:
```text
$ bun test apps/hub/test/schedules.test.ts
bun test v1.3.13 (bf2e2cec)

apps\hub\test\schedules.test.ts:
(pass) schedules > built-in schedules (Pak Guard 08:00 weekdays, Tester 02:00 nightly, Marketing Monday 09:00, Kerani 08:00 daily, Ketua 07:30 briefing, Project Assistant Monday status, TikTok 20:00, Setiausaha 08:00 email digest) are seeded switched off [375.00ms]
(pass) schedules > a cron schedule creates jobs with trigger=schedule [1313.00ms]
(pass) schedules > next run is computed in Asia/Kuala_Lumpur [343.00ms]
(pass) schedules > paused system and disabled schedules do not create jobs [3375.00ms]
(pass) schedules > run now, invalid cron, delete [328.00ms]
(pass) projects > create, list, update; jobs may reference a project [375.00ms]

 6 pass
 0 fail
 22 expect() calls
Ran 6 tests across 1 file. [6.82s]
```

### 4. Screenshots (Playwright, temp DB, visually inspected; `0` `chrome-headless-shell` processes left)
- Desktop (1280px, TikTok, IG Reels, LinkedIn, X, Pinterest previews): `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/056/056-previews-desktop.png`
- Phone (360px, TikTok, IG Reels, LinkedIn, X, Pinterest previews): `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/056/056-previews-phone360.png`

### 5. NOT RUN
- Live posting to real LinkedIn / X / Bluesky / Pinterest accounts via real Zernio API: **NOT RUN** (forbidden by task rules; fake Zernio HTTP server used in `apps/hub/test/more-platforms.test.ts`).


## Re-check against 042 Review Fixes (2026-12-03)
- **Non-TikTok accounts disabled by default & project mapping:** `DEFAULT_DISABLED_ZERNIO_PLATFORMS` now covers all 8 non-TikTok platforms (`facebook`, `instagram`, `threads`, `youtube`, `linkedin`, `twitter`, `bluesky`, `pinterest`), and `#socialTarget` requires explicit draft `social_account` or `projectAccounts` mapping for all of them. `ProjectSocialAccountsInput` fixed to `z.partialRecord(...)` so partial mappings for all 9 platforms validate cleanly.
- **Verification:** `apps/hub/test/more-platforms.test.ts` re-run after 042 fixes → `1 pass, 0 fail`.
