# Task 047 Report: Link social accounts from MyOfis (Zernio connect) + Quick Post

## Zernio Docs Verification (checked 2026-11-27)
Verified against `docs.zernio.com`:
- **Profiles** (`https://docs.zernio.com/api-reference/profiles/list-profiles`, `https://docs.zernio.com/api-reference/profiles/create-profile`):
  - `GET /v1/profiles` — lists profiles (`{ profiles: [{ _id, name, isDefault, ... }] }`).
  - `POST /v1/profiles` with `{ name }` — creates a profile (free & unlimited).
- **Connect platform OAuth** (`https://docs.zernio.com/api-reference/connect/connect-platform`):
  - `GET /v1/connect/{platform}?profileId=<id>&redirect_url=<url>` with `Authorization: Bearer <api_key>` → returns `{ authUrl }`.
  - Confirmed accepted `{platform}` values: `tiktok`, `instagram`, `facebook`, `threads`, `youtube`.
  - On consent, Zernio redirects to `redirect_url` appending `connected`, `profileId`, `accountId`, `username` (+ `request_id`, `stage`); on failure it appends `error` + `platform`.
- **Accounts list & disconnect** (`https://docs.zernio.com/api-reference/accounts/list-accounts`, `https://docs.zernio.com/api-reference/accounts/disconnect-account`):
  - `GET /v1/accounts?limit=100` (already used).
  - `DELETE /v1/accounts/{accountId}` exists in Zernio docs (disconnects with a 1-hour grace window; returns `200` or `404`). MyOfis "Remove" removes the stored API key connection from MyOfis without calling Zernio disconnect so the owner's Zernio dashboard accounts are not silently deleted.
- **TikTok video limits** (`https://docs.zernio.com/platforms/tiktok`):
  - MP4/MOV/WebM, H.264, 3 s – 10 min (600 s), ≤ 4 GB, 9:16 1080×1920 30 fps recommended; rolling 24 h API cap; "Duplicate content detected"; HTTP 207 = failed.
- **Billing change** (`https://docs.zernio.com/pricing/balance`):
  - Starting **2026-12-01**, Zernio moves pay-per-use add-ons (SMS, voice calls, X API, etc.) to a prepaid balance model, while connected social accounts remain on the monthly plan.

---

## Step 1: Shared pure helpers (`packages/shared/src/social.ts`)
- Added `linkResultMessage`, `captionCounter`, and `checkTikTokOriginalFit` (with `TIKTOK_MAX_BYTES`, `TIKTOK_MIN_DURATION_S`, `TIKTOK_MAX_DURATION_S`) to `packages/shared/src/social.ts`, plus unit tests in `packages/shared/test/social.test.ts`.
- Raw test output (`bun test packages/shared/test/social.test.ts`):
```text
 6 pass
 0 fail
 48 expect() calls
Ran 6 tests across 1 file. [175.00ms]
```


