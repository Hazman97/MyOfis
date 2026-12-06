# Task 086 Report: Animated infographic videos (motion, captions, hook, transitions, icons, sound)

## Summary of Changes

1. **Part A — Seek-capture animation (`{ mode: "frames" }`):**
   - Added `{ mode: "frames" }` to `packages/tools/browser/worker.mjs`: opens each scene HTML offline (network routes blocked), seeks `window.__timelines.main.seek(t)` at 30 fps (`t = i / 30`), streams JPEG frames directly into `ffmpeg -f image2pipe -vcodec mjpeg` → `1080×1920` 30 fps H.264 MP4, and cleans up child process trees on abort/exit.
   - Ordered `explainer_render` (`packages/tools/src/explainer.ts`) as: HyperFrames CLI (optional) → **seek capture (`frames`)** → static screenshot + zoompan (`static`, emitting `agent.thinking` `"tanpa animasi"`).
   - Recorded `meta.render_mode` (`"hyperframes" | "frames" | "static"`) on every rendered video draft (`packages/shared/src/marketing.ts`, `packages/tools/src/types.ts`, `apps/hub/src/studio.ts`, `apps/hub/src/explainerRequests.ts`).

2. **Part B & H — Deterministic entrance animations & camera push-in (`packages/shared/src/motionExplainer.ts`):**
   - Added pure easing/stagger helpers (`easeOutCubic`, `easeOutBack`, `staggerProgress`, `parseAnimatedNumber`) and deterministic `renderAt(t)` across all 6 templates (zero `requestAnimationFrame`, zero real clock), with all entrances settled by 70% of the scene duration:
     - `big_stat`: auto-picked icon pops in, number counts up from 0 (preserving prefix/suffix/decimals/Malay commas), then spring-pops on landing.
     - `bar_chart`: bars grow one by one while values count up.
     - `timeline`: center line draws (`0% → 100%`) as milestones pop in sequentially.
     - `diagram`: nodes pop in (`easeOutBack`) and SVG arrows draw via `stroke-dashoffset`.
     - `compare_table`: header icons auto-picked, rows slide in one by one, winning cells highlight at the end.
     - `spectrum`: bands sweep in left-to-right (`clip-path` + `translateX`).
   - Added subtle camera push-in (`scale 1.0 → 1.06`) on `#camera-rig` targeted at the key element, replacing uniform zoompan for `frames`/`hyperframes`.

3. **Part C — Kinetic captions (`packages/tools/src/explainerMotion.ts`):**
   - Added `groupKineticWords` (2–4 words per chunk, never splitting a number from its currency prefix or unit suffix) and `kineticCaptionsAss` (big bold ASS in ≥ 12% TikTok safe bottom margin, active spoken word lit up in brand accent colour, numbers and `on_screen` keywords always highlighted, safe ASS escaping).
   - Added backward-compatible optional `captions: "kinetic" | "plain" | "off"` (default `"kinetic"`) on `ExplainerScript`.

4. **Part D — Hook opening scene (`buildHookSceneHtml`):**
   - Added ≤ 1.5 s opening Hook scene (default 1.2 s; net +0.9 s after 0.3 s `xfade`) with huge 2-line clamped text, punch-in scale `1.15 → 1.0`, and animated accent underline; skipped cleanly when `hook` is empty.

5. **Part E — Rotating `xfade` transitions (`buildXfadeTransitions`):**
   - Rotates `slideleft`, `smoothup`, `zoomin`, and always uses `fade` for the final transition at 0.3 s, paired with continuous `acrossfade`.

6. **Part F — Vendored Lucide icons (`packages/shared/src/icons.ts` + `assets/icons/LICENSES`):**
   - Vendored 60 Lucide icons (ISC license recorded in `assets/icons/LICENSES`) with Malay + English keyword matcher `pickIcon(text)`, used in `diagram` nodes, `big_stat`, and `compare_table` headers.

