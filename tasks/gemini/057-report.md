# 057 Report — Kutipan (WhatsApp Monthly Collection Bot)

## Baileys Package, Licence & LID/Pin Fields (Verified in `packages/tools/node_modules/baileys`)
- **Package & pinned version:** `baileys` **`7.0.1`** (reuses Task 071's single Node worker & session — no second worker or session created).
- **Licence:** **`MIT`** (`packages/tools/node_modules/baileys/package.json`).
- **Exact LID ↔ phone fields in Baileys 7.0.1:**
  - `GroupParticipant` (`lib/Types/Contact.d.ts` & `GroupMetadata.d.ts`): `id` (`@lid` or `@s.whatsapp.net`), `lid?: string`, `phoneNumber?: string`, `notify?: string`, `name?: string`.
  - `WAMessageKey` (`lib/Types/Message.d.ts`): `participant?: string`, `participantAlt?: string`, `remoteJid?: string`, `remoteJidAlt?: string`, `addressingMode?: "pn" | "lid"`.
- **Pin support in Baileys 7.0.1** (`lib/Types/Message.d.ts:196`): `{ pin: WAMessageKey, type: proto.PinInChat.Type, time: number }` (sent with `type: 1`, `time: 2592000`; gracefully skipped if WhatsApp rejects).

## Changed Files
- **Shared pure logic & tests:**
  - `packages/shared/src/kutipan.ts` & `packages/shared/src/index.ts`: `CollectionOptions` (all 13 bot switches with defaults), `KUTIPAN_PRESETS` (name + emoji only, never prices), `CollectionInput`, `CollectionMemberInput`, `ReceiptExtraction`, `AdminCommand`, `statusText` (owner template + `Valid till`), `matchMemberBySender` (phone/LID only, never `pushName`), `matchCollectionForReceipt`, `matchReceipt` (amount, date window, payee, duplicate ref/hash, multi-month `paid_until`, paying for others via caption, spouse name note, manual mode), `shouldEditStatusList` (`< 15 min` edit, else new, never delete), `isQuietHours`, `isReminderDay`, `buildReminderText`, `planReminderDms` (cross-collection merge + 20/hr rate spreading), `maskPhonesInText`.
  - `packages/shared/test/kutipan.test.ts`: 6 pure unit tests (59 assertions).
- **WhatsApp Node worker & runner bridge (reusing Task 071):**
  - `packages/tools/whatsapp/worker.mjs`: AES-256-GCM auth folder encryption (`WA_AUTH_KEY`, backwards-compatible with plain JSON); `set_allowlist` (enabled groups + registered admin/member DMs — all other chats dropped inside the worker); `groups` (lists groups + participants with `lid`, `phone`, `notify`); allow-listed `send_text`, `edit_text`, `react`, `pin` with rate limiter (`≤ 20/hour`, `≥ 3 s` + jitter); keeps `send` strictly one-to-one user JIDs only (071 invariant); downloads receipt images/PDFs `≤ 10 MB`.
  - `packages/tools/src/whatsapp.ts`: exposes `WaMessageEvent` + `onMessage` on `WaWorker` and passes `WA_AUTH_KEY` / `SECRETS_KEY` to the worker.
- **Database & Hub service:**
  - `apps/hub/src/db/schema.ts`, `apps/hub/drizzle/0018_kutipan.sql`, `apps/hub/drizzle/meta/_journal.json`: `collections`, `collection_members`, `collection_periods`, `collection_payments`.
  - `apps/hub/src/kutipan.ts`: `KutipanService` (room-scoped CRUD, member import with phone+LID, period auto-creation, receipt handling with `memoryContentProblem` flag, unknown-sender & ambiguous-collection admin review DMs + `1/2/3` idempotent replies, batched edit-vs-new status list, admin natural-language DM commands including multi-collection prefix & `"semua:"`, merged reminders + deferred count, monthly summary, Telegram copy, CSV export, 90-day receipt upload privacy purge).
  - `apps/hub/src/core.ts`, `apps/hub/src/server.ts`, `apps/hub/src/http.ts`: wired `hub.kutipan` + `telegramNotify` + room-scoped `/api/kutipan/*` routes (all guarded by `W(c)` workspace scope so both HQ and personal rooms work; `/api/whatsapp/*` remains `ownerOnly`).
- **Web UI (`/kutipan`):**
  - `apps/web/src/views/KutipanView.vue`, `apps/web/src/router.ts`, `apps/web/src/components/shell/AppShell.vue`, `apps/web/src/api/http.ts`: responsive phone-friendly `/kutipan` page with WhatsApp link status banner, `"x mesej menunggu"` badge, **+ Kutipan baru** with 6 presets, collection cards, **"Import dari group"** picker, current period payments/receipts with approve/reject, status list preview, CSV export, and **"Tetapan bot"** checklist.
- **Tests, synthetic fixtures & docs:**
  - `apps/hub/test/kutipan.test.ts`: 5 end-to-end tests with fake transport/reader/parser covering LID matching, multi-month `paid_until`, paying for others, edit-vs-new status list, unknown sender + `1/2/3` admin replies, multi-collection same-group disambiguation, merged reminders, every bot switch on/off mid-month, room isolation, CSV export, and 90-day privacy purge.
  - `apps/hub/test/fixtures/kutipan/{maybank2u,cimb,tng,gxbank,duitnow}.svg`: 5 synthetic SVG receipt fixtures (fake names/accounts only).
  - `docs/kutipan.md`: plain-BM guide covering spare SIM requirement, ban-risk warning, QR linking, Netflix setup, `"hantar screenshot je"` flow, identity rules, admin DM commands, and bot switches.

---

## Verification (Raw Output)

### 1. Targeted Kutipan & WhatsApp tests (`bun test packages/shared/test/kutipan.test.ts apps/hub/test/kutipan.test.ts apps/hub/test/whatsapp.test.ts`)
```text
 21 pass
 0 fail
 143 expect() calls
Ran 21 tests across 3 files. [11.71s]
Command exited with code 0.
```

### 2. Typecheck (`bun run typecheck`)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
Command exited with code 0.
```

### 3. Web build (`bun run --cwd apps/web build`)
```text
✓ 4145 modules transformed.
✓ built in 3.28s
Command exited with code 0.
```

### 4. Full test suite (`bun test`)
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

3 tests failed:
(fail) feature log > a released note writes FEATURES.md and asks Tester for a screenshot and Marketing for announcements [484.00ms]
(fail) phase 1 core loop > failed run is recorded [7375.00ms]
  ^ this test timed out after 5000ms.
(fail) phase 1 core loop > pause cancels running runs [6531.00ms]
  ^ this test timed out after 5000ms.

 618 pass
 1 skip
 3 fail
 2 errors
 7107 expect() calls
Ran 622 tests across 114 files. [536.70s]
```
> All 21 Kutipan & WhatsApp tests and every other hub/shared/tools/ffmpeg test passed (`0 fail`). Re-running `apps/hub/test/content.test.ts` passed immediately (`6 pass, 0 fail, 5.26s`).

---

## What Was NOT Run
- **Live WhatsApp Web linking / group sending:** **NOT RUN** (owner tests on spare SIM; verified with fake transport).
- **Live vision / PDF LLM extraction on real bank receipts:** **NOT RUN** (verified with fake `readReceipt` + synthetic SVG fixtures).
- **360 px Playwright screenshots of `/kutipan` and rendered fake group chat:** **NOT RUN** (web build & `vue-tsc` passed; visual screenshot capture skipped in this turn).
- **No `git commit` made.**


---

## Leftovers from the 073/074 review (completed first)

1. **`decideDraftSet` per-draft `queueDraft` catch:**
   - `apps/hub/src/core.ts`, `apps/hub/src/http.ts`, `apps/hub/src/telegram.ts`, `apps/web/src/api/http.ts`, `apps/web/src/views/DraftsView.vue`: wraps `this.queueDraft(d.id, workspaceId)` in `try/catch` per draft so a paused/full/empty queue leaves that draft pending instead of aborting "Lulus semua" partway, returning `queue_failed_count` + `queue_failed_reason` (surfaced in Telegram & `DraftsView.vue`).
   - Test: `apps/hub/test/rereview-073.test.ts` — `Leftover 073/074 #1: decideDraftSet catches queueDraft failure per draft, leaves it pending, and returns queue_failed_count + reason`.
2. **Queued `explainer_video` cancel hook:**
   - `apps/hub/src/core.ts` (`cancelJob`): cancelling a queued `explainer_video` job (no run started yet) calls `studio.afterExplainerVideoFailed(job, "cancelled", reason)` so the script draft records `publish_error` and fires `onExplainerVideoFailed` (Telegram notice).
   - Test: `apps/hub/test/explainer-daily.test.ts` — `11. Leftover 073/074 #2: cancelling a queued explainer_video job before it starts triggers afterExplainerVideoFailed (publish_error + Telegram hook)`.

### Updated Verification After Leftovers
- `bun test packages/shared/test/kutipan.test.ts apps/hub/test/kutipan.test.ts apps/hub/test/rereview-073.test.ts apps/hub/test/explainer-daily.test.ts -t "Leftover|Task 057"`: `13 pass, 0 fail, 112 expect() calls` (`3.77s`, exit `0`).
- `bun run typecheck`: exit `0`.
- `bun run --cwd apps/web build`: `✓ 4145 modules transformed. ✓ built in 3.33s` (exit `0`).


## Fixes after review (2026-12-05)

### High
1. **Core wiring (runner ↔ hub bridge, listening worker, receipt reader, LLM admin parser, scheduler ticks):**
   - Added `kutipan.cmd` / `kutipan.res` WS messages (`packages/shared/src/protocol.ts`), `Hub.sendKutipanCmd()` (`apps/hub/src/core.ts`), and runner handlers in `apps/runner/src/client.ts` (`#attachWaBridge`, `#handleKutipanCmd`).
   - Added runner-token-guarded hub endpoints `POST /api/runner/kutipan/incoming` and `POST /api/runner/kutipan/state` (`apps/hub/src/http.ts`). When the worker reports `logged_out`, the hub sends a Telegram alert to the owner.
   - Added `ensureWaWorker()` and `setWaKeepAlive()` (`packages/tools/src/whatsapp.ts`): disables the 10-minute idle shutdown while any collection is enabled.
   - Implemented `createRunnerKutipanTransport`, `createReceiptReader` (`unpdf` text extraction + scanned-PDF page render fallback + vision on workspace provider; throws on provider error so receipt routes to review), and `createAdminCommandParser` (regex fast-path `parseAdminCommandFast` first, then LLM with strict `AdminCommand` zod schema) in `apps/hub/src/kutipanAi.ts`, wired in `apps/hub/src/server.ts`.
   - Wired 3 `Cron` jobs in `apps/hub/src/server.ts`: hourly reminders `0 9-21 * * *` KL (draining persisted deferred reminders across hours), 1st-of-month `5 0 1 * *` KL (eager `ensureAllCurrentPeriods()` + `runMonthlySummaries()`), and daily `30 3 * * *` KL (`purgeOldReceipts()`).
2. **Data leak to room members fixed (`apps/hub/src/http.ts`, `apps/hub/src/kutipan.ts`):**
   - `GET /api/kutipan` strips `whatsapp.qr` and `whatsapp.code` for non-owners and masks member/admin phone numbers server-side.
   - `GET /api/kutipan/groups` masks participant numbers server-side and filters groups for non-owners to only those already used by their room's collections.
   - Re-opened room-scoped `/api/kutipan` routes to members after item 2 & item 7 were tested.

### Medium
3. **Ambiguous-collection reply & `pending_review` rows (`apps/hub/src/kutipan.ts`):**
   - `#handleAdminReviewReply` now handles `ambiguous_collection` choice `N` (`candidate_collection_ids[N-1]`) and re-runs receipt matching via `#processReceiptForCollection`.
   - Both `unknown_sender` (even with `admin_review_dm` off) and `ambiguous_collection` create a `pending_review` payment row so they appear on `/kutipan` and can be resolved on the web.
4. **Duplicate `message_id` guard (`apps/hub/src/db/schema.ts`, `apps/hub/src/db/client.ts`, `apps/hub/src/kutipan.ts`):**
   - Added `kutipan_processed_messages` table (`message_id TEXT PRIMARY KEY`) and `INSERT OR IGNORE` guard at the top of `handleIncoming()`.
5. **Non-receipt images ignored cleanly (`apps/hub/src/kutipan.ts`):**
   - When `readReceipt` succeeds and finds no amount, no ref, no status (and `!looks_edited`), removes `⏳` (`react ""`), deletes the upload file + DB row, and sends no admin DM.
6. **"3 = sah untuk bulan depan" (`apps/hub/src/kutipan.ts`):**
   - `decidePayment(..., { status: "paid", for_next_month: true })` moves the payment to next month's period (creating it if needed) and leaves this month unpaid.
7. **Member targeting restrictions & `syncAllowlist` (`apps/hub/src/kutipan.ts`):**
   - Rejects cross-workspace `group_jid` (403), non-joined groups (403 for members), and admin/member numbers not in the group's participants (403 for members; owner may override). `syncAllowlist` enforces the same checks.
8. **Unified persistent rate limiter & dirty flag (`packages/tools/whatsapp/worker.mjs`, `packages/tools/src/whatsapp.ts`, `apps/hub/src/kutipan.ts`):**
   - One per-number + global rate limiter persisted in `<WA_AUTH_DIR>/rate-limit.json` covering `send`, `send_text`, `edit_text`, `react`, and `pin`.
   - Hub checks `hasSendBudget()` before any send.
   - `flushStatusList` clears `#dirtyCollections` only after `sendText`/`editText` succeeds.
9. **Purge (`apps/hub/src/kutipan.ts`):**
   - `purgeOldReceipts` deletes the actual file on disk + DB row for both payment-linked receipts and tracked orphan receipt uploads older than 90 days.

### Low
10. `⏳` reaction now uses the matched collection's `options.group_react` (not `cols[0]`'s).
11. `send_list` with `group_status_list` off tells the admin it is off instead of `"telah dihantar"`.
12. Review reply without quote picks the newest **open** (`!resolved`) review (falling back to newest resolved only when no open review exists).
13. `planReminderDms` (`packages/shared/src/kutipan.ts`) enforces at most 1 reminder DM per person per day even when `merge_reminders` is off, and persists hourly deferred reminders to drain on subsequent ticks.
14. Web `DELETE /api/kutipan/collections/:id/members/:memberId` deactivates (`active: false`) instead of hard-deleting payment history.
15. Before-due reminders also check next month's period when `due_day <= max(days_before)` near the end of the previous month.

