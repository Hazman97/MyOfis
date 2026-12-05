# Task 084: Kutipan go-live safety (before real members)

The owner wants to invite real members to Kutipan. Four gaps found by Claude on 2026-12-05. Do this **after 083**
(same files). Read first: `CLAUDE.md`, `docs/FRONTEND.md`, `docs/kutipan.md`, `docs/decisions/platform.md` (Kutipan),
`apps/hub/src/kutipan.ts`, `packages/shared/src/kutipan.ts`, `packages/tools/whatsapp/worker.mjs`,
`apps/web/src/views/KutipanView.vue`, and the tasks 057, 057-review-3 and 083.

Context: the bot runs on an unofficial WhatsApp client (Baileys) on the owner's spare SIM. Members who get DMs from
an unknown number and press "Report" can get that number banned. During the owner's own test the bot already sent
real DMs to a second member.

## 1. Introduce the bot and respect "STOP" (ban risk)
- **Intro message.** `POST /api/kutipan/collections/:id/intro` sends one group message (template in
  `packages/shared/src/kutipan.ts`, pure, tested). It says:
  - this number is the collection bot of {owner name from settings or "admin"};
  - save the number;
  - send receipts here in the group;
  - reply STOP in DM to stop reminders.
  Record `options.intro_sent_at`. The page shows **Hantar pengenalan bot** until it has been sent.
- **DM consent.** A member gets DM reminders / thank-you DMs only when one of these is true:
  - `options.intro_sent_at` is set **and** the member has not opted out;
  - the member has written to the bot before.
  Store `dm_opt_out` (bool) and `dm_seen_at` (text) per member. A migration is needed: hand-write `0020_*.sql`
  with `ALTER TABLE … ADD COLUMN` and a journal entry; read `docs/decisions/core.md` first; never use
  `db:generate`.
- **STOP / START.** A DM of `STOP` (also `berhenti`, case-insensitive) sets `dm_opt_out`. The bot replies once:
  "Okay, tiada lagi peringatan DM. Group masih dikemas kini. Hantar START untuk sambung." `START` clears the flag.
  The admin DM commands are unchanged.
- **First-week limit.** For 7 days after `intro_sent_at`, cap the bot's DMs at 20 a day across all collections,
  on top of the existing budget. After that the normal budget applies.
- Tests:
  - no DM before the intro;
  - a DM after the intro;
  - STOP → no DM and one confirmation;
  - START → DMs again;
  - the first-week cap.

## 2. Test mode
- Add `options.test_mode` (default **true for new collections**, false for existing ones).
- While it is on:
  - every DM goes to the owner's own WhatsApp (the 071 self-send target), prefixed `[UJIAN → {member name}]`;
  - group messages start with `[UJIAN] `;
  - Telegram copies say `(ujian)`.
- The page shows a yellow banner "Mod ujian: DM pergi ke kamu sahaja" and a switch **Buka untuk ahli sebenar**,
  with a confirm dialog listing the members who will start getting DMs.
- Tests:
  - test mode routes a reminder to the owner, not to the member;
  - switching it off sends to the member.

## 3. No go-live without a payment account
- `PATCH` refuses `enabled: true` with `test_mode: false` when the collection has no `pay_accounts` (083) and an
  empty `payee_line`. Return 400 "Tetapkan akaun bayaran dulu".
- The page disables the switch with the same text.
- Test.

## 4. "Perlu semak" list in the page
The page shows only a count. Add a section in the card, shown when the count is > 0. It lists pending payments,
newest first, each with:
- the receipt thumbnail (existing upload route; tap → full size), amount, date, sender (masked phone or member name)
  and the reason in Malay (e.g. "penerima tidak sepadan", "resit sama dengan sebelum ini", "pengirim tak dikenali");
- buttons **Sah**, **Tolak**, and, for an unknown sender, **Ini ahli…** (pick an active member; this links the
  sender's LID/phone to that member the same way the Telegram `3 n` reply does in 083). Use the existing
  `/payments/:paymentId/decide` route; extend it for the member link.

Telegram and the page must stay in step: deciding in one makes the other's reply a no-op (already idempotent: keep
it).

Tests: list content, decide from the page, link-to-member, another room refused.

## Rules
- No real WhatsApp in tests (the `NODE_ENV=test` guard stays). Gemini never commits.
- No real names, phone numbers, account numbers or QR codes from the owner's screenshots in the repo; use fakes.
- 390 px, light and dark, tap targets ≥ 40 px, casual Malay, design tokens only.
- Record the decisions in `docs/decisions/platform.md`. Add a "Sebelum guna dengan ahli sebenar" checklist to
  `docs/kutipan.md`: intro sent, account set, test mode off, review list empty.

## Proof (`084-report.md`)
- `bun run verify` table, and the `[wa-worker]` grep count (0).
- Screenshots (outside the repo): test-mode banner, "Perlu semak" list with a seeded receipt, 390 px dark + 1440 light.
- State plainly what was NOT run.