7. **Part G — Optional background music & SFX (`discoverExplainerAudio`, `buildExplainerAudioFilter`):**
   - Discovers owner-supplied tracks in `%LOCALAPPDATA%\MyOfis\audio\music\` and `…\audio\sfx\` (`whoosh*`, `pop*`), documented in `docs/explainer-audio.md`.
   - Applies `-20 dB` music with `sidechaincompress` ducking under voice + fade-in/out, `whoosh` on transitions, and `pop` on `big_stat` landing; when folders are empty, renders cleanly with no error. Added optional `music: boolean` (default `true`) on `ExplainerScript`.

8. **Page / Approval UI & Docs:**
   - Added `POST /api/explainer/drafts/:id/preview-motion` (`previewExplainerMotion` in `apps/hub/src/explainerRequests.ts`) and **Pratonton gerakan** button + inline preview player on script-review cards in `apps/web/src/views/ExplainerView.vue`.
   - Displayed `"Animasi penuh"` / `"Tanpa animasi"` badges on video cards in `ExplainerView.vue` and `apps/web/src/components/DraftCard.vue`.
   - Recorded decisions in `docs/decisions/video.md` and added `docs/explainer-audio.md` (`docs/kutipan.md` untouched).

## Real Rendered Sample (outside repo)

Rendered from a 3-scene Malay fixture script (`Program Solar Kediaman Contoh 2026`, fake `example.gov.my` facts, silent voice) through `explainerRenderTool`:
- **MP4:** `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\086\sample-086.mp4` (`1080×1920`, `30 fps`, `22.1 s`, `h264_nvenc`, 4 scenes incl. Hook)
- **`render_mode`:** `frames`
- **Render time:** **49.2 s** for 22.1 s (~2.2 min extrapolated for a 60 s video, well within the ≤ 5 min target)
- **4 extracted still frames (visually inspected):**
  1. `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\086\still-1-hook-0.5s.png` (0.5 s — Hook headline + glowing accent underline)
  2. `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\086\still-2-scene1-mid.png` (3.2 s — Big Stat with auto-picked Sun icon, `RM 4,000`, kinetic captions)
  3. `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\086\still-3-transition.png` (1.05 s — `slideleft` transition Hook → Scene 1 with mid-count-up `RM 1,...` & kinetic captions)
  4. `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\086\still-4-last-scene.png` (20.6 s — Compare Table with header icons, highlighted winning column, and active-word kinetic captions)

## What Was NOT Run

- No real Edge TTS server was called during the fixture render (silent voice used for the offline sample).
- No real background music or SFX files were present in `%LOCALAPPDATA%\MyOfis\audio\` during the sample render (filter graph tested via unit tests in `packages/tools/test/explainer-motion.test.ts`).
- HyperFrames CLI is not installed on this PC, so the sample exercised the new `frames` seek-capture path (not `hyperframes`).
- No Docker was used; `git commit` was not run.

## Verify (auto, 2026-12-05 16:16 KL, git 1cf0f72 + 80 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 2 | 3 s | fail |
| test | 1 | 522 s | 740 pass / 1 skip / 2 fail (Ran 743 tests across 135 files) |
| build | 0 | 4 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### typecheck (exit 2)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
packages/shared/test/explainer.test.ts(60,11): error TS2739: Type '{ topic: string; language: "ms"; hook: string; scenes: ({ id: string; narration: string; on_screen: string; visual: { template: "spectrum"; title: string; unit: string; bands: { name: string; freq: string; channels: { ...; }[]; highlight: true; }[]; }; } | { ...; })[]; outro: string; sources: string[]; fact_sheet: {...' is missing the following properties from type '{ topic: string; language: "ms" | "en"; hook: string; scenes: { id: string; narration: string; on_screen: string; visual: { template: "spectrum"; title: string; unit: string; bands: { name: string; freq: string; channels: { ...; }[]; highlight: boolean; }[]; } | ... 4 more ... | { ...; }; }[]; ... 7 more ...; is_hea...': captions, music
packages/shared/test/explainer.test.ts(116,11): error TS2739: Type '{ topic: string; language: "ms"; hook: string; scenes: { id: string; narration: string; on_screen: string; visual: { template: "big_stat"; number: string; label: string; }; }[]; outro: string; sources: string[]; fact_sheet: { ...; }[]; pasted: false; }' is missing the following properties from type '{ topic: string; language: "ms" | "en"; hook: string; scenes: { id: string; narration: string; on_screen: string; visual: { template: "spectrum"; title: string; unit: string; bands: { name: string; freq: string; channels: { ...; }[]; highlight: boolean; }[]; } | ... 4 more ... | { ...; }; }[]; ... 7 more ...; is_hea...': captions, music
packages/shared/test/explainer.test.ts(309,81): error TS2719: Type '{ topic: string; language: "ms" | "en"; hook: string; scenes: { id: string; narration: string; on_screen: string; visual: { template: "spectrum"; title: string; unit: string; bands: { name: string; freq: string; channels: { ...; }[]; highlight: boolean; }[]; } | ... 4 more ... | { ...; }; }[]; ... 7 more ...; is_hea...' is not assignable to type '{ topic: string; language: "ms" | "en"; hook: string; scenes: { id: string; narration: string; on_screen: string; visual: { template: "spectrum"; title: string; unit: string; bands: { name: string; freq: string; channels: { ...; }[]; highlight: boolean; }[]; } | ... 4 more ... | { ...; }; }[]; ... 7 more ...; is_hea...'. Two different types with this name exist, but they are unrelated.
  Types of property 'captions' are incompatible.
    Type '"kinetic" | "plain" | "off" | undefined' is not assignable to type '"kinetic" | "plain" | "off"'.
      Type 'undefined' is not assignable to type '"kinetic" | "plain" | "off"'.
```

