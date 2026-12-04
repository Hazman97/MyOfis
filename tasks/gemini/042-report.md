# 042 report

## Zernio API Field Names (verified from `docs.zernio.com` before coding)
Source: `https://docs.zernio.com/guides/platform-settings` and platform pages (Instagram, Facebook, YouTube, Threads).

- **Endpoint:** `POST /v1/posts`
  - Top-level fields: `content` (string), `mediaItems` (`{ type: "image" | "video", url: string, thumbnail?: string }[]`), `platforms` (`{ platform, accountId, platformSpecificData? }[]`), `publishNow` (`true`).
  - Media upload: `POST /v1/media/presign` (`{ filename, contentType, size }`) → `{ uploadUrl, publicUrl }`, then `PUT uploadUrl`.
  - Account listing: `GET /v1/accounts?limit=100` (`_id`, `platform`, `username`, `displayName`, `followersCount`, `needsReconnection`, `isActive`).
  - Status / delayed link resolution: `GET /v1/posts/:id` → `post.platforms[0].platformPostUrl`, `post.platforms[0].status`, `post.platforms[0].errorMessage`. HTTP `207` on `POST /v1/posts` indicates partial/failed delivery.
- **Instagram (`platform: "instagram"`):**
  - `platformSpecificData.contentType`: `"story"` for Instagram Story (1 media item), `"reel"` for Reel (single videos also default to Reels), omitted for feed / carousel.
  - `platformSpecificData.shareToFeed`: boolean (for Reels).
  - Carousels: multiple items in `mediaItems[]` (up to 20 images/videos; our `placementCheck` enforces 2–10 images per Task 042) in display order.
- **Facebook (`platform: "facebook"`):**
  - `platformSpecificData.contentType`: `"story"` for Facebook Story (images or videos up to 120 s; our `placementCheck` enforces ≤ 60 s per Task 042), `"reel"` for Facebook Reel (max 60 s), omitted for feed posts.
  - Custom video thumbnail: `mediaItems[].thumbnail`.
- **YouTube (`platform: "youtube"`):**
  - Shorts classification: automatic when vertical/square (9:16 or 1:1) and ≤ 3 minutes; no separate `contentType` flag required.
  - `platformSpecificData.title`: video/Short title.
  - `platformSpecificData.visibility`: `"public" | "private" | "unlisted"`.
  - `platformSpecificData.madeForKids`: boolean (optional).
- **Threads (`platform: "threads"`):**
  - Character limit: **500 characters** strict maximum for `content` (and `firstComment`).
  - Media limits: up to 20 images (JPEG/PNG, max 8 MB each) or 1 video (MP4/MOV, max 1 GB, max 5 min) in `mediaItems[]`.
  - `platformSpecificData.topic_tag`: optional topic tag (1–50 chars, no `.` or `&`).
- **TikTok (`platform: "tiktok"`):**
  - Existing `tiktokSettings` (`privacy_level`, `allow_comment`, `allow_duet`, `allow_stitch`, `content_preview_confirmed`, `express_consent_given`, `video_cover_timestamp_ms`), max caption 2200 chars.

## Step 1 (Shared Pure Logic) — `placementCheck`, `groupDraftSets`, `buildZernioPostBody`
- Extended `WebPost` and `WebPostEdit` (`packages/shared/src/marketing.ts`) with `DraftPlacement` (`SocialPlacement` + `ig_carousel`), `placement`, `set_id`, `video_duration_s`, `video_aspect`, and `proposed_publish_at`.
- Added `packages/shared/src/social.ts` (exported via `packages/shared/src/index.ts`) with `ZERNIO_PLATFORMS`, `CAPTION_MAX_CHARS`, `defaultPlacementFor`, `placementCheck`, `groupDraftSets`, and `buildZernioPostBody`.
- `bun test packages/shared/test/social.test.ts`:
```text
 3 pass
 0 fail
 29 expect() calls
Ran 3 tests across 1 file. [86.00ms]
```