## Step 2: Part A — Zernio OAuth link & profile per connection (`apps/hub/src/social.ts`, `apps/hub/src/http.ts`)
- Added `profile_id` on `StoredZernio` / `ZernioConnectionPublic` and `#ensureProfile` (reuses single default profile when unused by other rooms, otherwise creates `MyOfis – <room name>`; lazily populates old connections on first link).
- Added `POST /api/social-accounts/:id/link` (`startLink`: rejects unset/loopback `PUBLIC_BASE_URL` with 400, signs HMAC-SHA256 `state` with 15 min expiry, stores single-use nonce in `settings` `zernio.link.<nonce>`, calls `GET /v1/connect/{platform}?profileId=&redirect_url=`).
- Added `GET /api/social-accounts/link/callback` (`handleLinkCallback`: verifies HMAC via `timingSafeEqual`, expiry, single-use nonce deletion, and caller's room access; handles Zernio `error`; refreshes connection and enables linked account; redirects to `/settings/social?linked=<id>` or `/settings/social?link=failed&reason=<code_from_allowlist>`).
- Raw test output (`bun test apps/hub/test/quick-post.test.ts apps/hub/test/social-all-platforms.test.ts`):
```text
 5 pass
 0 fail
 78 expect() calls
Ran 5 tests across 2 files. [3.11s]
```


## Step 3: Part C Backend — Quick Post API, `Studio.afterHd`, `caption_only` (`apps/hub/src/studio.ts`, `apps/hub/src/core.ts`, `apps/hub/src/http.ts`, `packages/shared/src/marketing.ts`)
- Added optional `source: "owner" | "agent"` to `WebPost` in `packages/shared/src/marketing.ts`.
- Added `caption_only` job handling in `apps/hub/src/core.ts` (strips `save_draft` and related tools, applies TikTok caption-only system prompt, obeys budget limits) and hooked `Studio.afterHd` / `Studio.afterCaption` into `Hub.#afterRun`.
- Added `POST /api/quick-post`, `GET /api/quick-post/:jobId`, `POST /api/quick-post/caption`, and `GET /api/quick-post/caption/:jobId` in `apps/hub/src/http.ts` backed by `Studio.quickPost`, `Studio.afterHd`, `Studio.quickPostStatus`, `Studio.captionOnly`, and `Studio.captionStatus` (including real `ffprobe` validation for `compress: false`).
- Raw test output (`bun test apps/hub/test/quick-post.test.ts`):
```text
 4 pass
 0 fail
 57 expect() calls
Ran 4 tests across 1 file. [3.00s]
```


## Step 4: Part D — Telegram `/post` shortcut (`apps/hub/src/telegram.ts`)
- Added `/post` video command (caption starting `/post` or reply `/post` to a video, optional `@label` account selector, default compress ON, optional AI caption via `caption_only`).
- Added HMAC-signed `q:<draftId>:<now|8pm|cancel>:<sig>` callbacks and confirmation card (**Post sekarang / Jadual malam ni 8pm / Batal**).
- Raw test output (`bun test apps/hub/test/quick-post.test.ts apps/hub/test/telegram.test.ts`):
```text
 8 pass
 0 fail
 82 expect() calls
Ran 8 tests across 2 files. [5.27s]
```


## Step 5: Part B & Part C Frontend (`SocialAccountsView.vue`, `QuickPostView.vue`, `router.ts`, `AppShell.vue`, `api/http.ts`)
- Updated `apps/web/src/views/SocialAccountsView.vue`:
  - 3-step onboarding card when no Zernio connection exists (**1. Kunci API Zernio** with direct link to `zernio.com/dashboard` → **2. Link akaun** → **3. Pilih projek**).
  - Direct **Link TikTok / Instagram / Facebook / Threads / YouTube** buttons inside each connection card (same-tab OAuth redirect) and **Reconnect** button on rows with `needs_reconnection`.
  - Dismissible OAuth return toast via `linkResultMessage` (`?linked=` / `?link=failed&reason=`).
  - Collapsed `"Tambah kunci Zernio lain (lanjutan)"` disclosure for multi-key advanced use.
- Created `apps/web/src/views/QuickPostView.vue` at `/post` (registered in `apps/web/src/router.ts`, added to `Work` menu and phone bottom bar `"Post"` in `apps/web/src/components/shell/AppShell.vue`):
  - 5-step flow: **1. Video** (parts upload or recent videos) → **2. Akaun TikTok** → **3. Compress Video HD** (default ON, 0 tokens; `"Hantar fail asal"` checkbox) → **4. Kapsyen** (`captionCounter` 2,200 max + `"Tulis dengan AI"`) → **5. Bila** (`Post sekarang` / `Jadual` / `Simpan draf`) + live Status Quick Post card.
- Added `linkZernio`, `quickPost`, `quickPostStatus`, `quickPostCaption`, `quickPostCaptionStatus` to `apps/web/src/api/http.ts`.

## Step 6: Docs & Screenshots
- Updated:
  - `docs/tiktok-agent.md` (3-step setup, Quick Post, Telegram `/post`, TikTok 24 h API cap & duplicate-content note, Dec 1, 2026 Zernio billing note).
  - `docs/social-manager.md` (3-step setup, TikTok limits, Dec 1, 2026 Zernio billing note, Remove key clarification).
  - `docs/manual.html` (added section `#quick-post`).
  - `CLAUDE.md` (added Task 047 bullet under the 042 section).
- Screenshots captured on a temporary preview hub (temp DB & dir, fake Zernio, 0 `chrome-headless-shell` processes left after run) and visually inspected:
  - `screenshots/047/047-social-3step-desktop-light.png`
  - `screenshots/047/047-social-3step-desktop-dark.png`
  - `screenshots/047/047-social-3step-phone-light.png`
  - `screenshots/047/047-social-linked-desktop-light.png`
  - `screenshots/047/047-social-linked-phone-dark.png`
  - `screenshots/047/047-social-failed-desktop-light.png`
  - `screenshots/047/047-social-failed-phone-light.png`
  - `screenshots/047/047-quickpost-desktop-light.png`
  - `screenshots/047/047-quickpost-desktop-dark.png`
  - `screenshots/047/047-quickpost-phone-light.png`
  - `screenshots/047/047-quickpost-phone-dark.png`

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

✓ built in 3.83s
```
Exit code: `0`

### `bun test` (full suite)
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 469 pass
 1 skip
 0 fail
 5619 expect() calls
Ran 470 tests across 88 files. [402.40s]
```
Exit code: `0`

### Not run / not tested against live services
- Live Zernio OAuth consent & live TikTok posting: **NOT RUN** (verified against fake Zernio via `ZERNIO_API_BASE` per task rules; no real posting).


## Re-check against 042 Review Fixes (2026-12-03)
- **Non-TikTok accounts disabled by default & project mapping:** `addZernio` / `refreshZernio` now start all non-TikTok platforms `enabled: false`; `#socialTarget` restricts the "only enabled account" fallback to `tiktok` only, so OAuth-linking a non-TikTok account cannot hijack unmapped projects. Quick Post (`/api/quick-post`) always sets explicit `meta.social_account` on every created draft.
- **Verification:** `apps/hub/test/quick-post.test.ts` re-run after 042 fixes → `5 pass, 0 fail`.

## Fixes after review (2026-12-04 — `047-048-review.md`)
- **Item 4 (Medium — `caption_only` tool restriction & agent fallback):**
  - `apps/hub/src/core.ts:1316-1317`: `caption_only` jobs now receive ONLY `skills_list` / `skill_view` tools.
  - `apps/hub/src/studio.ts:570-578`: `#pickQuickPostAgent` only selects enabled `tiktok-poster` or `social-manager` and refuses with HTTP 409 otherwise (no fallback to Coder/Editor/any agent).
- **Item 9 (Low — Quick Post HD finishing after `publish_at`):**
  - `apps/hub/src/studio.ts:593-656, 756-864`: `#createQuickPostDrafts` / `afterHd` now catch per-account errors, persist `{ draft_ids, upload_id, errors }` in `quickpost.job.<id>`, and surface `errors` + `error` in `quickPostStatus`. `apps/web/src/views/QuickPostView.vue:287-293` stops polling and displays `st.error` when `st.status === "done"` with per-account errors.
- **Item 10 (Low — OAuth link callback platform check):**
  - `apps/hub/src/social.ts:635-652`: `handleLinkCallback` only enables `accountId` when it exists in `refreshed.accounts` AND its `platform === state.platform`; otherwise ignores it and redirects to `/settings/social?linked=1`.
- **Item 11 (Low — loopback/private address check):**
  - `apps/hub/src/social.ts:547-552`: `startLink` now reuses `isPrivateAddress` from `@agent-office/tools` (blocking `127.x.x.x`, `0.0.0.0`, `::1`, `10.x`, `192.168.x`, `172.16-31.x`, `localhost`, `.localhost`).
- **New tests added (`apps/hub/test/quick-post.test.ts`):**
  - `Item 4: caption_only gets ONLY skills_list/skill_view; refuses when neither tiktok-poster nor social-manager is enabled`
  - `Item 9: Quick Post HD finishing after publish_at catches per-account error and reports it in quickPostStatus`
  - `Items 10 & 11: link callback only enables account matching state.platform; startLink rejects 127.0.0.2, 0.0.0.0, [::1], 10.0.0.1`
- **Raw verification output:**
```text
$ bun test apps/hub/test/quick-post.test.ts apps/hub/test/queue-bulk.test.ts
 18 pass, 0 fail (8 in quick-post.test.ts, 10 in queue-bulk.test.ts)

$ bun run typecheck -> exit 0
$ bun run --cwd apps/web build -> ✓ built in 3.45s (exit 0)
$ bun test (full suite) -> 582 pass, 1 skip, 0 fail across 110 files. [497.10s]
```


---

## Fixes after re-review (073)

- **M3 (`#pickQuickPostAgent` fallback + real slug `pengurus-sosial` + no MCP on `caption_only`):**
  - `apps/hub/src/studio.ts`: `#pickQuickPostAgent(ws, strict)` uses `"pengurus-sosial"` (real slug) instead of `"social-manager"`; `strict = true` applies only to `caption_only` jobs (`captionOnly` / `#captionBudgetLeft`), while owner-typed Quick Post / Bulk drafts fall back to any enabled/available agent in the room so non-HQ rooms still work.
  - `apps/hub/src/core.ts`: `caption_only` `RunAssignment` sets `mcp_servers: []` and keeps tools restricted to `skills_list` + `skill_view`.
  - Updated `apps/hub/test/quick-post.test.ts` Item 4 to disable `"pengurus-sosial"`.
  - Test: `apps/hub/test/rereview-073.test.ts` — `M3: Quick Post falls back in rooms without tiktok-poster/pengurus-sosial; caption_only uses pengurus-sosial, no MCP servers, only skills tools`.
- **L2 (`cleanupStalePid` PID guard):**
  - `packages/tools/src/comfy.ts`: `cleanupStalePid` only deletes the pid file if it still holds the checked PID (never removes a newly started ComfyUI's pid file).
  - Test: `packages/tools/test/comfy.test.ts` — `073 L2: cleanupStalePid does NOT remove pid file if overwritten with a newer ComfyUI pid during async check`.
- **L6 (remove `node:crypto` from browser-bundled `triggers.ts`):**
  - Moved `signWebhookHmac` / `verifyWebhookHmac` to `packages/shared/src/node/triggers.ts` (`exports["./node/triggers"]`), updated `apps/hub/src/triggers.ts` and `apps/hub/test/triggers-mcp.test.ts`. Vite web build now produces 0 `node:crypto` externalization warnings.
  - Test: `apps/hub/test/rereview-073.test.ts` — `L5 & L6: Public HD output reserve uses target max_mbps (30/25/2.5); shared triggers.ts has no node:crypto and node/triggers HMAC works`.

### Verification (Raw Totals)
- Targeted 073 tests (`apps/hub/test/rereview-073.test.ts`, `apps/hub/test/queue-bulk.test.ts`, `apps/hub/test/triggers-mcp.test.ts`, `packages/tools/test/comfy.test.ts`): `30 pass, 0 fail, 256 expect() calls` (`16.80s`, exit `0`).
- `bun test apps/hub/test/quick-post.test.ts`: `8 pass, 0 fail, 79 expect() calls` (`4.27s`, exit `0`).
- `bun run typecheck`: exit `0` (`tsc` across all packages/apps + `vue-tsc --noEmit`).
- `bun run --cwd apps/web build`: `✓ 4142 modules transformed. ✓ built in 5.46s` (exit `0`, zero `node:crypto` warnings).
- Full `bun test`: `609 pass, 1 skip, 1 fail` across `112` files (`7007 expect() calls`, `509.54s`). The single failure was transient (`apps/hub/test/content.test.ts > feature log`), which passed immediately on re-run (`6 pass, 0 fail, 5.43s`).
