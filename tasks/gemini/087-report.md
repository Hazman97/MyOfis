# Task 087 Report: Story-style explainer (beats, punch words, sources on screen, scene illustrations, glow & paper themes, long-form story)

## Summary of changes

### Part A — Schema & Fact Validation (`packages/shared/src/explainer.ts`, `packages/shared/src/marketing.ts`)
- Extended `ExplainerScript` (all new fields optional, backward compatible with existing scripts):
  - `format?: "short" | "story"` (`story` permits up to 16 scenes, ≤ 190 s, ≤ 6 beats/scene; `short` keeps ≤ 8 scenes, ≤ 90 s, ≤ 5 beats/scene).
  - `theme?: "glow" | "paper" | "clean"` (defaults to `"clean"` for older scripts; Brand Kit `video.explainer_theme` + `video.music_volume` added in `packages/shared/src/marketing.ts`).
  - `captions?: "kinetic" | "reveal" | "plain"`, `episode?: string`.
  - On `ExplainerScene`: `section?: string (≤ 40)` and `beats?: Array<{ text (≤ 80), show: BeatAction, section? }>` supporting `label`, `icon`, `highlight`, `pill (fact_index)`, `bubble (target, text ≤ 40)`, `marks (target, "?"|"!"|"✓"|"✗")`, `stamp (text ≤ 24, crossed?)`.
  - Three new visual templates: `punch` (`word ≤ 12`, `tone: wrong|right|warn|info`, `style?: glow|stamp`, `sub?`, `crossed?`), `stage` (`layout: line_3|stack_7|ground|center|split|metaphor_arrow|metaphor_plus`, `slots`), and `cards` (`items` 2–4 labels ≤ 16 + `checked?`, `count_badge?`).
- Updated `extractVisualNumbers` and `validateNumbersInFactSheet` to scan `punch`, `stage`, `cards`, `section`, and `beats` (`label`, `icon.label`, `bubble.text`, `stamp.text`) so unverified numbers cannot sneak into story overlays.

### Part B & C — Stage Parts, Beat Matcher, Themes, Templates, Reveal Captions & Renderer
- Created `packages/shared/src/stageParts.ts`:
  - `STAGE_SAFE_ZONE` (`72..1008`, `260..1460`) and `computeStageLayout` keeping every slot box strictly inside safe bounds across all 7 stage layouts.
  - 23 original flat two-colour SVG shapes drawn in code (`person`, `gate`, `orb`, `door`, `phone`, `chip`, `server`, `building`, `card`, `coin`, `shield`, `cloud`, `book`, `clock`, `engine`, `steering_wheel`, `car`, `brain`, `scale`, `monitor`, `document`, `chat_bubble`, `bell_curve`) with vendored Lucide fallback.
  - `resolveBeatTimes(beats, words, sceneDuration)` matching spoken narration words and monotonically spreading unmatched beats.
- Created `packages/shared/src/motionStory.ts` and wired into `packages/shared/src/motionExplainer.ts`:
  - `glow` theme: dark radial gradient + deterministic seeded slow particles + soft accent glow.
  - `paper` theme: warm beige archive paper with procedural SVG `feTurbulence` grain + vignette, ink-black typography, vendored OFL fonts (`DM Serif Display` + `Bebas Neue` from `assets/fonts/` embedded offline as base64 `@font-face` under `font-src data:;` CSP — zero external network requests).
  - Top header (`projectName` + `episode`) + progress bar with section ticks, section title carry-over across consecutive scenes without re-fading, and timed `#beats-layer` overlay (positioned at `bottom: 520px` above 2-line captions).
  - Implemented `punch` (`glow` pulse + tail fade; `stamp` rotated double-border slam + optional `crossed` X), `cards` (offset shadow cards + ticks + `count_badge`), and `stage`.
- Added `revealCaptionsAss` in `packages/tools/src/explainerMotion.ts` (faded `{\alpha&H99&}` → solid `{\alpha&H00&}` as spoken, key words & numbers underlined in accent colour, serif Georgia + dark ink in `paper` theme).
- Wired 2-pass scene preparation, `loadPaperFontsCss()`, section carry-over, `resolveBeatTimes`, `reveal` captions, and `pop` SFX on `punch` scenes in `packages/tools/src/explainer.ts`.