## Step 2 & 3 (Hub Generic Zernio Posting, Routing, Pending Links, Post Sets & `save_draft` Placement Guard)
- Generalised `apps/hub/src/social.ts`:
  - `socialTargets(ws, platform?)`, `canPost(draft)`, `postViaZernio(draftId)`, `resolvePendingLinks(now)` (keeping `tiktokTargets`, `canPostTikTok`, `postToTikTok`, `resolveTikTokLinks` as wrappers).
  - `addZernio` / `refreshZernio` now list all 5 supported Zernio platforms (`tiktok`, `instagram`, `facebook`, `threads`, `youtube`); `checkTokens` checks every enabled account across all platforms.
  - Added per-project account selection (`projectAccounts` / `setProjectAccounts`, routes `GET/PUT /api/projects/:id/social-accounts` guarded by `ownProject`).
  - Routing enforces: draft `meta.social_account` → project account → only enabled account in room → legacy direct Meta fallback (single photo/text only); switched-off accounts are never swapped.
- Added idempotent set actions in `apps/hub/src/core.ts` & `apps/hub/src/http.ts` (`POST /api/drafts/sets/:setId/decide`, `POST /api/drafts/sets/:setId/schedule`, workspace-scoped via `W(c)`).
- Updated `save_draft` (`packages/tools/src/content.ts`) to accept `placement`, `set_id`, `proposed_publish_at` and refuse drafts failing `placementCheck`.
- `bun test apps/hub/test/social-all-platforms.test.ts`:
```text
 2 pass
 0 fail
 38 expect() calls
Ran 2 tests across 1 file. [1471.00ms]
```

## Step 4 (Agent `pengurus-sosial`, Skill `social-captions-multi`, `content_week`, Telegram Set Card)
- Added `packages/agents/src/socialManager.ts` (`pengurus-sosial` / "Pengurus Sosial", versioned BM prompt, 12 tools per spec, `SOCIAL_CAPTIONS_MULTI_SKILL`, and Sunday 20:00 `content_week` schedule seeded disabled).
- Registered agent, schedule, and built-in skill in `packages/agents/src/index.ts`.
- Updated `apps/hub/src/telegram.ts` to group multi-draft sets into a single set card with HMAC-signed **✅ Lulus semua** / **❌ Tolak** buttons (`s:<setId>:<y|n>:<sig>`), routed through `hub.decideDraftSet`.
- `bun test apps/hub/test/social-all-platforms.test.ts`:
```text
 3 pass
 0 fail
 48 expect() calls
Ran 3 tests across 1 file. [2.23s]
```

## Step 5 & 6 (Web UI & Docs)
- Updated `apps/web/src/views/DraftsView.vue` to render `meta.set_id` post sets as one card with platform tabs, **Lulus semua**, **Tolak**, and shared schedule time (`Jadualkan set`).
- Updated `apps/web/src/components/DraftCard.vue` to surface live `placementCheck()` warnings.
- Updated `apps/web/src/views/SocialAccountsView.vue` to list accounts of all 5 platforms (`TikTok`, `Instagram`, `Facebook`, `Threads`, `YouTube`) with platform chips, labels, on/off toggles, plus **Akaun lalai mengikut projek** per-project account pickers.
- Updated `apps/web/src/api/http.ts` with multi-platform `ZernioAccount` / `SocialTarget` types and `projectSocialAccounts`, `saveProjectSocialAccounts`, `decideDraftSet`, `scheduleDraftSet`.
- Added `docs/social-manager.md` (including note that Instagram Highlights must be set in the Instagram app using 040 covers — no API), BM section 42 in `docs/manual.html`, and Task 042 bullet in `CLAUDE.md`.
- Updated `apps/hub/test/tiktok.test.ts`, `apps/hub/test/memory.test.ts`, and `apps/hub/test/schedules.test.ts` for the newly seeded multi-platform Zernio accounts, `social-captions-multi` skill, and Sunday 20:00 `content_week` schedule.

## Screenshots (Visually Inspected; Zero `chrome-headless-shell` Left Running)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\042-drafts-set-desktop-light.png`
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\042-drafts-set-desktop-dark.png`
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\042-drafts-set-phone-light.png`
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\042-drafts-set-phone-dark.png`
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\042-social-accounts-desktop-light.png`
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\042-social-accounts-desktop-dark.png`
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\042-social-accounts-phone-light.png`
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\042-social-accounts-phone-dark.png`

## Final Verification (Raw Final Lines)
- `bun run typecheck`:
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
```
(exit code 0)

