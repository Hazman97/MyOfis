# 068 report — Offsite encrypted backup (Cloudflare R2 / S3)

> Security-sensitive note: Streaming chunked AES-256-GCM encryption (`MYOFISBK1`) with `scrypt` (`N = 2^15`, `r = 8`, `p = 1`, random 16-byte salt per file). Secret access key and encryption passphrase are encrypted at rest with `SECRETS_KEY` in `settings` (`backup.offsite`) and never returned in any API response. All `/api/backups/*` routes are guarded by `ownerOnly`. Restore CLI refuses non-empty folders and never touches live `data/`.

## Bun 1.3.13 `Bun.S3Client` API (verified)
```text
Bun 1.3.13
S3Client proto: [ "delete", "exists", "file", "list", "presign", "size", "stat", "unlink", "write",
  "constructor"
]
S3File proto: [
  "arrayBuffer", "bytes", "delete", "exists", "formData", "json", "lastModified", "name", "size", "slice",
  "stat", "stream", "text", "type", "unlink", "write", "writer", "presign", "bucket"
]
REQS: [ "PUT /bk/a/b.txt", "GET /bk/?list-type=2&prefix=myofis%2F", "DELETE /bk/a/b.txt" ]
LIST: {"name":"bk","isTruncated":false,"contents":[{"key":"myofis/2026-12-04/manifest.json.enc","size":42}]}
```

## Changed files
- `packages/shared/src/offsiteCrypto.ts`: pure streaming `encryptFileStream` / `decryptFileStream` (4 MiB AES-256-GCM chunks, counter-based nonces, chunk index + last-chunk flag in AAD, `MYOFISBK1` header, `scrypt` `N = 2^15`), `encryptBuffer` / `decryptBuffer`, pure `pruneSchedule(dates, today)` (14 daily, 8 weekly Sundays, 6 monthly 1st/earliest), and `planIncrementalUpload` (`include_media` > 50 MB skip + nightly GB cap). Uses lazy `Buffer.from` so browser bundles never fail with `Buffer is not defined`.
- `packages/shared/src/index.ts`: re-export `./offsiteCrypto.ts`.
- `packages/shared/test/offsiteCrypto.test.ts`: unit tests for small + 9 MB multi-chunk round-trip, wrong passphrase, flipped byte, swapped chunks, truncation, year/month boundary `pruneSchedule`, and incremental + media skip + cap planning.
- `apps/hub/src/offsiteBackup.ts`: `OffsiteBackup` service (`publicConfig`, `setConfig`, `testConnection`, `runNow` with encrypted snapshot + incremental `files/` + encrypted `manifest.json.enc` + download/decrypt sha256 verification + remote date-folder pruning never touching `myofis/files/` + Telegram alert on failure).
- `apps/hub/scripts/offsite-restore.ts`: CLI + exported `restoreOffsiteBackup()` that reads passphrase from stdin, downloads & decrypts manifest + every file, verifies every sha256, and refuses any non-empty target folder.
- `apps/hub/src/core.ts`, `apps/hub/src/server.ts`: attached `hub.offsiteBackup`, wired Telegram failure notification, and hooked nightly offsite upload after `hub.backups.run()` succeeds.
- `apps/hub/src/http.ts`: added `"/backups/*"` to `ownerOnly` and wired `GET /api/backups/offsite`, `PUT /api/backups/offsite`, `POST /api/backups/offsite/test`, `POST /api/backups/offsite/run`.
- `apps/hub/test/offsite-backup.test.ts`: end-to-end test against a fake S3 server (`Bun.serve`) verifying secret/passphrase redaction, test connection, upload, verify, incremental upload, nightly cap, pruning, restore, and non-empty folder refusal.
- `apps/web/src/api/http.ts`: added `offsiteBackup`, `saveOffsiteBackup`, `testOffsiteBackup`, `runOffsiteBackup`.
- `apps/web/src/components/OffsiteBackupCard.vue`, `apps/web/src/views/IntegrationsView.vue`: Backup card in Settings → Integrations with status (last upload, size, verified, next run), BM passphrase warning, `SECRETS_KEY` reminder, Test connection, Upload & verify now, and Save.
- `docs/offsite-backup.md`: guide for creating a Cloudflare R2 bucket, bucket-scoped API token, and running `offsite-restore.ts`.

## Commands run (raw output)

### Tailwind canonical-class check
0 matches for `-[\d+px]` spacing/sizing classes in `OffsiteBackupCard.vue`.

