# Task 099: Belajar · daily reminder, exam countdown, study log

**Needs 090 reviewed first.** Read `docs/learn/network-roadmap.md` (section "Additions 2026-12-10"),
`apps/hub/src/briefing.ts` (`briefingFacts`), `apps/hub/src/telegram.ts` (`notify`), and how the hub runs other
daily timers (look at `canary.ts` / `evergreen.ts`; reuse that pattern, do not add a new scheduler library).

## Build
1. **Learner settings**, in `LearnState` (old states still parse):
   - `goal: { examDate: 'YYYY-MM-DD' | null; dailyMinutes: number; remindAt: 'HH:MM' | null }`;
   - `log: Record<'YYYY-MM-DD', minutes>`, last 400 days.
2. **Study log**: the lesson, review, tools, tickets and exam pages count active minutes. A minute counts when the
   tab is visible and there was input in the last 2 minutes; this is a pure helper with tests. Minutes are added to
   today's log.
3. **Roadmap header**:
   - the exam countdown ("CCNA: 47 hari lagi");
   - today's minutes against the goal, as a ring;
   - a 12-week heatmap of the log (like GitHub's);
   - a settings sheet for the exam date, daily minutes and reminder time.
4. **Morning briefing**:
   - add a `learning` part to `briefingFacts`, only for the owner's own room, read from `learn:<ownerId>`;
   - it holds: cards due today, the next lesson title, the streak, days to the exam, yesterday's minutes;
   - pure summariser in `packages/shared/src/learn.ts`, with tests;
   - Ketua's prompt gets one line telling it to mention this briefly when present (find where the briefing facts
     are given to the agent and follow that style).
5. **Daily Telegram reminder** at `remindAt` (owner only, if Telegram is set up):
   - The message, e.g. "📚 Belajar: 6 kad menunggu · sambung 1-7 Subnetting · 🔥 12 hari · CCNA 47 hari lagi", with
     a link to `/learn`.
   - Sent once per day; skipped if the owner already studied ≥ the daily goal before that time.
   - Tests use a fake clock and a fake Telegram (no real messages, per CLAUDE.md).

## Rules and checks
The same as 090. Owner only; no data from other users. Never send real Telegram messages in tests.
- `bun run typecheck`, the touched tests, the full `bun test`, `bun run --cwd apps/web build`, the `-[Npx]` grep.
- Screenshots: the roadmap header with the countdown and heatmap, and the settings sheet.
- `099-report.md`, then `bun run verify --task 099`.

**Prompt for Gemini:**
```
Read tasks/gemini/099-learn-reminders-goals.md and docs/learn/network-roadmap.md in the MyOfis repo and do the whole
task on top of 090. Reuse the hub's existing timer pattern, briefingFacts and telegram.notify; fake clock and fake
Telegram in tests. Typecheck, tests, build, screenshots (desktop + 390, light + dark) outside the repo,
099-report.md, `bun run verify --task 099`. Do not git commit.
```