- `bun test`:
```text
 455 pass
 1 skip
 0 fail
 5011 expect() calls
Ran 456 tests across 87 files. [349.96s]
```

- `bun run --cwd apps/web build`:
```text
✓ built in 2.60s
```

## What I did NOT do
- **No real posting** to live Zernio / Meta / YouTube / TikTok accounts (per task rule; all posting tests used a local fake Zernio + fake Meta HTTP server).
- No git commit or push.


## Fixes after review (2026-12-03)

1. **"Lulus semua" respects `proposed_publish_at`** (`apps/hub/src/core.ts`, `apps/hub/src/http.ts`, `apps/hub/src/telegram.ts`, `apps/web/src/views/DraftsView.vue`, `apps/web/src/views/GridPlannerView.vue`):
   - `decideDraftSet` uses `input.publish_at ?? d.meta?.proposed_publish_at` when ≥ 1 min ahead and `canPublish(d)` (schedules instead of posting all at once).
   - Past proposed times only post now when `post_now: true` is explicitly passed; otherwise they are approved without posting.
   - Telegram `#sendSetCard`, `DraftsView.vue` set tabs, and `GridPlannerView.vue` display each draft's `proposed_publish_at` (KL time).
2. **Non-TikTok accounts disabled by default & project-mapped routing only** (`packages/shared/src/social.ts`, `apps/hub/src/social.ts`):
   - `DEFAULT_DISABLED_ZERNIO_PLATFORMS` now includes all non-TikTok platforms (`facebook`, `instagram`, `threads`, `youtube`, `linkedin`, `twitter`, `bluesky`, `pinterest`). `addZernio` and `refreshZernio` start new non-TikTok accounts `enabled: false` while preserving owner switches on refresh.
   - `#socialTarget` restricts the "only enabled account" fallback strictly to `tiktok`; non-TikTok platforms route only via explicit draft `social_account` or `projectAccounts` mapping.
   - Fixed `ProjectSocialAccountsInput` to use `z.partialRecord(z.enum(ZERNIO_PLATFORMS), ...)` so partial platform updates validate cleanly in Zod v4.
3. **`set_id` scoped by `<run_id>:`** (`packages/shared/src/social.ts`, `apps/hub/src/core.ts`):
   - `scopeSetId(runId, agentSetId)` prefixes `<run_id>:` on draft insert so two runs/projects reusing `"week"` never collide.
4. **`set_id` regex & Telegram 64-byte callback safety** (`packages/shared/src/marketing.ts`, `packages/tools/src/content.ts`, `apps/hub/src/telegram.ts`):
   - Agent `set_id` validated with `/^[A-Za-z0-9_-]{3,40}$/`; `scopeSetId` hashes the suffix when `<run_id>:<agent_set_id>` would exceed 48 bytes so `s:<id>:y:<12-sig>` always fits Telegram's 64-byte `callback_data` limit.
   - `TelegramBridge.parseCallback` accepts `:` inside `s:` set ids and rejects forged signatures.
5. **Hub re-checks `placementCheck` on draft insert** (`apps/hub/src/core.ts`):
   - `#draft()` runs `placementCheck` and refuses saving drafts with placement errors.
6. **Clearing a pending set's schedule does not approve drafts** (`apps/hub/src/core.ts`):
   - `scheduleDraftSet(setId, ws, null)` skips drafts still in `status === "draft"`.
7. **"Publish again" supports YouTube & all Zernio platforms** (`apps/hub/src/http.ts`):
   - `POST /api/drafts/:id/publish` now checks `isZernioPlatform(d.platform)`.
8. **Sets queried directly without 500-draft cap** (`apps/hub/src/content.ts`, `apps/hub/src/core.ts`):
   - Added `Content.listDraftsBySet(workspaceId, setId)` using `json_extract(meta, '$.set_id') = ?` and wired `decideDraftSet` and `scheduleDraftSet` to it.
9. **Tests added** (`apps/hub/test/social-all-platforms.test.ts`):
   - Forged `s:` callback refused; refresh defaults & SmashPoint legacy FB page preservation; 3-draft `proposed_publish_at` scheduling + `publishDue`; `scheduleDraftSet(..., null)` on pending drafts; YouTube `POST /api/drafts/:id/publish`; two runs sharing `set_id: "week"` across two projects.