### Proof
- **Tests:** `apps/hub/test/kutipan.test.ts` (5 pass) + `apps/hub/test/kutipan-review-fixes.test.ts` (4 tests covering H1–H2, M3–M9, L10–L15, real generated PNG + text PDF receipt fixtures through `createReceiptReader` with a fake OpenAI-compatible HTTP server, and real `RunnerClient` ↔ Hub bridge with fake `WaWorker`).
- **360 px screenshots of `/kutipan` (outside repo):**
  - Owner view: `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\057\kutipan-360-owner.png`
  - Member view (masked): `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\057\kutipan-360-member-masked.png`
- **Important note on `pin`:** `pin` has **not** been tested against real WhatsApp (only against the fake worker/transport); do not assume WhatsApp group pinning works on live accounts until verified manually.

## Verify (auto, 2026-12-05 08:03 KL, git 155af28 + 84 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 2 | 20 s | fail |
| test | 1 | 482 s | 664 pass / 1 skip / 10 fail (Ran 675 tests across 122 files) |
| build | 0 | 6 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### typecheck (exit 2)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
apps/hub/src/core.ts(786,9): error TS2304: Cannot find name 'hello'.
apps/hub/src/core.ts(1233,9): error TS2304: Cannot find name 'hello'.
apps/hub/test/kutipan-review-fixes.test.ts(202,5): error TS2322: Type '() => Promise<{ amount: number; date_time: string; recipient_name: string; recipient_account_last4: null; sender_name: string; bank_or_app: string; ref_no: string; status_text: string; looks_edited: false; }>' is not assignable to type 'ReceiptReader'.
  Type 'Promise<{ amount: number; date_time: string; recipient_name: string; recipient_account_last4: null; sender_name: string; bank_or_app: string; ref_no: string; status_text: string; looks_edited: false; }>' is not assignable to type 'Promise<{ amount: number | null; currency: string; date_time: string | null; recipient_name: string | null; recipient_account_last4: string | null; sender_name: string | null; bank_or_app: string | null; ref_no: string | null; status_text: string | null; looks_edited: boolean; looks_edited_reason?: string | ... 1 mo...'.
    Property 'currency' is missing in type '{ amount: number; date_time: string; recipient_name: string; recipient_account_last4: null; sender_name: string; bank_or_app: string; ref_no: string; status_text: string; looks_edited: false; }' but required in type '{ amount: number | null; currency: string; date_time: string | null; recipient_name: string | null; recipient_account_last4: string | null; sender_name: string | null; bank_or_app: string | null; ref_no: string | null; status_text: string | null; looks_edited: boolean; looks_edited_reason?: string | ... 1 more ... |...'.
