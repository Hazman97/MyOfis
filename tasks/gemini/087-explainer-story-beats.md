# Task 087: story-style explainer (beats, punch words, sources on screen, scene illustrations)

Do this **after 086** (it builds on the seek-capture render and kinetic captions).

## Why
The owner showed a reference TikTok (2026-12-05, a 149 s Malay explainer from another creator) and asked whether we can
make videos like it. The description below is for **ideas only**:
- do not copy that creator's name, logo, characters, colours or wording;
- our look comes from our own Brand Kit.

What the reference does that we cannot do yet:
1. **Punch word.** After the hook question, one huge word with a coloured glow ("SALAH") that fades out.
2. **Section title** at the top with an accent underline, staying for the whole chapter ("APA ITU …?").
3. **Beats.** One visual stays on screen while its parts appear **in sync with the narration**, one sentence at a time:
   - a timeline "A ── middle ── B";
   - then a person in the middle;
   - then "? ? ?" marks;
   - then a caption under it.
   The picture changes every 3–5 s, so the eye always has something new.
4. **Source pill.** A rounded chip with the source ("Surah … 99–100") appears when the narration cites it. For us: the
   `fact_sheet` source title or domain, shown when a scene uses that fact.
5. **Callout bubble.** A speech/label bubble pointing at an element.
6. **Simple scene illustrations** built from flat shapes with a soft glow (a person, door/gate, layers 1–7, ground line,
   light orb), on a dark gradient with a few slow particles.
7. **Captions** mid-lower screen, 2 short lines, 1–2 key words in accent yellow (086 Part C covers the style; check it
   matches).
8. **Long form:** 2.5–3 min and ~15–40 beats, while our cap is 75 s and 8 scenes.

