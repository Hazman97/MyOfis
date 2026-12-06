# Task 086: make the infographic videos move (motion, captions, hook, transitions, icons, sound)

Owner (2026-12-05): "kurang menarik lagi video AI buat tu", and he wants **all** of the improvements below.

Claude found why the videos look flat:
- the 029/074 templates in `packages/shared/src/motion.ts` already have a seekable timeline (`window.__timelines["main"]`,
  `renderAt(t)`) made for HyperFrames;
- but **HyperFrames is not installed** on the runner, so `explainer_render` (`packages/tools/src/explainer.ts`) takes the
  fallback: **one screenshot per scene + a slow ffmpeg zoompan**. Nothing on screen ever moves.

Ideas come from open-source projects (read for ideas only; copy no code or assets unless the license allows it and you
record it):
- [HyperFrames](https://github.com/heygen-com/hyperframes) (Apache-2.0): seek-and-capture HTML rendering, kinetic captions,
  transitions;
- [explainroo](https://github.com/vincentsch/explainroo) (MIT): spring entrances, camera push-ins, word-by-word / "bold"
  captions, hook in the first second;
- [ai-explainer-videos](https://github.com/agasyan/ai-explainer-videos) (MIT): the spoken word lights up and key words get
  the key colour.

Read first: `CLAUDE.md`, `docs/FRONTEND.md` (tokens/brand), `docs/decisions/video.md` (029, 052, 074, 081),
`packages/shared/src/motion.ts`, `packages/shared/src/explainer.ts`, `packages/tools/src/explainer.ts`,
`packages/tools/src/motion.ts`, `packages/tools/src/video.ts` (`captionsAss`, `subtitleCues`), `packages/tools/browser/worker.mjs`.
Task 080 (3D scenes) stays **frozen**; do not start it.

## Rules
- **No Docker.** Do not add new heavy dependencies; Playwright and ffmpeg are already there. HyperFrames stays
  optional (use it only when its CLI is installed and passes the smoke test in Part A).
- **The script schema stays backward compatible.** Old `video_script` drafts must still render. New fields are optional
  and Cikgu (a small 32k model) must **not** need to write more: anything new is picked automatically (icons by keyword,
  transitions by rotation, colours from the Brand Kit).
- Rendering stays offline: the existing CSP and no-network Chrome flags remain; icons and fonts are vendored files.
- Runs at low priority with the existing GPU lock (the owner games on this PC). A 60 s video must render in ≤ 5 min on the
  owner's PC; say the real time in the report.
- Gemini never commits. Temp dirs in tests. Do not change existing test expectations.

## Part A: really animate (biggest win)
1. New render path **"seek capture"** in the browser worker (`packages/tools/browser/worker.mjs`, new mode
   `{ mode: "frames" }`):
   - open the scene HTML;
   - for each frame `t = i / 30`, call `window.__timelines.main.seek(t)` and capture a JPEG/PNG;
   - stream the frames to ffmpeg (`-f image2pipe`) → `scene-N-raw.mp4` at 1080×1920, 30 fps.
   Use `killTree` on abort and keep the existing timeouts (raise them per scene length).
2. Order in `explainer_render`:
   - HyperFrames, if installed **and** its CLI args still match (re-check `buildHyperframesArgs` against the current
     HyperFrames CLI docs, and fix them if they changed);
   - then **seek capture**;
   - the static screenshot + zoompan only as a last resort, with an `agent.thinking` note "tanpa animasi" and
     `meta.render_mode: "static"` on the draft.
   Record `meta.render_mode` (`hyperframes` | `frames` | `static`) on every video draft.
3. Test: a pure test that two seek times give different DOM for each of the 6 templates, and one worker test (skipped
   when Chrome is missing) that captures 3 frames whose bytes differ.

## Part B: entrance animations in every template (`packages/shared/src/motion.ts`)
All driven by `renderAt(t)` (deterministic, no `requestAnimationFrame`, no real clock):
- shared easing helpers: `easeOutCubic`, `easeOutBack` (spring), stagger;
- `big_stat`: number counts up from 0 (keep the suffix and decimals; formatted in Malay style), then a small pop;
- `bar_chart`: bars grow one by one, values count up;
- `timeline`: points appear in order, and the line draws between them;
- `diagram`: nodes pop in, arrows draw (`stroke-dashoffset`);
- `compare_table`: rows slide in one by one, and the winning cell is highlighted at the end;
- `spectrum`: bands sweep in from left to right.
Everything must be at its final state by 70 % of the scene, so the viewer can read it.

## Part C: kinetic captions (`captionsAss` / a new `kineticCaptionsAss`)
- show 2–4 words at a time, big and bold, inside the TikTok safe zone (≥ 12 % bottom margin, as in 052);
- the word being spoken lights up in the brand accent colour (ASS `\k`, or one event per word);
- numbers and the scene's `on_screen` key words are always in the accent colour;
- word times: use the TTS word boundaries if `ctx.tts` can return them; else the existing whisper `extractWords`;
- `script.captions: "kinetic" | "plain" | "off"` (optional, default `kinetic`).
Tests: grouping (2–4 words, never split a number from its unit), timing, highlight tags, escaping.

## Part D: hook in the first second
- A new opening scene, built from `script.hook`, **0.0–1.5 s**: huge text (2 lines max), punch-in scale 1.15 → 1.0,
  accent underline.
- It overlaps the start of scene 1's voice, so the video does not get longer than 1 s.
- Test: the composition exists, the duration is ≤ 1.5 s, and it is skipped when `hook` is empty.

## Part E: transitions between scenes
- Replace the plain crossfade with ffmpeg `xfade`, rotating `slideleft`, `smoothup`, `zoomin`, and `fade` for the last
  scene, at 0.3 s.
- Keep the audio continuous (`acrossfade`, or the existing ducking).
- Pure builder function with tests (offsets add up, the total length is right).

## Part F: icons
- Vendor a **small** subset (~60) of [Lucide](https://lucide.dev) icons (ISC license; add it to `assets/…/LICENSES`) as
  SVG strings in `packages/shared/src/icons.ts`: tech, money, people, phone, chip, globe, chart, warning, check, clock,
  and so on.
- `pickIcon(text)`: pure keyword → icon (Malay + English keywords, e.g. "cip|chip" → `cpu`, "eksport|export" → `ship`).
- Use them in `diagram` nodes (extend the enum with a fallback), `big_stat` (icon above the number) and
  `compare_table` headers.
- Tests for `pickIcon`.

## Part G: background music + sound effects
- No tracks are bundled unless they are CC0 and the license is recorded. Instead, add a folder the owner fills:
  `%LOCALAPPDATA%\MyOfis\audio\music\` and `…\audio\sfx\` (`whoosh*`, `pop*`), documented in `docs/edge-tts.md` or a new
  `docs/explainer-audio.md`.
- When the folder has files:
  - music at −20 dB, ducked under the voice (sidechain or a fixed −8 dB under speech), faded in/out;
  - `whoosh` on each transition and `pop` when a `big_stat` number lands.
- When the folder is empty, render exactly as now (no error).
- Options: `script.music: boolean` (default true); Brand Kit `video.music_volume`.
- Tests: the filter graph with and without files (pure builder).

## Part H: camera moves
- Inside the templates, a subtle push-in (scale 1.0 → 1.06) toward the key element (the number, the winning bar), driven
  by `renderAt`.
- This **replaces** the uniform zoompan for the `frames` and `hyperframes` modes.

## Page / approval
- On the `/explainer` page and the video draft card, show `render_mode` ("Animasi penuh" / "Tanpa animasi").
- On the script-review card, add a **Pratonton gerakan** button that renders scene 1 only (≤ 6 s, no voice) so the owner
  can see the style before approving the whole video.

## Docs
- `docs/decisions/video.md`: one bullet for 086 (render modes, captions, hook, transitions, icons, audio folder).
- `docs/kutipan.md` is not touched.

## Proof (`086-report.md`)
- `bun run verify` table.
- **A real rendered sample** from a fixture script (fake facts, `example.gov.my`), using a silent or fixture voice, saved
  **outside the repo**:
  - the MP4 path;
  - 4 still frames (0.5 s, the hook; mid-scene 1; a transition; the last scene);
  - the render time;
  - `render_mode`.
- What was NOT run (e.g. no real Edge TTS, no real music files) stated plainly.
