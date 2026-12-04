import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, scryptSync } from "node:crypto";
import { open } from "node:fs/promises";

/**
 * Streaming chunked AES-256-GCM encryption + retention schedule for offsite backups (task 068).
 *
 * File format (`MYOFISBK1`, 33-byte header):
 *   [0..8]   "MYOFISBK1" (9 bytes ASCII)
 *   [9]      version = 1 (1 byte)
 *   [10]     scrypt log2(N) (1 byte, 15..17)
 *   [11]     scrypt r (1 byte, 1..8)
 *   [12]     scrypt p (1 byte, 1..8)
 *   [13..16] chunkSize uint32 BE (default 4 MiB)
 *   [17..32] random 16-byte salt
 *
 * Followed by 1+ chunks:
 *   [0]      isLast (0 or 1)
 *   [1..4]   ctLen uint32 BE (equals plaintextLen)
 *   [5..5+ctLen-1] ciphertext
 *   [5+ctLen..5+ctLen+15] 16-byte GCM auth tag
 *
 * Nonce per chunk: 4 zero bytes + 8-byte uint64 BE chunkIndex (unique per file via random salt).
 * AAD per chunk:   "MYOFISBK1" (9) + chunkIndex uint64 BE (8) + isLast (1) = 18 bytes.
 */

export const BACKUP_MAGIC_STR = "MYOFISBK1";
const magicBytes = () => Buffer.from(BACKUP_MAGIC_STR, "ascii");
export const BACKUP_VERSION = 1;
export const HEADER_LEN = 33;
export const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MiB
export const DEFAULT_SCRYPT_LOG2_N = 15; // N = 32768 (>= 2^15)
export const DEFAULT_SCRYPT_R = 8;
export const DEFAULT_SCRYPT_P = 1;
const MAX_SCRYPT_LOG2_N = 17;
const MAX_SCRYPT_R = 8;
const TAG_LEN = 16;

export interface EncryptOptions {
  chunkSize?: number;
  log2N?: number;
  r?: number;
  p?: number;
}

/** Deterministic non-reversible fingerprint of a passphrase (never stores the passphrase). */
export function passphraseFingerprint(passphrase: string): string {
  return createHmac("sha256", passphrase).update("myofis-offsite-fp-v1").digest("hex").slice(0, 16);
}

function validateScryptParams(passphrase: string, log2N: number, r: number, p: number): { N: number; maxmem: number } {
  if (!passphrase) throw new Error("Passphrase is required");
  if (log2N < 15 || log2N > MAX_SCRYPT_LOG2_N) throw new Error(`Invalid scrypt log2N: ${log2N} (must be 15..${MAX_SCRYPT_LOG2_N})`);
  if (r < 1 || r > MAX_SCRYPT_R) throw new Error(`Invalid scrypt r: ${r} (must be 1..${MAX_SCRYPT_R})`);
  if (p < 1 || p > 8) throw new Error(`Invalid scrypt p: ${p}`);
  const N = 1 << log2N;
  const maxmem = Math.max(64 * 1024 * 1024, 256 * N * r);
  return { N, maxmem };
}

