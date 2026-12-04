import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { restoreOffsiteBackup } from "../scripts/offsite-restore.ts";
import { passphraseFingerprint } from "@agent-office/shared/node/offsiteCrypto";
import { createTestEnv, type TestEnv } from "./helpers.ts";

let env: TestEnv;
const temps: string[] = [];

afterEach(async () => {
  await env?.close();
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

function createFakeS3(opts: { hang?: boolean } = {}) {
  const objects = new Map<string, Uint8Array>();
  const puts: string[] = [];
  const deletes: string[] = [];

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      if (opts.hang) {
        await new Promise((r) => setTimeout(r, 10_000));
        return new Response("too slow", { status: 504 });
      }
      const url = new URL(req.url);
      const parts = url.pathname.replace(/^\/+/, "").split("/");
      const bucket = parts[0] ?? "";
      const key = decodeURIComponent(parts.slice(1).join("/"));

      if (req.method === "GET" && url.searchParams.has("list-type")) {
        const prefix = url.searchParams.get("prefix") ?? "";
        const items = [...objects.entries()]
          .filter(([k]) => k.startsWith(prefix))
          .sort(([a], [b]) => a.localeCompare(b));
        const contentsXml = items
          .map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.byteLength}</Size></Contents>`)
          .join("");
        return new Response(
          `<ListBucketResult><Name>${bucket}</Name><IsTruncated>false</IsTruncated>${contentsXml}</ListBucketResult>`,
          { headers: { "content-type": "application/xml" } },
        );
      }
      if (req.method === "PUT") {
        const data = new Uint8Array(await req.arrayBuffer());
        objects.set(key, data);
        puts.push(key);
        return new Response("", { status: 200 });
      }
      if (req.method === "GET") {
        const data = objects.get(key);
        if (!data) return new Response("Not Found", { status: 404 });
        return new Response(data, { status: 200 });
      }
      if (req.method === "DELETE") {
        objects.delete(key);
        deletes.push(key);
        return new Response("", { status: 204 });
      }
      return new Response("Method Not Allowed", { status: 405 });
    },
  });

  return {
    endpoint: `http://127.0.0.1:${server.port}`,
    objects,
    puts,
    deletes,
    stop: () => server.stop(true),
  };
}

describe("Task 068: Offsite encrypted backup end-to-end", () => {
  test("API hides secrets; versioned day-1 restore after day-2 edit; passphrase change re-uploads; tampered object warns & continues", async () => {
    const s3 = createFakeS3();
    try {
      env = await createTestEnv();
      const api = async <T = any>(path: string, method = "GET", body?: unknown) =>
        env.api<T>(path, { method, body });

      const secret = "R2_SUPER_SECRET_ACCESS_KEY_987654321";
      const pass1 = "passphrase-day1-ultra-secret";
      const pass2 = "passphrase-day3-rotated-secret";

      const saved = await api("/api/backups/offsite", "PUT", {
        enabled: true,
        endpoint: s3.endpoint,
        bucket: "myofis-test",
        region: "auto",
        access_key_id: "AKIA_TEST",
        secret_access_key: secret,
        passphrase: pass1,
        include_media: false,
        include_env: false,
        max_upload_gb_per_night: 5,
      });
      expect(saved.status).toBe(200);
      expect(JSON.stringify(saved.body)).not.toContain(secret);
      expect(JSON.stringify(saved.body)).not.toContain(pass1);

      const fetched = await api("/api/backups/offsite", "GET");
      expect(JSON.stringify(fetched.body)).not.toContain(secret);
      expect(JSON.stringify(fetched.body)).not.toContain(pass1);

      // Test connection writes & deletes tiny object
      const tested = await api<{ ok: true; key: string }>("/api/backups/offsite/test", "POST");
      expect(tested.status).toBe(200);
      expect(s3.deletes).toContain(tested.body.key);

      // Seed files + a *.part file (must be skipped)
      mkdirSync(env.hub.hub.config.filesDir, { recursive: true });
      const doc1Path = join(env.hub.hub.config.filesDir, "doc1.txt");
      const doc2Path = join(env.hub.hub.config.filesDir, "doc2.txt");
      writeFileSync(doc1Path, "day1-content-original");
      writeFileSync(doc2Path, "doc2-longer-content-here");
      writeFileSync(join(env.hub.hub.config.filesDir, "upload.tmp.part"), "partial");

      // Day 1 backup with tight cap -> doc2 deferred; *.part skipped
      const day1 = new Date("2026-12-01T04:00:00Z");
      env.hub.hub.backups.run(day1);
      const r1 = await env.hub.hub.offsiteBackup.runNow(day1, { maxUploadBytesOverride: 25 });
      expect(r1.ok).toBe(true);
      expect(r1.date).toBe("2026-12-01");
      expect(r1.deferred_cap).toContain("doc2.txt");
      expect([...s3.objects.keys()].some((k) => k.includes(".part"))).toBe(false);

      // Day 2: modify doc1.txt and back up -> content-versioned key keeps day 1 intact!
      writeFileSync(doc1Path, "day2-content-modified-version");
      utimesSync(doc1Path, new Date("2026-12-02T01:00:00Z"), new Date("2026-12-02T01:00:00Z"));
      const day2 = new Date("2026-12-02T04:00:00Z");
      env.hub.hub.backups.run(day2);
      const r2 = await env.hub.hub.offsiteBackup.runNow(day2);
      expect(r2.ok).toBe(true);
      expect(r2.date).toBe("2026-12-02");

      // Restore Day 1 -> must get day1-content-original!
      const client = new Bun.S3Client({
        accessKeyId: "AKIA_TEST",
        secretAccessKey: secret,
        bucket: "myofis-test",
        region: "auto",
        endpoint: s3.endpoint,
      });
      const restoreDay1 = mkdtempSync(join(tmpdir(), "myofis-restore-d1-"));
      temps.push(restoreDay1);
      const res1 = await restoreOffsiteBackup({ client, date: "2026-12-01", toDir: restoreDay1, passphrase: pass1 });
      expect(res1.failed).toBe(0);
      expect(readFileSync(join(restoreDay1, "files", "doc1.txt"), "utf8")).toBe("day1-content-original");

      // Restore refuses non-empty folder
      await expect(
        restoreOffsiteBackup({ client, date: "2026-12-01", toDir: restoreDay1, passphrase: pass1 }),
      ).rejects.toThrow(/non-empty/i);

      // Rotate passphrase -> Day 3 resets incremental state & re-uploads so Day 3 restores cleanly with pass2!
      await api("/api/backups/offsite", "PUT", { passphrase: pass2 });
      const day3 = new Date("2026-12-03T04:00:00Z");
      env.hub.hub.backups.run(day3);
      const r3 = await env.hub.hub.offsiteBackup.runNow(day3);
      expect(r3.ok).toBe(true);
      const restoreDay3 = mkdtempSync(join(tmpdir(), "myofis-restore-d3-"));
      temps.push(restoreDay3);
      const res3 = await restoreOffsiteBackup({ client, date: "2026-12-03", toDir: restoreDay3, passphrase: pass2 });
      expect(res3.failed).toBe(0);
      expect(readFileSync(join(restoreDay3, "files", "doc1.txt"), "utf8")).toBe("day2-content-modified-version");
      expect(readFileSync(join(restoreDay3, "files", "doc2.txt"), "utf8")).toBe("doc2-longer-content-here");

      // Day 2 (old passphrase) still restores after the rotation: the re-upload used new keys, never overwrote old ones
      const restoreDay2 = mkdtempSync(join(tmpdir(), "myofis-restore-d2-"));
      temps.push(restoreDay2);
      const res2 = await restoreOffsiteBackup({ client, date: "2026-12-02", toDir: restoreDay2, passphrase: pass1 });
      expect(res2.failed).toBe(0);
      expect(readFileSync(join(restoreDay2, "files", "doc1.txt"), "utf8")).toBe("day2-content-modified-version");
      expect(readFileSync(join(restoreDay2, "files", "doc2.txt"), "utf8")).toBe("doc2-longer-content-here");

      // Tamper one remote object on Day 3 -> restore warns & continues, restoring healthy files!
      const doc2Key = [...s3.objects.keys()].find((k) => k.startsWith(`myofis/files/doc2.txt.${passphraseFingerprint(pass2).slice(0, 8)}.`))!;
      const tampered = new Uint8Array(s3.objects.get(doc2Key)!);
      tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff;
      s3.objects.set(doc2Key, tampered);

      const restoreTampered = mkdtempSync(join(tmpdir(), "myofis-restore-tamper-"));
      temps.push(restoreTampered);
      const resT = await restoreOffsiteBackup({ client, date: "2026-12-03", toDir: restoreTampered, passphrase: pass2 });
      expect(resT.failed).toBe(1);
      expect(resT.restored).toBeGreaterThanOrEqual(2);
      expect(resT.warnings.some((w) => w.includes("doc2.txt"))).toBe(true);
      expect(resT.warnings.join("\n")).not.toContain(pass2);
      expect(existsSync(join(restoreTampered, "agent-office.db"))).toBe(true);
      expect(existsSync(join(restoreTampered, "files", "doc2.txt"))).toBe(false);
    } finally {
      s3.stop();
    }
  }, 20_000);

  test("hung fake S3 times out cleanly and clears #running in finally", async () => {
    const s3 = createFakeS3({ hang: true });
    try {
      env = await createTestEnv();
      const pass = "hung-test-passphrase";
      env.hub.hub.offsiteBackup.setConfig({
        enabled: true,
        endpoint: s3.endpoint,
        bucket: "myofis-test",
        region: "auto",
        access_key_id: "AKIA_TEST",
        secret_access_key: "SECRET",
        passphrase: pass,
      });
      await expect(
        env.hub.hub.offsiteBackup.runNow(new Date("2026-12-04T04:00:00Z"), { s3TimeoutMs: 300 }),
      ).rejects.toThrow(/timed out/i);
      expect(env.hub.hub.offsiteBackup.isRunning).toBe(false);
      const last = env.hub.hub.offsiteBackup.lastStatus();
      expect(last?.ok).toBe(false);
      expect(JSON.stringify(last)).not.toContain(pass);
    } finally {
      s3.stop();
    }
  });
});