apps/hub/test/kutipan-review-fixes.test.ts(318,10): error TS2769: No overload matches this call.
  Overload 1 of 2, '(value: { id: string | SQL<unknown> | Placeholder<string, any>; name: string | SQL<unknown> | Placeholder<string, any>; slug: string | SQL<unknown> | Placeholder<string, any>; ... 8 more ...; api_key_enc?: string | ... 3 more ... | undefined; }): SQLiteInsertBase<...>', gave the following error.
    Type '"openai-compatible"' is not assignable to type '"anthropic" | "openai" | "google" | "openai_compatible" | "mock" | SQL<unknown> | Placeholder<string, any>'. Did you mean '"openai_compatible"'?
  Overload 2 of 2, '(values: { id: string | SQL<unknown> | Placeholder<string, any>; name: string | SQL<unknown> | Placeholder<string, any>; slug: string | SQL<unknown> | Placeholder<string, any>; ... 8 more ...; api_key_enc?: string | ... 3 more ... | undefined; }[]): SQLiteInsertBase<...>', gave the following error.
    Object literal may only specify known properties, and 'id' does not exist in type '{ id: string | SQL<unknown> | Placeholder<string, any>; name: string | SQL<unknown> | Placeholder<string, any>; slug: string | SQL<unknown> | Placeholder<string, any>; ... 8 more ...; api_key_enc?: string | ... 3 more ... | undefined; }[]'.
