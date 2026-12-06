# Task 084 Report: Kutipan go-live safety before real members

## Summary of Changes

1. **Group intro message, DM consent, STOP/START, and 7-day 20 DM/day cap:**
   - Added hand-written migration `apps/hub/drizzle/0020_kutipan_consent.sql` + `apps/hub/drizzle/meta/_journal.json` adding `dm_opt_out` (boolean, default `false`) and `dm_seen_at` (text, nullable) to `collection_members`, and updated `apps/hub/src/db/schema.ts`.
   - Added `intro_sent_at` and `test_mode` (default `false` in schema for existing rows) to `CollectionOptions` and pure helpers `introMessage`, `parseConsentCommand`, `canDmMember`, and `isInFirstWeek` in `packages/shared/src/kutipan.ts`.
   - Added `POST /api/kutipan/collections/:id/intro` in `apps/hub/src/http.ts` (`hub.kutipan.sendIntro` in `apps/hub/src/kutipan.ts`) to post `introMessage` to the collection's group and record `options.intro_sent_at`.
   - Gated member DM reminders and thank-you DMs behind `canDmMember(member, col.options)` (`!dm_opt_out && (intro_sent_at || dm_seen_at)`).
   - Handled DM `STOP` / `berhenti` (sets `dm_opt_out = true` and replies once with `"Okay, tiada lagi peringatan DM. Group masih dikemas kini. Hantar START untuk sambung."`) and `START` (clears `dm_opt_out` and replies once), while recording `dm_seen_at` whenever a member writes to the bot.
   - Enforced a 7-day post-intro cap of 20 member DMs/day across all collections (`settings` key `kutipan.daily_dms`) on top of the existing hourly rate limit.

2. **Test mode (`options.test_mode`):**
   - `hub.kutipan.create()` defaults `options.test_mode = true` for newly created collections unless explicitly passed; existing collections keep `false`.
   - While `test_mode` is on: member DMs route to the owner's 071 `wa.self` target prefixed `[UJIAN → {member name}]`, group messages (status list, due nudge, intro) start with `[UJIAN] `, and Telegram copies append `(ujian)`.

3. **No go-live without a payment account:**
   - `PATCH /api/kutipan/collections/:id` refuses `enabled: true` + `test_mode: false` when both `options.pay_accounts` and `payee_line` are empty, returning HTTP 400 `"Tetapkan akaun bayaran dulu"`.

