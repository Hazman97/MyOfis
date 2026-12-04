import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { decryptFileStream } from "@agent-office/shared/node/offsiteCrypto";
import type { OffsiteManifest } from "../src/offsiteBackup.ts";

/**
 * Restore an encrypted offsite backup into an EMPTY target directory (task 068).
 * Never touches live `data/`. Refuses any non-empty target folder.
 * Streams every file to disk (never loads large files into memory).
 * On a per-file decrypt/sha256 failure, warns and continues, returning a summary.
 *
 * CLI usage (credentials via env only — never pass secrets on the command line):
 *   R2_ENDPOINT=... R2_BUCKET=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... \
 *   bun apps/hub/scripts/offsite-restore.ts --date YYYY-MM-DD --to <empty-folder>
 * Passphrase is read from BACKUP_PASSPHRASE env var or a hidden TTY prompt.
 */

async function streamS3ToFile(file: ReturnType<Bun.S3Client["file"]>, dstPath: string): Promise<void> {
  const fh = await open(dstPath, "w");
  try {
    const reader = file.stream().getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) await fh.write(value);
    }
  } finally {
    await fh.close();
  }
}

export interface RestoreSummary {
  date: string;
  restored: number;
  failed: number;
  warnings: string[];
  totalBytes: number;
}

export async function restoreOffsiteBackup(opts: {
  client: Bun.S3Client;
  date: string;
  toDir: string;
  passphrase: string;
}): Promise<RestoreSummary> {
  const { client, date, passphrase } = opts;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`Invalid --date "${date}" (expected YYYY-MM-DD)`);
  }
  const dest = resolve(opts.toDir);
  if (existsSync(dest)) {
    const entries = readdirSync(dest);
    if (entries.length > 0) {
      throw new Error(`Refusing to restore into non-empty folder: ${dest}`);
    }
  } else {
    mkdirSync(dest, { recursive: true });
  }

  const workDir = mkdtempSync(join(tmpdir(), "myofis-restore-"));
  try {
    const manifestKey = `myofis/${date}/manifest.json.enc`;
    const manifestEncPath = join(workDir, "manifest.enc");
    const manifestDecPath = join(workDir, "manifest.json");
    await streamS3ToFile(client.file(manifestKey), manifestEncPath);
    await decryptFileStream(manifestEncPath, manifestDecPath, passphrase);
    const manifest = JSON.parse(readFileSync(manifestDecPath, "utf8")) as OffsiteManifest;
    if (manifest.date !== date || !Array.isArray(manifest.files)) {
      throw new Error("Manifest date mismatch or invalid manifest");
    }

    let restored = 0;
    let failed = 0;
    let totalBytes = 0;
    const warnings: string[] = [];

    for (let i = 0; i < manifest.files.length; i++) {
      const entry = manifest.files[i]!;
      const target = resolve(dest, entry.path);
      const rel = relative(dest, target);
      if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
        throw new Error(`Refusing path traversal in manifest: ${entry.path}`);
      }
      mkdirSync(dirname(target), { recursive: true });
      const encPath = join(workDir, `f-${i}.enc`);
      try {
        await streamS3ToFile(client.file(entry.remote_key), encPath);
        const dec = await decryptFileStream(encPath, target, passphrase);
        if (dec.sha256 !== entry.sha256) {
          rmSync(target, { force: true });
          const w = `SHA-256 mismatch on ${entry.path}: expected ${entry.sha256}, got ${dec.sha256}`;
          warnings.push(w);
          failed++;
          continue;
        }
        restored++;
        totalBytes += dec.plaintextBytes;
      } catch (err) {
        rmSync(target, { force: true });
        let msg = (err as Error).message;
        if (passphrase && msg.includes(passphrase)) msg = msg.split(passphrase).join("[REDACTED]");
        warnings.push(`${entry.path}: ${msg}`);
        failed++;
      } finally {
        rmSync(encPath, { force: true });
      }
    }

    return { date, restored, failed, warnings, totalBytes };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--") && i + 1 < argv.length) {
      out[a.slice(2)] = argv[++i]!;
    }
  }
  return out;
}

/** Read passphrase from BACKUP_PASSPHRASE env var or a hidden TTY prompt (muted echo). */
async function readPassphrase(): Promise<string> {
  const fromEnv = process.env.BACKUP_PASSPHRASE?.trim();
  if (fromEnv) return fromEnv;
  if (!process.stdin.isTTY) {
    const text = await new Response(Bun.stdin.stream()).text();
    return text.trim();
  }
  process.stderr.write("Backup passphrase (hidden): ");
  return new Promise((res) => {
    const chunks: string[] = [];
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    const onData = (ch: string) => {
      if (ch === "\r" || ch === "\n" || ch === "\u0004") {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdin.off("data", onData);
        process.stderr.write("\n");
        res(chunks.join("").trim());
      } else if (ch === "\u0003") {
        process.stdin.setRawMode(false);
        process.exit(130);
      } else if (ch === "\u007f" || ch === "\b") {
        chunks.pop();
      } else {
        chunks.push(ch);
      }
    };
    process.stdin.on("data", onData);
  });
}

if (import.meta.main) {
  const args = parseArgs(process.argv.slice(2));
  if (args["secret-key"]) {
    console.error("Do not pass --secret-key on the command line; set R2_SECRET_ACCESS_KEY in the environment instead.");
    process.exit(1);
  }
  const date = args.date;
  const toDir = args.to;
  const endpoint = args.endpoint ?? process.env.R2_ENDPOINT ?? "";
  const bucket = args.bucket ?? process.env.R2_BUCKET ?? "";
  const region = args.region ?? process.env.R2_REGION ?? "auto";
  const accessKeyId = args["access-key"] ?? process.env.R2_ACCESS_KEY_ID ?? "";
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY ?? "";

  if (!date || !toDir || !endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    console.error("Usage: R2_SECRET_ACCESS_KEY=... bun apps/hub/scripts/offsite-restore.ts --date YYYY-MM-DD --to <empty-dir> --endpoint ... --bucket ... --access-key ...");
    process.exit(1);
  }
  const passphrase = await readPassphrase();
  const client = new Bun.S3Client({ accessKeyId, secretAccessKey, bucket, region, endpoint });
  const res = await restoreOffsiteBackup({ client, date, toDir, passphrase });
  for (const w of res.warnings) console.warn(`WARN: ${w}`);
  console.log(`Restored ${res.restored} files (${res.totalBytes} bytes, ${res.failed} failed) from ${res.date} into ${resolve(toDir)}`);
  if (res.failed > 0) process.exit(2);
}