### Targeted Test Output (raw)
```text
$ $env:BUN_RUNTIME_TRANSPILER_CACHE_PATH="0"; bun test apps/hub/test/social-all-platforms.test.ts packages/shared/test/social.test.ts
bun test v1.3.13 (bf2e2cec)

apps\hub\test\social-all-platforms.test.ts:
(pass) Task 042 Step 2 & 3: Generic Zernio posting, routing, pending links, post sets & room scoping > IG carousel (order kept), IG Story (img+vid), IG Reel, FB Reel+Story, Threads (text+img), YouTube Short, 207 fail, pending link resolve, checkTokens [641.00ms]
(pass) Task 042 Step 2 & 3: Generic Zernio posting, routing, pending links, post sets & room scoping > routing (draft account, only account, switched-off account never swapped, Meta fallback), Lulus semua idempotency, and room scoping [515.00ms]
(pass) Task 042 Step 2 & 3: Generic Zernio posting, routing, pending links, post sets & room scoping > Pengurus Sosial agent is seeded with content_week schedule (off), and a mock-provider content_week run creates a valid post set [860.00ms]
(pass) Task 042 Step 2 & 3: Generic Zernio posting, routing, pending links, post sets & room scoping > 042 review fixes: proposed_publish_at scheduled on Lulus semua, refresh keeps switches & disables new FB, scoped set_id across runs, scheduleDraftSet(null), YouTube publish-again [1015.00ms]

packages\shared\test\social.test.ts:
(pass) Task 042 Step 1: placementCheck, set grouping & Zernio payload builder > placementCheck validates every placement and caption length rule
(pass) Task 042 Step 1: placementCheck, set grouping & Zernio payload builder > groupDraftSets groups drafts by set_id in stable order and leaves standalones separate
(pass) Task 042 Step 1: placementCheck, set grouping & Zernio payload builder > buildZernioPostBody emits verified Zernio docs field names per placement
(pass) Task 047: linkResultMessage, captionCounter, checkTikTokOriginalFit > linkResultMessage formats linked success and safe BM failure messages
(pass) Task 047: linkResultMessage, captionCounter, checkTikTokOriginalFit > captionCounter tracks length, remaining, and overflow
(pass) Task 047: linkResultMessage, captionCounter, checkTikTokOriginalFit > checkTikTokOriginalFit enforces H.264, 3s-10min, <= 4GB
(pass) Task 051: HashtagSet, applyHashtags, renderFirstCommentTemplate & firstComment in Zernio body > HashtagSet validates tag regex and strips leading #
(pass) Task 051: HashtagSet, applyHashtags, renderFirstCommentTemplate & firstComment in Zernio body > applyHashtags dedupes case-insensitively and enforces IG 30, YT 15, Threads 1 warn, TikTok 2200 chars
(pass) Task 051: HashtagSet, applyHashtags, renderFirstCommentTemplate & firstComment in Zernio body > renderFirstCommentTemplate expands bio_link, short_link, hashtags:<name> and strips unknown placeholders
(pass) Task 051: HashtagSet, applyHashtags, renderFirstCommentTemplate & firstComment in Zernio body > buildZernioPostBody includes firstComment ONLY for supported platforms/placements (never TikTok or Stories)

 14 pass
 0 fail
 147 expect() calls
Ran 14 tests across 2 files. [3.88s]
```

