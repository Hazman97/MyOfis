import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { TIMEZONE, dayKey } from "@agent-office/shared";
import {
  decryptFileStream,
  encryptBuffer,
  encryptFileStream,
  passphraseFingerprint,
  planIncrementalUpload,
  pruneSchedule,
  type LocalFileEntry,
  type OffsiteFileState,
} from "@agent-office/shared/node/offsiteCrypto";
import { keyHint, type Secrets } from "./crypto.ts";
import type { Hub } from "./core.ts";
import { settings } from "./db/schema.ts";
import { HttpError } from "./repo.ts";

export const OFFSITE_CONFIG_KEY = "backup.offsite";
export const OFFSITE_LAST_KEY = "offsite_backup.last";
const DEFAULT_S3_TIMEOUT_MS = 60_000;
/** Time limit for moving one object: the base limit plus 1 s per 256 KB, so big files on a slow line still finish. */
export function transferTimeoutMs(baseMs: number, bytes: number): number {
  return baseMs + Math.ceil(Math.max(0, bytes) / (256 * 1024)) * 1000;
}

const StoredOffsiteConfig = z.object({
  enabled: z.boolean().default(false),
  endpoint: z.string().default(""),
  bucket: z.string().default(""),
  region: z.string().default("auto"),
  access_key_id: z.string().default(""),
  secret_enc: z.string().nullable().default(null),
  secret_hint: z.string().nullable().default(null),
  passphrase_enc: z.string().nullable().default(null),
  include_media: z.boolean().default(false),
  include_env: z.boolean().default(false),
  max_upload_gb_per_night: z.number().min(0.001).max(500).default(5),
});

