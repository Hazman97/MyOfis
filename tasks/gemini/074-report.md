n# 074 Report — Daily Infographic Videos (Cikgu Info, Two-Step Approval)

> **Note on Task 073 dependency:** Per `QUEUE.md`, Task 073 (`073-checkpoint-a-rereview-fixes.md`) has not been reviewed/committed yet. Because the owner explicitly requested Task 074 now, this implementation uses the exact `meta.bulk_when: "queue"` field specified by 073 H1 and honours it on single/set/Telegram approval so that 073 can reuse the same single mechanism without duplication.

## Files Changed (Task 074)

- **Docs:**
  - `docs/edge-tts.md` (new — non-Docker Python `venv` Edge TTS setup, verified licences, PM2 `edge-tts`, Services allow-list example, TTS card settings)
  - `docs/manual.html` (BM paragraph under `#video-hd` with unofficial Edge TTS warning and silent fallback note)
- **Shared types & pure logic:**
  - `packages/shared/src/explainer.ts` (`ExplainerPillar`, `FactSheetItem.title` / `published_at`, `ExplainerScript.pillar` / `is_health_topic`, `validateExplainerFacts`, `PILLAR_LABELS_BM`, `formatScriptDraftBody`)
  - `packages/shared/src/marketing.ts` (`DraftKind += "video_script"`, `WebPost` & `WebPostEdit` fields: `pillar`, `script`, `caption`, `tiktok_account`, `script_draft_id`, `script_round`, `owner_override`, `render_job_id`, `bulk_when`)
  - `packages/shared/src/social.ts` (`placementCheck` support for `video_script` caption check without video attachment)
  - `packages/shared/src/video.ts` (`DIRECT_JOBS.explainer_video = "explainer_render"`)
- **Agents & tools:**
  - `packages/agents/src/explainer.ts` & `packages/agents/src/index.ts` (slug `cikgu-tech` / display name `"Cikgu Info"`, verbatim `CIKGU_TECH_PROMPT_V1` in `cikguTechUpgrade.previousPrompts`, two-step `CIKGU_TECH_PROMPT_V2`, `save_script_draft` tool, `max_run_minutes: 20`, built-in `cikguTechSchedule` `0 19 * * *` disabled by default)
  - `packages/tools/src/content.ts` (`saveScriptDraftTool` / `save_script_draft`, enforces `validateExplainerScript` + `validateExplainerFacts`, preserves `fact_sheet` & `pillar` across `video_hd`)
  - `packages/tools/src/explainer.ts` & `packages/tools/src/types.ts` (enforces `validateExplainerFacts`, records `pillar` on `ctx.renders`, adds silent-fallback note in `summary` when `voiceSynthesized === false`)
- **Runner:**
  - `apps/runner/src/runtimes/direct.ts` (`explainer_render` direct job handler: `explainer_render(script)` → `video_hd(vertical, brand)` → `{ video_id, voice_synthesized }`, 0 LLM tokens)
- **Hub (core, studio, HTTP, Telegram):**
  - `apps/hub/src/core.ts` (strips render tools on `explainer_daily`, grants `["explainer_render", "video_hd"]` on `explainer_video`, stamps `script_round` / `tiktok_account`, wires `afterExplainerVideo` / `afterExplainerVideoFailed`, honours `meta.bulk_when === "queue"` in `decideDraftSet`)
  - `apps/hub/src/studio.ts` (`EXPLAINER_VIDEO_JOB`, `startExplainerVideo` idempotent via `meta.render_job_id` + `{ retry: true }` + `owner_override` → `pasted: true`, `afterExplainerVideo`, `afterExplainerVideoFailed`, `reviseExplainerScript` max 3 rounds)
  - `apps/hub/src/http.ts` (`POST /api/drafts/:id/decide` for `video_script` approve/reject-with-feedback and `video` `bulk_when === "queue"` approval; new `POST /api/drafts/:id/retry-render`)
  - `apps/hub/src/telegram.ts` (`onExplainerVideoDraftCreated`, `onExplainerVideoFailed`, `formatDraftCard` & `#sendDraftCard` for `video_script` with `claim → value → source domain` max 8 + `+N lagi` and `✅ Lulus → buat video` / `❌ Tolak`, text-reply feedback routing, `✅ Lulus (→ queue)` on finished `video` drafts)
- **Web UI:**
  - `apps/web/src/api/http.ts` (`retryRenderDraft`)
  - `apps/web/src/components/DraftCard.vue` (editable `on_screen` + `narration` scenes and caption on `video_script`, live unverified-number warning with `owner_override`, `Lulus → buat video`, and `"Cuba render semula"` retry button)
