# Task 090: "Belajar" page — foundation + Network Level 0

The owner is learning networking from zero, aiming for a network-engineer job (CCNA and beyond). He wants a
learning page inside MyOfis with clear lessons, his own notes, quizzes, flashcards that come back for review, and
animations that make hard ideas easy to see and remember.

**Read first:** `docs/learn/network-roadmap.md` (the whole plan: page, lesson format, syllabus, animations),
`CLAUDE.md`, `tasks/gemini/SUPERVISOR.md`, `docs/FRONTEND.md`.

This task builds the engine and the pages, plus Level 0 (8 lessons, 3 animations). Levels 1–9 come in tasks
091–095 and only add content and animations, so make adding a lesson as easy as adding one file.

## Scope
New files (create):
- `packages/shared/src/learn.ts`: pure logic (below) + `packages/shared/test/learn.test.ts`.
- `packages/shared/src/subnet.ts`: IPv4 maths (below) + `packages/shared/test/subnet.test.ts`. It is not used by a
  Level 0 lesson yet, but `BinaryConverter` uses its bit helpers, and 091 builds on it.
- `apps/web/src/learn/types.ts`: the lesson format types.
- `apps/web/src/learn/network/index.ts`: the track: levels (id, title, subtitle, icon) and the ordered lesson list.
- `apps/web/src/learn/network/L0-*.ts`: one file per Level 0 lesson.
- `apps/web/src/learn/store.ts`: a Pinia store that loads/saves the learner state through the API.
- `apps/web/src/views/learn/LearnHomeView.vue` (roadmap), `LessonView.vue`, `ReviewView.vue`, `LearnSearch.vue`
  (a component used on the roadmap).
- `apps/web/src/components/learn/`: the block renderer (`LessonBlocks.vue`), `QuizBlock.vue`, `FlashcardDeck.vue`,
  `NotesPanel.vue`, `AnimStepper.vue` (the shared play/pause/step/speed frame for every animation), and the 3
  Level 0 animations: `BinaryConverter.vue`, `DeviceRoles.vue`, `LinkQuality.vue`.

Existing files (edit only what is said):
- `apps/web/src/router.ts`: add `/learn`, `/learn/review`, `/learn/:track/:lessonId` (lazy imports, like the others).
- `apps/web/src/components/shell/AppShell.vue`: add "Belajar" (lucide `GraduationCap`, `owner: true`) to the
  "Work" group and to `allMore`.
- `apps/web/src/api/http.ts`: add `getLearnState()` and `putLearnState(state)`, the same style as the helpers next
  to them.
- `apps/hub/src/http.ts`: two routes, `GET /api/learn/state` and `PUT /api/learn/state`, both with **`ownerOnly`**
  (the same guard as `/health/flows`). They store the JSON in the `settings` table under the key
  `learn:<user id>` (look at how `evergreen.ts` reads and upserts `settings`). The PUT must:
  - validate the body with the pure `parseLearnState()` from `learn.ts`;
  - answer 400 with a message on bad input;
  - refuse bodies over 512 KB (notes are text; this limit is plenty);
  - never log the body.
- `docs/decisions/platform.md`: one bullet "Belajar page (2026-12-10)": owner only; state in `settings`
  `learn:<userId>`; lessons are TS files in `apps/web/src/learn/<track>/`.

No new packages, no migration, no auth changes. Do not touch other views.

## Pure logic (`packages/shared/src/learn.ts`), with tests
- `type LearnState = { v: 1; done: Record<lessonId, isoDate>; quiz: Record<lessonId, { best: number; total: number }>;
  cards: Record<cardId, { box: 1..6; due: 'YYYY-MM-DD' }>; notes: Record<lessonId, string>;
  streak: { last: 'YYYY-MM-DD' | null; days: number }; drillBest: number }`.
- `emptyLearnState()`.
- `parseLearnState(x: unknown): LearnState`:
  - throws on a wrong shape;
  - clamps boxes to 1–6;
  - drops unknown keys;
  - each note is at most 20 000 characters.
- Leitner:
  - `LEITNER_DAYS = [1, 2, 4, 8, 16, 32]`;
  - `reviewCard(state, cardId, remembered: boolean, today)`: remembered → up one box (max 6), otherwise box 1. Due
    date = today + the days for the new box;
  - `addCards(state, ids, today)`: new cards go in box 1, due today; existing cards are left alone;
  - `dueCards(state, today)`: sorted by due date.