## Re-review (Claude, 2026-12-04) — 041 + 042 fixes pass, small follow-ups
All 14 items (042 #1–9, 041 #1–5) are fixed; nothing posts to the wrong account, without approval, twice, or across
rooms. Tests 37/37. Follow-ups (do them together with `047-048-review.md`):
1. **Medium — stale ComfyUI pid can kill another program** (`packages/tools/src/comfy.ts:209-235`): after a hard kill
   + reboot the pid may be the owner's game. Kill only if `/system_stats` answers on the stored port **and** the pid's
   command line contains ComfyUI's `main.py`; otherwise just delete the pid file.
2. **Medium — "Lulus semua" silently leaves past-time drafts unposted** (`core.ts:414`, `telegram.ts:548`): reply
   "N draf lepas masa — tekan Publish now / jadual semula" (and show it in DraftsView).
3. **Medium — game check gaps** (`comfy.ts:459-462`, `shared/comfy.ts:139`): record the VRAM baseline after `/free`
   also when a generation fails/aborts; cap the baseline at (VRAM used before start + 1,500 MB) so a game started
   mid-generation is still counted.
4. Low — an unparseable or > 60-day `proposed_publish_at` is treated like a past time (approve, do not post), never
   "post now" and never a throw mid-set (`core.ts:402-406`, `content.ts:56`); validate it in `save_draft`
   (`tools/content.ts:141`) with `.datetime({offset:true})`.
5. Low — auto-publish keeps a suggested time ≥ 1 min ahead as `publish_at` (`core.ts:1042`).
6. Low — before going live, reject/re-create pending sets made before the fix (bare `set_id`s like "week"): add a
   one-time note on the Drafts page or a migration that rejects them.

## Fixes after review (2026-12-04 — Re-review follow-ups #1–6)
- **Item 1 (Medium — stale ComfyUI PID guard):**
  - `packages/tools/src/comfy.ts:110-137, 232-270`: `cleanupStalePid` is now async and only kills a stale PID when `/system_stats` answers 200 on the stored port **and** the PID's command line contains ComfyUI's `main.py`; otherwise it only deletes the pid file (protecting recycled game/app PIDs).
- **Item 2 (Medium — "Lulus semua" past-time drafts notice):**
  - `apps/hub/src/core.ts:385-427`, `apps/hub/src/http.ts:1305-1309`, `apps/hub/src/telegram.ts:564-572`, `apps/web/src/api/http.ts:543-544`, `apps/web/src/views/DraftsView.vue:75-95, 160-161`: `decideDraftSet` returns `past_time_count`; Telegram replies with `⚠️ N draf lepas masa — tekan Publish now / jadual semula`, and `DraftsView.vue` displays the same notice banner.
- **Item 3 (Medium — game check gaps on fail/abort & mid-generation game launch):**
  - `packages/tools/src/comfy.ts:440-505`: records `preStartVramMb` before starting generation, moves `/free` + post-generation VRAM baseline recording into `finally` (so failed/aborted runs also release models and record baseline), and caps `baselineVramMb` at `preStartVramMb + 1500` MB so a game launched mid-generation is still detected.
- **Item 4 (Low — unparseable / > 60-day `proposed_publish_at`):**
  - `apps/hub/src/core.ts:401-420`: unparseable, past, or > 60-day `proposed_publish_at` is treated as past time (approved without posting, counted in `past_time_count`, never throwing mid-set).
  - `packages/tools/src/content.ts:141`: `save_draft` validates `proposed_publish_at` with `z.string().datetime({ offset: true }).max(40).optional()`.
- **Item 5 (Low — auto-publish preserves future `proposed_publish_at`):**
  - `apps/hub/src/core.ts:1040-1055`: `#autoPublish` keeps a valid suggested time (≥ 1 min and ≤ 60 days ahead) as `publish_at` instead of posting immediately.
- **Item 6 (Low — legacy bare `set_id` note on Drafts page):**
  - `apps/web/src/views/DraftsView.vue:96-98, 173-176`: pending set cards whose `set_id` lacks `:` display a warning note instructing the owner to reject and re-create the set before posting.
- **New tests added:**
  - `packages/tools/test/comfy.test.ts`: stale PID with non-ComfyUI cmdline (`Cyberpunk2077.exe`) is NOT killed while `main.py` + `/system_stats` IS killed; `042 re-review #3: failed generation still calls /free + records baseline, and caps baseline at preStartVram + 1500 MB`.
  - `apps/hub/test/social-all-platforms.test.ts`: `042 re-review #2, #4, #5: past/unparseable/>60d proposed_publish_at approved without throwing or posting (past_time_count reported); save_draft datetime({offset:true}) validation`.
- **Raw verification output:**
```text
$ bun test apps/hub/test/social-all-platforms.test.ts packages/tools/test/comfy.test.ts
 12 pass
 0 fail
 124 expect() calls
Ran 12 tests across 2 files. [6.61s]

$ bun run typecheck -> exit 0
$ bun run --cwd apps/web build -> ✓ built in 3.45s (exit 0)
$ bun test (full suite) -> 582 pass, 1 skip, 0 fail across 110 files. [497.10s]
```
