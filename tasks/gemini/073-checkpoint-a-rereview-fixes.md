# Task 073: CHECKPOINT A re-review fixes (047/048 bulk + queue, 040 public reserve)

Read `CLAUDE.md`, `tasks/gemini/SUPERVISOR.md`, `047-048-review.md` and the "Fixes after review (2026-12-04)"
sections of `047-report.md` / `048-report.md` first. Claude re-checked your fixes on 2026-12-04: every earlier High
is fixed, but the fixes added the problems below. Fix **all** of them, each with a test that fails without the fix.
Scope: `apps/hub/src/{studio,core,content,social,publicHd}.ts`, `packages/tools/src/comfy.ts`, their tests, and
QuickPost/Drafts views if needed. No real posting. Never commit.

## High
**H1. Approving a bulk AI-caption set posts every video at once.** AI-caption drafts stay pending (good), and
Telegram gets a "Lulus semua" card (telegram.ts:112-125, studio.ts:~1201). But `decideDraftSet` (core.ts:~411-418)
does not know the batch's `when: queue | daily` choice. The drafts have no `publish_at` / `proposed_publish_at`, so
it calls `afterApprove` on each, so 20 videos go out to one account right now. DraftsView set approve does the same.
Fix: store the batch's posting intent on each draft (e.g. `meta.bulk_when` + batch id, or a proposed time) and make
single and set approval honour it (queue → `queueDraft` on the draft's account; daily → the planned time). Test:
bulk of 3 with AI captions + `queue`; "Lulus semua" → 0 posts made, 3 drafts queued in distinct slots.

## Medium
**M1. Empty-body draft breaks set approval partway.** `decideDraftSet` / `scheduleDraftSet` (core.ts:~411, ~448)
call `decideDraft` without try/catch, and `decideDraft` throws 400 on an empty body (content.ts:~276). Earlier
drafts get posted, the rest can never be approved together. Fix: skip empty-body drafts and return
`empty_body_count` (like `past_time_count`); Telegram + DraftsView mention it.

**M2. Retry overwrites newer batch state.** `retryBulkItem` reads the batch, awaits ffprobe (studio.ts:~1319), then
saves its stale copy (~1323/1330), wiping a caption-job update that landed meanwhile. Fix: re-read the batch after
every await before writing (or update only the one item). Test with a slow fake probe.

**M3. Quick Post now fails in rooms without TikTok Poster.** `#pickQuickPostAgent` (studio.ts:~576) is also what
sets `agent_id` on plain Quick Post / Bulk drafts (~599, ~697, ~966, ~1224), and lost its fallback. Built-ins are
seeded in HQ only, so a room or personal workspace returns 409 where it used to work. Also the fallback slug is
wrong: `"social-manager"` → the real slug is **`"pengurus-sosial"`** (packages/agents/src/socialManager.ts:81).
Fix: strict pick (tiktok-poster → pengurus-sosial, enabled, same room) only for `caption_only` jobs; owner-typed
drafts keep the old fallback. Test both, using the real slugs. Also: do not send the agent's MCP servers to
`caption_only` jobs (core.ts:~1381), and assert the caption job's tool list = `skills_list` + `skill_view` only.

**M4. Ghost pending draft after the rollback delete.** studio.ts:~1274 hard-deletes a draft after `draft.created`
was emitted, so the reducer's pending count stays too high forever (events replay). Fix: mark it rejected through
the normal path (emits `draft.decided`), or queue before emitting. Test the reducer count after a forced queue failure.

**M5. Cancelled-while-queued HD job stalls the batch.** Cancelling an HD job that has no run yet goes through
core.ts:~267-270 and never reaches `#afterRun` → `afterHdFailed`, so the item stays `compressing`, holds one of the
2 HD slots, and the page polls forever. Fix: call the same failure hook from that path. Test it.

## Low
**L1.** `scheduleDraft` and swap-schedule (content.ts:~307, ~332) must clear `meta.queued`, otherwise "Rapatkan
queue" moves a hand-moved draft back. Note in the report that drafts queued before this change have no flag.
**L2.** `cleanupStaleComfy` now runs without waiting (comfy.ts:~550) and its `finally` can delete the pid file of a
ComfyUI started in that 1.5 s window. Only remove the pid file if it still holds the pid you checked.
**L3.** `bulkQuickPost` hashes up to 20 files inside the request (Cloudflare cuts at 100 s). Hash in the background
after creating the batch, or refuse a second batch with the same file set made in the last 10 minutes. Pick one,
test it.
**L4.** `#maybeNotifyBulkSet` is not called on the owner-typed caption path (studio.ts:~1145-1147), so the set card
may never be sent. Call it there too.
**L5 (040 #4).** The public HD output reserve uses a fixed 10 Mbit/s (publicHd.ts:~129-136). Use the target's
`max_mbps` from `hdPlan` (30 TikTok, 25 Story/feed).

**L6 (054 leftover).** `packages/shared/src/triggers.ts` imports `node:crypto`, and the web bundles shared (Vite
warns "externalized for browser compatibility"). Move the Node-only part to `packages/shared/src/node/` with its own
`exports` entry, as was done for `node/pm2` and `node/offsiteCrypto`; keep pure helpers in shared.

## Proof
`bun run typecheck`, full `bun test`, `bun run --cwd apps/web build`: paste the real totals. Append
"## Fixes after re-review (073)" to `047-report.md`, `048-report.md` and `040-report.md` (L5), listing each id,
the change and the test name. Do not commit. Then **stop**.
