# Review 084: Kutipan go-live safety (Claude, 2026-12-05) — FAIL

Done: migration 0020 (journaled, matches schema), `introMessage`, `parseConsentCommand`, `canDmMember`,
`isInFirstWeek`, room-scoped intro route, STOP/START, `test_mode` default true, `[UJIAN]` prefixes, "Perlu semak" list
and banner, docs and checklist.

## High
- **H1. Deferred reminders bypass test mode, STOP and the first-week cap.** Deferred items store the member's real
  phone (`kutipan.ts:2319, 2337, 2344`); the hourly drain (`:2223-2236`) sends them straight with
  `transport.sendText(userJid(d.phone))`: no test-mode routing, no `canDmMember`/opt-out, no first-week budget, no
  `#recordDailyDm`. A test-mode collection with > 20 unpaid members, or a deferral after the 20/hour target limit,
  sends real un-prefixed DMs to real members an hour later; a member who sent STOP still gets one.
  Fix: store `member_id` + `collection_id` in the deferred entry and drain through `canDmMember` + `#sendMemberDm`
  (re-planned at drain time); drop entries whose collection is now in test mode/paused. Tests for all three cases.

## Medium
- **M1. The go-live guard blocks safety switches.** `turningLive` (`kutipan.ts:751-756`) is true whenever the PATCH
  carries `options.test_mode === false`; the page always sends all options (`KutipanView.vue:203`). An existing live
  collection without an account cannot even turn `dm_reminders` off. Refuse only on a real transition (from test mode
  or disabled → live).
- **M2. Test-mode DMs can go to the wrong person** (`kutipan.ts:246-257`): a member room's test DMs go to the hub
  owner; with no 071 number they go to the first admin. The test seeds `wa.self` as `{target}` (wrong shape; the
  schema uses `numbers`), so it only passes via the fallback. Owner room → `wa.self.numbers`; member room → that
  room's admin. Fix the test seed.

## Low
- **L1.** A DM bundling test-mode and live collections goes wholly to the owner (`kutipan.ts:2324-2329`). Plan
  test-mode items separately.
- **L2.** `owner.name` does not exist, so the intro always says "milik admin" (`kutipan.ts:315`); the intro route
  re-posts and resets `intro_sent_at` on every call (restarting the first-week window) and posts while paused. Use the
  real room/owner name; 409 if already sent unless `force`; refuse while paused/disabled.
- **L3.** QR image captions are not prefixed `[UJIAN]` in test mode (`kutipan.ts:1179`).
- **L4.** `decidePayment` (`kutipan.ts:950-1010`) does not check `status === "pending_review"`: a stale "Perlu semak"
  page can flip a payment already decided on WhatsApp. Return 409.

Append "## Fixes after review" to `084-report.md`.