- **Tests:**
  - `packages/shared/test/explainer.test.ts` (pure `validateExplainerFacts` tests)
  - `apps/hub/test/explainer-daily.test.ts` (new — 5 end-to-end two-step tests with fakes + real TTS-down silent render)
  - `apps/hub/test/schedules.test.ts` (added `"0 19 * * *|false"` seeded schedule expectation)
  - `apps/hub/test/manual.test.ts` (updated tool count `75` → `76` for `save_script_draft`)

---

## Summary of Behaviour

1. **Edge TTS docs (`docs/edge-tts.md`, `docs/manual.html`):**
   - Verified licences: `travisvn/openai-edge-tts` is **GPL-3.0** (personal use; external local HTTP only, no GPL code bundled) wrapping `rany2/edge-tts` (**LGPL-3.0**).
   - Non-Docker Python `venv` with pinned versions on `127.0.0.1:5050` + own `API_KEY`, PM2 app `edge-tts`, Services allow-list example, and TTS card settings (`http://127.0.0.1:5050/v1`, `tts-1`, `ms-MY-YasminNeural` / `ms-MY-OsmanNeural`, speed `1.0`). Nothing installed on the owner's PC.
2. **Step 1 (`explainer_daily` → `video_script` draft):**
   - `cikgu-tech` ("Cikgu Info") researches and saves a `video_script` draft via `save_script_draft`; render tools are stripped during `explainer_daily` so no render/upload happens before approval.
   - `validateExplainerFacts` blocks unverified numbers, `trend` without ≥ 2 independent domains dated within 7 days, `money` guaranteed returns / named investment products, health without `"rujuk doktor"` or with medical advice, and politics/religion/race.
3. **Owner review & Step 2 (`explainer_video` → `video` draft → queue):**
   - Owner reviews facts (`claim → value → source domain`), narration, and caption in Telegram or `DraftCard.vue`.
   - Editing & approving `video_script` validates edits (or records `meta.owner_override` when owner confirms) and spawns one direct 0-token `explainer_video` job (double-approve returns `409`; failed renders can be retried via `POST /api/drafts/:id/retry-render` / `"Cuba render semula"`).
   - Rejecting with feedback (or replying with text to the Telegram script card) starts a revision `explainer_daily` run with `input.feedback` + `input.previous_script`, capped at 3 rounds (4th round refused).
   - When `explainer_video` finishes (`explainer_render` → `video_hd`), Hub creates a pending `video` draft (`meta.script_draft_id`, `meta.bulk_when = "queue"`, plus TTS-down note if silent). Approving it queues into the account's next slot (0 immediate posts).

---

## Proof: Real Render with Fake TTS Server
Rendered using a local fake OpenAI-compatible TTS HTTP server (`POST /v1/audio/speech` returning a 4 s MP3 per scene) via `explainerRenderTool`:
- **Output MP4 (gitignored):** `shots-074/074-fake-tts-demo.mp4`
- **Raw probe output:**
```text
TTS_CALLS: 3
VOICE_SYNTHESIZED: true
DEST: C:\Users\Hazman\Documents\GitHub\MyOfis\shots-074\074-fake-tts-demo.mp4
PROBE: {
    "streams": [
        { "codec_name": "h264", "codec_type": "video", "width": 1080, "height": 1920 },
        { "codec_name": "aac", "codec_type": "audio" }
    ],
    "format": { "duration": "12.500000", "size": "4547630" }
}
```

---

## Verification (Raw Output)

