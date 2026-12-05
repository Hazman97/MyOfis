# Task 081 Report — "Video Infografik" page (`/explainer`)

## Summary of changes
- **Shared pure helpers & tests:**
  - `packages/shared/src/researchPrompt.ts`: added `checkFactInPageText(pageText, { quote, value })` (whitespace/case-insensitive quote + digit verification) and `explainerFromResearch(research, opts)` (builds the brief from verified facts only, instructs agent not to use `web_search`/`web_fetch`, uses `hook_ideas`/`causes`/`tips_for_public`, saves via `save_script_draft`).
  - `packages/shared/src/explainer.ts`: added `KNOWN_MY_NEWS_AND_OFFICIAL_SOURCES` and `explainerBrief(opts)` containing the fact rules (≥ 3 sources from 2 kinds, no invented numbers, official wins with "menurut …", 3 s hook, 4–5 scenes, casual Malay, `save_script_draft`, fallback Malaysian sources, 7-day trending rule).
  - `packages/shared/src/marketing.ts`: added optional `explainer_job_id` to `WebPost` so `video_script` drafts link cleanly back to their originating `explainer_daily` job without adding a new DB table.
  - `packages/shared/test/researchPrompt.test.ts`: added unit tests for `checkFactInPageText`, `explainerFromResearch`, and `explainerBrief`.
- **Hub endpoints & tests:**
  - `apps/hub/src/explainerRequests.ts`: implemented `fetchResearchSource` / `verifyResearchSources` (`freshFetch`, 15 s timeout, ≤ 2 MB body cap, manual redirect loop up to 5 hops with `isPrivateAddress` SSRF guard on every hop, HTML-to-text via `htmlToText`, URL cache per import, max 4 concurrent fetches), `importExplainerResearch` (`POST /api/explainer/import`, returns 400 on parse error, 409 if no enabled agent with `save_script_draft`, 422 if `< 2` verified facts with no job created, 201 with `{ job_id, verified, failed, facts }`), `startExplainerRequest` (`POST /api/explainer/start`, validates exactly one of `topic` or `trending: true`), and `listExplainerRequests` (`GET /api/explainer/requests`, room-scoped last 30 `explainer_daily` jobs deriving `research`, `script_review`, `rendering`, `video_review`, `done`, `failed`, `stopped` from existing `jobs`/`runs`/`content_drafts`/`events`).
  - `apps/hub/src/core.ts`: records `explainer_job_id` in `withExplainerMeta` when `video_script` drafts are saved from `explainer_daily` jobs.
  - `apps/hub/src/http.ts`: wired `POST /api/explainer/import`, `POST /api/explainer/start`, and `GET /api/explainer/requests` (signed-in, room-scoped via `W(c)`).
  - `apps/hub/test/explainer-page.test.ts`: 7 tests covering fake HTTP server source verification + URL caching + verified-only brief, private/LAN SSRF refusal (422, no job), `< 2` verified refusal (422, no job), `/start` brief & topic-vs-trending validation, cross-room isolation, and all 7 derived steps in `/requests`.
- **Web UI (`/explainer`, "Video Infografik"):**
  - `apps/web/src/views/ExplainerView.vue`: Card 1 "1. Prompt research" (topic, `RESEARCH_KINDS`, `RESEARCH_LENGTHS`, live `researchPrompt(...)` preview, **Salin prompt** with `"Disalin ✓"`), Card 2 "2. Tampal hasil research" (large JSON textarea, voice/project/TikTok selects, **Semak & Buat** with per-fact ✅/❓ + source link, preserves text on 422), collapsed "Atau: biar Cikgu cari sendiri" form (topic / trending toggle, 30/60/90 s, 2D + disabled 3D "lepas task 080", voice/project/TikTok/notes, **Buat**), and live request cards with step bar, inline script review (scenes/caption/sources + **Lulus** / **Edit** / **Tolak + komen** calling existing Drafts API), inline video review (player + **Lulus** / **Tolak**), failed/stopped message + **Cuba lagi**, `"lihat log"` link to `/runs/:id`, and 10 s auto-polling only while any request is in `research` or `rendering`. Design tokens only, casual Malay, 390 px responsive with 0 px horizontal overflow.
  - `apps/web/src/api/http.ts`, `apps/web/src/router.ts`, `apps/web/src/components/shell/AppShell.vue`: added API methods, `/explainer` route, and sidebar + phone overflow navigation entry near Video Studio / Clip Factory.
- **Docs:**
  - `docs/decisions/video.md`: recorded one bullet for Task 081.