export const OffsiteConfigInput = z.object({
  enabled: z.boolean().optional(),
  endpoint: z.string().trim().max(500).refine((v) => v === "" || /^https?:\/\//i.test(v), "Endpoint must be http(s) URL").optional(),
  bucket: z.string().trim().max(120).optional(),
  region: z.string().trim().max(64).optional(),
  access_key_id: z.string().trim().max(200).optional(),
  secret_access_key: z.string().max(500).optional(),
  passphrase: z.string().max(500).optional(),
  include_media: z.boolean().optional(),
  include_env: z.boolean().optional(),
  max_upload_gb_per_night: z.number().min(0.001).max(500).optional(),
});

export interface OffsitePublicConfig {
  enabled: boolean;
  endpoint: string;
  bucket: string;
  region: string;
  access_key_id: string;
  has_secret: boolean;
  secret_hint: string | null;
  has_passphrase: boolean;
  include_media: boolean;
  include_env: boolean;
  max_upload_gb_per_night: number;
}

export interface OffsiteManifestEntry {
  path: string;
  remote_key: string;
  size: number;
  sha256: string;
}

export interface OffsiteManifest {
  version: 1;
  date: string;
  created_at: string;
  files: OffsiteManifestEntry[];
  skipped_media: string[];
  deferred_cap: string[];
}

export interface OffsiteLastStatus {
  ok: boolean;
  at: string;
  date: string | null;
  files_uploaded: number;
  bytes_uploaded: number;
  skipped_media: string[];
  deferred_cap: string[];
  pruned_dates: string[];
  verified_at: string | null;
  error: string | null;
  detail: string;
}

interface StoredIncrementalState {
  passphrase_fp: string;
  files: Record<string, OffsiteFileState>;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolveP, rejectP) => {
    const timer = setTimeout(() => rejectP(new Error(`S3 ${label} timed out after ${ms} ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolveP(v);
      },
      (e) => {
        clearTimeout(timer);
        rejectP(e);
      },
    );
  });
}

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

function walkFiles(rootDir: string, prefix = ""): LocalFileEntry[] {
  if (!existsSync(rootDir)) return [];
  const out: LocalFileEntry[] = [];
  const stack = [rootDir];
  while (stack.length) {
    const dir = stack.pop()!;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) {
        // Skip incomplete partial uploads (*.part), matching the local mirror
        if (entry.name.endsWith(".part")) continue;
        const st = statSync(full);
        const rel = relative(rootDir, full).replace(/\\/g, "/");
        out.push({ relPath: prefix ? `${prefix}/${rel}` : rel, size: st.size, mtimeMs: st.mtimeMs });
      }
    }
  }
  return out;
}

export class OffsiteBackup {
  #running = false;
  onFailure: ((message: string) => Promise<void>) | null = null;

  constructor(
    private readonly hub: Hub,
    private readonly secrets: Secrets,
    private readonly repoRoot: string = resolve(import.meta.dir, "../../.."),
  ) {}

  get isRunning(): boolean {
    return this.#running;
  }

  #readStored() {
    const row = this.hub.db.select().from(settings).where(eq(settings.key, OFFSITE_CONFIG_KEY)).get();
    const parsed = StoredOffsiteConfig.safeParse(row?.value ?? {});
    return parsed.success ? parsed.data : StoredOffsiteConfig.parse({});
  }

  isEnabled(): boolean {
    const s = this.#readStored();
    return Boolean(s.enabled && s.endpoint && s.bucket && s.access_key_id && s.secret_enc && s.passphrase_enc);
  }

  publicConfig(): OffsitePublicConfig {
    const s = this.#readStored();
    return {
      enabled: s.enabled,
      endpoint: s.endpoint,
      bucket: s.bucket,
      region: s.region,
      access_key_id: s.access_key_id,
      has_secret: !!s.secret_enc,
      secret_hint: s.secret_hint,
      has_passphrase: !!s.passphrase_enc,
      include_media: s.include_media,
      include_env: s.include_env,
      max_upload_gb_per_night: s.max_upload_gb_per_night,
    };
  }

  lastStatus(): OffsiteLastStatus | null {
    const row = this.hub.db.select().from(settings).where(eq(settings.key, OFFSITE_LAST_KEY)).get();
    return (row?.value as OffsiteLastStatus | undefined) ?? null;
  }

  #saveLastStatus(st: OffsiteLastStatus) {
    this.hub.db
      .insert(settings)
      .values({ key: OFFSITE_LAST_KEY, value: st })
      .onConflictDoUpdate({ target: settings.key, set: { value: st } })
      .run();
  }

  setConfig(input: unknown): OffsitePublicConfig {
    const parsed = OffsiteConfigInput.safeParse(input);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid offsite backup config");
    const d = parsed.data;
    const prev = this.#readStored();
    const next = {
      enabled: d.enabled ?? prev.enabled,
      endpoint: (d.endpoint ?? prev.endpoint).replace(/\/$/, ""),
      bucket: d.bucket ?? prev.bucket,
      region: d.region ?? prev.region,
      access_key_id: d.access_key_id ?? prev.access_key_id,
      secret_enc: d.secret_access_key === undefined ? prev.secret_enc : d.secret_access_key ? this.secrets.encrypt(d.secret_access_key) : null,
      secret_hint: d.secret_access_key === undefined ? prev.secret_hint : d.secret_access_key ? keyHint(d.secret_access_key) : null,
      passphrase_enc: d.passphrase === undefined ? prev.passphrase_enc : d.passphrase ? this.secrets.encrypt(d.passphrase) : null,
      include_media: d.include_media ?? prev.include_media,
      include_env: d.include_env ?? prev.include_env,
      max_upload_gb_per_night: d.max_upload_gb_per_night ?? prev.max_upload_gb_per_night,
    };
    this.hub.db
      .insert(settings)
      .values({ key: OFFSITE_CONFIG_KEY, value: next })
      .onConflictDoUpdate({ target: settings.key, set: { value: next } })
      .run();
    return this.publicConfig();
  }

  #createClient(): { client: Bun.S3Client; passphrase: string; cfg: z.infer<typeof StoredOffsiteConfig> } {
    const cfg = this.#readStored();
    if (!cfg.endpoint || !cfg.bucket || !cfg.access_key_id || !cfg.secret_enc) {
      throw new HttpError(400, "Offsite backup endpoint, bucket, access key, and secret are required");
    }
    if (!cfg.passphrase_enc) {
      throw new HttpError(400, "Offsite backup passphrase is required");
    }
    const secretAccessKey = this.secrets.decrypt(cfg.secret_enc);
    const passphrase = this.secrets.decrypt(cfg.passphrase_enc);
    const client = new Bun.S3Client({
      accessKeyId: cfg.access_key_id,
      secretAccessKey,
      bucket: cfg.bucket,
      region: cfg.region || "auto",
      endpoint: cfg.endpoint,
    });
    return { client, passphrase, cfg };
  }

  async testConnection(timeoutMs = DEFAULT_S3_TIMEOUT_MS): Promise<{ ok: true; key: string }> {
    const { client } = this.#createClient();
    const key = `myofis/.connection-test-${Date.now()}.txt`;
    await withTimeout(client.write(key, "ok"), timeoutMs, "write");
    await withTimeout(client.delete(key), timeoutMs, "delete");
    return { ok: true, key };
  }

  #stateFilePath(): string {
    return join(this.hub.backups.dir, "offsite-state.json");
  }

  #readIncrementalState(currentFp: string): Record<string, OffsiteFileState> {
    const p = this.#stateFilePath();
    if (!existsSync(p)) return {};
    try {
      const raw = JSON.parse(readFileSync(p, "utf8")) as StoredIncrementalState | Record<string, OffsiteFileState>;
      if ("passphrase_fp" in raw && typeof raw.passphrase_fp === "string") {
        // If passphrase changed, reset state so every file re-uploads under the new passphrase
        if (raw.passphrase_fp !== currentFp) return {};
        return (raw.files ?? {}) as Record<string, OffsiteFileState>;
      }
      // Legacy state without fingerprint: reset so everything gets content-versioned with current passphrase
      return {};
    } catch {
      return {};
    }
  }

  #writeIncrementalState(passphraseFp: string, files: Record<string, OffsiteFileState>): void {
    const p = this.#stateFilePath();
    mkdirSync(dirname(p), { recursive: true });
    const payload: StoredIncrementalState = { passphrase_fp: passphraseFp, files };
    writeFileSync(p, JSON.stringify(payload, null, 2));
  }

  async #listAllKeys(client: Bun.S3Client, prefix: string, timeoutMs: number): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    for (let page = 0; page < 100; page++) {
      const res = await withTimeout(client.list({ prefix, continuationToken: token }), timeoutMs, "list");
      for (const obj of res.contents ?? []) {
        if (obj.key) keys.push(obj.key);
      }
      if (!res.isTruncated || !res.nextContinuationToken) break;
      token = res.nextContinuationToken;
    }
    return keys;
  }

  async runNow(
    now = new Date(),
    opts: { maxUploadBytesOverride?: number; envFilePath?: string; s3TimeoutMs?: number } = {},
  ): Promise<OffsiteLastStatus> {
    if (this.#running) throw new HttpError(409, "An offsite backup is already running");
    this.#running = true;
    const workDir = mkdtempSync(join(tmpdir(), "myofis-offsite-work-"));
    const today = dayKey(now.toISOString());
    const s3TimeoutMs = opts.s3TimeoutMs ?? DEFAULT_S3_TIMEOUT_MS;
    let activePassphrase = "";

    try {
      const { client, passphrase, cfg } = this.#createClient();
      activePassphrase = passphrase;
      const fp = passphraseFingerprint(passphrase);

      const localList = this.hub.backups.list();
      const latest = localList[0] ?? this.hub.backups.run(now);
      const snapshotDir = join(this.hub.backups.dir, latest.date);
      const date = latest.date;

      const manifestEntries: OffsiteManifestEntry[] = [];
      let filesUploaded = 0;
      let bytesUploaded = 0;

      // 1. Upload snapshot files (agent-office.db, projects/*, skills/*)
      const snapFiles = walkFiles(snapshotDir);
      for (const f of snapFiles) {
        const srcPath = join(snapshotDir, f.relPath);
        const encTmp = join(workDir, "upload.enc");
        const enc = await encryptFileStream(srcPath, encTmp, passphrase);
        const remoteKey = `myofis/${date}/${f.relPath}.enc`;
        await withTimeout(client.write(remoteKey, Bun.file(encTmp)), transferTimeoutMs(s3TimeoutMs, enc.encryptedBytes), `write ${remoteKey}`);
        manifestEntries.push({ path: f.relPath, remote_key: remoteKey, size: enc.plaintextBytes, sha256: enc.sha256 });
        filesUploaded++;
        bytesUploaded += enc.encryptedBytes;
      }

      // 2. Optional .env (default off)
      if (cfg.include_env) {
        const envPath = opts.envFilePath ?? join(this.repoRoot, ".env");
        if (existsSync(envPath)) {
          const encTmp = join(workDir, "env.enc");
          const enc = await encryptFileStream(envPath, encTmp, passphrase);
          const remoteKey = `myofis/${date}/.env.enc`;
          await withTimeout(client.write(remoteKey, Bun.file(encTmp)), transferTimeoutMs(s3TimeoutMs, enc.encryptedBytes), `write ${remoteKey}`);
          manifestEntries.push({ path: ".env", remote_key: remoteKey, size: enc.plaintextBytes, sha256: enc.sha256 });
          filesUploaded++;
          bytesUploaded += enc.encryptedBytes;
        }
      }

      // 3. Incremental data/files/ — versioned by passphrase + content as myofis/files/<path>.<fp8>.<sha8>.enc,
      //    so a passphrase change never overwrites the copy an older manifest (old passphrase) points to
      const prevState = this.#readIncrementalState(fp);
      const nextState: Record<string, OffsiteFileState> = { ...prevState };
      const dataFiles = walkFiles(this.hub.config.filesDir);
      const maxBytes = opts.maxUploadBytesOverride ?? Math.floor(cfg.max_upload_gb_per_night * 1024 ** 3);
      const plan = planIncrementalUpload(dataFiles, prevState, {
        includeMedia: cfg.include_media,
        maxUploadBytes: maxBytes,
      });

      for (const f of plan.toUpload) {
        const srcPath = join(this.hub.config.filesDir, f.relPath);
        const encTmp = join(workDir, "inc.enc");
        const enc = await encryptFileStream(srcPath, encTmp, passphrase);
        const sha8 = enc.sha256.slice(0, 8);
        const remoteKey = `myofis/files/${f.relPath}.${fp.slice(0, 8)}.${sha8}.enc`;
        await withTimeout(client.write(remoteKey, Bun.file(encTmp)), transferTimeoutMs(s3TimeoutMs, enc.encryptedBytes), `write ${remoteKey}`);
        nextState[f.relPath] = { size: f.size, mtime_ms: f.mtimeMs, sha256: enc.sha256, remote_key: remoteKey };
        filesUploaded++;
        bytesUploaded += enc.encryptedBytes;
        // saved after every file, so a later failure does not make the next night re-upload (and re-fail on) them
        this.#writeIncrementalState(fp, nextState);
      }
      this.#writeIncrementalState(fp, nextState);

      for (const f of dataFiles) {
        const st = nextState[f.relPath];
        if (!st) continue;
        const remoteKey = st.remote_key ?? `myofis/files/${f.relPath}.${st.sha256.slice(0, 8)}.enc`;
        manifestEntries.push({
          path: `files/${f.relPath}`,
          remote_key: remoteKey,
          size: st.size,
          sha256: st.sha256,
        });
      }

      // 4. Upload encrypted manifest.json.enc
      const manifest: OffsiteManifest = {
        version: 1,
        date,
        created_at: now.toISOString(),
        files: manifestEntries,
        skipped_media: plan.skippedMedia,
        deferred_cap: plan.deferredCap,
      };
      const manifestKey = `myofis/${date}/manifest.json.enc`;
      const manifestEnc = encryptBuffer(Buffer.from(JSON.stringify(manifest, null, 2), "utf8"), passphrase);
      await withTimeout(client.write(manifestKey, manifestEnc), s3TimeoutMs, `write ${manifestKey}`);
      bytesUploaded += manifestEnc.length;

      // 5. Verify: stream manifest + 1 random file to disk, decrypt, check sha256
      const dlManifestEnc = join(workDir, "manifest.enc");
      const dlManifestDec = join(workDir, "manifest.json");
      await withTimeout(streamS3ToFile(client.file(manifestKey), dlManifestEnc), s3TimeoutMs, "verify manifest");
      await decryptFileStream(dlManifestEnc, dlManifestDec, passphrase);
      const dlManifest = JSON.parse(readFileSync(dlManifestDec, "utf8")) as OffsiteManifest;
      if (dlManifest.date !== date || !Array.isArray(dlManifest.files)) {
        throw new Error("Offsite verification failed: manifest mismatch");
      }
      if (dlManifest.files.length > 0) {
        const pick = dlManifest.files[Math.floor(Math.random() * dlManifest.files.length)]!;
        const dlEncPath = join(workDir, "verify.enc");
        const dlDecPath = join(workDir, "verify.dec");
        await withTimeout(streamS3ToFile(client.file(pick.remote_key), dlEncPath), transferTimeoutMs(s3TimeoutMs, pick.size), `verify ${pick.path}`);
        const dec = await decryptFileStream(dlEncPath, dlDecPath, passphrase);
        if (dec.sha256 !== pick.sha256) {
          throw new Error(`Offsite verification failed: sha256 mismatch for ${pick.path}`);
        }
      }
      const verifiedAt = new Date().toISOString();

      // 6. Prune old remote date folders (never prune myofis/files/ objects used by kept manifests)
      const allKeys = await this.#listAllKeys(client, "myofis/", s3TimeoutMs);
      const dateSet = new Set<string>();
      for (const k of allKeys) {
        const m = k.match(/^myofis\/(\d{4}-\d{2}-\d{2})\//);
        if (m?.[1]) dateSet.add(m[1]);
      }
      const { remove } = pruneSchedule([...dateSet], today);
      for (const oldDate of remove) {
        const prefix = `myofis/${oldDate}/`;
        for (const k of allKeys) {
          if (k.startsWith(prefix)) await withTimeout(client.delete(k), s3TimeoutMs, `delete ${k}`);
        }
      }

      const mb = (bytesUploaded / (1024 * 1024)).toFixed(1);
      const status: OffsiteLastStatus = {
        ok: true,
        at: now.toISOString(),
        date,
        files_uploaded: filesUploaded,
        bytes_uploaded: bytesUploaded,
        skipped_media: plan.skippedMedia,
        deferred_cap: plan.deferredCap,
        pruned_dates: remove,
        verified_at: verifiedAt,
        error: null,
        detail: `${date} · ${filesUploaded} files (${mb} MB) · verified`,
      };
      this.#saveLastStatus(status);
      return status;
    } catch (err) {
      let msg = (err as Error).message;
      if (activePassphrase && msg.includes(activePassphrase)) msg = msg.split(activePassphrase).join("[REDACTED]");
      const fail: OffsiteLastStatus = {
        ok: false,
        at: now.toISOString(),
        date: null,
        files_uploaded: 0,
        bytes_uploaded: 0,
        skipped_media: [],
        deferred_cap: [],
        pruned_dates: [],
        verified_at: null,
        error: msg,
        detail: `Failed: ${msg}`,
      };
      this.#saveLastStatus(fail);
      if (this.onFailure) {
        await this.onFailure(`⚠️ Offsite backup failed: ${msg}`).catch(() => {});
      }
      throw err;
    } finally {
      rmSync(workDir, { recursive: true, force: true });
      this.#running = false;
    }
  }
}

export function nextBackupHint(hour: number): string {
  return `Daily at ${String(hour).padStart(2, "0")}:00 (${TIMEZONE})`;
}
