# Task 077: the agents learn from how posts did

The owner's goal: grow his own creator account (TikTok affiliate) on autopilot. Cikgu Info (`explainer_daily`) and
Misi 1K (`tiktok_post`) choose topics and pillars blind today. After 045 (post performance) and 066 (affiliate
centre) exist, feed their numbers back so the agents choose what works, and send the owner one weekly report.

**Depends on 045 and 066.** Before you start, check that both are built and reviewed (their reports have a review /
"Fixes after review" section and QUEUE.md marks them done). If either is missing, write that in `077-report.md` and
**stop**. Do not build stand-ins for their data.

Scope: new pure `packages/shared/src/performance.ts` + tests; new `apps/hub/src/performanceDigest.ts`; the place in
`apps/hub/src/core.ts` where `#startRun` adds `input.facts` (same pattern as `briefingFacts` / `statusFacts`);
`apps/hub/src/telegram.ts` (report only); `packages/agents/src/{explainer,tiktok}.ts` prompt upgrades (follow
`BuiltinAgent.upgrade`: replace only an unedited older prompt); `docs/manual.html` (one section). Never commit.

## 1. Pure logic (`packages/shared/src/performance.ts`)
- `summarizePosts(posts, {now, days: 7})`: per post → views, likes, comments, shares, saves, watch-through when the
  platform gives it, plus affiliate clicks/sales when 066 links the post to a product. Group by `pillar` (from
  `meta.pillar`) and by hour of posting (KL).
- `pillarWeights(stats, {floor: 0.1})`: weights that sum to 1. Better median views per post → more weight. Every pillar
  keeps at least `floor`, so new pillars still get tried. A pillar with < 3 posts counts as average (not enough data).
- `bestHours(stats)`: up to 3 KL hours with the best median views, only when there are ≥ 10 posts in the window.
- `performanceFacts(summary)`: a short Malay text block, **numbers only from the summary**, ≤ 1,500 characters:
  top 3 and bottom 3 posts (title/hook, pillar, views), pillar weights, best hours, affiliate products that sold.

## 2. Feeding the agents
- `PerformanceDigest.factsFor(ws, accountId?)` builds the facts from the DB (045's tables, 066's tables), scoped
  to the job's room and, when the job has `input.tiktok_account`, to that account.
- `#startRun` appends them to `job.input.facts` for job types `explainer_daily`, `tiktok_post` and `content_week`
  (the stored job stays clean, like `daily_briefing`). No data → nothing added.
- Prompt upgrades (Cikgu Info V3, Misi 1K V4): "Read 'Prestasi minggu lepas' in the facts. Pick the pillar by the
  weights, unless the owner asked for a topic. Never invent numbers."

## 3. Weekly report to the owner
- Sunday 20:30 KL, once per week (`settings` `performance.report.sent` = ISO week), for the owner's workspace only,
  sent through the existing Telegram bot. Content = `performanceFacts` + one line per account (followers now vs.
  7 days ago when 045 stores it). No data → no message.

## Tests (each fails without the change)
- weights: sum to 1; floor kept; < 3 posts = average; deterministic for equal stats;
- `bestHours` empty under 10 posts;
- facts never contain a number that is not in the summary (scan the digits);
- `#startRun` adds facts only to the three job types and only from the job's room (a post in another room never
  shows up);
- the report is sent once per ISO week, and not at all when there is no data.

## Proof
`bun run verify --task 077` (from 076). Do not commit.
