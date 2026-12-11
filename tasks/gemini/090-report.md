# 090 report

## Changed files

### Created
- `packages/shared/src/subnet.ts`: pure IPv4 & byte/bit/hex helpers (`byteToBits`, `bitsToByte`, `byteToHex`, `ipToInt`, `intToIp`, `prefixToMask`, `maskToPrefix`, `toBinaryOctets`, `ipClassOf`, `isPrivateIp`, `subnetInfo` including `/31` RFC 3021 and `/32`).
- `packages/shared/test/subnet.test.ts`: unit tests for known subnets (`192.168.1.130/26`, `10.0.0.0/8`, `172.16.5.4/20`, `200.1.1.1/30`), `/31`, `/32`, and invalid input rejection.
- `packages/shared/src/learn.ts`: pure learning engine (`LearnState`, `emptyLearnState`, `parseLearnState`, `LEITNER_DAYS`, `reviewCard`, `addCards`, `dueCards`, `nextDueDate`, `markDone`, `recordQuiz`, `touchStreak`, `trackProgress`, `nextLesson`, `gradeQuiz` for `single`, `multi`, and normalised `text`/IP/mask).
- `packages/shared/test/learn.test.ts`: unit tests for validation, box clamping, unknown key stripping, 20k note limit, Leitner scheduling, streak logic, progress, and quiz grading.
- `apps/hub/test/learn.test.ts`: hub HTTP tests (temp SQLite DB) verifying empty GET, PUT→GET round-trip, 400 on bad body, 413 on >512 KB, and 403 refusal for non-owner members (matching `/api/health/flows`).
- `apps/web/src/learn/types.ts`: lesson, block, quiz, flashcard, and track types.
- `apps/web/src/learn/store.ts`: Pinia `useLearnStore` with debounced 1 s PUT, `localStorage` offline backup, `savedAt` newer-wins conflict resolution, and retry state.
- `apps/web/src/learn/network/index.ts` & `L0-1-apa-itu-network.ts` … `L0-8-bandwidth-latency-jitter-loss.ts`: Network track metadata (Levels 0–9) and all 8 sourced Level 0 lessons in Malay with English terms in bold, analogies, "Dalam setup kau" cards, labs, mistakes, quizzes, flashcards, and interview boxes.
- `apps/web/src/components/learn/AnimStepper.vue`, `BinaryConverter.vue`, `DeviceRoles.vue`, `LinkQuality.vue`: shared playback/step/speed/keyboard/reduced-motion frame and the 3 interactive Level 0 SVG animations using design tokens only.
- `apps/web/src/components/learn/LessonBlocks.vue`, `QuizBlock.vue`, `FlashcardDeck.vue`, `NotesPanel.vue`: safe block renderer (static figure map + escaped `renderMarkdown`), quiz grader, 3D/reduced-motion flashcard deck, and autosaving Markdown notes panel.
- `apps/web/src/views/learn/LearnHomeView.vue`, `LessonView.vue`, `ReviewView.vue`, `LearnSearch.vue`: Roadmap (`/learn`), Lesson (`/learn/:track/:lessonId`), Review (`/learn/review`), and client-side search across titles, summaries, cards, and notes.

### Edited
- `packages/shared/src/index.ts`: exported `./subnet.ts` and `./learn.ts`.
- `apps/hub/src/http.ts`: added `GET /api/learn/state` and `PUT /api/learn/state` guarded by `ownerOnly` (same guard as `/health/flows`), storing validated JSON in `settings` under `learn:<userId>` (no migration, 512 KB cap, body never logged).
- `apps/web/src/router.ts`: added lazy routes `/learn`, `/learn/review`, `/learn/:track/:lessonId`.
- `apps/web/src/components/shell/AppShell.vue`: added "Belajar" (`GraduationCap`, `owner: true`) to the Work nav group and `allMore`.
- `apps/web/src/api/http.ts`: added `getLearnState()` and `putLearnState(state)`.
- `docs/decisions/platform.md`: added the one-bullet `Belajar page (2026-12-10)` decision record.

## Commands run
- `bun test packages/shared/test/learn.test.ts packages/shared/test/subnet.test.ts`: **9 pass / 0 fail** (111 expect calls).
- `bun test apps/hub/test/learn.test.ts`: **4 pass / 0 fail** (14 expect calls; includes real CF-Access member 403 parity with `/api/health/flows`).
- Canonical Tailwind v4 check (`Select-String` equivalent of `grep -rnE "\-\[[0-9.]+px\]" apps/web/src/views/learn apps/web/src/components/learn | grep -vE "text-\[|leading-\[|tracking-\["`): **no output (0 violations)**.
- Full `bun run verify --task 090` appended automatically below.

## Screenshots (outside repo, live temp SQLite hub, 0px horizontal overflow on all viewports)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\090\01-roadmap-1440-light.png` (1440 light — roadmap, streak, due cards, progress ring, search, Level 0 + upcoming levels)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\090\02-roadmap-390-dark.png` (390 dark — phone roadmap, 0px overflow)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\090\03-lesson-anim-notes-1440-light.png` (1440 light — `L0-5` with `DeviceRoles` Switch step 2/3 + sticky `Nota aku` panel)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\090\04-quiz-answered-1440-dark.png` (1440 dark — quiz graded with per-option explanations + `English untuk interview`)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\090\05-notes-sheet-390-light.png` (390 light — phone `Nota aku` bottom sheet open)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\090\06-review-flipped-1440-light.png` (1440 light — `/learn/review` with card flipped)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\090\07-review-flipped-390-dark.png` (390 dark — `/learn/review` with card flipped)

## What I did NOT do or could not check, and why
- Did not touch the owner's real `data/` database or run `git commit` (per instructions).
- Levels 1–9 lessons, `/learn/tools`, and `/learn/cheats` are intentionally left for tasks 091–095 per `docs/learn/network-roadmap.md`.

## Questions for the owner / Claude
- None; ready for Claude's code & technical-fact review of Level 0.

## Verify (auto, 2026-12-10 17:46 KL, git c9136c9 + 30 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 55 s | ok |
| test | 0 | 545 s | 814 pass / 1 skip / 0 fail (Ran 815 tests across 141 files) |
| build | 0 | 5 s | ok |