### 1. Targeted Task 074 tests (`bun test packages/shared/test/explainer.test.ts apps/hub/test/explainer-daily.test.ts`)
```text
bun test v1.3.13 (bf2e2cec)

apps\hub\test\explainer-daily.test.ts:
(pass) Task 074: Two-step daily infographic videos (script -> approve -> render -> approve -> queue) > 1. Prompt upgrade replaces unedited V1 only, never overwrites owner-edited prompt; schedule seeded off with tiktok_account [1515.00ms]
(pass) Task 074: Two-step daily infographic videos (script -> approve -> render -> approve -> queue) > 2. save_script_draft refuses unverified numbers not in fact_sheet
(pass) Task 074: Two-step daily infographic videos (script -> approve -> render -> approve -> queue) > 3. Two-step flow: explainer_daily -> video_script (no render/upload) -> edit & approve -> 1 explainer_video job (no double job) -> video draft -> approve queues (0 posts) [1235.00ms]
[telegram] polling: Error: Unable to connect. Is the computer able to access the url?
(pass) Task 074: Two-step daily infographic videos (script -> approve -> render -> approve -> queue) > 4. Reject with feedback starts revision run (input.feedback + previous_script); 4th round is refused; Telegram text reply works as feedback [453.00ms]
(pass) Task 074: Two-step daily infographic videos (script -> approve -> render -> approve -> queue) > 5. TTS down: explainer_render still produces a valid silent video with a fallback note [31016.00ms]

packages\shared\test\explainer.test.ts:
(pass) Task 029 Pure Logic: ExplainerScript, FactSheet, Layout & HTML Composition > 1. countWords accurately counts words in Malay and English
(pass) Task 029 Pure Logic: ExplainerScript, FactSheet, Layout & HTML Composition > 2. validateExplainerScript enforces <= 40 words per scene and duration bounds
(pass) Task 029 Pure Logic: ExplainerScript, FactSheet, Layout & HTML Composition > 3. extractVisualNumbers and validateNumbersInFactSheet detects unverified numbers
(pass) Task 029 Pure Logic: ExplainerScript, FactSheet, Layout & HTML Composition > 9. buildComposition generates valid offline HTML for all 6 infographic templates
(pass) Task 074: validateExplainerFacts (pillars, trend 2-domain/7-day, money, health, blocked topics) > trend pillar requires >= 2 independent domains each dated within 7 days
(pass) Task 074: validateExplainerFacts (pillars, trend 2-domain/7-day, money, health, blocked topics) > money pillar forbids guaranteed returns and named investment products, allows general tips
(pass) Task 074: validateExplainerFacts (pillars, trend 2-domain/7-day, money, health, blocked topics) > health topics require 'rujuk doktor' and forbid medical advice
(pass) Task 074: validateExplainerFacts (pillars, trend 2-domain/7-day, money, health, blocked topics) > disallowed topics (politics, religion, race) and unverified numbers are rejected

 13 pass
 0 fail
 108 expect() calls
Ran 13 tests across 2 files. [35.77s]
Command exited with code 0.
```

### 2. Typecheck (`bun run typecheck`)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
Command exited with code 0.
```

### 3. Web build (`bun run --cwd apps/web build`)
```text
$ vite build
vite v8.3.4 building client environment for production...
transforming...
[plugin rolldown:vite-resolve] Module "node:crypto" has been externalized for browser compatibility, imported by "C:/Users/Hazman/Documents/GitHub/MyOfis/packages/shared/src/triggers.ts". See https://vite.dev/guide/troubleshooting.html#module-externalized-for-browser-compatibility for more details.
✓ 4143 modules transformed.
rendering chunks...
computing gzip size...
dist/assets/office3d-Bo0rwt05.js                                    515.76 kB │ gzip: 133.55 kB
dist/assets/chunk-FOHPRMQF-DD4dKubD.js                              662.08 kB │ gzip: 143.15 kB
dist/assets/game-BYcAle1C.js                                      1,206.14 kB │ gzip: 322.39 kB

✓ built in 7.85s
Command exited with code 0.
```

### 4. Full test suite (`bun test`)
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 594 pass
 1 skip
 0 fail
 6897 expect() calls
Ran 595 tests across 111 files. [546.84s]
Command exited with code 0.
```

### Not run / safety
- Live Edge TTS installation on owner's PC, live Zernio/TikTok posting, and live Telegram delivery: **NOT RUN** (all verified with local fakes; nothing installed on owner's PC; no git commit made).
tin

---

## Fixes after review (2026-12-05, Claude review `074-review.md`)

### Changes
- **H1 (block publishing/scheduling/queueing `video_script` drafts):**
  - `apps/hub/src/core.ts`: `canPublish(draft)` returns `false` when `draft.kind === "video_script"`.
  - `apps/hub/src/social.ts`: `canPost(draft)` returns `false` for `kind === "video_script"`; `post(draftId)` throws `HttpError(400)` for `video_script`.
  - `apps/hub/src/http.ts`: `POST /api/drafts/:id/publish` throws `400` for `video_script`; `POST /api/drafts/:id/decide` `video_script` branch throws `400` when `publish_at` is sent.
- **M1 (`retry-render` state & active-job guards):**
  - `apps/hub/src/studio.ts`: `startExplainerVideo` requires `status === "approved" || status === "edited"` (else `409`), and on `retry: true` throws `409` if `meta.render_job_id` points to a `queued`, `running`, or `waiting_approval` job.