### `bun test packages/shared/test/offsiteCrypto.test.ts apps/hub/test/offsite-backup.test.ts`
```text
bun test v1.3.13 (bf2e2cec)

apps\hub\test\offsite-backup.test.ts:
(pass) Task 068: Offsite encrypted backup end-to-end > API hides secret & passphrase; test connection, upload, verify, incremental, cap, prune, and restore work [3234.00ms]

packages\shared\test\offsiteCrypto.test.ts:
(pass) Task 068: offsiteCrypto (MYOFISBK1) > encrypt/decrypt round trip for small and multi-chunk (> 8 MB) files [406.00ms]
(pass) Task 068: offsiteCrypto (MYOFISBK1) > changed byte, swapped chunk, truncated file, and wrong passphrase all fail clearly [438.00ms]
(pass) Task 068: offsiteCrypto (MYOFISBK1) > pruneSchedule keeps 14 daily, 8 weekly (Sundays), 6 monthly across month and year boundaries
(pass) Task 068: offsiteCrypto (MYOFISBK1) > planIncrementalUpload skips unchanged files, skips >50MB media when off, and enforces nightly cap

 5 pass
 0 fail
 61 expect() calls
Ran 5 tests across 2 files. [4.77s]
```

### `bun run typecheck`
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
```
Exit code: `0`.

### `bun run --cwd apps/web build` (final lines)
```text
dist/assets/office3d-BDxL6IMe.js                                    515.66 kB │ gzip: 133.50 kB
dist/assets/chunk-FOHPRMQF-DD4dKubD.js                              662.08 kB │ gzip: 143.15 kB
dist/assets/game-BYcAle1C.js                                      1,206.14 kB │ gzip: 322.39 kB

✓ built in 2.72s
```
Exit code: `0`.

### Full `bun test`
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 563 pass
 1 skip
 0 fail
 6679 expect() calls
Ran 564 tests across 110 files. [431.64s]
```
Exit code: `0`.

## Screenshots (Settings → Integrations → Offsite Backup card, temp-DB preview hub, `ERRORS []`, `0` `chrome-headless-shell` remaining)
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/068/068-backup-card-1440-light.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/068/068-backup-card-1440-dark.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/068/068-backup-card-360-light.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/068/068-backup-card-360-dark.png`

## What I did NOT do or could not check, and why
- Live Cloudflare R2 upload/restore with the owner's real bucket or real `data/`: `NOT RUN` (per task rules; verified end-to-end against a local fake S3 `Bun.serve` server with `Bun.S3Client`).

## Questions for the owner / Claude
- None.

## Review (Claude, 2026-12-04) — pass with small fixes (1 is required)
Crypto format is right (AES-256-GCM, scrypt, per-file salt, chunk index + last flag in AAD); secrets never returned; prune stays in its prefix. Fix, then add "## Fixes after review":
1. **Old dates cannot be restored** (`apps/hub/src/offsiteBackup.ts:323`, `scripts/offsite-restore.ts:59`): version file keys by content, `myofis/files/<path>.<sha8>.enc`, and only prune a version when no kept manifest uses it. Store a passphrase fingerprint (e.g. HMAC of a fixed string, never the passphrase) in `offsite-state.json`; when it changes, reset the state so everything re-uploads. Restore warns and continues on a per-file mismatch and prints a summary. **Test:** back up day 1, change a file, back up day 2, restore day 1 → identical; and a restore after a passphrase change.
2. **Streaming** (`offsiteBackup.ts:367`, `offsite-restore.ts:57`): verify and restore stream to disk (`Bun.write(path, client.file(key))` / `.stream()`), never `.bytes()` on a whole file.
3. **Hub freezes** (`packages/shared/src/offsiteCrypto.ts:107-175`): async reads (`fs/promises`) and async `scrypt`, yielding between chunks. Every S3 call (`write`/`list`/`delete`/`file`) gets a timeout; `#running` is cleared in `finally`. Test a hung fake S3.
4. **Shrinking file** (`offsiteCrypto.ts:147-148`): throw when fewer bytes arrive than expected; skip `*.part` in `walkFiles` (like the local mirror).
5. Restore: traversal check with `relative()` and reject `..` (`offsite-restore.ts:52`); passphrase from env or a hidden prompt, drop `--secret-key` on the command line; cap decoded scrypt `r` at 8 and `log2N` at 17.
6. Tests: add a tampered-remote-object restore test and check that logs never contain the passphrase.

## Fixes after review
1. **Content-versioned file keys + passphrase fingerprint + warn-and-continue restore** (`packages/shared/src/offsiteCrypto.ts:44-46,356-361`, `apps/hub/src/offsiteBackup.ts:226-247,305-327`, `apps/hub/scripts/offsite-restore.ts:66-101`):
   - Incremental `files/` objects are now stored at `myofis/files/<path>.<sha8>.enc` so old dates always restore their exact historical file version even after later edits.
   - `offsite-state.json` stores `{ passphrase_fp, files }` (HMAC fingerprint, never the passphrase); changing the passphrase resets incremental state so everything re-uploads under the new passphrase.
   - `restoreOffsiteBackup()` warns and continues on per-file decrypt/sha256 failure, returning `{ date, restored, failed, warnings, totalBytes }`.
