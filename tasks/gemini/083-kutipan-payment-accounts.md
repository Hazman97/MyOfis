# Task 083: Kutipan payment accounts (several accounts + QR) and polish before real users

The owner tested Kutipan in a real group on 2026-12-05 before inviting real members. Three things came out:
1. The list said "Bayar ke: (sila tetapkan akaun bayaran)" and there is **no place to set it after the collection is
   created** (`payee_line` is only on the create form).
2. He wants to give **an account number, a DuitNow/bank QR, or both**, and sometimes **two accounts** (e.g. his and
   his wife's).
3. His own receipt came in as "unknown sender" with a raw LID in Telegram. Claude already fixed the matching
   (worker resolves LID → phone, hub remembers the LID; test `apps/hub/test/kutipan-lid.test.ts`). Do not undo it.

Read first: `CLAUDE.md`, `docs/FRONTEND.md`, `docs/kutipan.md`, `docs/decisions/platform.md` (Kutipan),
`apps/hub/src/kutipan.ts`, `packages/shared/src/kutipan.ts`, `apps/web/src/views/KutipanView.vue`.
Do this **after** `057-review-3.md` (same files).

## Part A: data + hub (logic + tests first)
1. **Payment accounts.** Add `options.pay_accounts` (inside `CollectionOptions`, so no migration):
   `Array<{ id, label (≤40, e.g. "Maybank Hazman"), bank (≤40), account_no (≤40), holder (≤80), qr_upload_id?: string }>`,
   max 3.
   - `payee_line` stays for old collections. When `pay_accounts` is not empty, the `{{payee_line}}` placeholder renders
     one line per account: `🏦 {bank} {account_no} ({holder})`, plus `📷 QR: lihat gambar di bawah` when any
     account has a QR.
   - `payee_names` (used to check the receipt's recipient) automatically includes every `holder` and the last 4
     digits of every `account_no`, merged with what the owner typed. Pure function in `packages/shared/src/kutipan.ts`,
     tested.
2. **QR upload.** `POST /api/kutipan/collections/:id/qr` (multipart image, ≤ 2 MB, png/jpg/webp only; room-scoped)
   → saves through the existing upload helper and returns `{ upload_id }`. The QR is never purged by the 90-day
   receipt purge (mark it `kind: "kutipan_qr"` or exclude it by id).
3. **Sending the QR.**
   - When the status list is posted as a **new** message (not an edit), send each QR image right after it as an
     image with caption `QR {label}`. It is not re-sent on edits.
   - DM reminders (`dm_reminders`) include the account lines, and the first QR as an image with the reminder text as
     caption (`sendText(..., { image_path })` already exists).
   - Option `options.send_qr` (default true) switches the QR images off.
   - Budget: QR images count toward the same send budget; if the budget is out, skip the image, never the list.
4. **Telegram / admin DM text never shows a raw LID.** In the unknown-sender message (`kutipan.ts` around
   `nama WA:`), show the masked phone if known, else only `nama WA: X (nombor tak dikongsi WhatsApp)`. Add a third
   reply option when the collection has active members: `3 = ini ahli sedia ada → pilih nombor` followed by a numbered
   list of active member names; replying `3 2` links the sender's LID to member #2 and marks the payment paid. Tests
   for 1 / 2 / 3 n.
5. **Member edit.** `PATCH /api/kutipan/collections/:id/members/:mid` already exists? If not, add it (name, phone).
   The page needs to fix a typo without deleting the member.
6. Tests (temp DB, fake transport, no network):
   - list text with 0 / 1 / 2 accounts, with and without QR;
   - new list sends the QRs after it, edit does not, `send_qr: false` sends none;
   - DM reminder carries the QR;
   - QR upload: type/size refused, another room refused, purge keeps it;
   - recipient check accepts a receipt paid to the second account's holder;
   - Telegram text has no `@lid`.

## Part B: page (`KutipanView.vue`)
- In each collection card, a section **"Akaun bayaran"** above "Tetapan bot":
  - up to 3 account rows (label, bank, account no., holder), each with **Muat naik QR** (shows a thumbnail, with
    **Buang QR**), **Simpan** and **Buang**;
  - **+ Akaun** (hidden at 3);
  - a switch "Hantar gambar QR dalam group".
- The "Pratonton senarai group" updates live from the form.
- The old single "payee line" field shows only when there are no accounts, labelled "Teks bayaran (lama)".
- Member rows: tap the name to edit name/phone inline.
- **List update timing** (owner, 2026-12-05: "dah tick tapi senarai tak update"). The group list waits
  `batch_minutes` (default 10) after a payment so several payments become one edit. Nothing on the page says so.
  - Add a "Kemas kini senarai selepas" select (0 = terus, 2, 5, 10, 30 minit) in the card; it saves `batch_minutes`.
  - When a collection has a pending list update, show "Senarai group akan dikemas kini ~HH:MM" next to
    **Hantar senarai** (from the dirty flag + its timer; add `list_due_at` to the collection view).
- 390 px, light and dark, tap targets ≥ 40 px. Casual Malay. Design tokens only.

## Rules
- No real WhatsApp in tests (`NODE_ENV=test` guard stays). Gemini never commits.
- Never put a real account number, QR or name from the owner's screenshots in the repo, tests or docs. Use
  "Siti Ahmad", "1234567890" style fakes.
- Record the decision in `docs/decisions/platform.md` (one bullet) and update `docs/kutipan.md` (how to set accounts
  and QR).

## Proof (in `083-report.md`)
- `bun run verify` table, the `[wa-worker]` grep count (must be 0).
- Screenshots (outside the repo): the "Akaun bayaran" section with 2 accounts + a QR, the preview, 390 px dark and
  1440 light.
- State plainly what was NOT run (no real WhatsApp send).