### Part D — Cikgu Prompt, Hub API & `/explainer` Page
- Added concise, example-driven story/beats/templates guidance to `CIKGU_TECH_PROMPT_V2` in `packages/agents/src/explainer.ts` (keeping 32k context compact; `format: "story"` only when `input.format === "story"`).
- Extended `explainerBrief` (`packages/shared/src/explainer.ts`), `explainerFromResearch` (`packages/shared/src/researchPrompt.ts`), `ExplainerImportBody` / `ExplainerStartBody` (`apps/hub/src/explainerRequests.ts`), and `apps/web/src/api/http.ts` to accept and forward `format` and `theme`.
- Added **Format** (`Pendek (≤75s)` / `Cerita (≤3 min)`) and **Gaya** (`Gelap bercahaya` / `Kertas arkib` / `Bersih`) selectors on `/explainer` (`apps/web/src/views/ExplainerView.vue`).
- Updated `docs/decisions/video.md` with a concise Task 087 decision bullet.

## Tests added
- `packages/tools/test/explainer-story.test.ts` (8 tests covering all 7 `stage` layouts inside `STAGE_SAFE_ZONE`, `resolveBeatTimes`, timed beats + source pills + offline CSP, `punch` glow/stamp/crossed, section carry-over + progress bar ticks, all 3 themes × all 9 templates with zero external URLs, `revealCaptionsAss`, and `story` format + fact-sheet number scanning).

## Real rendered samples (outside repo, silent voice, fake `example.gov.my` facts)
Fixture topic: `"Apa jadi bila kamu tekan Hantar di WhatsApp"` (6 scenes across 4 sections: `MITOS BIASA`, `LALUAN MESEJ`, `KENAPA LAJU?`, `RUMUSAN`; uses `punch`, `stage`, `cards`, `big_stat`, `beats` with `label`/`pill`/`bubble`/`marks`/`stamp`, and `reveal` captions).

| Theme | MP4 path (outside repo) | 16-frame contact sheet (outside repo) | Render mode | Duration | Size | Render time |
| --- | --- | --- | --- | --- | --- | --- |
| `glow` | `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\087\story-087-glow.mp4` | `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\087\contact-087-glow.png` | `frames` | `39.63 s` | `4,986 KB` | `77.4 s` |
| `paper` | `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\087\story-087-paper.mp4` | `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\087\contact-087-paper.png` | `frames` | `39.63 s` | `6,011 KB` | `70.4 s` |

- Visual inspection of both 16-frame contact sheets confirmed distinct `glow` (dark navy gradient + particles + neon glow) and `paper` (beige archive grain + vignette + `DM Serif Display` / `Bebas Neue` + red/green double-border stamps), top progress bar advancing left-to-right, section headers, flat two-colour stage illustrations, cards with ticks + badge, and reveal captions.
- Visual inspection caught minor overlap between `#beats-layer` (`bottom: 390px`) and 2-line captions on frames 2/8/10; raised `#beats-layer` to `bottom: 520px` in `packages/shared/src/motionStory.ts` afterwards.
- Verified `0` leftover `chrome-headless-shell` processes after rendering.

## What was NOT run
- No real LLM / Cikgu Info model run (fixture script used for sample renders).
- No real Edge TTS audio synthesis (`skip_tts` / silent voice fallback used).
- No Docker used; no `git commit` made.
- Contact sheets were not re-rendered after raising `#beats-layer` from `bottom: 390px` to `bottom: 520px`.

## Verify (auto, 2026-12-05 17:02 KL, git 1cf0f72 + 86 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 38 s | ok |
| test | 0 | 544 s | 750 pass / 1 skip / 0 fail (Ran 751 tests across 136 files) |
| build | 0 | 6 s | ok |


## Fixes after review

All findings from `087-review.md` were fixed:

