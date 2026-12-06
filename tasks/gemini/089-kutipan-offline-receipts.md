# Task 089: Kutipan receipts sent while MyOfis is down are kept, and the admin ticks them later

Owner (2026-12-06): "bila MyOfis down, kalau ada orang hantar resit, admin boleh tick kat sistem." No receipt may be
lost because the hub, the runner or the PC was down; when the system is back, every missed receipt shows up in
"Perlu semak" for the admin to approve or reject.

Read first: `CLAUDE.md`, `tasks/gemini/SUPERVISOR.md`, `docs/kutipan.md`, `docs/decisions/platform.md` (WhatsApp /
Kutipan), tasks 057, 083, 084 and their reviews, `apps/runner/src/client.ts` (`#postWaHub`, `#attachWaBridge`),
`packages/tools/whatsapp/worker.mjs` (`handleIncoming`, `messages.upsert`), `apps/hub/src/kutipan.ts`
(`kutipanProcessedMessages` claim, `pending_review`, `decidePayment`, `#sendMemberDm`).

## Facts from the code (Claude, 2026-12-06)
- **Hub down, runner up:** `#postWaHub` tries 4 times over ~5 s, then the message is gone.
- **Runner/worker down:** on reconnect, missed messages may arrive as `messages.upsert` with `type: "append"`, and
  `worker.mjs:368` drops everything that is not `notify`.
- The hub already de-duplicates by `message_id` (`kutipanProcessedMessages`, atomic claim), so sending a message twice is
  safe. Keep that as the single de-duplication point.
- The worker already sends `ts` (the WhatsApp message time); the hub does not use it to spot late messages.

## Rules
- No Docker, no new packages unless needed (ask in the report first), no real WhatsApp in tests (fake transport/
  fake socket only), temp dirs, Gemini never commits. Do not touch `%LOCALAPPDATA%\MyOfis\whatsapp\bot`.
- The spool holds phone numbers and receipt images: **encrypt it at rest** with the same key/helper the worker uses for
  its auth state (or `SECRETS_KEY`-style AES-GCM already in the repo; no new crypto code if a helper exists), never log
  its contents, and delete each item as soon as the hub has it.

## Part A: runner spool (hub unreachable)
- When forwarding an incoming message fails with a network error, a timeout, a 5xx, or 403 "session is not open",
  write it to a spool folder `%LOCALAPPDATA%\MyOfis\whatsapp\spool\` (one encrypted file per message, named by time +
  message id). Permanent 4xx (400, 404, 413) are not spooled (log the reason).
- Drain the spool oldest first: on every `welcome` (reconnect) and every 60 s while items remain. Delete an item after
  a 2xx or a permanent 4xx. Keep it on network error/5xx/403-not-open.
- Limits: 500 items, 200 MB, 14 days. Over a limit: drop the oldest, count the drops, and report the count to the hub
  with the next state report so the owner is told (Telegram + Kutipan page banner).
- The runner reports `spool_count` with its WA state so the hub can show "N resit menunggu dari runner".

## Part B: worker catch-up (runner or PC was down)
- Check the Baileys version in `node_modules` and write down in the report how messages missed while offline are
  delivered (`notify` vs `append`, the `offline` flag). Then accept `append` messages too when **all** hold: the chat is
  a group the hub allows (the existing allowlist), not `fromMe`, and the message is ≤ 14 days old. Media download
  as now (a failed download sends the message without media; the hub then asks the admin to check manually).
- The hub de-duplication makes repeats safe; do not add a second de-dup in the worker beyond a small in-memory set
  for the same session.
- Document in `docs/kutipan.md`: a linked device that stays offline for ~14 days is logged out by WhatsApp, so a long
  outage still needs re-linking.

## Part C: hub handling of late messages
- A message is **late** when `received_at - ts > 10 minutes` (the hub's own clock vs the WhatsApp time), or when it
  came from the spool (`spooled: true` set by the runner).
- A late **receipt** (image/PDF):
  - always becomes `pending_review` (never auto-approved, even if the AI reading is confident), with
    `late: true`, the original sent time, the sender, and the AI-read amount/date as a hint;
  - **no per-receipt reply in the group** (avoids a flood after an outage) and no thank-you DM yet;
  - the payment date is the message time `ts`, not the arrival time.
- After a backlog (≥ 1 late receipt within 5 minutes), send the admin **one** summary per collection: "N resit masuk
  semasa sistem tutup (HH:MM–HH:MM). Sila semak di MyOfis → Kutipan → Perlu semak." Telegram + the existing admin
  WhatsApp route, inside the DM budget, `[UJIAN]` in test mode.
- When the admin ticks (approve) a late receipt: the same path as today (`decidePayment`), then the status list is
  refreshed once (batched), and the thank-you DM goes through `#sendMemberDm` (test mode, STOP, caps).
- Late **text**:
  - member "STOP"/"START": honoured (the newest by `ts` wins);
  - admin commands (e.g. `3 n`, approve/reject replies) older than 10 minutes: **ignored** with a log line and a note
    in the summary ("2 arahan admin lama diabaikan, sila buat semula"). Never replay a stale decision.
  - other member text: ignored as today.

## Part D: page
- "Perlu semak": a **"Masuk lewat"** badge, the original sent time ("dihantar 5 Dis, 14:05"), the receipt image, the
  AI hint, and the existing Lulus / Tolak / link-member actions. A filter chip "Lewat sahaja".
- Banner on the Kutipan page when the runner reports `spool_count > 0` or dropped items.

## Tests
- Spool: write on network error / 5xx / 403-not-open; not on 400/404/413; drain order; delete after 2xx; limits and the
  drop count; the encrypted file does not contain the phone number or the base64 in clear text.
- Worker: an `append` message in an allowed group within 14 days is forwarded; `fromMe`, non-allowed groups and
  > 14 days old are not (fake socket).
- Hub: a late receipt → `pending_review` + `late`, no group reply, payment date = `ts`; a confident AI read is still
  not auto-approved when late; one summary for a backlog of 5; the same message sent twice (spool + append) → one
  payment; stale admin command ignored; late STOP honoured; approve → thank-you DM via `#sendMemberDm`.
- End-to-end with the fake transport: stop the hub, send 3 receipts through the runner (they spool), start a new hub on
  the same DB, the runner reconnects, the 3 receipts appear in "Perlu semak" as late, nothing is posted to the group
  until the admin approves.

## Proof (`089-report.md`)
- `bun run verify` table, the Baileys finding from Part B, what was NOT run (no real WhatsApp).

## Prompt for Gemini
Read `tasks/gemini/SUPERVISOR.md` and `tasks/gemini/089-kutipan-offline-receipts.md`, then do task 089. Never commit.
Write `tasks/gemini/089-report.md` and stop.
