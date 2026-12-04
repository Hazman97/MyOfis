# Review 074: daily infographic videos (Claude, 2026-12-05)

The two-step flow is there and the tests cover it: script draft (no render), owner edit, approve → one direct
`explainer_video` job, video draft, approve → queue, reject with feedback (max 3 rounds), Telegram card and reply
feedback, and the TTS-down note. Fix the items below, each with a test that fails without the fix.
Scope: `apps/hub/src/{core,http,studio,telegram,social}.ts`, `apps/runner/src/runtimes/direct.ts`, and their tests.
Never commit.

Note: you did 074 before 073. 073 H1 must **reuse** `meta.bulk_when` and the queue branch you added in
`decideDraftSet`, `/drafts/:id/decide` and Telegram. Do not add a second mechanism.

## High
**H1. A `video_script` draft can be posted to TikTok without a video.**
- Script drafts are `platform: "tiktok"` with `social_account` set, so `hub.canPublish()` returns true for them.
- `placementCheck` also skips the video check for `kind: "video_script"` (social.ts:~216).
- So these paths would send the script to Zernio:
  - `POST /api/drafts/:id/schedule`;
  - `POST /api/drafts/:id/queue`;
  - `POST /api/drafts/:id/publish`;
  - `decideDraftSet` / `scheduleDraftSet`;
  - `POST /drafts/:id/decide` with `publish_at`: the check passes, and `decideDraft` stores `publish_at` on the script, so `publishDue()` posts it later.

Hiding the buttons in DraftCard is not enough.

Fix:
- `canPublish()` returns false for `kind === "video_script"`.
- `social.post()` refuses that kind.
- The `video_script` branch of `/decide` answers 400 when `publish_at` is sent.

Test: each of those routes on a script draft → 400 or no-op, with 0 fake Zernio calls.

## Medium
**M1. `retry-render` does not check the draft's state.**
- `POST /api/drafts/:id/retry-render` → `startExplainerVideo(id, ws, {retry: true})` renders a script that is still pending or was rejected. That breaks "nothing is rendered until the script is approved".
- It also starts a second job while the first is still queued or running.

Fix:
- Allow it only for status `approved` / `edited`.
- Answer 409 when `meta.render_job_id` points to a job that is queued, assigned or running.

Test both cases.

**M2. Telegram reply-as-feedback is lost after a hub restart.**
- `#scriptCardMessages` lives only in memory. After a restart, a reply to an old script card falls through to the normal chat path and goes to the current chat agent as a normal message.
- Fix: persist `message_id → draft id`, either as a small `settings` map (cap 200) or as `meta.tg_message_id` on the draft, and look it up there.
- Test: a new `TelegramBot` instance on the same DB still treats the reply as feedback.

**M3. The model can switch off every fact rule with `pasted: true`.**
- `save_script_draft` takes the model's `ExplainerScript` as it is.
- With `pasted: true`, `validateNumbersInFactSheet` and the trend rule are skipped. A script with made-up numbers then reaches the owner looking verified.
- `pasted` is meant only for scripts the owner pastes in (029).

Fix: `save_script_draft` always stores and validates the script with `pasted: false`. Only the owner's override at approve time may mark it.

Test: a script with an unsourced number and `pasted: true` is refused.

## Low
**L3.** `validateExplainerFacts` does not read the caption.
- Run the money, health and blocked-topic checks on `caption` too. `save_script_draft` should pass it as an extra text, for example `validateExplainerFacts(script, {extraText: caption})`.
- Require the caption to end with a `Sumber:` line (task §2).
**L1.** In `direct.ts`, a failed `video_hd` step is ignored silently, and the raw render is used.
- Keep that fallback, but return `hd_failed: <reason>` in the JSON output.
- `afterExplainerVideo` adds it to the video draft's notes, like the TTS note.

**L2.** A Telegram text-reply reject skips `hub.afterReject()`. The web path calls it, so call it here too for consistency.

## Proof
`bun run typecheck`, full `bun test`, `bun run --cwd apps/web build`: paste the real totals.
Append "## Fixes after review" to `074-report.md`. Do not commit. Then **stop**, and do 073 next.