function deriveKeyAsync(passphrase: string, salt: Buffer, log2N: number, r: number, p: number): Promise<Buffer> {
  const { N, maxmem } = validateScryptParams(passphrase, log2N, r, p);
  return new Promise((resolve, reject) => {
    scrypt(passphrase, salt, 32, { N, r, p, maxmem }, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

function deriveKeySync(passphrase: string, salt: Buffer, log2N: number, r: number, p: number): Buffer {
  const { N, maxmem } = validateScryptParams(passphrase, log2N, r, p);
  return scryptSync(passphrase, salt, 32, { N, r, p, maxmem });
}

function chunkNonce(index: number): Buffer {
  const b = Buffer.alloc(12);
  b.writeBigUInt64BE(BigInt(index), 4);
  return b;
}

function chunkAad(index: number, isLast: boolean): Buffer {
  const b = Buffer.alloc(18);
  magicBytes().copy(b, 0);
  b.writeBigUInt64BE(BigInt(index), 9);
  b[17] = isLast ? 1 : 0;
  return b;
}

function encodeHeader(salt: Buffer, chunkSize: number, log2N: number, r: number, p: number): Buffer {
  const hdr = Buffer.alloc(HEADER_LEN);
  magicBytes().copy(hdr, 0);
  hdr[9] = BACKUP_VERSION;
  hdr[10] = log2N;
  hdr[11] = r;
  hdr[12] = p;
  hdr.writeUInt32BE(chunkSize, 13);
  salt.copy(hdr, 17);
  return hdr;
}

function decodeHeader(hdr: Buffer): { salt: Buffer; chunkSize: number; log2N: number; r: number; p: number } {
  if (hdr.length < HEADER_LEN) throw new Error("Backup file truncated (header incomplete)");
  if (!hdr.subarray(0, 9).equals(magicBytes())) throw new Error("Invalid backup header magic");
  if (hdr[9] !== BACKUP_VERSION) throw new Error(`Unsupported backup version: ${hdr[9]}`);
  const log2N = hdr[10]!;
  const r = hdr[11]!;
  const p = hdr[12]!;
  if (log2N < 15 || log2N > MAX_SCRYPT_LOG2_N) throw new Error(`Invalid scrypt log2N: ${log2N}`);
  if (r < 1 || r > MAX_SCRYPT_R) throw new Error(`Invalid scrypt r: ${r}`);
  if (p < 1 || p > 8) throw new Error(`Invalid scrypt p: ${p}`);
  const chunkSize = hdr.readUInt32BE(13);
  if (chunkSize < 1024 || chunkSize > 64 * 1024 * 1024) throw new Error(`Invalid chunk size: ${chunkSize}`);
  const salt = Buffer.from(hdr.subarray(17, 33));
  return { salt, chunkSize, log2N, r, p };
}

async function readExactAsync(fh: Awaited<ReturnType<typeof open>>, buf: Buffer, len: number): Promise<number> {
  let off = 0;
  while (off < len) {
    const { bytesRead } = await fh.read(buf, off, len - off, null);
    if (bytesRead === 0) break;
    off += bytesRead;
  }
  return off;
}

async function writeAllAsync(fh: Awaited<ReturnType<typeof open>>, buf: Buffer): Promise<void> {
  let off = 0;
  while (off < buf.length) {
    const { bytesWritten } = await fh.write(buf, off, buf.length - off, null);
    off += bytesWritten;
  }
}

const yieldTick = () => new Promise<void>((r) => setImmediate(r));

/**
 * Async stream-encrypt `srcPath` to `dstPath` in 4 MiB chunks without freezing the hub event loop.
 * Throws if the source file shrinks mid-read.
 */
export async function encryptFileStream(
  srcPath: string,
  dstPath: string,
  passphrase: string,
  opts: EncryptOptions = {},
): Promise<{ plaintextBytes: number; encryptedBytes: number; sha256: string }> {
  const chunkSize = opts.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const log2N = opts.log2N ?? DEFAULT_SCRYPT_LOG2_N;
  const r = opts.r ?? DEFAULT_SCRYPT_R;
  const p = opts.p ?? DEFAULT_SCRYPT_P;

  const salt = randomBytes(16);
  const key = await deriveKeyAsync(passphrase, salt, log2N, r, p);
  const hash = createHash("sha256");

  const inFh = await open(srcPath, "r");
  const outFh = await open(dstPath, "w");
  try {
    const totalSize = (await inFh.stat()).size;
    const hdr = encodeHeader(salt, chunkSize, log2N, r, p);
    await writeAllAsync(outFh, hdr);
    let encryptedBytes = hdr.length;
    let plaintextBytes = 0;
    const buf = Buffer.allocUnsafe(chunkSize);
    let index = 0;

    if (totalSize === 0) {
      const cipher = createCipheriv("aes-256-gcm", key, chunkNonce(0));
      cipher.setAAD(chunkAad(0, true));
      const ct = Buffer.concat([cipher.update(Buffer.alloc(0)), cipher.final()]);
      const tag = cipher.getAuthTag();
      const frame = Buffer.alloc(5);
      frame[0] = 1;
      frame.writeUInt32BE(ct.length, 1);
      await writeAllAsync(outFh, frame);
      await writeAllAsync(outFh, tag);
      encryptedBytes += 5 + tag.length;
    } else {
      while (plaintextBytes < totalSize) {
        const want = Math.min(chunkSize, totalSize - plaintextBytes);
        const got = await readExactAsync(inFh, buf, want);
        if (got < want) {
          throw new Error(`Source file shrank while reading (expected ${totalSize} bytes, got ${plaintextBytes + got})`);
        }
        const slice = buf.subarray(0, got);
        plaintextBytes += got;
        const isLast = plaintextBytes >= totalSize;
        hash.update(slice);

        const cipher = createCipheriv("aes-256-gcm", key, chunkNonce(index));
        cipher.setAAD(chunkAad(index, isLast));
        const ct = Buffer.concat([cipher.update(slice), cipher.final()]);
        const tag = cipher.getAuthTag();

        const frame = Buffer.alloc(5);
        frame[0] = isLast ? 1 : 0;
        frame.writeUInt32BE(ct.length, 1);
        await writeAllAsync(outFh, frame);
        await writeAllAsync(outFh, ct);
        await writeAllAsync(outFh, tag);
        encryptedBytes += 5 + ct.length + tag.length;
        index++;
        await yieldTick();
      }
    }

    return { plaintextBytes, encryptedBytes, sha256: hash.digest("hex") };
  } finally {
    await inFh.close();
    await outFh.close();
  }
}

/**
 * Async stream-decrypt `srcPath` to `dstPath`, verifying every chunk's GCM tag, index, and EOF.
 */
export async function decryptFileStream(
  srcPath: string,
  dstPath: string,
  passphrase: string,
): Promise<{ plaintextBytes: number; sha256: string }> {
  const inFh = await open(srcPath, "r");
  const outFh = await open(dstPath, "w");
  try {
    const hdrBuf = Buffer.alloc(HEADER_LEN);
    if ((await readExactAsync(inFh, hdrBuf, HEADER_LEN)) !== HEADER_LEN) {
      throw new Error("Backup file truncated (header incomplete)");
    }
    const { salt, chunkSize, log2N, r, p } = decodeHeader(hdrBuf);
    const key = await deriveKeyAsync(passphrase, salt, log2N, r, p);
    const hash = createHash("sha256");

    const frameHdr = Buffer.alloc(5);
    const tagBuf = Buffer.alloc(TAG_LEN);
    let plaintextBytes = 0;
    let index = 0;
    let sawLast = false;

    while (true) {
      const gotHdr = await readExactAsync(inFh, frameHdr, 5);
      if (gotHdr === 0) break;
      if (gotHdr !== 5) throw new Error("Backup file truncated (chunk header)");
      if (sawLast) throw new Error("Unexpected trailing data after final chunk");

      const flag = frameHdr[0]!;
      if (flag !== 0 && flag !== 1) throw new Error(`Invalid chunk flag: ${flag}`);
      const isLast = flag === 1;
      const ctLen = frameHdr.readUInt32BE(1);
      if (ctLen > chunkSize) throw new Error(`Chunk length ${ctLen} exceeds chunkSize ${chunkSize}`);

      const ctBuf = Buffer.allocUnsafe(ctLen);
      if (ctLen > 0 && (await readExactAsync(inFh, ctBuf, ctLen)) !== ctLen) {
        throw new Error("Backup file truncated (chunk ciphertext)");
      }
      if ((await readExactAsync(inFh, tagBuf, TAG_LEN)) !== TAG_LEN) {
        throw new Error("Backup file truncated (chunk auth tag)");
      }

      const decipher = createDecipheriv("aes-256-gcm", key, chunkNonce(index));
      decipher.setAAD(chunkAad(index, isLast));
      decipher.setAuthTag(tagBuf);
      let pt: Buffer;
      try {
        pt = Buffer.concat([decipher.update(ctBuf), decipher.final()]);
      } catch {
        throw new Error(`Decryption failed at chunk ${index} (wrong passphrase or corrupted data)`);
      }

      if (pt.length > 0) {
        hash.update(pt);
        await writeAllAsync(outFh, pt);
        plaintextBytes += pt.length;
      }
      sawLast = isLast;
      index++;
      await yieldTick();
    }

    if (!sawLast) throw new Error("Backup file truncated (missing final chunk)");
    return { plaintextBytes, sha256: hash.digest("hex") };
  } finally {
    await inFh.close();
    await outFh.close();
  }
}

/** Encrypt a small in-memory buffer (e.g. manifest.json) using the same MYOFISBK1 format. */
export function encryptBuffer(data: Buffer | Uint8Array, passphrase: string, opts: EncryptOptions = {}): Buffer {
  const input = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const chunkSize = opts.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const log2N = opts.log2N ?? DEFAULT_SCRYPT_LOG2_N;
  const r = opts.r ?? DEFAULT_SCRYPT_R;
  const p = opts.p ?? DEFAULT_SCRYPT_P;

  const salt = randomBytes(16);
  const key = deriveKeySync(passphrase, salt, log2N, r, p);
  const parts: Buffer[] = [encodeHeader(salt, chunkSize, log2N, r, p)];

  if (input.length === 0) {
    const cipher = createCipheriv("aes-256-gcm", key, chunkNonce(0));
    cipher.setAAD(chunkAad(0, true));
    const ct = Buffer.concat([cipher.update(Buffer.alloc(0)), cipher.final()]);
    const frame = Buffer.alloc(5);
    frame[0] = 1;
    frame.writeUInt32BE(ct.length, 1);
    parts.push(frame, ct, cipher.getAuthTag());
    return Buffer.concat(parts);
  }

  let off = 0;
  let index = 0;
  while (off < input.length) {
    const end = Math.min(off + chunkSize, input.length);
    const slice = input.subarray(off, end);
    const isLast = end >= input.length;
    const cipher = createCipheriv("aes-256-gcm", key, chunkNonce(index));
    cipher.setAAD(chunkAad(index, isLast));
    const ct = Buffer.concat([cipher.update(slice), cipher.final()]);
    const frame = Buffer.alloc(5);
    frame[0] = isLast ? 1 : 0;
    frame.writeUInt32BE(ct.length, 1);
    parts.push(frame, ct, cipher.getAuthTag());
    off = end;
    index++;
  }
  return Buffer.concat(parts);
}

/** Decrypt an in-memory MYOFISBK1 buffer. */
export function decryptBuffer(encrypted: Buffer | Uint8Array, passphrase: string): Buffer {
  const buf = Buffer.isBuffer(encrypted) ? encrypted : Buffer.from(encrypted);
  const { salt, chunkSize, log2N, r, p } = decodeHeader(buf);
  const key = deriveKeySync(passphrase, salt, log2N, r, p);

  let off = HEADER_LEN;
  let index = 0;
  let sawLast = false;
  const out: Buffer[] = [];

  while (off < buf.length) {
    if (sawLast) throw new Error("Unexpected trailing data after final chunk");
    if (off + 5 > buf.length) throw new Error("Backup buffer truncated (chunk header)");
    const flag = buf[off]!;
    if (flag !== 0 && flag !== 1) throw new Error(`Invalid chunk flag: ${flag}`);
    const isLast = flag === 1;
    const ctLen = buf.readUInt32BE(off + 1);
    if (ctLen > chunkSize) throw new Error(`Chunk length ${ctLen} exceeds chunkSize ${chunkSize}`);
    off += 5;
    if (off + ctLen + TAG_LEN > buf.length) throw new Error("Backup buffer truncated (chunk body)");
    const ct = buf.subarray(off, off + ctLen);
    off += ctLen;
    const tag = buf.subarray(off, off + TAG_LEN);
    off += TAG_LEN;

    const decipher = createDecipheriv("aes-256-gcm", key, chunkNonce(index));
    decipher.setAAD(chunkAad(index, isLast));
    decipher.setAuthTag(tag);
    try {
      out.push(Buffer.concat([decipher.update(ct), decipher.final()]));
    } catch {
      throw new Error(`Decryption failed at chunk ${index} (wrong passphrase or corrupted data)`);
    }
    sawLast = isLast;
    index++;
  }

  if (!sawLast) throw new Error("Backup buffer truncated (missing final chunk)");
  return Buffer.concat(out);
}

// ---------------------------------------------------------------------------
// Retention schedule + incremental media planning (pure)
// ---------------------------------------------------------------------------

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function pruneSchedule(dates: string[], today: string): { keep: string[]; remove: string[] } {
  const unique = [...new Set(dates.filter((d) => ISO_DATE.test(d) && d <= today))].sort().reverse();
  const keepSet = new Set<string>();

  for (const d of unique.slice(0, 14)) keepSet.add(d);

  let weekly = 0;
  for (const d of unique) {
    if (weekly >= 8) break;
    const day = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (day === 0) {
      keepSet.add(d);
      weekly++;
    }
  }

  const byMonth = new Map<string, string>();
  for (const d of [...unique].reverse()) {
    const ym = d.slice(0, 7);
    if (!byMonth.has(ym)) byMonth.set(ym, d);
  }
  const monthsDesc = [...byMonth.keys()].sort().reverse().slice(0, 6);
  for (const ym of monthsDesc) {
    const pick = byMonth.get(ym);
    if (pick) keepSet.add(pick);
  }

  const keep = unique.filter((d) => keepSet.has(d));
  const remove = unique.filter((d) => !keepSet.has(d));
  return { keep, remove };
}

export const MEDIA_SKIP_BYTES = 50 * 1024 * 1024;
const MEDIA_EXT = /\.(mp4|mov|m4v|webm|mkv|avi|mp3|wav|m4a|ogg|flac|aac)$/i;

export function shouldSkipMedia(relPath: string, sizeBytes: number, includeMedia: boolean): boolean {
  return !includeMedia && sizeBytes > MEDIA_SKIP_BYTES && MEDIA_EXT.test(relPath);
}

export interface LocalFileEntry {
  relPath: string;
  size: number;
  mtimeMs: number;
}

export interface OffsiteFileState {
  size: number;
  mtime_ms: number;
  sha256: string;
  /** Content-addressed remote S3 key (`myofis/files/<path>.<sha8>.enc`). */
  remote_key?: string;
}

export function planIncrementalUpload(
  files: LocalFileEntry[],
  prevState: Record<string, OffsiteFileState>,
  opts: { includeMedia: boolean; maxUploadBytes: number },
): {
  toUpload: LocalFileEntry[];
  skippedUnchanged: string[];
  skippedMedia: string[];
  deferredCap: string[];
} {
  const toUpload: LocalFileEntry[] = [];
  const skippedUnchanged: string[] = [];
  const skippedMedia: string[] = [];
  const deferredCap: string[] = [];
  let plannedBytes = 0;

  for (const f of [...files].sort((a, b) => a.relPath.localeCompare(b.relPath))) {
    const prev = prevState[f.relPath];
    if (prev && prev.size === f.size && Math.abs(prev.mtime_ms - f.mtimeMs) < 1000) {
      skippedUnchanged.push(f.relPath);
      continue;
    }
    if (shouldSkipMedia(f.relPath, f.size, opts.includeMedia)) {
      skippedMedia.push(f.relPath);
      continue;
    }
    if (opts.maxUploadBytes > 0 && plannedBytes + f.size > opts.maxUploadBytes && toUpload.length > 0) {
      deferredCap.push(f.relPath);
      continue;
    }
    toUpload.push(f);
    plannedBytes += f.size;
  }

  return { toUpload, skippedUnchanged, skippedMedia, deferredCap };
}