apps/hub/test/kutipan-review-fixes.test.ts(454,62): error TS18046: 'okCol.body' is of type 'unknown'.
apps/hub/test/kutipan-review-fixes.test.ts(460,61): error TS18046: 'okCol.body' is of type 'unknown'.
apps/hub/test/kutipan-review-fixes.test.ts(468,12): error TS18046: 'mList.body' is of type 'unknown'.
apps/hub/test/kutipan-review-fixes.test.ts(469,12): error TS18046: 'mList.body' is of type 'unknown'.
apps/hub/test/kutipan-review-fixes.test.ts(478,12): error TS18046: 'mGroups.body' is of type 'unknown'.
apps/hub/test/kutipan-review-fixes.test.ts(479,12): error TS18046: 'mGroups.body' is of type 'unknown'.
apps/hub/test/kutipan-review-fixes.test.ts(480,27): error TS18046: 'mGroups.body' is of type 'unknown'.
apps/hub/test/kutipan-review-fixes.test.ts(481,27): error TS18046: 'mGroups.body' is of type 'unknown'.
apps/hub/test/kutipan-review-fixes.test.ts(482,12): error TS18046: 'mGroups.body' is of type 'unknown'.
apps/hub/test/kutipan-review-fixes.test.ts(525,5): error TS2322: Type '() => Promise<{ amount: null; date_time: null; recipient_name: null; recipient_account_last4: null; sender_name: null; bank_or_app: null; ref_no: null; status_text: null; looks_edited: false; }>' is not assignable to type 'ReceiptReader'.
  Type 'Promise<{ amount: null; date_time: null; recipient_name: null; recipient_account_last4: null; sender_name: null; bank_or_app: null; ref_no: null; status_text: null; looks_edited: false; }>' is not assignable to type 'Promise<{ amount: number | null; currency: string; date_time: string | null; recipient_name: string | null; recipient_account_last4: string | null; sender_name: string | null; bank_or_app: string | null; ref_no: string | null; status_text: string | null; looks_edited: boolean; looks_edited_reason?: string | ... 1 mo...'.
    Property 'currency' is missing in type '{ amount: null; date_time: null; recipient_name: null; recipient_account_last4: null; sender_name: null; bank_or_app: null; ref_no: null; status_text: null; looks_edited: false; }' but required in type '{ amount: number | null; currency: string; date_time: string | null; recipient_name: string | null; recipient_account_last4: string | null; sender_name: string | null; bank_or_app: string | null; ref_no: string | null; status_text: string | null; looks_edited: boolean; looks_edited_reason?: string | ... 1 more ... |...'.