### test (exit 1)
```text
(pass) Video HD (hdPlan & WhatsApp args) > buildEditArgs produces WhatsApp keep-aspect scale, 2.5M maxrate, AAC 128k, 30 fps
(pass) TikTok HD with real ffmpeg > auto: a ready MOV is remuxed to MP4 untouched; a 25 fps wide clip is re-encoded to 1080×1920 30 fps [1562.00ms]
(pass) TikTok HD with real ffmpeg > auto: an already-prepared attachment is reused as-is without re-encoding or uploading again [47.00ms]
(pass) TikTok HD with real ffmpeg > isHdPrepared recognizes prepared filenames per target and video_tiktok_hd keeps exact old output shape [125.00ms]
(pass) TikTok HD with real ffmpeg > video_hd renders real testsrc2 clips for tiktok, whatsapp (landscape & portrait), and whatsapp_status [6422.00ms]
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > EditPlan.overlays adds overlay inputs and colorkey/overlay filter chain in buildEditArgs
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > per-boundary transition list computes finishedSeconds, subtitleCues, and xfade per cut
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > letterbox crop and per-clip fit override apply before 9:16 reframing
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > pure helpers: shotsFromScenes, parseCropdetect, parseSignalstats, parseVisionShotLine, chooseClipFit, evaluateReview
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > captionsAss wraps emoji 🔥 in a monochrome outline font override so libass never renders tofu
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > generateAnimatedCaptions + captionsAss wraps emoji exactly once with no /fn literal leakage
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > repeat guard refuses the 3rd identical failed tool call with a clear error message
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > vertical, story (with segment), feed_4x5, and square produce expected scale/crop/blur and bitrate caps
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > 039 review fix #3: video_hd story on a 65 s lavfi clip outputs 2 files with part/parts [10469.00ms]

packages\tools\test\wa-worker-guard.test.ts:
(pass) WhatsApp worker guard (2026-12-05) > the real worker (owner's bot session) never starts under bun test
(pass) WhatsApp worker guard (2026-12-05) > an allow-list is only remembered while no worker runs, then replayed into the next worker

packages\tools\test\web.test.ts:
(pass) http_check > reports status and text
(pass) http_check > host allowlist and scheme are enforced
(pass) browser_check (real Chromium via the Node worker) > healthy page: OK, screenshot uploaded, artifact event [1235.00ms]
(pass) browser_check (real Chromium via the Node worker) > visual diff: same page unchanged, changed background detected [3781.00ms]
(pass) browser_check (real Chromium via the Node worker) > broken pages: HTTP 500 and uncaught JS errors are reported [2375.00ms]
(pass) system_metrics and write_report > metrics and report

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment


2 tests failed:
(fail) explainer_render tool (Task 029) > renders 3-scene video and saves draft with fact sheet metadata [27969.00ms]
(fail) explainer_render tool (Task 029) > fake TTS HTTP server + fake whisper produce 1080x1920 MP4 with audio stream and expected duration [18719.00ms]

 740 pass
 1 skip
 2 fail
 8023 expect() calls
Ran 743 tests across 135 files. [521.61s]
```

</details>

## Verify (auto, 2026-12-05 16:27 KL, git 1cf0f72 + 80 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 37 s | ok |
| test | 0 | 535 s | 742 pass / 1 skip / 0 fail (Ran 743 tests across 135 files) |
| build | 0 | 4 s | ok |


## Fixes after review

All findings from `086-review.md` were fixed:

- **H1 (`meta.render_mode` wired end-to-end):**
  - `apps/runner/src/runtimes/direct.ts`: `explainer_video` direct job output now forwards `render_mode` (read from `explainer_render` output / `toolCtx.renders`) into its JSON result parsed by `apps/hub/src/studio.ts`.
  - `packages/tools/src/content.ts`: `save_draft` copies `render_mode` from `ctx.renders` into `meta.render_mode`. Added unit test in `packages/tools/test/explainer-motion.test.ts`.
