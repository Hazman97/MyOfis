# Task 097: Belajar · Placement test, CCNA mock exam, weak spots

**Needs 095 reviewed first** (the mock exam draws on every level). Read `docs/learn/network-roadmap.md` (section
"Additions 2026-12-10") and the earlier code.

## Build
1. **Question bank** `apps/web/src/learn/network/bank/*.ts`:
   - at least 300 questions, each tagged with a CCNA 200-301 v1.1 domain:
     - Network Fundamentals 20 %;
     - Network Access 20 %;
     - IP Connectivity 25 %;
     - IP Services 10 %;
     - Security Fundamentals 15 %;
     - Automation & Programmability 10 %;
   - each question also has the lesson id it belongs to, and a difficulty from 1 to 3;
   - question types: `single`, `multi`, `text`, and `order` (put steps in order, e.g. DORA). Add `order` to
     `gradeQuiz`, with tests;
   - written in English (the real exam is in English), with a Malay `explain`;
   - original questions only: no copying from dumps or paid banks.
2. **Pure logic** in `packages/shared/src/learn.ts` (with tests):
   - `buildExam(bank, { count, weights, seed })`: picks by domain weight, no repeats, seeded;
   - `scoreExam(exam, answers)` → total %, per domain %, and the wrong question ids;
   - `placementResult(answers)` → the lessons to mark as "boleh skip" (a separate `skipped` map, not `done`);
   - `weakSpots(state)` → lessons ranked by recent wrong answers. Add
     `mistakes: Record<questionId, { lessonId, count, last }>` to `LearnState`; old states still parse.
3. **Pages:**
   - `/learn/placement`: 30 questions, about 15 minutes, across Levels 0–4. The result shows which levels to skip
     and which to start, and asks before marking anything.
   - `/learn/exam`:
     - Setup: a full mock (100 questions, 120 minutes) or a short mock (30 questions, 35 minutes), plus a domain
       filter.
     - Exam screen: a timer, a question grid, "flag for review", no going back after submit.
     - Result: total and per-domain bars against a 82.5 % "selesa" line. Mention that Cisco does not publish a pass
       mark, so this line is a study target, not the real cut-off.
     - Every wrong answer has an explanation and a link to its lesson.
     - The history of past mocks is kept in the state, last 20.
   - "Ulang kaji kelemahan" card on the roadmap: the top 5 weak lessons from `weakSpots`, each with a "latih 5
     soalan" button that runs a short quiz from those lessons.
   - Wrong answers in lesson quizzes also count as mistakes.

## Rules and checks
The same as before. Claude checks a sample of at least 60 questions, so every answer must be defensible from the
lesson or a cited source.
- `bun run typecheck`, `bun test packages/shared/test/learn.test.ts`, the full `bun test`, `bun run --cwd apps/web
  build`, the `-[Npx]` grep.
- Add a test that every bank question has a valid domain and lesson id, and that answer indexes are in range.
- Screenshots: the placement result, the exam mid-way, the exam result, the weak-spots card.
- `097-report.md`, then `bun run verify --task 097`.

**Prompt for Gemini:**
```
Read tasks/gemini/097-learn-placement-mock-exam.md and docs/learn/network-roadmap.md in the MyOfis repo and do the
whole task on top of 090–095. Original questions only, tagged by CCNA domain; pure logic with tests. Typecheck,
tests, build, screenshots (desktop + 390, light + dark) outside the repo, 097-report.md,
`bun run verify --task 097`. Do not git commit.
```
