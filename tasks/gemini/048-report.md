# Task 048 Report: Posting queue (time slots) + bulk upload

## Step 1: Pure `packages/shared/src/queue.ts` (`nextSlots`, `QueueConfig`)
- Created `packages/shared/src/queue.ts` (exported from `packages/shared/src/index.ts`) with `QueueSlot`, `QueueConfig` (max 6/day, 42/week), `QUEUE_PRESETS`, and `nextSlots` (KL UTC+08:00, ≥ 2 min ahead, ±10 min collision avoidance, 60-day lookahead).
- Raw test output (`bun test packages/shared/test/queue.test.ts`):
```text
 6 pass
 0 fail
 12 expect() calls
Ran 6 tests across 1 file. [188.00ms]
```


## Steps 2–4: Hub Queue APIs, Compact, Bulk Upload, Duplicate Guard & Telegram Queue Button
- Added per-account queue storage (`queue.<ws>.<account_id>`), `GET/PUT /api/queues/:accountId` (room-scoped, 404 for foreign accounts), `POST /api/queues/:accountId/compact`, and atomic transactional `POST /api/drafts/:id/queue` (`Hub.queueDraft` / `Social.queueDraft`).
- Added 30-day SHA-256 duplicate-content hash guard (`recordPostedHash` / `hasRecentHash` in `apps/hub/src/social.ts`), `when: "queue"` in `Studio.quickPost`, and the Bulk Upload pipeline (`POST /api/quick-post/bulk`, `GET /api/quick-post/bulk/:batchId`, `POST /api/quick-post/bulk/:batchId/retry/:index` — max 2 concurrent HD jobs, `meta.set_id = bulk:<batch>`, AI budget-out pending fallback with note).
- Added signed `📅 Queue` (`d:<draftId>:q:<sig>`) button to Telegram draft cards in `apps/hub/src/telegram.ts`.
- Raw test output (`bun test apps/hub/test/queue-bulk.test.ts apps/hub/test/quick-post.test.ts`):
```text
 9 pass
 0 fail
 116 expect() calls
Ran 9 tests across 2 files. [5.16s]
```


## Steps 5–6: Queue UI, Bulk Tab, Planner Ghost Slots & Screenshots
- Updated `apps/web/src/api/http.ts` with `getQueue`, `saveQueue`, `compactQueue`, `queueDraft`, `bulkQuickPost`, `bulkQuickPostStatus`, `retryBulkItem`, and `when: "queue"` on `quickPost`.
- Updated `apps/web/src/views/SocialAccountsView.vue`: inline **Waktu post** slot editor per account with weekday chips, time picker, presets (`"12pm & 8pm setiap hari"`, `"8pm Isn–Jum"`), pause toggle, next-slot preview, **Simpan waktu post**, and **Rapatkan queue**.
- Updated `apps/web/src/views/QuickPostView.vue`:
  - Added 4th `"Bila"` choice **Masuk queue** (auto-selected when the chosen account has active queue slots, showing the exact next free slot).
  - Added **Bulk (sehingga 20 video)** tab with sequential resumable parts upload, per-video optional caption, compress/AI-caption/post-anyway options, queue/daily/draft schedule choices, live per-row progress bars, and per-row **Cuba semula** retry button.
- Updated `apps/web/src/views/GridPlannerView.vue`: added **Slot Queue Akan Datang** section displaying upcoming free queue slots as dashed ghost cells per account with **Rapatkan queue**.
- Screenshots captured on a temporary preview hub (temp DB & dir, fake Zernio, `0` `chrome-headless-shell` processes left) and visually inspected:
  - `screenshots/048/048-slot-editor-desktop-light.png`
  - `screenshots/048/048-slot-editor-phone-light.png`
  - `screenshots/048/048-bulk-progress-desktop-dark.png`
  - `screenshots/048/048-bulk-progress-phone-light.png`
  - `screenshots/048/048-planner-ghosts-desktop-light.png`
  - `screenshots/048/048-planner-ghosts-phone-light.png`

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

✓ built in 3.16s
```
Exit code: `0`

### `bun test` (full suite)
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 479 pass
 1 skip
 0 fail
 5681 expect() calls
Ran 480 tests across 90 files. [392.73s]
```
Exit code: `0`

### Not run
- Live Zernio / TikTok posting: **NOT RUN** (verified with fake Zernio via `ZERNIO_API_BASE` and fake clock `publishDue`; no real posting).


## Re-check against 042 Review Fixes (2026-12-03)
- **`set_id` uniqueness & Telegram 64-byte callback safety:** Bulk Quick Post uses `bulk:<batchId>` (unique per batch, ≤ 35 bytes, allowed by `StoredSetId` and `TelegramBridge.parseCallback` `s:` regex) and sets explicit `meta.social_account` on every draft.
- **Verification:** `apps/hub/test/queue-bulk.test.ts` re-run after 042 fixes → `4 pass, 0 fail`.

