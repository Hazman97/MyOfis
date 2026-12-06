# Review 087: story-style explainers (Claude, 2026-12-05) — PASS with fixes

Works: numbers in every new text field are fact-checked, short/story limits, old scripts unchanged, all 7 layouts
inside the safe zone, beat timing (matched + spread), fonts vendored as base64 (no network), no model-written SVG,
no copying of the reference brands. Re-run: explainer-story + explainer-motion 15 pass, typecheck clean.

## High
- **H1. The owner's Format/Gaya choice is only a prompt hint.** `explainer.ts:263` uses `script.theme ?? "clean"`;
  `content.ts` has no format/theme handling. If Cikgu leaves them out, a 12-scene "Cerita" fails the 8-scene limit or
  renders in `clean`. Fix: in `save_script_draft` (and render), fill `format`/`theme` from `job.input` when the script
  does not set them, then validate. Test.

## Medium
- **M1. Brand Kit default theme not wired.** `BrandVideo.explainer_theme` is schema-only; the hub defaults to `glow`
  (`explainerRequests.ts:307,368`); no `accentColor`; glow background hard-coded. Resolve script → Brand Kit →
  `clean`, pass the brand accent, add the select on the Brand Kit page.
- **M2. Policy checks skip the new fields.** `validateExplainerFacts` builds `fullText` from topic/hook/narration/
  on_screen/outro only (`packages/shared/src/explainer.ts:533`): "pulangan dijamin" in a bubble or punch `sub`
  passes. Add section, beat texts, punch/stage/cards texts to `fullText` (number checks already cover them).
- **M3.** `bell_curve` shows an invented "100" when there is no value (`stageParts.ts:244`). No marker without value.
- **M4.** Pill `fact_index` not range-checked: `7` with one fact renders "Sumber #8" (`motionStory.ts:549`). Reject
  `fact_index >= fact_sheet.length`.
- **M5.** The same `section` on consecutive scenes re-animates and adds a progress tick (`explainer.ts:402`). New only
  when it differs from the active section.
- **M6.** Bubble and marks ignore `target` and stack in the centre column; `.beat-bubble-tail` has no CSS
  (`motionStory.ts:552-555`). Position from the slot/node box (geometry is known) and draw the pointer.
- **M7.** Section-aware transitions not done: `buildXfadeTransitions` still rotates slide/smoothup/zoomin inside a
  section. Cuts/short slides inside a section, the bigger one only at a new section.
- **M8.** Beats overlap the captions in the rendered sheets; the `bottom: 520px` fix was never re-rendered, and with
  6 beats the column grows into the stage. Cap visible beats (older ones fade/shrink) and re-render.
- **M9.** Header hard-coded `projectName: "MYOFIS"` (`explainer.ts:328`) — internal name on public videos. Use the
  Brand Kit / project short name, or hide.

## Low
- Beat spacing ≥ 1.5 s in story not enforced (min gap 0.15 s, `stageParts.ts:333`).
- "2–4 sections" in story not validated.
- Beat stamp: `crossed` is a line-through, not an X; no rough edge; no `pop` (`motionStory.ts:608`, `explainer.ts:632`).
- Highlight does not pulse and is not undone when seeking back (`motionStory.ts:629`); per-beat section label also not
  reset on seek back (`:646`). Seeking must be stateless: compute the DOM from `t` only.
- Section title (30–32 px) and header (24 px) too small on a phone: ≥ 44 px / ≥ 32 px.
- Reveal captions use Georgia, not the vendored DM Serif (falls back on the Linux runner). Pass the font to libass
  via `fontsdir`.
- Schema allows 7 stage slots (spec: 3); `line_3`/`ground` silently drop extras. Cap at 3.
- Prompt: say what `target` refers to (slot id like `slot-1`).
- Missing tests: DOM differs before/after a beat; punch and stamp timing; progress width at `t`; no overflow per theme;
  short rejects > 8 scenes, story rejects > 16 scenes / > 6 beats.

## Proof needed
Re-render after the fixes: a **story sample of ≥ 120 s** (≥ 12 scenes, 3 sections), in `glow` and `paper`, with
contact sheets, plus one paper sheet showing the six old templates. Real render times. Append "## Fixes after review"
to `087-report.md`.
