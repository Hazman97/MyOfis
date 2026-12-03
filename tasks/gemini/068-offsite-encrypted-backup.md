# 068: Offsite encrypted backup (Cloudflare R2 or any S3-compatible storage)

Today the nightly backup (`apps/hub/src/backup.ts`) writes to `data/backups/` on the **same PC**, so a dead SSD or
a theft loses everything. The owner already uses Cloudflare, so R2 is the default target.

Read first: `SUPERVISOR.md`, CLAUDE.md "Nightly backup" (`VACUUM INTO`, `mirror()`, `BACKUP_HOUR`, `BACKUP_KEEP`),
`apps/hub/src/backup.ts`, `apps/hub/src/crypto.ts`, Bun's built-in S3 client (`Bun.S3Client`; check the API in the
Bun version we use, 1.3.13, and quote it in the report). No new npm packages.

## Encryption (pure, `packages/shared/src/offsiteCrypto.ts` or the hub, tested)
- **Key:** from an owner **passphrase** via `scrypt` (node:crypto; N ≥ 2^15, r 8, p 1), with a random 16-byte salt
  per file.
- **File format:**
  - header `MYOFISBK1` + salt + scrypt params;
  - then 4 MB chunks, each AES-256-GCM with its own 12-byte nonce (counter-based, never reused) and the chunk index
    + last-chunk flag in the AAD, so reordering, truncation and tampering are detected.
  - Stream it; never load a 2 GB video into memory.
- **Passphrase storage:** it is stored encrypted with `SECRETS_KEY` in `settings` `backup.offsite`, so nightly runs
  work unattended. It is never returned to the browser. The UI shows a strong warning in BM: "Simpan passphrase ni
  dalam password manager. Tanpa dia, backup offsite tak boleh dibuka."

## What is uploaded
- **Each night, after the local backup succeeds:**
  - the DB snapshot, `projects/` and `skills/` as one encrypted file per file;
  - plus an encrypted `manifest.json`: path, size, sha256 of the plaintext, date.
  - Remote layout: `myofis/<YYYY-MM-DD>/…`.
- **`data/files`:** incremental. Only new or changed files are uploaded, tracked in the local state file
  `data/backups/offsite-state.json` (path → size + mtime + sha256).
  - Setting `include_media`, default off: when off, videos/audio over 50 MB are skipped and listed in the report.
  - Setting `max_upload_gb_per_night`, default 5: the remainder continues the next night.
- **`.env`:** never uploaded unless the owner turns on "include .env (encrypted)", default off. Either way, the
  card reminds him to keep `SECRETS_KEY` in his password manager, because restoring provider keys needs it.

## Retention (pure `pruneSchedule(dates, today)`, tested)
Keep 14 daily, 8 weekly (Sundays) and 6 monthly (the 1st, or the first backup of the month); delete the other
remote folders. Incremental `files/` objects are never pruned (same rule as the local mirror).

## Verification and restore
- **Verify:** after each upload, download the manifest and one random file, decrypt them, check the sha256, and
  record `verified_at`.
- **Restore:** CLI `bun apps/hub/scripts/offsite-restore.ts --date YYYY-MM-DD --to <empty folder>`. It asks for the
  passphrase on stdin, downloads, decrypts and verifies every sha256, and **refuses a non-empty folder**. It never
  touches live `data/`.
- **Status:** shown in Settings → Integrations → Backup card (last upload, size, verified, next run) and on the 063
  Health page.
- **Failure:** sends a Telegram alert.

## Settings
- `settings` `backup.offsite` = `{enabled, endpoint, bucket, region, access_key_id, secret_enc, passphrase_enc,
  include_media, include_env, max_upload_gb_per_night}`. Owner only.
- "Test connection" writes and deletes a tiny object.
- `docs/offsite-backup.md`: creating an R2 bucket + an API token scoped to that one bucket.

## Tests
- Encrypt/decrypt round trip (small, and a multi-chunk file over 8 MB).
- A changed byte, a swapped chunk, a truncated file and a wrong passphrase all fail clearly.
- `pruneSchedule` across month and year boundaries.
- Incremental state (an unchanged file is not re-uploaded; a changed one is).
- The nightly cap.
- A fake S3 server (`Bun.serve`, the endpoint is configurable) for upload, verify, prune and restore end to end.
- Restore refuses a non-empty folder.
- The secret and passphrase never appear in any API response.

## Proof
Raw new tests, typecheck, full `bun test`, the web build, and a backup card screenshot. Do not use the owner's real
R2 or real data. Anything not run is NOT RUN. Do not commit.