## Screenshots (outside the repo)
Captured against a preview hub with a temp DB seeding one card in each of the 7 states (`research`, `script_review`, `rendering`, `video_review`, `done`, `failed`, `stopped`):
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\081\explainer-1440-light.png` (`scrollWidth=1440 / innerWidth=1440`)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\081\explainer-1440-dark.png` (`scrollWidth=1440 / innerWidth=1440`)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\081\explainer-390-light.png` (`scrollWidth=390 / innerWidth=390`)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\081\explainer-390-dark.png` (`scrollWidth=390 / innerWidth=390`)

## What was NOT run
- No real `canopy-ai` / LLM run was executed.
- No real TikTok / Zernio posting or real `explainer_render` video render was executed.
- No real external websites were fetched during tests (a local fake `Bun.serve` HTTP server was used for source verification tests).
- No real WhatsApp worker was started.

## Verify (auto, 2026-12-05 09:59 KL, git d6916b3 + 27 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 36 s | ok |
| test | 1 | 485 s | 699 pass / 1 skip / 1 fail (Ran 701 tests across 127 files) |
| build | 0 | 4 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### test (exit 1)
```text
(pass) Video HD (hdPlan & WhatsApp args) > WhatsApp > 64 MB produces a soft size warning and never refuses
(pass) Video HD (hdPlan & WhatsApp args) > buildEditArgs produces WhatsApp keep-aspect scale, 2.5M maxrate, AAC 128k, 30 fps
(pass) TikTok HD with real ffmpeg > auto: a ready MOV is remuxed to MP4 untouched; a 25 fps wide clip is re-encoded to 1080×1920 30 fps [1562.00ms]
(pass) TikTok HD with real ffmpeg > auto: an already-prepared attachment is reused as-is without re-encoding or uploading again [47.00ms]
(pass) TikTok HD with real ffmpeg > isHdPrepared recognizes prepared filenames per target and video_tiktok_hd keeps exact old output shape [125.00ms]
(pass) TikTok HD with real ffmpeg > video_hd renders real testsrc2 clips for tiktok, whatsapp (landscape & portrait), and whatsapp_status [6234.00ms]
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > EditPlan.overlays adds overlay inputs and colorkey/overlay filter chain in buildEditArgs
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > per-boundary transition list computes finishedSeconds, subtitleCues, and xfade per cut
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > letterbox crop and per-clip fit override apply before 9:16 reframing
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > pure helpers: shotsFromScenes, parseCropdetect, parseSignalstats, parseVisionShotLine, chooseClipFit, evaluateReview
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > captionsAss wraps emoji 🔥 in a monochrome outline font override so libass never renders tofu
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > generateAnimatedCaptions + captionsAss wraps emoji exactly once with no /fn literal leakage
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > repeat guard refuses the 3rd identical failed tool call with a clear error message
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > vertical, story (with segment), feed_4x5, and square produce expected scale/crop/blur and bitrate caps
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > 039 review fix #3: video_hd story on a 65 s lavfi clip outputs 2 files with part/parts [10625.00ms]

packages\tools\test\wa-worker-guard.test.ts:
(pass) WhatsApp worker guard (2026-12-05) > the real worker (owner's bot session) never starts under bun test
(pass) WhatsApp worker guard (2026-12-05) > an allow-list is only remembered while no worker runs, then replayed into the next worker

packages\tools\test\web.test.ts:
(pass) http_check > reports status and text
(pass) http_check > host allowlist and scheme are enforced
(pass) browser_check (real Chromium via the Node worker) > healthy page: OK, screenshot uploaded, artifact event [1203.00ms]
(pass) browser_check (real Chromium via the Node worker) > visual diff: same page unchanged, changed background detected [3781.00ms]
(pass) browser_check (real Chromium via the Node worker) > broken pages: HTTP 500 and uncaught JS errors are reported [2375.00ms]
(pass) system_metrics and write_report > metrics and report

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment


1 tests failed:
(fail) 057 Review Fixes (H1–H2, M3–M9, L10–L15) > H1: runner <-> hub bridge (group receipt -> react + list, admin DM, non-enabled group dropped, logged_out -> Telegram) [1140.00ms]

 699 pass
 1 skip
 1 fail
 7623 expect() calls
Ran 701 tests across 127 files. [484.56s]
```

</details>

### Targeted re-run note
The single failure in the full run (`apps/hub/test/kutipan-review-fixes.test.ts` H1) is an unrelated timing flake under full-suite CPU load; re-running `bun test apps/hub/test/kutipan-review-fixes.test.ts apps/hub/test/explainer-page.test.ts packages/shared/test/researchPrompt.test.ts` passed **21 pass / 0 fail** (170 expect() calls, 3.51 s).