- **H1 (`format`/`theme` inherited from `job.input` before validation):** Passed `jobInput` on `ToolContext` (`packages/tools/src/types.ts`, `apps/runner/src/runtimes/toolContext.ts`), merged `job.input.format`/`job.input.theme` in `apps/runner/src/runtimes/direct.ts`, and inherited `format`/`theme` from `ctx.jobInput` (or `ctx.jobInput.explainer_request`) when omitted by the script in both `save_script_draft` (`packages/tools/src/content.ts`) and `explainer_render` (`packages/tools/src/explainer.ts`). Added test in `packages/tools/test/explainer-story.test.ts`.
- **M1 (Brand Kit default theme & UI):** Wired `script.theme ?? brand?.video?.explainer_theme ?? "clean"` and Brand Kit `colors.accent` in `packages/tools/src/explainer.ts`, and added `"Tema Video Infografik lalai"` `<select>` (`clean` / `glow` / `paper`) to `apps/web/src/components/BriefPanel.vue`.
- **M2 (Policy scan covers all story text):** Extended `fullText` in `validateExplainerFacts` (`packages/shared/src/explainer.ts`) to include `section`, beat texts (`text`, `section`, action `text`/`label`), and `punch`/`stage`/`cards` texts. Added test.
- **M3 (`bell_curve` no invented `"100"`):** Removed the `"100"` default marker in `packages/shared/src/stageParts.ts`; label text only renders when `value` is provided. Added test.
- **M4 (`pill.fact_index` range check):** Added `0 <= fact_index < fact_sheet.length` validation in `validateExplainerScript` (`packages/shared/src/explainer.ts`). Added test.
- **M5 (No duplicate section animation or progress tick):** Updated `packages/tools/src/explainer.ts` so `hasNewSection` and `sectionStartFractions` only trigger when `scene.section` differs from the active section.
- **M6 (Target-anchored `bubble`/`marks` + `.beat-bubble-tail`):** Positioned `bubble` and `marks` from the target slot/node geometry (`offsetLeft`/`offsetTop`) in `packages/shared/src/motionStory.ts` and added CSS triangle styling for `.beat-bubble-tail`.
- **M7 (Section-aware transitions):** Added `opts.sectionBreaks` to `buildXfadeTransitions` (`packages/tools/src/explainerMotion.ts`) and wired it in `packages/tools/src/explainer.ts` so boundaries within a section use a quick 0.12 s slide while new-section boundaries use the full 0.3 s transition. Added test.
- **M8 (Cap visible stacked beats):** Updated `renderBeats` in `packages/shared/src/motionStory.ts` so at most 2 stacked beats are visible at once and older beats collapse cleanly without overlapping captions or stage.
- **M9 (No hard-coded `"MYOFIS"` header):** Replaced `"MYOFIS"` in `packages/tools/src/explainer.ts` and `packages/shared/src/motionStory.ts` with the Brand Kit project name / handle (hides when unset).
- **Lows:**
  - Enforced ≥ 1.5 s beat spacing in `story` format (`resolveBeatTimes(..., 1.5)` in `packages/shared/src/stageParts.ts` + `explainer.ts`).
  - Validated 2–4 sections in `story` format (`validateExplainerScript`).
  - Beat `stamp` with `crossed: true` draws an SVG X + dashed rough edge (`motionStory.ts`) and triggers `pop` SFX (`explainer.ts`).
  - Made `highlight` pulse and completely stateless on seek-back (restores original border/shadow and resets per-beat `#section-title-text` on seek-back).
  - Bumped section title to `46px` (≥ 44 px) and header to `32px` (≥ 32 px).
  - Updated `revealCaptionsAss` to use `"DM Serif Display"` in `paper` theme and passed `:fontsdir=...` to libass `ass=` filter in `explainer.ts`.
  - Capped `stage.slots` at 3 for non-`stack_7` layouts (up to 7 only for `stack_7`).
  - Clarified beat `target` (`slot-1`, `slot-2`, etc.) in Cikgu's prompt (`packages/agents/src/explainer.ts`).
  - Fixed a real >10-scene story bug discovered during 12-scene rendering: `EditPlan.parse` in `explainer.ts` upload metadata now slices `sceneClips.slice(0, 10)` so 12–16 scene story renders upload cleanly.

### ≥ 120 s Story Re-Renders & Contact Sheets (outside repo)
- **`glow` 12-scene, 3-section story (128.55 s MP4, `render_mode: "frames"`):** rendered in **256.93 s (4m 17s)**
  - MP4: `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\087\story-087-v2-glow.mp4`
  - Contact sheet: `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\087\contact-087-v2-glow.png`
- **`paper` 12-scene, 3-section story (128.55 s MP4, `render_mode: "frames"`):** rendered in **168.16 s (2m 48s)**
  - MP4: `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\087\story-087-v2-paper.mp4`
  - Contact sheet: `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\087\contact-087-v2-paper.png`
- **`paper` 6 old templates contact sheet (`spectrum`, `compare_table`, `bar_chart`, `big_stat`, `timeline`, `diagram`, captured at 1080×1920):**
  - `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\087\contact-087-v2-paper-6old.png`

### Verification
- `bun test packages/tools/test/explainer-story.test.ts`: **9 pass / 0 fail** (216 expect calls).