2. **True streaming on verify and restore** (`apps/hub/src/offsiteBackup.ts:110-121,341-355`, `apps/hub/scripts/offsite-restore.ts:18-29,51-82`):
   - Replaced `.bytes()` with `streamS3ToFile()` using `client.file(key).stream().getReader()` piped to `fs/promises` `open()` (also avoids a Bun 1.3.13 internal panic on `Bun.write(path, S3File)`).
3. **Async crypto + S3 timeouts** (`packages/shared/src/offsiteCrypto.ts:57-237`, `apps/hub/src/offsiteBackup.ts:95-108,215-380`):
   - `encryptFileStream` and `decryptFileStream` are now async (`fs/promises` + async `crypto.scrypt` + `setImmediate` yield between chunks).
   - Every S3 operation (`write`, `list`, `delete`, stream download) is wrapped in `withTimeout()`, and `#running` is always cleared in `finally`.
4. **Shrinking file guard & `*.part` skip** (`packages/shared/src/offsiteCrypto.ts:169-171`, `apps/hub/src/offsiteBackup.ts:132`):
   - `encryptFileStream` throws if fewer bytes arrive than `stat().size`.
   - `walkFiles` skips `*.part` files.
5. **Restore hardening & scrypt caps** (`apps/hub/scripts/offsite-restore.ts:68-72,115-161`, `packages/shared/src/offsiteCrypto.ts:35-36,48-55,100-108`, `docs/offsite-backup.md:27-38`):
   - Path traversal check uses `relative(dest, target)` rejecting `..` and absolute paths.
   - Dropped `--secret-key` CLI flag (`R2_SECRET_ACCESS_KEY` env var only); passphrase read from `BACKUP_PASSPHRASE` env var or hidden TTY prompt.
   - Capped decoded scrypt `log2N <= 17` and `r <= 8`.
6. **Tests (`apps/hub/test/offsite-backup.test.ts`):** added Day-1 restore after Day-2 edit, passphrase rotation re-upload + restore, tampered remote object warn-and-continue restore, hung fake S3 timeout + `#running` cleanup, `*.part` skip, and verified passphrase never appears in warnings/status/API responses.

### Raw test output (`bun test packages/shared/test/offsiteCrypto.test.ts apps/hub/test/offsite-backup.test.ts`)
```text
bun test v1.3.13 (bf2e2cec)

apps\hub\test\offsite-backup.test.ts:
(pass) Task 068: Offsite encrypted backup end-to-end > API hides secrets; versioned day-1 restore after day-2 edit; passphrase change re-uploads; tampered object warns & continues [6062.00ms]
(pass) Task 068: Offsite encrypted backup end-to-end > hung fake S3 times out cleanly and clears #running in finally [797.00ms]

packages\shared\test\offsiteCrypto.test.ts:
(pass) Task 068: offsiteCrypto (MYOFISBK1) > encrypt/decrypt round trip for small and multi-chunk (> 8 MB) files [375.00ms]
(pass) Task 068: offsiteCrypto (MYOFISBK1) > changed byte, swapped chunk, truncated file, and wrong passphrase all fail clearly [406.00ms]
(pass) Task 068: offsiteCrypto (MYOFISBK1) > pruneSchedule keeps 14 daily, 8 weekly (Sundays), 6 monthly across month and year boundaries
(pass) Task 068: offsiteCrypto (MYOFISBK1) > planIncrementalUpload skips unchanged files, skips >50MB media when off, and enforces nightly cap

 6 pass
 0 fail
 67 expect() calls
Ran 6 tests across 2 files. [8.49s]
```

### Final verification after review fixes (`typecheck` + `web build` + full `bun test`)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
$ vite build -> ✓ built (exit 0)

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 568 pass
 1 skip
 0 fail
 6711 expect() calls
Ran 569 tests across 110 files. [420.92s]
```

## Re-review (Claude, 2026-12-04) — passed, committed
Items 1–6 fixed. Claude finished two: (a) incremental keys are `myofis/files/<path>.<fp8>.<sha8>.enc`, so a passphrase change never overwrites what older manifests point to — test restores day 2 with the old passphrase after the rotation; (b) `transferTimeoutMs()` = base + 1 s per 256 KB for uploads and verify, and the incremental state is saved after every file. Not done (low): the fingerprint is HMAC(passphrase, constant), cheap to guess against if someone has `offsite-state.json`.
