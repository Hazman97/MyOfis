# Offsite Encrypted Backup (Cloudflare R2 / S3)

MyOfis encrypts every backup file locally with **AES-256-GCM** (4 MiB authenticated chunks, `scrypt` key derivation with `N = 2^15`, random 16-byte salt per file) before uploading to Cloudflare R2 or any S3-compatible bucket.

## 1. Create a Cloudflare R2 bucket
1. Open the Cloudflare dashboard → **R2 Object Storage** → **Create bucket**.
2. Name it e.g. `myofis-backups` (region: Automatic).

## 2. Create a bucket-scoped API token
1. In **R2** → **Manage R2 API Tokens** → **Create API token**.
2. Permissions: **Object Read & Write**.
3. Specify bucket: **Apply to specific buckets only** → select `myofis-backups`.
4. Copy:
   - **Access Key ID**
   - **Secret Access Key**
   - **S3 Endpoint**: `https://<YOUR_ACCOUNT_ID>.r2.cloudflarestorage.com`

## 3. Configure in MyOfis
1. Open **Settings → Integrations → Offsite Encrypted Backup**.
2. Paste the Endpoint, Bucket, Region (`auto`), Access Key ID, Secret Access Key, and a strong **Passphrase**.
3. **Important:** Save both your **passphrase** AND your `.env` `SECRETS_KEY` in a password manager. Without the passphrase, offsite backups cannot be decrypted; without `SECRETS_KEY`, encrypted provider/integration keys inside the restored DB cannot be decrypted.
4. Click **Test connection**, then **Save**, and optionally **Run now**.

## 4. Restoring a backup
The restore CLI never touches your live `data/` folder and refuses any non-empty target directory:

```powershell
$env:R2_SECRET_ACCESS_KEY = "<SECRET_ACCESS_KEY>"
bun apps/hub/scripts/offsite-restore.ts `
  --date 2026-12-04 `
  --to C:\temp\myofis-restore-2026-12-04 `
  --endpoint https://<ACCOUNT_ID>.r2.cloudflarestorage.com `
  --bucket myofis-backups `
  --access-key <ACCESS_KEY_ID>
```

Pass the secret via `R2_SECRET_ACCESS_KEY` (never on the command line). It prompts for your passphrase with hidden input (or reads `BACKUP_PASSPHRASE`), streams and decrypts `manifest.json.enc` and every file, verifies every plaintext SHA-256 hash, warns on any mismatched file while continuing, and prints a summary. To promote a restored snapshot to live, stop MyOfis first and copy the verified files into `data/` manually.