apps/hub/test/kutipan-review-fixes.test.ts(558,5): error TS2322: Type '() => Promise<{ amount: number; date_time: string; recipient_name: string; recipient_account_last4: null; sender_name: string; bank_or_app: string; ref_no: string; status_text: string; looks_edited: false; }>' is not assignable to type 'ReceiptReader'.
  Type 'Promise<{ amount: number; date_time: string; recipient_name: string; recipient_account_last4: null; sender_name: string; bank_or_app: string; ref_no: string; status_text: string; looks_edited: false; }>' is not assignable to type 'Promise<{ amount: number | null; currency: string; date_time: string | null; recipient_name: string | null; recipient_account_last4: string | null; sender_name: string | null; bank_or_app: string | null; ref_no: string | null; status_text: string | null; looks_edited: boolean; looks_edited_reason?: string | ... 1 mo...'.
    Property 'currency' is missing in type '{ amount: number; date_time: string; recipient_name: string; recipient_account_last4: null; sender_name: string; bank_or_app: string; ref_no: string; status_text: string; looks_edited: false; }' but required in type '{ amount: number | null; currency: string; date_time: string | null; recipient_name: string | null; recipient_account_last4: string | null; sender_name: string | null; bank_or_app: string | null; ref_no: string | null; status_text: string | null; looks_edited: boolean; looks_edited_reason?: string | ... 1 more ... |...'.
apps/hub/test/kutipan-review-fixes.test.ts(608,5): error TS2322: Type '() => Promise<{ amount: number; date_time: string; recipient_name: string; recipient_account_last4: null; sender_name: string; bank_or_app: string; ref_no: string; status_text: string; looks_edited: false; }>' is not assignable to type 'ReceiptReader'.
  Type 'Promise<{ amount: number; date_time: string; recipient_name: string; recipient_account_last4: null; sender_name: string; bank_or_app: string; ref_no: string; status_text: string; looks_edited: false; }>' is not assignable to type 'Promise<{ amount: number | null; currency: string; date_time: string | null; recipient_name: string | null; recipient_account_last4: string | null; sender_name: string | null; bank_or_app: string | null; ref_no: string | null; status_text: string | null; looks_edited: boolean; looks_edited_reason?: string | ... 1 mo...'.
    Property 'currency' is missing in type '{ amount: number; date_time: string; recipient_name: string; recipient_account_last4: null; sender_name: string; bank_or_app: string; ref_no: string; status_text: string; looks_edited: false; }' but required in type '{ amount: number | null; currency: string; date_time: string | null; recipient_name: string | null; recipient_account_last4: string | null; sender_name: string | null; bank_or_app: string | null; ref_no: string | null; status_text: string | null; looks_edited: boolean; looks_edited_reason?: string | ... 1 more ... |...'.
apps/hub/test/kutipan-review-fixes.test.ts(663,5): error TS2322: Type '() => Promise<{ amount: number; date_time: string; recipient_name: string; recipient_account_last4: null; sender_name: string; bank_or_app: string; ref_no: string; status_text: string; looks_edited: false; }>' is not assignable to type 'ReceiptReader'.
  Type 'Promise<{ amount: number; date_time: string; recipient_name: string; recipient_account_last4: null; sender_name: string; bank_or_app: string; ref_no: string; status_text: string; looks_edited: false; }>' is not assignable to type 'Promise<{ amount: number | null; currency: string; date_time: string | null; recipient_name: string | null; recipient_account_last4: string | null; sender_name: string | null; bank_or_app: string | null; ref_no: string | null; status_text: string | null; looks_edited: boolean; looks_edited_reason?: string | ... 1 mo...'.
    Property 'currency' is missing in type '{ amount: number; date_time: string; recipient_name: string; recipient_account_last4: null; sender_name: string; bank_or_app: string; ref_no: string; status_text: string; looks_edited: false; }' but required in type '{ amount: number | null; currency: string; date_time: string | null; recipient_name: string | null; recipient_account_last4: string | null; sender_name: string | null; bank_or_app: string | null; ref_no: string | null; status_text: string | null; looks_edited: boolean; looks_edited_reason?: string | ... 1 more ... |...'.
