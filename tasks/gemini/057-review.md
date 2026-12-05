# 057 review (Claude, 2026-12-05): FAIL — core not wired, redo the missing parts

The data model, matching rules, option switches, pause handling, masking in logs and the 1:1 send guard are good.
Targeted tests pass (kutipan 11/11, leftovers 2/2). But the bot cannot work in production: most of Part A, C, E and
the scheduler are only called from the test. Fix all items below. Append notes to `tasks/gemini/057-report.md` under
"## Fixes after review". Do not commit. Use temp DBs and the fake WhatsApp transport in tests; never a real number.

**Stop-gap already done by Claude:** every `/api/kutipan` and `/api/kutipan/*` route is now `ownerOnly`
(`apps/hub/src/http.ts`, the owner-only path list). Keep it that way until item 2 is done and tested. Then you may open
the room-scoped routes to members again.

## High
1. **Nothing is wired.** `hub.kutipan.transport`, `readReceipt`, `parseAdminCommand`, `handleIncoming`,
   `runReminders`, `runMonthlySummaries`, `purgeOldReceipts` and `syncAllowlist` are set or called only in
   `apps/hub/test/kutipan.test.ts`. Build these:
   - **Runner ↔ hub bridge.** The runner subscribes to `NodeWaWorker.onMessage` (`packages/tools/src/whatsapp.ts`)
     and forwards only messages from enabled groups and allow-listed DMs to the hub (a runner route with a token check).
     The hub transport sends `send_text` / `react` / `pin` / `edit_text` back through the runner.
   - **Listening worker.** No 10-minute idle stop while any collection is enabled. If the worker is logged out, send
     one Telegram alert to the owner.
   - **Receipt media.** Image or PDF bytes are saved as a room upload through the bridge.
   - **Receipt reader (Part C).** Use vision on the agent's provider for images. Use `unpdf` text for PDFs, and render
     the first page for scanned PDFs. If the reader fails it returns all-null, and the receipt goes to review.
   - **Admin command parser (Part E).** An LLM parse with a strict zod schema. Keep the current regex fast-path
     first.
   - **Scheduler ticks** in `server.ts`:
     - reminders hourly in the 09:00–21:00 Malaysia window;
     - the monthly summary on the 1st;
     - purge daily;
     - the new period created on the 1st, not lazily;
     - deferred reminders really spread over the next hours, not just counted.
   - A fake-transport end-to-end test: a group message comes in → the hub matches it → a react plus a list update go
     out. An admin DM command works the same way. A message from a non-enabled group never reaches the hub.
2. **Data leak to room members** (`http.ts` `GET /kutipan`, `GET /kutipan/groups`).
   - `hub.whatsapp.status()` returns the live login `qr` and pairing `code`. A member scanning it links the bot to
     their account. Strip `qr` and `code` for non-owners.
   - `listGroups` returns every group with participants' full numbers. Mask the numbers server-side. Non-owners see
     only groups already used by their room's collections.
   - Tests: a member gets no qr/code, gets masked numbers only, and cannot see another room's groups.

## Medium
3. **Ambiguous-collection reply is lost** (`kutipan.ts` `#handleAdminReviewReply`). Handle choice N →
   `candidate_collection_ids[N-1]` and re-run matching. Every review, including `unknown_sender` with
   `admin_review_dm` off, creates a `pending_review` payment row so it shows on /kutipan and can be resolved on the
   web. Test both cases.
4. **No duplicate guard.** Store processed `message_id`s (unique in the DB) and return early on a redelivery. Test: the
   same message twice gives one row and one react, and no ❓ over the earlier ✅.
5. **Every photo counts as a receipt.** If the reader finds nothing (no amount, no ref, no status), remove the ⏳
   (`react ""`), delete the upload and send no admin DM. Test with a non-receipt image.
6. **"3 = sah untuk bulan depan" also pays this month** (`decidePayment`). Move the payment to next month's period
   (create the period if needed). Do not set this month to paid. Test it.
7. **Members can target any group or number** (`create`/`update`).
   - `group_jid` must be a group the bot is in and not used by another workspace.
   - Admin and member numbers must be participants of that group. The owner may override.
   - `syncAllowlist` only allow-lists numbers that passed these checks.
   - Test: a cross-room group and a random number are both rejected.
8. **Rate limits.**
   - Use one per-number limiter covering `send_text`, `react`, `pin`, `edit_text` and the 071 `send`.
   - Persist it (a file in the worker data dir is fine) so a restart does not reset it.
   - The hub checks the budget before any send.
   - `flushStatusList`: clear the dirty flag only after a successful send.
   - Test the limiter and the dirty flag.
9. **Purge.** Delete the file on disk too. Also purge receipt uploads that have no payment row (review / ignored),
   using the same age rule. Schedule it (item 1).

## Low
10. The ⏳ reaction should use the matched collection's `group_react`, not `cols[0]`'s.
11. `send_list` with the list switch off: tell the admin it is off, not "telah dihantar".
12. Review reply without a quote: pick the newest **open** review, not the newest review.
13. With `merge_reminders` off, still send at most one reminder DM per person per day. Hold the rest for the next day.
14. Web "remove member" deactivates, the same as the DM "buang". Never hard-delete payment history.
15. Before-due reminders must also fire when `due_day ≤ 3`: create the period early enough, or fire from the last
    days of the previous month.

## Proof
- Use real fixtures: render the receipt fixtures with `design_render`, or with the browser worker as PNG plus one
  text PDF. Use them in the reader test with a fake vision provider.
- Take 360 px screenshots of /kutipan: the owner view and the member view (masked).
- Full `bun run verify` passes. Paste the summary.
- Pin is not tested against real WhatsApp: say so in the report and do not claim it works.
