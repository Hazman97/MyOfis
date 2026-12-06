# Task 083 Report — Kutipan payment accounts (several accounts + QR) and polish

## Summary of changes
- **Shared pure helpers & tests (`packages/shared/src/kutipan.ts`, `packages/shared/test/kutipan.test.ts`):**
  - Added `PayAccount` schema and `options.pay_accounts` (max 3) + `options.send_qr` (default `true`) inside `CollectionOptions` (no DB migration).
  - Added `formatPayeeLine(collection)`: renders `🏦 {bank} {account_no} ({holder})` per account plus `📷 QR: lihat gambar di bawah` when any account has a QR; falls back to legacy `payee_line` when `pay_accounts` is empty. Wired into `statusText(...)`.
  - Added `effectivePayeeNames(payeeNames, payAccounts)`: merges owner-typed `payee_names` with every account's `holder` and last 4 digits of `account_no` (deduplicated). Wired into `matchReceipt(...)`.
  - Added optional `qrUploadId` to `UnpaidReminderItem` for DM reminders.
- **Hub endpoints, QR sending, LID-safe unknown-sender replies & purge protection (`apps/hub/src/kutipan.ts`, `apps/hub/src/http.ts`):**
  - Added `POST /api/kutipan/collections/:id/qr` (`hub.kutipan.uploadQr`): multipart image upload ≤ 2 MB, PNG/JPG/WebP MIME + magic-byte validated, room-scoped via `#ownCollection`, saved via `hub.publisher.saveUpload` (never tracked as a receipt, and explicitly excluded by `protectedQrIds` in 90-day `purgeOldReceipts`).
  - Updated `flushStatusList`: on a **new** status list message (never on `< 15 min` edits), when `options.send_qr !== false`, sends each account's QR right after the list with caption `QR {label}` using the shared send budget (skips the QR if out of budget, never the list).
  - Updated `runReminders`: uses `formatPayeeLine(col)` and attaches the first available QR (`{ image_path }`) to reminder DMs (including deferred reminders).
  - Updated unknown-sender DM / Telegram notifications: never exposes a raw `@lid` (shows masked phone if known, else `nama WA: X (nombor tak dikongsi WhatsApp)` + `@lid` sanitization on Telegram copy). Added option `3 <n>` listing active members; replying `3 2` links the sender's LID (and phone if missing) to active member #2, marks the payment paid, and deletes the inactive placeholder.
  - Verified existing `PATCH /api/kutipan/collections/:id/members/:memberId` supports inline member name/phone edits.
  - Added `apps/hub/test/kutipan-accounts.test.ts` (4 tests) and verified Claude's `apps/hub/test/kutipan-lid.test.ts` stays untouched and passing.
- **Web UI (`apps/web/src/views/KutipanView.vue`, `apps/web/src/api/http.ts`):**
  - Added `api.updateKutipanMember` and `api.uploadKutipanQr`.
  - Added **"Akaun bayaran"** section above "Tetapan bot" (up to 3 accounts, QR upload/thumbnail/remove, Simpan/Buang, `+ Akaun` hidden at 3, `Hantar gambar QR dalam group` switch, and legacy "Teks bayaran (lama)" field shown only when there are no accounts).
  - "Pratonton senarai group" updates live from the form via `statusText`.
  - Member rows: tap the member name to edit name/phone inline without deleting.
  - 390 px responsive (0 px horizontal overflow), light & dark, tap targets ≥ 40 px, casual Malay, design tokens only.
- **Docs:**
  - `docs/decisions/platform.md`: recorded one bullet for Task 083.
  - `docs/kutipan.md`: documented how to set payment accounts, QR images, and inline member edits (using fake data only).

## Screenshots (outside the repo)
Captured against a preview hub with a temp DB (2 fake accounts `Maybank Siti` `1234567890` + QR thumbnail, `CIMB Ali` `9876543210`, live preview):
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\083\kutipan-083-1440-light.png` (`scrollWidth=1440 / innerWidth=1440`)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\083\kutipan-083-390-dark.png` (`scrollWidth=390 / innerWidth=390`)

## What was NOT run
- No real WhatsApp message, QR image, or DM reminder was sent (fake `KutipanTransport` only; `NODE_ENV=test` guard intact).
- No real Telegram message was sent.
- No real account numbers, real QRs, or real member names were used anywhere in code, tests, or docs.