- **M2 (persist Telegram script card message map across hub restarts):**
  - `apps/hub/src/telegram.ts`: `registerScriptCardMessage` persists `[messageId, draftId]` pairs (cap 200) in `settings` under `telegram.script_cards`; `#lookupScriptCardMessage` checks memory then DB so a restarted `TelegramBot` still routes replies as revision feedback.
- **M3 (`save_script_draft` cannot be bypassed with `pasted: true`):**
  - `packages/tools/src/content.ts`: `saveScriptDraftTool` always forces `pasted: false` before validation and storage; only owner override at approve time sets `pasted: true`.
- **L1 (`video_hd` fallback note):**
  - `apps/runner/src/runtimes/direct.ts`: returns `hd_failed: <reason>` in the direct job JSON output when `video_hd` fails and falls back to the raw render.
  - `apps/hub/src/studio.ts`: `afterExplainerVideo` appends `Video HD gagal (<reason>) — menggunakan video render asal.` to the created `video` draft's `self_check.notes`.
- **L2 (`hub.afterReject()` on Telegram reject):**
  - `apps/hub/src/telegram.ts`: calls `await this.hub.afterReject(rejected)` on Telegram text-reply reject (and `#decideDraft` reject for `video_script`).
- **L3 (`validateExplainerFacts` checks caption + trailing `Sumber:` line):**
  - `packages/shared/src/explainer.ts`: `validateExplainerFacts(script, { now, extraText })` checks money, health, and blocked-topic rules on `extraText` (caption) too, and requires a trailing `Sumber: <sources>` line when `extraText` is provided.
  - `packages/tools/src/content.ts`: `save_script_draft` calls `validateExplainerFacts(script, { extraText: i.caption })`.

### New Tests
- `packages/shared/test/explainer.test.ts`: `L3: caption (extraText) is checked for money, health, blocked topics, and trailing Sumber: line`.
- `apps/hub/test/explainer-daily.test.ts`:
  - `6. H1: video_script drafts cannot be published, scheduled, or queued (0 Zernio calls across every route)`
  - `7. M1: retry-render refuses pending/rejected scripts and refuses while an existing render job is queued or running`
  - `8. M2 & L2: Telegram reply-as-feedback survives hub restart (new TelegramBot on same DB) and calls hub.afterReject`
  - `9. M3 & L3: save_script_draft ignores pasted:true from model and enforces caption policy + Sumber: line`
  - `10. L1: afterExplainerVideo records hd_failed fallback note on the created video draft`

### Verification (Raw Output)

#### 1. Targeted Task 074 tests (`bun test packages/shared/test/explainer.test.ts apps/hub/test/explainer-daily.test.ts`)
```text
 19 pass
 0 fail
 148 expect() calls
Ran 19 tests across 2 files. [22.66s]
Command exited with code 0.
```

#### 2. Typecheck (`bun run typecheck`)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
Command exited with code 0.
```

#### 3. Web build (`bun run --cwd apps/web build`)
```text
✓ 4143 modules transformed.
✓ built in 3.46s
Command exited with code 0.
```

#### 4. Full test suite (`bun test`)
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

6 tests failed:
(fail) Task 052: Brand watermark + intro/outro on videos > real ffmpeg render: branded output duration = input + intro + outro (±0.1s) and logo corner pixel differs [1094.00ms]
(fail) explainer_render tool (Task 029) > renders 3-scene video and saves draft with fact sheet metadata [1813.00ms]
(fail) explainer_render tool (Task 029) > fake TTS HTTP server + fake whisper produce 1080x1920 MP4 with audio stream and expected duration [20187.00ms]
(fail) Task 053: Highlights + auto reframe + make_shorts > find_highlights + make_shorts on a 3-min lavfi video produces N drafts with set_id & score [3843.00ms]
(fail) video tools with real ffmpeg > probe, then render a TikTok FHD edit and hand it to the hub [2250.00ms]
(fail) video tools with real ffmpeg > motion: Ken Burns zoom, a crossfade between clips and an animated caption render for real [3296.00ms]

 594 pass
 1 skip
 6 fail
 6896 expect() calls
Ran 601 tests across 111 files. [448.63s]
```
> **Note on the 6 unrelated ffmpeg failures in `packages/tools/test/`:** All 19 Task 074 tests and every hub/shared/agents/runner/watchdog test passed (`0 fail`). The 6 failing tests in `packages/tools/test/{brand-video,explainer,shorts,video}.test.ts` all hit host Windows virtual memory exhaustion (`FreeVirt_MB = 1449 MB`, stderr: `x264 [error]: malloc of size 7186688 failed`). No files in those 4 test suites were modified.