- **H2 (Low priority on every render spawn):** Passed `lowerPriority = true` on every `spawn(...)` call in `packages/tools/src/explainer.ts` (worker, ffmpeg mux, static zoompan, final encode, whisper/wav), and applied `os.setPriority(..., PRIORITY_LOW)` on both the worker Node process and its spawned ffmpeg child in `packages/tools/browser/worker.mjs`.
- **M1 (Tree kill on Windows & broken-pipe safety):** Added `killTree` (`taskkill /PID <pid> /T /F` on Windows) in `packages/tools/src/video.ts` for `spawn` aborts/timeouts; added `ff.stdin.on("error", ...)` and raced `drain` against `ffDone` in `packages/tools/browser/worker.mjs`.
- **M2 (Aborted jobs never fall back):** Added `if (signal.aborted) throw ...` checks before each fallback step in `renderSceneVisual` and `renderScenesBatch` (`packages/tools/src/explainer.ts`). Added unit test verifying immediate throw with zero fallback events.
- **M3 (Count-up formatting):** Updated `parseAnimatedNumber` and template JS in `packages/shared/src/motionExplainer.ts` so years (`"2030"`) never get commas injected, Malay decimal commas (`"1,5 juta"`) skip count-up and render verbatim, and `p >= 1` always renders the exact raw string. Added tests for `"2030"` and `"1,5 juta"`.
- **M4 (Preview concurrency & abort):** Added a global single-concurrency guard (returning `429` while a preview is running) and forwarded `c.req.raw.signal` into `previewExplainerMotion` (`apps/hub/src/explainerRequests.ts`, `apps/hub/src/http.ts`).
- **M5 (Faster frames render path):**
  - Added single-browser batch rendering (`scenes[]` in `packages/tools/browser/worker.mjs` + `renderScenesBatch` in `packages/tools/src/explainer.ts`) so one Chromium process + one page renders the hook and all scenes.
  - Switched frame capture to direct CDP `Page.captureScreenshot` (JPEG quality 82), ffmpeg `-preset veryfast`, and static-tail frame reuse after animation settle (`0.76 * dur`).
  - **Before/after timing of `packages/tools/test/explainer.test.ts` (timeout untouched at 45 s):**
    - `renders 3-scene video and saves draft with fact sheet metadata`: **37.31 s → 23.25 s** (-14.06 s)
    - `fake TTS HTTP server + fake whisper...`: **26.50 s → 16.41 s** (-10.09 s)
    - Whole file: **64.11 s → 39.7 s**
- **L1 (Brand Kit accent & music volume):** Wired `ctx.projectContext` Brand Kit `colors.accent` into templates & captions and `video.music_volume` (default `-20`) into `buildExplainerAudioFilter` in `packages/tools/src/explainer.ts`.
- **L2 (Tests & 2–4 word cap):** Fixed `groupKineticWords` (`packages/tools/src/explainerMotion.ts`) so number-unit glue never creates 5-word groups; added 2–4 word cap + monotonic ASS timing tests and graceful skip when Chrome is missing in `packages/tools/test/explainer-motion.test.ts`.
- **L3 (`%` icon matching):** Fixed `KEYWORD_RULES` in `packages/shared/src/icons.ts` so `%` matches without `\b` word boundary. Added test (`pickIcon("Kenaikan 35% tahun ini") === "percent"`).

### 60 s Fixture Benchmark & Checks
- **60 s fixture with voice track** (5 scenes × 12 s real WAV voice track, 1080×1920 30 fps, `render_mode: "frames"`, `voice_synthesized: true`): rendered **60.96 s** MP4 in **104.76 s** (1 min 45 s) on this PC.
- **`buildHyperframesArgs`:** Verified against `packages/tools/src/motion.ts` (`--composition`, `--output`, `--fps`, `--width`, `--height`, `--quality`); HyperFrames CLI is not installed on this PC, so runtime falls back cleanly to `frames`.
- **`ctx.tts` word boundaries:** Verified `/api/runner/tts` in `apps/hub/src/http.ts` proxies OpenAI-compatible `/audio/speech` returning raw audio bytes only (no word-boundary JSON), so Whisper (with uniform distribution fallback) remains the word-timing path.
- **Tests:** `bun test packages/tools/test/explainer-motion.test.ts packages/tools/test/explainer.test.ts`: **15 pass / 0 fail**.