- `markDone(state, lessonId, today)`, `recordQuiz(state, lessonId, score, total)` (keeps the best),
  `touchStreak(state, today)`:
  - the same day → no change;
  - the next day → +1;
  - a gap → back to 1.
- `trackProgress(lessonIds, state)` → `{ done, total, pct }`; `nextLesson(lessonIds, state)` → the first lesson not done.
- `gradeQuiz(question, answer)` for `single`, `multi` (all and only the right ones) and `text` (trim,
  case-insensitive, any of the accepted answers; for IPs/masks compare normalised, e.g. `/24` = `255.255.255.0`).
- All dates are local `YYYY-MM-DD` strings passed in; the functions never read the clock (tests pass the date).

## IPv4 maths (`packages/shared/src/subnet.ts`), with tests
- Conversions:
  - `ipToInt`, `intToIp`;
  - `prefixToMask`, `maskToPrefix` (rejects non-contiguous masks);
  - `toBinaryOctets('192.168.1.10')` → `['11000000', …]`.
- `subnetInfo(ip, prefix)` → network, broadcast, first/last host, usable hosts, wildcard mask, class, private
  (RFC 1918), and the binary form with the split point.
- Edge cases: /31 (RFC 3021, 2 usable) and /32 (1 address) are correct, not negative.
- Test with known answers: 192.168.1.130/26, 10.0.0.0/8, 172.16.5.4/20, 200.1.1.1/30, /31, /32, plus bad input
  (`256.1.1.1`, `1.2.3`, `/33`).

## Lesson format (`apps/web/src/learn/types.ts`)
A `Lesson` has:
- `id` (`L0-2-binary-hex`), `level`, `title`, `minutes`, `summary`;
- `blocks: Block[]`;
- `cards: { id, front, back, hint? }[]`;
- `sources: { label, url }[]`.

`Block` is a union of:
- `hook {text}`, `analogy {title, text}`, `text {md}`;
- `figure {component, props?, caption}`, `table {head, rows}`, `compare {left, right, rows}`;
- `realworld {text}`, `lab {title, steps: {do, expect}[]}`, `mistake {items}`;
- `quiz {questions}`, `interview {lines}`.

Question kinds are `single`, `multi` and `text`, each with an `explain` for every option (or for the answer).
Text blocks use the existing `apps/web/src/markdown.ts` (it escapes HTML first — keep it that way; never use
`v-html` on anything that did not go through it). `figure.component` is a name looked up in a fixed map of the
learn components (no dynamic imports from strings).

## Pages
1. **Roadmap `/learn`**:
   - Header: "Belajar · Network", the streak (🔥 n hari), "Kad hari ini: n" (links to Review), and a "Sambung"
     button that opens `nextLesson`.
   - The levels as a vertical path: a card per level with its icon, title, subtitle, a progress ring, and its
     lessons (done ✓ / next ● / not yet ○).
   - Levels with no lessons yet show "Akan datang" and are greyed out.
   - Search box: searches lesson titles, summaries, card fronts and the owner's notes; results link to the lesson.
2. **Lesson `/learn/network/:id`**:
   - Title, level, minutes; a contents list (side on desktop, collapsible at the top on phones); the blocks.
   - Each block type has its own clear look: hook = big question, analogy = 💡 card, realworld = "Dalam setup kau"
     card, mistake = ⚠ list, lab = numbered steps with "expect" in mono, interview = 🎤 card with an English
     subtitle.
   - At the end: the quiz, then "Tandakan selesai". This marks the lesson done, adds its cards to Review and
     touches the streak.
   - Then Previous / Next.
   - **Nota aku**: a panel (side on desktop, a bottom sheet button on phones) with a textarea that autosaves 1 s
     after typing stops ("Disimpan ✓"). Markdown preview toggle.
3. **Review `/learn/review`**:
   - One card at a time; tap to flip (CSS 3D flip; plain swap if reduced motion).
   - Buttons "Tak ingat" / "Ingat"; a count left.
   - At the end, "Siap untuk hari ini 🎉" with the next due date.
