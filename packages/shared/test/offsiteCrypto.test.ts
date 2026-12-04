import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HEADER_LEN,
  decryptBuffer,
  decryptFileStream,
  encryptBuffer,
  encryptFileStream,
  planIncrementalUpload,
  pruneSchedule,
} from "../src/node/offsiteCrypto.ts";

const temps: string[] = [];
const makeTemp = () => {
  const d = mkdtempSync(join(tmpdir(), "myofis-offsite-crypto-"));
  temps.push(d);
  return d;
};

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe("Task 068: offsiteCrypto (MYOFISBK1)", () => {
  test("encrypt/decrypt round trip for small and multi-chunk (> 8 MB) files", async () => {
    const dir = makeTemp();
    const pass = "kunci-rahsia-myofis-2026";

    // Small file
    const smallSrc = join(dir, "small.txt");
    const smallEnc = join(dir, "small.enc");
    const smallOut = join(dir, "small.dec");
    writeFileSync(smallSrc, "hello myofis encrypted backup!");
    const e1 = await encryptFileStream(smallSrc, smallEnc, pass);
    const d1 = await decryptFileStream(smallEnc, smallOut, pass);
    expect(d1.sha256).toBe(e1.sha256);
    expect(readFileSync(smallOut, "utf8")).toBe("hello myofis encrypted backup!");

    // Multi-chunk > 8 MB (9 MB = 3 chunks at 4 MB each)
    const bigSrc = join(dir, "big.bin");
    const bigEnc = join(dir, "big.enc");
    const bigOut = join(dir, "big.dec");
    const bigBuf = Buffer.alloc(9 * 1024 * 1024);
    for (let i = 0; i < bigBuf.length; i += 4096) bigBuf.writeUInt32BE(i, i);
    writeFileSync(bigSrc, bigBuf);

    const e2 = await encryptFileStream(bigSrc, bigEnc, pass);
    const d2 = await decryptFileStream(bigEnc, bigOut, pass);
    expect(d2.plaintextBytes).toBe(bigBuf.length);
    expect(d2.sha256).toBe(e2.sha256);
    expect(readFileSync(bigOut).equals(bigBuf)).toBe(true);
  });

  test("changed byte, swapped chunk, truncated file, and wrong passphrase all fail clearly", () => {
    const pass = "correct-passphrase";
    const chunkSize = 1024;
    const plain = Buffer.alloc(2500, 0x41);
    plain.fill(0x42, 1024, 2048);
    plain.fill(0x43, 2048);

    const enc = encryptBuffer(plain, pass, { chunkSize });
    expect(decryptBuffer(enc, pass).equals(plain)).toBe(true);

    // 1. Wrong passphrase
    expect(() => decryptBuffer(enc, "wrong-passphrase")).toThrow(/Decryption failed/i);

    // 2. Changed byte
    const flipped = Buffer.from(enc);
    flipped[HEADER_LEN + 10] = (flipped[HEADER_LEN + 10] ?? 0) ^ 0x01;
    expect(() => decryptBuffer(flipped, pass)).toThrow(/Decryption failed/i);

    // 3. Swapped chunk 0 and chunk 1 (both 1024 bytes -> frame size 5 + 1024 + 16 = 1045)
    const frameSize = 5 + chunkSize + 16;
    const swapped = Buffer.from(enc);
    const c0 = Buffer.from(enc.subarray(HEADER_LEN, HEADER_LEN + frameSize));
    const c1 = Buffer.from(enc.subarray(HEADER_LEN + frameSize, HEADER_LEN + 2 * frameSize));
    c1.copy(swapped, HEADER_LEN);
    c0.copy(swapped, HEADER_LEN + frameSize);
    expect(() => decryptBuffer(swapped, pass)).toThrow(/Decryption failed/i);

    // 4. Truncated file (drop final chunk)
    const truncated = enc.subarray(0, HEADER_LEN + frameSize);
    expect(() => decryptBuffer(truncated, pass)).toThrow(/truncated|missing final chunk/i);
  });

  test("pruneSchedule keeps 14 daily, 8 weekly (Sundays), 6 monthly across month and year boundaries", () => {
    // Generate 220 consecutive days ending 2026-03-10 (crosses 2025 -> 2026 year boundary)
    const dates: string[] = [];
    const end = new Date("2026-03-10T00:00:00Z");
    for (let i = 0; i < 220; i++) {
      const d = new Date(end.getTime() - i * 86_400_000);
      dates.push(d.toISOString().slice(0, 10));
    }
    const { keep, remove } = pruneSchedule(dates, "2026-03-10");
    expect(keep.length + remove.length).toBe(220);

    // 14 daily kept
    for (let i = 0; i < 14; i++) expect(keep).toContain(dates[i]!);
    // 6 monthly 1sts kept: 2026-03-01, 2026-02-01, 2026-01-01, 2025-12-01, 2025-11-01, 2025-10-01
    for (const m of ["2026-03-01", "2026-02-01", "2026-01-01", "2025-12-01", "2025-11-01", "2025-10-01"]) {
      expect(keep).toContain(m);
    }
    // 7th month back (2025-09-01, Monday) should be removed
    expect(remove).toContain("2025-09-01");
    // 8 Sundays kept
    const keptSundays = keep.filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0);
    expect(keptSundays.length).toBeGreaterThanOrEqual(8);
  });

  test("planIncrementalUpload skips unchanged files, skips >50MB media when off, and enforces nightly cap", () => {
    const prev = {
      "a.txt": { size: 100, mtime_ms: 1000, sha256: "aaa" },
      "b.txt": { size: 100, mtime_ms: 1000, sha256: "bbb" },
    };
    const files = [
      { relPath: "a.txt", size: 100, mtimeMs: 1000 }, // unchanged
      { relPath: "b.txt", size: 200, mtimeMs: 2000 }, // changed
      { relPath: "c.mp4", size: 60 * 1024 * 1024, mtimeMs: 2000 }, // >50MB media -> skipped when includeMedia=false
      { relPath: "d.bin", size: 400, mtimeMs: 2000 },
      { relPath: "e.bin", size: 500, mtimeMs: 2000 }, // exceeds 700B cap -> deferred
    ];
    const plan = planIncrementalUpload(files, prev, { includeMedia: false, maxUploadBytes: 700 });
    expect(plan.skippedUnchanged).toEqual(["a.txt"]);
    expect(plan.skippedMedia).toEqual(["c.mp4"]);
    expect(plan.toUpload.map((f) => f.relPath)).toEqual(["b.txt", "d.bin"]);
    expect(plan.deferredCap).toEqual(["e.bin"]);
  });
});