Read first: `CLAUDE.md`, `docs/decisions/video.md`, task 086 and its report, `packages/shared/src/explainer.ts`,
`packages/shared/src/motion.ts`, `packages/tools/src/explainer.ts`, `packages/agents/src/explainer.ts` (Cikgu's prompt).

## Rules
- Same rules as 086: no Docker, offline render, low priority + GPU lock, backward compatible scripts, Gemini never
  commits, temp dirs.
- **The small model must not draw SVG.** Cikgu (canopy-ai, 32k) only picks from a fixed library and writes short
  texts. All drawing is our own code.
- Our own art only (shapes drawn in code, or Lucide icons from 086). No assets from the reference.
- The fact rules stay: a number on screen, in a pill or in a bubble must be in `fact_sheet`
  (`validateExplainerFacts` covers the new text fields too).

## Part A: schema (all optional, old scripts unchanged)
In `ExplainerScene`:
- `section?: string (≤ 40)`: chapter title. It stays visible across the following scenes until another section starts.
- `beats?: Array<{ text: string (≤ 80), show: BeatAction }>` (max 5):
  - each beat is revealed when its `text` is spoken. Match the text against the narration word times from 086. When there
    is no match, spread the beats evenly;
  - `BeatAction` is one of:
    - `{ kind: "label", text }`;
    - `{ kind: "icon", icon, label? }`;
    - `{ kind: "highlight", target }` (an element id of the visual);
    - `{ kind: "pill", fact_index }`: a source pill from `fact_sheet[fact_index]`;
    - `{ kind: "bubble", target, text (≤ 40) }`;
    - `{ kind: "marks", target, mark: "?" | "!" | "✓" | "✗" }`.
- `visual` gains two templates:
  - `punch`: `{ word (≤ 12), tone: "wrong" | "right" | "warn" | "info", sub?: string }`. Huge word with a glow in the tone
    colour, used for myth-busting ("SALAH", "BETUL", "MITOS", "FAKTA").
  - `stage`: a scene made from a fixed set of parts, positioned by our layout code (not by the model):
    - `layout`: one of `"line_3"` (A ── middle ── B), `"stack_7"` (numbered layers), `"ground"` (ground line + opening),
      `"center"` (one big element), `"split"` (left vs right);
    - `slots`: up to 3 objects `{ part, label? }`. `part` comes from a library of ~20 flat shapes drawn in code
      (`person`, `gate`, `orb`, `door`, `phone`, `chip`, `server`, `building`, `card`, `coin`, `shield`, `cloud`,
      `book`, `clock`, …) or any Lucide icon name.

## Part B: rendering (`packages/shared/src/motion.ts`)
- **Look:**
  - a dark gradient background from the Brand Kit (fallback: navy → black);
  - a few slow particles (deterministic, seeded by scene id);
  - soft glow on the key elements;
  - entrance motion with the 086 easing helpers.
- **Section title:** top, accent colour, with an underline that draws in. It carries over between scenes without
  re-animating.
- **`punch`:**
  - scale 1.3 → 1.0 with a glow pulse;
  - the 086 `pop` sound effect, when present;
  - fades to 20 % before the next scene.
- **Beats:** each beat animates in at its time and stays. `highlight` pulses the target. `pill` slides up under the
  visual. `bubble` pops next to the target with a pointer.
- **`stage`:** layouts are pure functions that return element positions for 1080×1920 inside the safe zone. Parts are
  SVG functions in a new file `packages/shared/src/stageParts.ts`.
- Tests:
  - each layout keeps every part inside the safe zone;
  - beat timing (matched, unmatched, spread evenly);
  - DOM at `t` before and after a beat differs;
  - punch timing;
  - the section title carries over.

## Part C: long form
- New `script.format`: `"short"` (as now: ≤ 8 scenes, ≤ 75 s) or `"story"` (≤ 16 scenes, ≤ 190 s, 2–4 sections).
- `validateExplainerScript` uses the matching limits.
- Story videos keep the 086 hook and transitions. Transitions inside a section are cuts or short slides. A new
  section gets the bigger transition.

## Part C2: looks (themes) from the second reference
The owner showed a second reference (184 s). It looks like an "archive file" on paper: beige paper with a grain and a
vignette, two colours (black + red), and a beat every ~2 s. Ideas only; do not copy that creator's name, site,
"file number" wording or layouts 1:1.

Add `theme` (from the Brand Kit `video.explainer_theme`, overridable per script):
- `"glow"`: dark gradient + glow, the look of reference 1.
- `"paper"`: the look of reference 2:
  - paper background with a grain texture (generated in code or a CC0 texture with its license recorded) and a vignette;
  - flat two-colour silhouettes (ink black + one accent);
  - fonts: serif display + condensed sans, **OFL-licensed and vendored offline** (e.g. DM Serif Display + Oswald), with
    licenses recorded.
- `"clean"`: today's look, the default for old scripts.

New elements, available in every theme and styled by the theme:
1. **Stamp.** `punch.style: "glow" | "stamp"`, plus `{ kind: "stamp", text (≤ 24), crossed?: boolean }` as a beat
   action:
   - rotated −6…−3°, double border, slightly rough edge;
   - slams in (scale 1.4 → 1.0 + a 2-frame shake + the `pop` sound effect);
   - `crossed` draws an X over the text (e.g. a crossed-out "QUIZ FB").
2. **Cards template** `cards`:
   - 2–4 short labels (≤ 16 chars) on cards with an offset shadow, appearing one by one;
   - optional ticks, which pop in after each card;
   - an optional count badge ("4").
3. **Header + progress bar** (theme `paper`, optional in the others):
   - the project's short name on the left and the episode on the right ("Siri #16", from `script.episode`, optional);
   - a thin accent line along the top that fills with video progress, with ticks at section starts.
4. **Section label** in the `paper` theme: small caps, letter-spaced, between two rules ("—— IQ KIRA 3 BENDA ——").
   It changes per beat when `beat.section` is set, so a chapter can have several labels.
5. **Caption style `reveal`** (in addition to 086's `kinetic`):
   - the whole line is shown faded;
   - each word turns solid when it is spoken;
   - key words (numbers, `on_screen` words) are in the accent colour and underlined.
   - Serif in `paper`.
6. **More stage parts** (two-colour silhouettes):
   - `engine`, `steering_wheel`, `car`, `brain`, `scale`, `monitor`, `document`, `chat_bubble`, `bell_curve` (with a
     marker value from `fact_sheet`);
   - `metaphor` layout: "A → B" and "A + B".
7. **Fast beats:** allow up to 6 beats per scene in the `story` format; a beat every ≥ 1.5 s.

Tests:
- each theme renders all six old templates plus `punch`, `cards` and `stage` without overflow;
- stamp timing and `crossed`;
- the progress bar's width at `t`;
- `reveal` caption ASS (faded → solid tags, underline on key words);
- fonts load offline (no network request in the render).

Proof: the 087 sample is rendered **twice**, in `glow` and in `paper`, each with a contact sheet.

## Part D: Cikgu's prompt and the page
- Add a short, example-driven section to Cikgu's prompt (`packages/agents/src/explainer.ts`):
  - when to use `punch` (myth vs fact), `stage` (concepts), beats (stepwise reveal) and `pill` (whenever a fact is cited);
  - keep it short: the 32k context budget matters (see `contextBudget.ts`).
- Prompt limits:
  - at most 5 beats per scene;
  - `story` format only when the job input says `format: "story"`.
- `/explainer` page:
  - a **Format** select, "Pendek (≤75s)" or "Cerita (≤3 min)";
  - a **Gaya** select: Gelap bercahaya / Kertas arkib / Bersih;
  - Brand Kit: a default theme.
- `story` limit: ≤ 16 scenes, ≤ 190 s (the second reference is 184 s).

## Proof (`087-report.md`)
- `bun run verify` table.
- A **real rendered sample** in `story` format from a fixture script (fake facts, example.gov.my, a tech topic, e.g.
  "Apa jadi bila kamu tekan Hantar di WhatsApp"), with a silent or fixture voice, saved **outside the repo**:
  - the MP4 path;
  - a contact sheet of 16 frames;
  - the render time.
- What was NOT run (no real model run, no real TTS) stated plainly.