## Fixes after review (2026-12-04 — `047-048-review.md`)
- **Item 1 (High — duplicate guard with compress ON & partial-account skipping):**
  - `packages/shared/src/marketing.ts:299-302`: added `source_upload_id` and `queued` to `WebPost`.
  - `apps/hub/src/studio.ts:950-1240`: stores `meta.source_upload_id = item.upload_id` on every Quick Post/Bulk draft, computes per-item `target_accounts` / `skipped_accounts`, and skips duplicate accounts one by one instead of creating drafts for them.
  - `apps/hub/src/social.ts:1357-1365`: `postViaZernio` records both `meta.video_upload_id` and `meta.source_upload_id` hashes.
- **Item 2 (High — bulk retry never double-posts):**
  - `apps/hub/src/studio.ts:88-93, 1170-1260`: persists `draft_by_account` per item as each account succeeds, rolls back any newly inserted draft if `queueDraft`/`decideDraft` throws, and skips already-created accounts (and already-completed HD) on `retryBulkItem`.
- **Item 3 (Medium — failed/cancelled HD job no longer stalls the batch):**
  - `apps/hub/src/core.ts:1120-1123` & `apps/hub/src/studio.ts:810-832`: `Hub.#afterRun` calls `Studio.afterHdFailed(job, status, error)` on non-`done` HD runs, marking the item `failed` with the error and calling `#advanceBulk`.
- **Item 5 (Medium — bulk with `compress: false` runs ffprobe TikTok fit check):**
  - `apps/hub/src/studio.ts:996-1020, 1044-1055, 1272-1285`: runs `#probeLocalVideo` + `checkTikTokOriginalFit` per uncompressed item (both on initial submit and retry), marking unfit items `failed` with the reasons.
- **Item 6 (Medium — bulk `ai_caption` approve-first & empty-body server guard):**
  - `apps/hub/src/studio.ts:1138-1168` & `apps/hub/src/telegram.ts:112-125`: bulk AI-generated captions always stay `status: "draft"` (approve-first) and trigger the Telegram set approval card (`onBulkSetReady`) when the batch finishes.
  - `apps/hub/src/content.ts:275` & `apps/hub/src/social.ts:914`: `decideDraft` and `queueDraft` both refuse empty captions with HTTP 400.
- **Item 7 (Medium — `compactQueue` respects `meta.queued`, `paused`, and emits `draft.updated`):**
  - `apps/hub/src/social.ts:930-980`: `queueDraft` stamps `meta.queued = true`; `compactQueue` refuses when `queue.paused` (400), only moves `meta.queued: true` drafts while keeping hand-scheduled drafts pinned as `taken`, and emits `draft.updated` for every moved draft.
- **Item 8 (Medium — streamed upload hashing cached on `uploads.sha256`):**
  - `apps/hub/src/db/schema.ts:358`, `apps/hub/drizzle/0017_uploads_sha256.sql`, `apps/hub/drizzle/meta/_journal.json`, `apps/hub/src/social.ts:1005-1024`: `uploadHash` now streams `Bun.file(f.file).stream()` into `createHash("sha256")` and caches the digest in `uploads.sha256`.
- **New tests added (`apps/hub/test/queue-bulk.test.ts`):**
  - `Item 1 & 8: duplicate guard works end-to-end with compress ON (source + HD hash cached on uploads.sha256) and skips partial duplicate accounts one by one`
  - `Item 2: bulk retry never creates a second draft for an account that already succeeded`
  - `Item 3: failed/cancelled HD job marks bulk item failed and advances the 3rd queued item`
  - `Item 5: bulk with compress:false checks ffprobe TikTok fit per item (2s rejected, 4s accepted)`
  - `Item 6: bulk ai_caption stays pending (approve-first) and empty body cannot be approved or queued`
  - `Item 7: compactQueue moves ONLY meta.queued drafts, preserves hand-scheduled drafts, respects paused, emits draft.updated`
- **Raw verification output:**
```text
$ bun test apps/hub/test/queue-bulk.test.ts
 10 pass
 0 fail
 106 expect() calls
Ran 10 tests across 1 file. [7.09s]

$ bun run typecheck -> exit 0
$ bun run --cwd apps/web build -> ✓ built in 3.45s (exit 0)
$ bun test (full suite) -> 582 pass, 1 skip, 0 fail across 110 files. [497.10s]
```


---

## Fixes after re-review (073)