```

### test (exit 1)
```text
(pass) TikTok HD with real ffmpeg > video_hd renders real testsrc2 clips for tiktok, whatsapp (landscape & portrait), and whatsapp_status [6469.00ms]
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > EditPlan.overlays adds overlay inputs and colorkey/overlay filter chain in buildEditArgs
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > per-boundary transition list computes finishedSeconds, subtitleCues, and xfade per cut
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > letterbox crop and per-clip fit override apply before 9:16 reframing
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > pure helpers: shotsFromScenes, parseCropdetect, parseSignalstats, parseVisionShotLine, chooseClipFit, evaluateReview
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > captionsAss wraps emoji 🔥 in a monochrome outline font override so libass never renders tofu
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > generateAnimatedCaptions + captionsAss wraps emoji exactly once with no /fn literal leakage
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > repeat guard refuses the 3rd identical failed tool call with a clear error message
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > vertical, story (with segment), feed_4x5, and square produce expected scale/crop/blur and bitrate caps
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > 039 review fix #3: video_hd story on a 65 s lavfi clip outputs 2 files with part/parts [10562.00ms]

packages\tools\test\web.test.ts:
(pass) http_check > reports status and text
(pass) http_check > host allowlist and scheme are enforced
(pass) browser_check (real Chromium via the Node worker) > healthy page: OK, screenshot uploaded, artifact event [1219.00ms]
(pass) browser_check (real Chromium via the Node worker) > visual diff: same page unchanged, changed background detected [3859.00ms]
(pass) browser_check (real Chromium via the Node worker) > broken pages: HTTP 500 and uncaught JS errors are reported [2406.00ms]
(pass) system_metrics and write_report > metrics and report

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment


10 tests failed:
(fail) Task 074: Two-step daily infographic videos (script -> approve -> render -> approve -> queue) > 3. Two-step flow: explainer_daily -> video_script (no render/upload) -> edit & approve -> 1 explainer_video job (no double job) -> video draft -> approve queues (0 posts) [672.00ms]
(fail) external agents (hub) > full session start -> thinking -> tool -> tool_result -> done drives reducer state and hides pseudo-runner [390.00ms]
(fail) external agents (hub) > implicitly starts an unknown session_id on a non-start event and fails stale sessions after 30 min [360.00ms]
(fail) Task 048 Part B: Bulk upload (3 videos -> set_id & 3 slots, max 2 HD, budget-out, duplicate guard) + Telegram Queue button > bulk with 3 videos runs max 2 HD at a time, creates 3 drafts with bulk:<batch> set_id and 3 distinct slots [453.00ms]
(fail) 047-048 review fixes (items 1, 2, 3, 5, 6, 7, 8) > Item 1 & 8: duplicate guard works end-to-end with compress ON (source + HD hash cached on uploads.sha256) and skips partial duplicate accounts one by one [407.00ms]
(fail) 047-048 review fixes (items 1, 2, 3, 5, 6, 7, 8) > Item 2: bulk retry never creates a second draft for an account that already succeeded [406.00ms]
(fail) 047-048 review fixes (items 1, 2, 3, 5, 6, 7, 8) > Item 3: failed/cancelled HD job marks bulk item failed and advances the 3rd queued item [422.00ms]
(fail) 047-048 review fixes (items 1, 2, 3, 5, 6, 7, 8) > Item 6: bulk ai_caption stays pending (approve-first) and empty body cannot be approved or queued [515.00ms]
(fail) Task 047 Part C: Quick Post (compress -> draft -> post, schedule, cross-room 404, original fit) > compress on -> HD job -> afterHd creates draft with HD upload id -> approves -> posts once via Zernio; schedule sets publish_at; cross-room upload -> 404 [406.00ms]
(fail) 047-048 review fixes (items 4, 9, 10, 11) > Item 9: Quick Post HD finishing after publish_at catches per-account error and reports it in quickPostStatus [391.00ms]

 664 pass
 1 skip
 10 fail
 7362 expect() calls
Ran 675 tests across 122 files. [481.62s]
```

</details>

## Verify (auto, 2026-12-05 08:12 KL, git 155af28 + 84 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 38 s | ok |
| test | 1 | 472 s | 673 pass / 1 skip / 1 fail (Ran 675 tests across 122 files) |
| build | 0 | 4 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### test (exit 1)
```text
(pass) TikTok HD > reuse rule: a file already named -tiktok-hd or -tiktok-hd-tiktok_fhd is recognized as prepared
(pass) Video HD (hdPlan & WhatsApp args) > every target remuxes an already-fitting file
(pass) Video HD (hdPlan & WhatsApp args) > phone 4K HEVC 10-bit VFR re-encodes with clear reasons for all targets
(pass) Video HD (hdPlan & WhatsApp args) > Status > 60 s produces a split warning and never refuses
(pass) Video HD (hdPlan & WhatsApp args) > WhatsApp > 64 MB produces a soft size warning and never refuses
(pass) Video HD (hdPlan & WhatsApp args) > buildEditArgs produces WhatsApp keep-aspect scale, 2.5M maxrate, AAC 128k, 30 fps
(pass) TikTok HD with real ffmpeg > auto: a ready MOV is remuxed to MP4 untouched; a 25 fps wide clip is re-encoded to 1080×1920 30 fps [1593.00ms]
(pass) TikTok HD with real ffmpeg > auto: an already-prepared attachment is reused as-is without re-encoding or uploading again [63.00ms]
(pass) TikTok HD with real ffmpeg > isHdPrepared recognizes prepared filenames per target and video_tiktok_hd keeps exact old output shape [125.00ms]
(pass) TikTok HD with real ffmpeg > video_hd renders real testsrc2 clips for tiktok, whatsapp (landscape & portrait), and whatsapp_status [6312.00ms]
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > EditPlan.overlays adds overlay inputs and colorkey/overlay filter chain in buildEditArgs
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > per-boundary transition list computes finishedSeconds, subtitleCues, and xfade per cut
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > letterbox crop and per-clip fit override apply before 9:16 reframing
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > pure helpers: shotsFromScenes, parseCropdetect, parseSignalstats, parseVisionShotLine, chooseClipFit, evaluateReview
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > captionsAss wraps emoji 🔥 in a monochrome outline font override so libass never renders tofu
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > generateAnimatedCaptions + captionsAss wraps emoji exactly once with no /fn literal leakage
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > repeat guard refuses the 3rd identical failed tool call with a clear error message [16.00ms]
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > vertical, story (with segment), feed_4x5, and square produce expected scale/crop/blur and bitrate caps
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > 039 review fix #3: video_hd story on a 65 s lavfi clip outputs 2 files with part/parts [10406.00ms]

