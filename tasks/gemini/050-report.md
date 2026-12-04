# Task 050 Report: Repost best performers (evergreen)

## Step 1: Pure `packages/shared/src/evergreen.ts` (`pickEvergreen`, `EvergreenConfig`, `captionsTooSimilar`, `repostVsOriginalSummary`)
- Created `packages/shared/src/evergreen.ts` (exported from `packages/shared/src/index.ts`) and added `repost_of` & `repost_original_views` to `WebPost` in `packages/shared/src/marketing.ts`.
- Raw test output (`bun test packages/shared/test/evergreen.test.ts`):
```text
 4 pass
 0 fail
 11 expect() calls
Ran 4 tests across 1 file. [166.00ms]
```


## Steps 2–4: Hub Evergreen Service, Weekly Cron, Telegram Repost Card & UI
- Created `apps/hub/src/evergreen.ts` (`EvergreenService`) and wired into `core.ts`, `server.ts` (Sunday 21:30 KL cron via `croner`), `studio.ts` (`afterCaption` hook), and `http.ts`:
  - `GET/PUT /api/evergreen/:accountId` (room-scoped; enforces `require_approval: false` only for owner + `auto_publish`-enabled accounts).
  - `GET /api/evergreen/:accountId/summary` ("repost vs asal" comparison via `repostVsOriginalSummary`).
  - `runWeekly()` starts `caption_only` jobs with fresh-angle prompt; `onCaptionDone()` checks `captionsTooSimilar`, refuses and retries once if copied, then skips with a note in `skippedNotes`; otherwise creates a draft with `meta.repost_of`, `meta.repost_original_views`, `meta.set_id`, and `meta.proposed_publish_at` (or queues directly if `require_approval === false`).
- Updated `apps/hub/src/telegram.ts` `#sendDraftSetCard` to show `🔁 Repost: <old caption first line> (asal: <N> views)`.
- Updated `apps/web/src/views/SocialAccountsView.vue` (inline **Repost auto** editor per account), `apps/web/src/components/DraftCard.vue` (**Repost** chip linking to the original draft), `apps/web/src/api/http.ts`, and `CLAUDE.md`.
- Raw new tests output (`bun test packages/shared/test/evergreen.test.ts apps/hub/test/evergreen.test.ts`):
```text
 5 pass
 0 fail
 33 expect() calls
Ran 5 tests across 2 files. [1266.00ms]
```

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

✓ built in 4.11s
```
Exit code: `0`

### `bun test` (full suite)
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 491 pass
 1 skip
 0 fail
 5872 expect() calls
Ran 492 tests across 94 files. [382.60s]
```
Exit code: `0`

### Not run
- Live TikTok posting & live Zernio metrics ingestion from Task 045: **NOT RUN** (verified with fake Zernio + seeded `post_stats` rows; no real posting).


## Re-check against 042 Review Fixes (2026-12-03)
- **`set_id` scoping & Telegram 64-byte callback safety:** Updated `apps/hub/src/evergreen.ts` to build weekly repost set ids with `scopeSetId(\`evg_YYYYMMDD\`, accountId)` so long Zernio account ids always stay ≤ 48 bytes and fit Telegram's 64-byte `callback_data`. Evergreen drafts always carry explicit `meta.social_account`.
- **Verification:** `apps/hub/test/evergreen.test.ts` re-run after 042 fixes → passes.