4. **Saving**: the store loads the state once, applies changes locally at once, and PUTs it debounced (1 s). It
   shows "Tak dapat simpan, cuba lagi" with a retry if the PUT fails, and keeps a copy in `localStorage` so nothing
   is lost when offline. On load, if the server copy and the local copy differ, the newer one wins: add `savedAt`
   to the state, so the pure parser must accept it.

## Animations (Level 0)
All use `AnimStepper.vue`:
- a fixed-size stage (SVG, `viewBox`, scales to width);
- one caption per step;
- ▶/⏸, ◀ step, step ▶, ↺, speed 0.5×/1×/2×, and a step dots bar;
- keyboard: space = play/pause, arrows = step;
- with `prefers-reduced-motion`: no movement, just the steps.

Colours come from the design tokens only.

1. `BinaryConverter`:
   - 8 tappable bit switches (128…1), each lit when on, and the sum written out ("128 + 32 + 8 = 168").
   - Decimal and hex inputs both ways.
   - Mode "Cabar": a random number, set the bits.
2. `DeviceRoles`: 4 PCs, and a hub / switch / router to pick from.
   - Hub: the frame goes to every port.
   - Switch: it goes to one port (after learning).
   - Router: it goes to another network.
   - Captions explain each step.
3. `LinkQuality`: a pipe. Width = bandwidth, length = latency; dots travel with uneven gaps (jitter) and some fade
   out (loss). Sliders for each. A line explains why a video call cares about jitter but a download does not.

## Level 0 content (8 lessons, as in the roadmap)
- Follow the lesson rules in the roadmap: Malay explanations, English terms in **bold**, an analogy, a "Dalam setup
  kau" card where it fits, a quiz of 3–6 questions, 4–10 cards, an interview box, and 1–3 real sources.
- The facts must be correct; Claude checks every one. If you are not sure of a number (for example a cable's
  maximum length), use the standard (TIA-568, IEEE 802.3) and put it in `sources`.
- For "Dalam setup kau", these are the owner's real systems:
  - the office LAN with an iRIV (Raspberry Pi CM5) at `iriv.local`, found by mDNS;
  - Tailscale between his PC and the office PC;
  - a Cloudflare Tunnel in front of MyOfis;
  - an AWS server;
  - PM2 apps on ports like 8788 on his PC.

  Do not add IPs, passwords or tokens.

## Rules
- `docs/FRONTEND.md`: design tokens only, canonical Tailwind v4 classes, no `-[Npx]` spacing.
- Phone first: 390 px, no sideways scroll, tap targets ≥ 40 px. Light and dark both readable.
- Malay UI text on these pages (that is the owner's choice for learning). Code, comments and docs stay in English.
- No new packages, no migration. Never delete or move files. Do not `git commit`. Use a temp DB for anything that
  touches the hub; never the owner's `data/`.

## Check before you hand back
- `bun run typecheck`.
- `bun test packages/shared/test/learn.test.ts packages/shared/test/subnet.test.ts`, then the full `bun test`.
- `bun run --cwd apps/web build`.
- A hub test or script (temp DB) showing:
  - GET on an empty state;
  - PUT then GET returns the same state;
  - a bad body → 400;
  - a member (not owner) → refused the same way as `/health/flows`.
- `grep -rnE "\-\[[0-9.]+px\]" apps/web/src | grep -vE "text-\[|leading-\[|tracking-\["` prints nothing.
- Screenshots (outside the repo), desktop 1440 + phone 390, light + dark:
  - the roadmap;
  - a lesson with an animation part-way through;
  - the quiz after answering;
  - Nota aku;
  - Review with a card flipped.
- Write `tasks/gemini/090-report.md` (format in SUPERVISOR.md) and finish with `bun run verify --task 090`.

---

**Prompt for Gemini:**

```
Read tasks/gemini/090-learn-network-foundation.md and docs/learn/network-roadmap.md in the MyOfis repo and do
the whole task. Follow SUPERVISOR.md and docs/FRONTEND.md. Pure logic in packages/shared with tests; the hub
routes use ownerOnly and the settings table, no migration. Lesson facts must be correct and sourced.
Before handing back: typecheck, tests, build, and screenshots (desktop + 390 px, light + dark) saved outside the
repo. Write 090-report.md, run `bun run verify --task 090`. Do not git commit. Tell me when you are done.
```
