# Review 083: Kutipan payment accounts + QR (Claude, 2026-12-05) — PASS with fixes

Done: `pay_accounts` / `send_qr`, `formatPayeeLine`, QR upload route (room-scoped, magic bytes, 2 MB, kept from
purge), QR only after a new list within budget, reminder carries the first QR, no raw `@lid` in admin/Telegram text,
`3 n` reply, member PATCH + inline edit, "Akaun bayaran" UI.

## Not done
- **Part B "List update timing" is missing**: no "Kemas kini senarai selepas" select for `batch_minutes`, no
  `list_due_at` in the collection view, no "Senarai group akan dikemas kini ~HH:MM" note. Build it.

## Medium
- **M1. Linking deletes the sender's other payments.** `kutipan.ts:1009` (page) and `:1923` (WhatsApp `3 n`) delete
  the inactive placeholder member; `collection_payments.member_id` cascades. An unknown LID sends two receipts, the
  admin links the first, the second pending payment disappears. Fix: move all the placeholder's payments to the
  target member before deleting it. Test.
- **M2. Linking overwrites the target's stored LID** (`kutipan.ts:990`, `:1900`). Set it only when the target has
  none (as `#rememberMemberLid` documents). Test.

## Low
- **L1.** QR path lookup in reminders is not room-scoped (`kutipan.ts:2229`, `:2323`), and PATCH accepts any
  `qr_upload_id`. Pass the collection's `workspace_id`; check the upload's workspace on PATCH.
- **L2.** "📷 QR: lihat gambar di bawah" is printed when `send_qr: false` (`packages/shared/src/kutipan.ts:242`).

Append "## Fixes after review" to `083-report.md`.
