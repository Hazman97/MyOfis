# Task 100: Belajar · "Tanya Cikgu" AI tutor in every lesson

**Needs 090 reviewed first.** Read `docs/learn/network-roadmap.md` (section "Additions 2026-12-10") and
`apps/hub/src/kutipanAi.ts`: `resolveWorkspaceLlm`, the provider call and `recordKutipanTokens`.

## Build
1. **Hub route** `POST /api/learn/tutor`:
   - Guard: `ownerOnly`.
   - Body: `{ lessonId, mode: 'ask' | 'explain-again' | 'eli5' | 'quiz-me', question?, history? }`.
   - The LLM:
     - is the workspace LLM, resolved the same way as Kutipan's;
     - **reuse** `resolveWorkspaceLlm` and the call helper: move them to a small shared module
       (`apps/hub/src/llm.ts`) and import them from both places. Kutipan's behaviour and tests must not change;
     - tokens are recorded the same way as Kutipan's, under a `learn_tutor` label.
   - The lesson text is sent as context: the client sends `lessonId` only, and the hub loads the lesson from a
     **server-side copy**. Do not trust lesson text sent by the client. Plan this: either generate a JSON of all
     lessons at build time that the hub reads, or move the lesson files to `packages/shared`. Pick one, and explain
     the choice in the report.
   - System prompt:
     - a patient networking teacher;
     - answers in Malay with English terms in bold;
     - stays on networking;
     - says "aku tak pasti" rather than guessing;
     - short answers with one example;
     - for `quiz-me`: 3 questions, then checks the owner's answers.
   - Limits:
     - at most 30 requests per hour per user (a pure rate limiter with tests);
     - a question of at most 2 000 characters;
     - at most 10 history turns;
     - a 60 s timeout, using `freshFetch`.
   - No provider set → a clear 400 ("Set AI provider dalam Settings dulu").
2. **Lesson UI**: a "Tanya Cikgu" button opens a chat panel (side on desktop, bottom sheet on phones):
   - quick buttons "Terang cara lain", "ELI5", "Uji aku", and free text;
   - answers rendered with `markdown.ts`;
   - every answer has a small "Jawapan AI — semak dengan nota/sumber" label;
   - "Simpan ke Nota aku" appends an answer to the lesson's notes;
   - the conversation is kept in memory for the page only (not saved).

## Rules and checks
The same as 090. No real provider calls in tests: use a fake LLM base URL, as the Kutipan tests do. Never log the
question or the answer bodies.
- `bun run typecheck`; Kutipan's tests still pass; new tests for the route (owner only, rate limit, missing
  provider, fake LLM answer) and the rate limiter; the full `bun test`; `bun run --cwd apps/web build`; the `-[Npx]`
  grep.
- Screenshots: the tutor panel with an answer, on desktop and phone.
- `100-report.md`, then `bun run verify --task 100`.

**Prompt for Gemini:**
```
Read tasks/gemini/100-learn-ai-tutor.md and docs/learn/network-roadmap.md in the MyOfis repo and do the whole task
on top of 090. Reuse Kutipan's LLM resolver by moving it to apps/hub/src/llm.ts without changing Kutipan's
behaviour; ownerOnly, rate limit, fake LLM in tests, never log bodies. Typecheck, tests, build, screenshots
(desktop + 390, light + dark) outside the repo, 100-report.md, `bun run verify --task 100`. Do not git commit.
```
