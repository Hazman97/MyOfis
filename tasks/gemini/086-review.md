# Review 086: infographic motion (Claude, 2026-12-05) — PASS with fixes

Works: frames mode, six animated templates, hook, xfade (offsets correct), kinetic captions, Lucide icons + licence,
audio graph (checked with real ffmpeg, empty folder → unchanged), offline CSP, deterministic templates. Re-run:
explainer-motion tests 7 pass, typecheck clean.

## High
- **H1. `meta.render_mode` never reaches a video draft.** `apps/runner/src/runtimes/direct.ts` ~89-114 writes only
  `{video_id, voice_synthesized, hd_failed}`; `studio.afterExplainerVideo` reads `render_mode` from it. The agent
  `save_draft` path (`packages/tools/src/content.ts` ~175-179) does not copy `ctx.renders[].render_mode` either.
  Fix both and add a hub test that a rendered draft carries it.
- **H2. The new heavy path is not low priority.** `packages/tools/src/explainer.ts:118,132` spawn the worker without
  `lowerPriority`; `worker.mjs:179` spawns ffmpeg at normal priority; the hook/scene mux and final encode too. The
  owner games on this PC. Fix: low priority on every spawn in the render path (the worker's Chrome inherits it);
  `os.setPriority(ff.pid, PRIORITY_LOW)` in the worker.

## Medium
- **M1. No killTree on abort/timeout.** `video.ts:357` `proc.kill()` only ends node.exe on Windows; the worker's
  SIGTERM handlers never run on TerminateProcess. `ff.stdin.write` waits on `drain` without `error`/`close` handling,
  so a dead ffmpeg hangs the worker. Fix: `taskkill /T /F` (the existing killTree helper) for abort and timeout; race
  `drain` against ffmpeg close/error; `ff.stdin.on("error")`.
- **M2. An aborted job still runs the fallbacks.** `renderSceneVisual` (`explainer.ts` ~111-140) falls through to
  frames then static after an abort, and emits a false "tanpa animasi" note. `if (signal.aborted) throw` before each
  step.
- **M3. The count-up rewrites the fact.** `motionExplainer.ts` ~89-103, 822-825 (bars ~651, 735): "2030" lands as
  "2,030", the Malay decimal "1,5 juta" lands as "15 juta". At the end (`p >= 1`) show the raw string exactly; only
  add commas if the raw string had them; treat `,\d{1,2}` as a decimal comma (or skip the count-up). Tests for these.
- **M4. "Pratonton gerakan" renders inside the hub request** (`explainerRequests.ts` ~723-755): no low priority, no
  abort, no concurrency guard, worst case > Cloudflare's 100 s. One preview at a time (global), request abort signal,
  low priority; better: queue it as a small runner job and poll.

- **M5. The old Task 029 render test now sits at its 45 s limit.** Claude's full `bun run verify` (2026-12-05):
  `explainer_render tool (Task 029) > renders 3-scene video…` timed out at 45 000 ms (755 pass, 1 fail). Alone it
  passes, but the file takes ~55 s. Do **not** raise the test timeout. Make the frames path faster instead (e.g.
  capture JPEG, reuse one browser page across scenes, encode with `-preset veryfast`/NVENC under the GPU lock, skip
  frames for a static tail) and report the before/after time of that test.

## Low
- **L1.** Brand Kit not used: caption accent hard-coded `#FFE600`/`#B91C1C`, no `accentColor` to templates,
  `music_volume` never read (`-20` hard-coded). Wire them.
- **L2.** The worker test is not skipped when Chrome is missing (`explainer-motion.test.ts:265`); captions tests do
  not check the 2–4 word cap or timing, and the number-unit glue can make 5-word groups.
- **L3.** `pickIcon` `%` keyword can never match (`icons.ts:106`, `\b%\b`).

## Not done / not proven
- ≤ 5 min for a 60 s video: not measured. Render one **60 s fixture with a voice track** (silent wav of the right
  length is fine) on this PC and give the real time.
- `buildHyperframesArgs` not re-checked against the current HyperFrames CLI docs; say what you checked.
- TTS word boundaries: not explored; say whether `ctx.tts` can return them.

Append "## Fixes after review" to `086-report.md`.