4. **"Perlu semak" review queue & web/WA sync:**
   - `GET /api/kutipan` returns newest-first `pending_reviews` per collection (`id`, `member_id`, `sender_label`, `is_unknown_sender`, `amount_sen`, `created_at`, `ref_no`, `receipt_upload_id`, `note`).
   - `POST /api/kutipan/collections/:id/payments/:paymentId/decide` now accepts `link_member_id` (links an unknown sender's LID/phone to an active member, removes the inactive placeholder, and marks matching `PendingAdminReview` rows resolved so web and WhatsApp/Telegram stay in sync).

5. **Web UI (`apps/web/src/views/KutipanView.vue`, `apps/web/src/api/http.ts`):**
   - Added yellow/amber test-mode banner (`"Mod ujian: DM pergi ke kamu sahaja"`) with **Buka untuk ahli sebenar** button (disabled with `"Tetapkan akaun bayaran dulu"` when no payment account is set) and inline confirmation dialog listing active members who will start getting DMs.
   - Added **Hantar pengenalan bot** button (turns into `"Pengenalan dihantar ✓"` once sent).
   - Added **Perlu semak** list inside each collection card (newest first) with tappable receipt thumbnail, amount, sender, timestamp, Malay reason, **Sah**, **Tolak**, and **Ini ahli…** member picker for unknown senders.

6. **Docs & Tests:**
   - Recorded decisions in `docs/decisions/platform.md` and added the `"Sebelum guna dengan ahli sebenar"` checklist to `docs/kutipan.md`.
   - Added pure unit tests in `packages/shared/test/kutipan.test.ts` and hub integration tests in `apps/hub/test/kutipan-go-live.test.ts`.
   - Updated legacy live-mode Kutipan test fixtures (`kutipan.test.ts`, `kutipan-accounts.test.ts`, `kutipan-review-fixes.test.ts`, `kutipan-rereview-3.test.ts`) to explicitly pass `test_mode: false` and `intro_sent_at` without loosening any assertions.

## Screenshots (outside repo)

Captured against a temp SQLite hub with seeded fake data only (no real names, phone numbers, accounts, or QRs) and visually inspected:
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\084\kutipan-084-1440-light.png` (`scrollWidth=1440`, `innerWidth=1440`, 0px horizontal overflow)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\084\kutipan-084-390-dark.png` (`scrollWidth=390`, `innerWidth=390`, 0px horizontal overflow)

## WhatsApp Worker Guard Proof

- `Select-String -SimpleMatch '[wa-worker]'` across the full `bun run verify --task 084` test output: **0** matches.

## What Was NOT Run

- No real WhatsApp worker or live WhatsApp session was started; all WhatsApp sends/receives were exercised through the fake `KutipanTransport` and `NODE_ENV=test` guard.
- No live Telegram bot API call was made (stubbed via `telegramNotify`).
- No real bank receipt, real member phone number, or live production database was touched.
- `git commit` was not run (per instructions).

## Verify (auto, 2026-12-05 15:24 KL, git 1cf0f72 + 43 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 36 s | ok |
| test | 0 | 482 s | 727 pass / 1 skip / 0 fail (Ran 728 tests across 132 files) |
| build | 0 | 4 s | ok |

## Fixes after review

- **H1 (Deferred reminders honour `test_mode`, paused, STOP, and first-week 20 DM/day cap):**
  - `apps/hub/src/kutipan.ts`: stored `collection_id` and `member_id` (plus `workspace_id`) on `DeferredReminder`; during hourly drain in `runReminders`, every deferred item is re-validated against the live collection (drops if disabled, paused, `test_mode: true`, or `dm_reminders: false`) and live member (`canDmMember` honours `STOP`/`dm_opt_out`), checks `#hasFirstWeekDmBudget`, and sends through `#sendMemberDm` (which records `#recordDailyDm`). Test-mode reminders are never enqueued into the real-member deferred queue.
- **M1 (Go-live guard only blocks real transition to live):**
  - `apps/hub/src/kutipan.ts` (`update`): computed `wasLive = Boolean(cur.enabled) && !CollectionOptions.parse(cur.options ?? {}).test_mode` and `isNowLive = nextEnabled === true && options.test_mode === false`, refusing only when `!wasLive && isNowLive` with no payment account or `payee_line`. Existing live collections can toggle safety switches (`dm_reminders`, etc.) cleanly.
- **M2 (Test-mode DM routing strictly room-scoped + test seed fixed):**
  - `apps/hub/src/kutipan.ts` (`#ownerTestDmPhone`, `#sendMemberDm`): owner room (`OWNER_WORKSPACE`) routes test DMs to 071 `wa.self.numbers` (falling back to `col.admins`); member rooms route **only** to that room's `col.admins` (never the hub owner's `wa.self.numbers`).
  - `apps/hub/test/kutipan-go-live.test.ts`: updated Test 2 to seed via `env.hub.hub.whatsapp.saveSettings({ numbers: ["60190000099"] })` with `admins: []`.
- **L1 (Separate live and test-mode reminder planning):**
  - `apps/hub/src/kutipan.ts` (`runReminders`): splits reminder items into `liveItems` and `testItems` and runs `planReminderDms` separately so a member in both a live and a test-mode collection receives their live DM directly while the owner receives the test-mode DM separately.
- **L2 (Real owner/room name in intro + 409 guards):**
  - `apps/hub/src/kutipan.ts` (`sendIntro`) & `apps/hub/src/http.ts` (`POST /kutipan/collections/:id/intro`): resolves owner/workspace name from `users` / `workspaces` instead of non-existent `owner.name`, returns HTTP 409 when collection is paused/disabled, and returns HTTP 409 when `intro_sent_at` is already set unless `{ force: true }` is passed.
- **L3 (`[UJIAN]` prefix on QR image captions in test mode):**
  - `apps/hub/src/kutipan.ts` (`flushStatusList`): prefixes QR caption with `[UJIAN] QR {label}` when `col.options.test_mode` is true.
- **L4 (`decidePayment` refuses stale decisions with 409):**
  - `apps/hub/src/kutipan.ts` (`decidePayment`): checks `pay.status !== "pending_review"` and throws `HttpError(409, "Bayaran ini sudah diputuskan.")`.

### Verification (after review)
- Added Tests 5 & 6 in `apps/hub/test/kutipan-go-live.test.ts` covering H1 (STOP, test_mode drop, first-week cap), M1, M2, L1, L2, L3, and L4.
- `bun test apps/hub/test/kutipan-go-live.test.ts`: **6 pass / 0 fail** (77 expect() calls, 3.70 s); all 8 Kutipan/WA test files: **37 pass / 0 fail** (389 expect() calls, 17.57 s).
- `bun run verify --only typecheck` (2026-12-05 18:52 KL): **exit 0** (`38 s`).
- Not run: full repo test suite / build (no web files changed), no real WhatsApp session, no `git commit`.