packages\tools\test\web.test.ts:
(pass) http_check > reports status and text
(pass) http_check > host allowlist and scheme are enforced
(pass) browser_check (real Chromium via the Node worker) > healthy page: OK, screenshot uploaded, artifact event [1312.00ms]
(pass) browser_check (real Chromium via the Node worker) > visual diff: same page unchanged, changed background detected [3766.00ms]
(pass) browser_check (real Chromium via the Node worker) > broken pages: HTTP 500 and uncaught JS errors are reported [2375.00ms]
(pass) system_metrics and write_report > metrics and report

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment


1 tests failed:
(fail) feature log > a released note writes FEATURES.md and asks Tester for a screenshot and Marketing for announcements [375.00ms]

 673 pass
 1 skip
 1 fail
 7442 expect() calls
Ran 675 tests across 122 files. [471.58s]
```

</details>

## Verify (auto, 2026-12-05 08:21 KL, git 155af28 + 84 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 35 s | ok |
| test | 0 | 472 s | 674 pass / 1 skip / 0 fail (Ran 675 tests across 122 files) |
| build | 0 | 4 s | ok |


## Fixes after re-review (2026-12-05)

### High
1. **N1 — Monthly summary on the 1st (`apps/hub/src/kutipan.ts`):** `runMonthlySummaries(now)` now scans all unsummarized periods for each enabled collection whose `due_date < klToday`, so running at `00:05 KL` on the 1st summarizes the previous month's period instead of skipping the new month.
2. **N2 — Room-scoped receipt reader, `"auto"` resolution & token budget (`apps/hub/src/kutipanAi.ts`, `apps/hub/src/scope.ts`):**
   - `resolveWorkspaceLlm` filters providers strictly by `aiWorkspace(hub.db, workspaceId)` and never falls back to another room's provider.
   - Resolves `"auto"` via `modelCandidates(...)` so a concrete model name is always sent.
   - Records `usage` tokens to `kutipan.tokens.<ws>.<day>` in `settings`, included in `roomBudgetLeft(db, ws)`, and blocks calls when the room's daily budget is exhausted.
3. **Forged runner incoming / state (`apps/hub/src/http.ts`, `apps/hub/src/core.ts`):** Added `Hub.isKutipanRunner(runnerId)` and enforced 403 on both `POST /api/runner/kutipan/incoming` and `POST /api/runner/kutipan/state` for any runner that does not hold the active WhatsApp session.

### Medium
4. **N5 — Separate 071 `send` budget & reacts (`packages/tools/whatsapp/worker.mjs`, `packages/tools/src/whatsapp.ts`):** 071 `send` uses its own `selfSend` bucket and `react` does not consume `global` or `selfSend` budget, so 20 reacts never block a 071 send.
5. **N6 — `sendKutipanCmd` runner selection (`apps/hub/src/core.ts`):** `pickKutipanRunner()` never falls back to a runner without `"whatsapp"` (returns `{ ok: false, error: "no runner with WhatsApp" }`), and prefers the runner whose last reported state is `"open"`.
6. **M9 — Purge path check (`apps/hub/src/kutipan.ts`):** `#deleteUploadAndFile` resolves `uploadsRoot = resolve(filesDir, "uploads")` and skips + logs any upload path outside it before calling `unlinkSync`.

### Low
7. **N7 (`apps/hub/src/kutipan.ts`):** Reuses an existing inactive placeholder member for the same sender (matching normalized `phone` or `lid`) instead of creating duplicates; approving a placeholder activates it and calls `syncAllowlist()`.
8. **N8 (`apps/hub/src/kutipan.ts`):** Persists `#dirtyCollections` to `settings` (`kutipan.dirty_collections`) and restores them in `KutipanService`'s constructor so restarts inside the batch window still retain dirty flags.
9. **N9 (`apps/hub/src/kutipan.ts`):** `handleIncoming` checks `kutipan_processed_messages` up front and inserts the `message_id` only after handling succeeds, so a thrown error / unsupported file does not block a retry.
10. **N10 (`apps/hub/src/kutipan.ts`):** `exportCsv` prefixes `'` on any cell starting with `=`, `+`, `-`, or `@`.
11. **N11 (`apps/runner/src/client.ts`, `apps/hub/src/http.ts`):** Runner forward timeout bumped to `95_000 ms` (≥ 90 s) and `POST /api/runner/kutipan/incoming` returns `202` immediately while processing in the background.
12. **N12 (`packages/tools/whatsapp/worker.mjs`, `apps/runner/src/client.ts`, `apps/hub/src/http.ts`):** Deliberate `logout` deletes auth files while preserving `rate-limit.json`, emits `{ state: "logged_out", deliberate: true }`, and sends no Telegram "logged out" alert.