## Verify (auto, 2026-12-05 10:26 KL, git d6916b3 + 37 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 2 | 18 s | fail |
| test | 0 | 508 s | 706 pass / 1 skip / 0 fail (Ran 707 tests across 129 files) |
| build | 0 | 6 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### typecheck (exit 2)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
apps/hub/src/http.ts(1785,13): error TS2358: The left-hand side of an 'instanceof' expression must be of type 'any', an object type or a type parameter.
```

</details>

## Verify (auto, 2026-12-05 10:27 KL, git d6916b3 + 37 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 2 | 21 s | fail |
| build | 0 | 3 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### typecheck (exit 2)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
apps/hub/src/http.ts(1785,43): error TS2358: The left-hand side of an 'instanceof' expression must be of type 'any', an object type or a type parameter.
```

</details>

## Verify (auto, 2026-12-05 10:27 KL, git d6916b3 + 37 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 37 s | ok |
| build | 0 | 3 s | ok |

## `[wa-worker]` grep count
- Full test run (`bun run verify --task 083`, 707 tests across 129 files): **`[wa-worker]` count = 0**.
- After the 1-line `isFile` type-guard fix in `apps/hub/src/http.ts`, `bun run verify --task 083 --only typecheck,build` exited 0 (`typecheck` 37 s ok, `build` 3 s ok) and `bun test apps/hub/test/kutipan-accounts.test.ts apps/hub/test/kutipan-lid.test.ts` passed **5 pass / 0 fail** (54 expect() calls, 2.90 s).

## Fixes after review

- **Part B "List update timing" (`batch_minutes` select + `list_due_at` note):**
  - `apps/hub/src/kutipan.ts`: tracked scheduled batch due time in `#listDueAt` (`scheduleStatusList` sets `nowMs + batch_minutes * 60_000`; cleared in `flushStatusList`, timer callback, and `remove`) and exposed `list_due_at: string | null` on every collection returned by `listCollections`.
  - `apps/web/src/api/http.ts` & `apps/web/src/views/KutipanView.vue`: added `list_due_at` to `KutipanCollectionItem`, added the **"Kemas kini senarai selepas"** `<select>` (`0 / 5 / 15 / 30 / 60` minit) under "Tetapan bot", and rendered `"Senarai group akan dikemas kini ~HH:MM"` when `c.list_due_at` is set.
- **M1 (Linking moves all placeholder payments before deleting placeholder):**
  - `apps/hub/src/kutipan.ts` (`decidePayment` and WhatsApp `3 n`): moved all remaining `collection_payments` rows from the inactive placeholder member to `target.id` before deleting the placeholder, preventing cascade deletion of other pending receipts from the same unknown sender.
- **M2 (Linking never overwrites target's stored LID):**
  - `apps/hub/src/kutipan.ts` (`decidePayment` and WhatsApp `3 n`): only writes `lid` when `!target.lid` (matching `#rememberMemberLid`), skipping the member update cleanly when both `lid` and `phone` are already set.
- **L1 (Room-scoped QR lookup in reminders + PATCH validation):**
  - `apps/hub/src/kutipan.ts`: validated every `options.pay_accounts[].qr_upload_id` against `uploads.workspace_id === ws` inside `update()` (HTTP 400 on foreign/unknown upload), tracked `workspace_id` on `DeferredReminder`, and passed `wsByColId` / `d.workspace_id` into `#resolveQrImagePath` in `runReminders`.
- **L2 (Omit QR footer line when `send_qr: false`):**
  - `packages/shared/src/kutipan.ts` (`formatPayeeLine`): only appends `"📷 QR: lihat gambar di bawah"` when `collection.options?.send_qr !== false` and at least one account has `qr_upload_id`.

### Verification (after review)
- Added regression test `Review 083 fixes: M1 preserves other placeholder payments, M2 preserves existing target LID, L1 room-scoped QR PATCH, L2 send_qr:false omits QR line, and list_due_at` in `apps/hub/test/kutipan-accounts.test.ts`.
- 8 Kutipan/WA test files (`kutipan*.test.ts` + `wa-worker-guard.test.ts`): **35 pass / 0 fail**.
- `bun run verify --only typecheck,build` (2026-12-05 18:47 KL): `typecheck` **exit 0** (`37 s`), `build` **exit 0** (`4 s`).
- Not run: full repo test suite, new UI screenshots for the timing row, no real WhatsApp session, no `git commit`.