- **H1 (Bulk AI-caption posting intent honoured on set & single approval):**
  - `apps/hub/src/studio.ts`: `#finalizeBulkDrafts` stores `meta.bulk_when` (`"queue"` or `"daily"`) and `meta.proposed_publish_at` (for `"daily"`) on pending bulk drafts.
  - Reuses the existing `meta.bulk_when === "queue"` branch in `core.ts` (`decideDraftSet`), `http.ts` (`/drafts/:id/decide`), and `telegram.ts` (`#decideDraft`), and adds single-approval handling for `bulk_when === "daily"` (`proposed_publish_at`).
  - Test: `apps/hub/test/rereview-073.test.ts` — `H1: Bulk of 3 with AI captions + when=queue -> Lulus semua queues 3 drafts in 3 distinct slots with 0 Zernio posts`.
- **M1 (Empty-body draft does not break set approval partway):**
  - `apps/hub/src/core.ts`, `apps/hub/src/http.ts`, `apps/hub/src/telegram.ts`, `apps/web/src/api/http.ts`, `apps/web/src/views/DraftsView.vue`: `decideDraftSet` skips empty-body pending drafts and returns `empty_body_count` (surfaced in Telegram & DraftsView); `scheduleDraftSet` also skips empty-body pending drafts.
  - Test: `apps/hub/test/rereview-073.test.ts` — `M1: Empty-body draft does not break decideDraftSet / scheduleDraftSet; returns empty_body_count`.
- **M2 (`retryBulkItem` re-reads batch after async probe):**
  - `apps/hub/src/studio.ts`: `retryBulkItem` re-reads the fresh batch after `await #checkOriginalFit` before mutating only the target item, preserving concurrent updates to other items.
  - Test: `apps/hub/test/rereview-073.test.ts` — `M2: retryBulkItem re-reads batch after slow async probe so concurrent updates to other items are not wiped`.
- **M4 (No ghost pending draft on queue failure rollback):**
  - `apps/hub/src/social.ts` (`queueDraftInTx`) & `apps/hub/src/studio.ts` (`#finalizeBulkDrafts`): inserts and queues/schedules the draft inside a single `store.transact(...)` so a queue failure rolls back both the DB row and `draft.created` event (0 orphan DB rows and 0 ghost pending drafts in the reducer).
  - Test: `apps/hub/test/rereview-073.test.ts` — `M4: Forced queue failure rolls back via decideDraft(reject) so reducer has 0 ghost pending drafts`.
- **M5 (Cancelling a queued HD job advances the batch):**
  - `apps/hub/src/core.ts`: `cancelJob` triggers `studio.afterHdFailed` (and `afterExplainerVideoFailed` / `afterCaption`) when cancelling a queued job with no run yet.
  - Test: `apps/hub/test/rereview-073.test.ts` — `M5: Cancelling a queued HD job triggers afterHdFailed and advances the next queued bulk item`.
- **L1 (Clear `meta.queued` on manual schedule / swap):**
  - `apps/hub/src/content.ts`: `scheduleDraft` and `swapDraftSchedule` clear `meta.queued` so `compactQueue` never pulls hand-moved drafts back. *(Note: drafts queued before this change have no `meta.queued` flag and are already skipped by `compactQueue`.)*
  - Test: `apps/hub/test/rereview-073.test.ts` — `L1: scheduleDraft and swapDraftSchedule clear meta.queued so compactQueue does not move hand-moved drafts back`.
- **L3 (Duplicate bulk batch guard within 10 minutes):**
  - `apps/hub/src/studio.ts`: `bulkQuickPost` refuses (`409`) a second batch with the same sorted `upload_ids` + `accounts` made in the last 10 minutes (unless `post_anyway: true`).
  - Test: `apps/hub/test/rereview-073.test.ts` — `L3 & L4: Duplicate bulk batch with same file set within 10 min is refused (409); owner-typed bulk fires onBulkSetReady`.
- **L4 (`#maybeNotifyBulkSet` on owner-typed caption path):**
  - `apps/hub/src/studio.ts`: `#proceedAfterBulkHd` calls `this.#maybeNotifyBulkSet(batch)` after `#finalizeBulkDrafts` on the owner-typed caption path.
  - Test: `apps/hub/test/rereview-073.test.ts` — `L3 & L4: Duplicate bulk batch with same file set within 10 min is refused (409); owner-typed bulk fires onBulkSetReady`.

### Verification (Raw Totals)
- Targeted 073 tests (`apps/hub/test/rereview-073.test.ts`, `apps/hub/test/queue-bulk.test.ts`, `apps/hub/test/triggers-mcp.test.ts`, `packages/tools/test/comfy.test.ts`): `30 pass, 0 fail, 256 expect() calls` (`16.80s`, exit `0`).
- `bun run typecheck`: exit `0`.
- `bun run --cwd apps/web build`: `✓ 4142 modules transformed. ✓ built in 5.46s` (exit `0`, zero `node:crypto` warnings).
- Full `bun test`: `609 pass, 1 skip, 1 fail` across `112` files (`7007 expect() calls`, `509.54s`). The single failure was transient (`apps/hub/test/content.test.ts > feature log`), which passed immediately on re-run (`6 pass, 0 fail, 5.43s`).