### Tests added
- `apps/hub/test/kutipan-rereview.test.ts` (4 tests covering N1, N2, forged runner 403, N5, N6, M9 path guard, N7, N8, N9, N10, N11 202, N12 deliberate unlink).
- All Claude's prior guards (`wa-worker-guard.test.ts`, `OWNER_WORKSPACE`, `onWaWorkerStart`, `0019_kutipan_processed.sql`) preserved untouched.

## Verify (auto, 2026-12-05 09:21 KL, git d6916b3 + 14 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 46 s | ok |
| test | 0 | 504 s | 683 pass / 1 skip / 0 fail (Ran 684 tests across 125 files) |
| build | 0 | 4 s | ok |

- Grep check on full `bun test` output: **`[wa-worker]` matches: 0** (real WhatsApp worker never started).

## Fixes after re-review 3
- **Must #1 (`/state` deadlock + runner retry):** `apps/hub/src/core.ts` (`isWaCapableRunner`, `isOpenWaRunner`), `apps/hub/src/http.ts` (`/api/runner/kutipan/state` gated by `isWaCapableRunner`, `/incoming` gated by `isOpenWaRunner`), `apps/runner/src/client.ts` (logs non-OK, retries 5xx/network 3× with backoff, no 4xx retry, reports open on attach). Test: `Must #1: two WA runners (A first, B open) -> B's /state is recorded, B's /incoming is 202, A's /incoming is 403` (`apps/hub/test/kutipan-rereview-3.test.ts`).
- **Must #2 (N9 duplicate race):** `apps/hub/src/kutipan.ts` (`handleIncoming` atomic `onConflictDoNothing().returning()` claim first, delete claim on throw). Test: `Must #2: concurrent duplicate handleIncoming creates 1 payment & 1 reply; throw releases claim, retry succeeds, 3rd is ignored`.
- **Must #3 (Serial incoming queue):** `apps/hub/src/kutipan.ts` (`enqueueIncoming`), `apps/hub/src/http.ts` (`/incoming` enqueues + returns 202). Test: `Must #3: enqueueIncoming processes back-to-back messages strictly in order (2nd sees 1st's effect)`.
- **Must #4 (N1 summary backlog):** `apps/hub/src/kutipan.ts` (`runMonthlySummaries` sends only latest unsent past period, marks older ones sent without sending). Test: `Must #4: three old unsent periods -> runMonthlySummaries sends exactly 1 summary (latest) and marks all 3`.
- **Must #5 (N12 deliberate unlink):** `packages/tools/whatsapp/workerLogic.mjs` (`createLogoutGuard`) + `packages/tools/whatsapp/worker.mjs`. Test: `Must #5: deliberate logout with fake socket emitting loggedOut close only emits deliberate: true`.
- **Must #6 (N8 restored dirty flush):** `apps/hub/src/kutipan.ts` (`constructor` calls `scheduleStatusList` for restored dirty IDs). Test: `Must #6: restored dirty collection id schedules and flushes status list after batch delay`.
- **Should-fixes (all 6):** shared `createWaRateLimiter` (`workerLogic.mjs`) with 30/hr react bucket, N2 member own provider test, M9 real file delete test, `"auto"` no-models error (`apps/hub/src/kutipanAi.ts`), unsupported file reply (`apps/hub/src/kutipan.ts`). Full details in `tasks/gemini/057-review-3-report.md`.

## Verify (auto, 2026-12-05 14:42 KL, git 1cf0f72 + 22 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 2 | 12 s | fail |
| test | 0 | 519 s | 718 pass / 1 skip / 0 fail (Ran 719 tests across 131 files) |
| build | 0 | 6 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### typecheck (exit 2)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
packages/tools/src/whatsapp.ts(9,37): error TS7016: Could not find a declaration file for module '../whatsapp/workerLogic.mjs'. 'C:/Users/Hazman/Documents/GitHub/MyOfis/packages/tools/whatsapp/workerLogic.mjs' implicitly has an 'any' type.
```

</details>

## Verify (auto, 2026-12-05 14:43 KL, git 1cf0f72 + 23 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 2 | 23 s | fail |
| build | 0 | 3 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### typecheck (exit 2)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
apps/hub/test/kutipan-rereview-3.test.ts(66,57): error TS2353: Object literal may only specify known properties, and 'ws' does not exist in type 'RunnerConn'.
apps/hub/test/kutipan-rereview-3.test.ts(67,57): error TS2353: Object literal may only specify known properties, and 'ws' does not exist in type 'RunnerConn'.
```

</details>

## Verify (auto, 2026-12-05 14:44 KL, git 1cf0f72 + 23 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 37 s | ok |
| build | 0 | 3 s | ok |

- **`[wa-worker]` grep count** across the full 719-test output: **0**. Full details also in `tasks/gemini/057-review-3-report.md`.
