import { afterEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { freshFetch, type ReceiptExtraction } from "@agent-office/shared";
import { createLogoutGuard, createWaRateLimiter } from "../../../packages/tools/whatsapp/workerLogic.mjs";
import { createReceiptReader } from "../src/kutipanAi.ts";
import { KutipanService, type KutipanTransport } from "../src/kutipan.ts";
import { collectionMembers, collectionPayments, collectionPeriods, providers, runners, settings, uploads } from "../src/db/schema.ts";
import { hashToken } from "../src/crypto.ts";
import { createTestEnv, type TestEnv } from "./helpers.ts";

let env: TestEnv;
const extraServers: ReturnType<typeof Bun.serve>[] = [];
afterEach(async () => {
  while (extraServers.length) extraServers.pop()!.stop(true);
  await env?.close();
});

const TINY_JPG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString("base64");

function makeFakeTransport() {
  const sent: Array<{ to: string; text: string }> = [];
  const reacts: Array<{ to: string; emoji: string }> = [];
  let seq = 1;
  const transport: KutipanTransport = {
    async setAllowlist() {},
    async listGroups() {
      return [];
    },
    async sendText(to, text) {
      sent.push({ to, text });
      const id = `m_${seq++}`;
      return { message_id: id, key: { remoteJid: to, id, fromMe: true } };
    },
    async editText(_to, messageId) {
      return { message_id: messageId };
    },
    async react(to, _key, emoji) {
      reacts.push({ to, emoji });
    },
    async pin() {
      return { pinned: true };
    },
  };
  return { transport, sent, reacts };
}

describe("Task 057 Re-review 3 (Must #1–#6 + Should-fixes)", () => {
  test("Must #1: two WA runners (A first, B open) -> B's /state is recorded, B's /incoming is 202, A's /incoming is 403", async () => {
    env = await createTestEnv();
    const db = env.hub.hub.db;
    const nowIso = new Date().toISOString();
    const tokA = "tok_runner_a_057r3";
    const tokB = "tok_runner_b_057r3";

    db.insert(runners)
      .values([
        { id: "rnr_a", name: "WA-A", token_hash: hashToken(tokA), capabilities: { os: "win32", programs: ["whatsapp"] }, created_at: nowIso },
        { id: "rnr_b", name: "WA-B", token_hash: hashToken(tokB), capabilities: { os: "win32", programs: ["whatsapp"] }, created_at: nowIso },
      ])
      .run();

    // Put A first in conns, B second (A has NO open session)
    env.hub.hub.conns.set("rnr_a", { runnerId: "rnr_a", name: "WA-A", maxRuns: 1, lastSeen: Date.now(), send() {}, close() {} });
    env.hub.hub.conns.set("rnr_b", { runnerId: "rnr_b", name: "WA-B", maxRuns: 1, lastSeen: Date.now(), send() {}, close() {} });

    // B reports open -> must be 200 (not deadlocked by A being first!)
    const stateB = await freshFetch(`${env.hub.url}/api/runner/kutipan/state`, {
      method: "POST",
      headers: { authorization: `Bearer ${tokB}`, "content-type": "application/json" },
      body: JSON.stringify({ state: "open" }),
      timeoutMs: 10_000,
    });
    expect(stateB.status).toBe(200);
    expect(env.hub.hub.isOpenWaRunner("rnr_b")).toBe(true);
    expect(env.hub.hub.isOpenWaRunner("rnr_a")).toBe(false);

    const payload = {
      chat_jid: "120363555@g.us",
      is_group: true,
      message_id: "msg_r3_1",
      message_key: {},
      sender_phone: "60123456789",
      sender_lid: null,
      push_name: "Ali",
      text: "hi",
      quoted_id: null,
      media: null,
      ts: Date.now(),
    };

    // B's incoming -> 202
    const incB = await freshFetch(`${env.hub.url}/api/runner/kutipan/incoming`, {
      method: "POST",
      headers: { authorization: `Bearer ${tokB}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
      timeoutMs: 10_000,
    });
    expect(incB.status).toBe(202);

    // A's incoming -> 403 (A never reported open)
    const incA = await freshFetch(`${env.hub.url}/api/runner/kutipan/incoming`, {
      method: "POST",
      headers: { authorization: `Bearer ${tokA}`, "content-type": "application/json" },
      body: JSON.stringify({ ...payload, message_id: "msg_r3_2" }),
      timeoutMs: 10_000,
    });
    expect(incA.status).toBe(403);
  });

  test("Must #2: concurrent duplicate handleIncoming creates 1 payment & 1 reply; throw releases claim, retry succeeds, 3rd is ignored", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;

    const created = await env.api("/api/kutipan/collections", {
      body: {
        name: "Netflix",
        group_jid: "120363601@g.us",
        amount_sen: 1400,
        due_day: 5,
        batch_minutes: 0,
        payee_names: ["Siti Ahmad"],
        options: { thank_you_dm: true, group_status_list: false, test_mode: false, intro_sent_at: "2026-11-01T00:00:00Z" },
      },
    });
    const colId = created.body.collection.id as string;
    await env.api(`/api/kutipan/collections/${colId}/members`, { body: { name: "Ali", phone: "0123456789" } });

    env.hub.hub.kutipan.readReceipt = async (): Promise<ReceiptExtraction> => {
      await Bun.sleep(40);
      return {
        amount: 14,
        currency: "MYR",
        date_time: "2026-12-03T10:00:00+08:00",
        recipient_name: "SITI AHMAD",
        recipient_account_last4: null,
        sender_name: "ALI",
        bank_or_app: "Maybank",
        ref_no: "REF-CONC-1",
        status_text: "Successful",
        looks_edited: false,
      };
    };

    const now = new Date("2026-12-03T02:00:00Z");
    const msg = {
      chat_jid: "120363601@g.us",
      is_group: true,
      message_id: "dup_concurrent_1",
      message_key: { remoteJid: "120363601@g.us", id: "dup_concurrent_1" },
      sender_phone: "60123456789",
      sender_lid: null,
      push_name: "Ali",
      text: "",
      quoted_id: null,
      media: { content_type: "image/jpeg", name: "r.jpg", base64: TINY_JPG_B64, size: 12 },
      ts: now.getTime(),
    };

    // Concurrent race with same message_id -> exactly 1 payment & 1 thank-you DM
    await Promise.all([env.hub.hub.kutipan.handleIncoming(msg, now), env.hub.hub.kutipan.handleIncoming(msg, now)]);
    expect(env.hub.hub.db.select().from(collectionPayments).all()).toHaveLength(1);
    expect(fake.sent.filter((s) => s.to === "60123456789@s.whatsapp.net")).toHaveLength(1);

    // Strengthened retry test: 1st throws (claim released) -> 2nd creates payment -> 3rd ignored
    await env.api(`/api/kutipan/collections/${colId}/members`, { body: { name: "Mira", phone: "0139876543" } });
    const origSave = env.hub.hub.publisher.saveUpload.bind(env.hub.hub.publisher);
    let failOnce = true;
    env.hub.hub.publisher.saveUpload = ((...args: Parameters<typeof origSave>) => {
      if (failOnce) {
        failOnce = false;
        throw new Error("disk busy");
      }
      return origSave(...args);
    }) as typeof origSave;

    env.hub.hub.kutipan.readReceipt = async (): Promise<ReceiptExtraction> => ({
      amount: 14,
      currency: "MYR",
      date_time: "2026-12-03T10:05:00+08:00",
      recipient_name: "SITI AHMAD",
      recipient_account_last4: null,
      sender_name: "MIRA",
      bank_or_app: "Maybank",
      ref_no: "REF-RETRY-2",
      status_text: "Successful",
      looks_edited: false,
    });
    const retryMsg = {
      ...msg,
      message_id: "msg_retry_test_2",
      message_key: { remoteJid: "120363601@g.us", id: "msg_retry_test_2" },
      sender_phone: "60139876543",
      push_name: "Mira",
      media: { content_type: "image/jpeg", name: "r2.jpg", base64: Buffer.from([...Buffer.from(TINY_JPG_B64, "base64"), 9]).toString("base64"), size: 13 },
    };

    await expect(env.hub.hub.kutipan.handleIncoming(retryMsg, now)).rejects.toThrow("disk busy");
    expect(env.hub.hub.db.select().from(collectionPayments).all()).toHaveLength(1);

    // 2nd attempt succeeds and creates Mira's payment
    await env.hub.hub.kutipan.handleIncoming(retryMsg, now);
    expect(env.hub.hub.db.select().from(collectionPayments).all()).toHaveLength(2);

    // 3rd delivery with same message_id is ignored
    await env.hub.hub.kutipan.handleIncoming(retryMsg, now);
    expect(env.hub.hub.db.select().from(collectionPayments).all()).toHaveLength(2);
  });

  test("Must #3: enqueueIncoming processes back-to-back messages strictly in order (2nd sees 1st's effect)", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;

    const created = await env.api("/api/kutipan/collections", {
      body: {
        name: "Spotify",
        group_jid: "120363602@g.us",
        amount_sen: 600,
        due_day: 5,
        batch_minutes: 0,
        admins: ["0199999999"],
        payee_names: ["Siti Ahmad"],
      },
    });
    const colId = created.body.collection.id as string;

    // Make the 1st message (admin DM "tambah Zul 0144444444") slow via parseAdminCommand or transport delay
    const origSend = fake.transport.sendText;
    fake.transport.sendText = async (to, text, opts) => {
      if (text.includes("Zul")) await Bun.sleep(50);
      return origSend(to, text, opts);
    };

    env.hub.hub.kutipan.readReceipt = async (): Promise<ReceiptExtraction> => ({
      amount: 6,
      currency: "MYR",
      date_time: "2026-12-03T10:00:00+08:00",
      recipient_name: "SITI AHMAD",
      recipient_account_last4: null,
      sender_name: "ZUL",
      bank_or_app: "Maybank",
      ref_no: "REF-ORDER-1",
      status_text: "Successful",
      looks_edited: false,
    });

    const now = new Date("2026-12-03T02:00:00Z");
    const p1 = env.hub.hub.kutipan.enqueueIncoming(
      {
        chat_jid: "60199999999@s.whatsapp.net",
        is_group: false,
        message_id: "ord_1",
        message_key: {},
        sender_phone: "60199999999",
        sender_lid: null,
        push_name: "Admin",
        text: "tambah Zul 0144444444",
        quoted_id: null,
        media: null,
        ts: now.getTime(),
      },
      now,
    );
    const p2 = env.hub.hub.kutipan.enqueueIncoming(
      {
        chat_jid: "120363602@g.us",
        is_group: true,
        message_id: "ord_2",
        message_key: { remoteJid: "120363602@g.us", id: "ord_2" },
        sender_phone: "60144444444",
        sender_lid: null,
        push_name: "Zul",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "r.jpg", base64: TINY_JPG_B64, size: 12 },
        ts: now.getTime() + 10,
      },
      now,
    );
    await Promise.all([p1, p2]);

    const mems = env.hub.hub.db.select().from(collectionMembers).where(eq(collectionMembers.collection_id, colId)).all();
    expect(mems).toHaveLength(1);
    expect(mems[0]!.name).toBe("Zul");
    expect(mems[0]!.active).toBe(true);
    const pays = env.hub.hub.db.select().from(collectionPayments).all();
    expect(pays).toHaveLength(1);
    expect(pays[0]!.status).toBe("paid");
  });

  test("Must #4: three old unsent periods -> runMonthlySummaries sends exactly 1 summary (latest) and marks all 3", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    const tgMsgs: string[] = [];
    env.hub.hub.kutipan.transport = fake.transport;
    env.hub.hub.kutipan.telegramNotify = async (t) => {
      tgMsgs.push(t);
    };

    const created = await env.api("/api/kutipan/collections", {
      body: { name: "YouTube", group_jid: "120363603@g.us", amount_sen: 800, due_day: 5, admins: ["0199999999"] },
    });
    const colId = created.body.collection.id as string;
    env.hub.hub.db
      .insert(collectionPeriods)
      .values([
        { id: "kpd_old_1", collection_id: colId, period: "2026-09", due_date: "2026-09-05" },
        { id: "kpd_old_2", collection_id: colId, period: "2026-10", due_date: "2026-10-05" },
        { id: "kpd_old_3", collection_id: colId, period: "2026-11", due_date: "2026-11-05" },
      ])
      .run();

    const sent = await env.hub.hub.kutipan.runMonthlySummaries(new Date("2026-12-01T00:05:00+08:00"));
    expect(sent).toBe(1);
    expect(tgMsgs).toHaveLength(1);
    expect(tgMsgs[0]).toContain("2026-11");
    expect(fake.sent).toHaveLength(1);

    const oldRows = env.hub.hub.db
      .select()
      .from(collectionPeriods)
      .where(eq(collectionPeriods.collection_id, colId))
      .all()
      .filter((r) => r.due_date < "2026-12-01");
    expect(oldRows).toHaveLength(3);
    expect(oldRows.every((r) => Boolean(r.summary_sent_at))).toBe(true);
  });

  test("Must #5: deliberate logout with fake socket emitting loggedOut close only emits deliberate: true", async () => {
    const emitted: boolean[] = [];
    const guard = createLogoutGuard({
      onLoggedOut(deliberate) {
        emitted.push(deliberate);
      },
    });

    const fakeSock = new EventEmitter() as EventEmitter & { logout: () => Promise<void> };
    fakeSock.on("connection.update", (u: { connection: string; loggedOut?: boolean }) => {
      if (u.connection === "close" && u.loggedOut) guard.onCloseLoggedOut();
    });
    fakeSock.logout = async () => {
      // Simulate Baileys emitting connection.update close(loggedOut) during logout
      fakeSock.emit("connection.update", { connection: "close", loggedOut: true });
    };

    guard.onStart();
    guard.beginDeliberateLogout();
    await fakeSock.logout();
    fakeSock.removeAllListeners("connection.update");
    guard.finishDeliberateLogout();
    // Late event after listener removal does nothing
    fakeSock.emit("connection.update", { connection: "close", loggedOut: true });

    expect(emitted).toEqual([true]);

    // On next session start, an unexpected loggedOut close DOES emit deliberate: false
    guard.onStart();
    guard.onCloseLoggedOut();
    expect(emitted).toEqual([true, false]);
  });

  test("Must #6: restored dirty collection id schedules and flushes status list after batch delay", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    const created = await env.api("/api/kutipan/collections", {
      body: { name: "Disney+", group_jid: "120363604@g.us", amount_sen: 1000, due_day: 5, batch_minutes: 1 },
    });
    const colId = created.body.collection.id as string;

    // Persist dirty flag in settings as if before a hub restart
    env.hub.hub.db
      .insert(settings)
      .values({ key: "kutipan.dirty_collections", value: [colId] })
      .onConflictDoUpdate({ target: settings.key, set: { value: [colId] } })
      .run();

    // Capture setTimeout callback instead of waiting 60 s real time
    const origSetTimeout = globalThis.setTimeout;
    const scheduled: Array<() => void> = [];
    globalThis.setTimeout = ((fn: () => void) => {
      scheduled.push(fn);
      return { unref() {} } as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout;
    try {
      const restored = new KutipanService(env.hub.hub);
      restored.transport = fake.transport;
      expect(restored.isDirty(colId)).toBe(true);
      expect(scheduled.length).toBeGreaterThanOrEqual(1);
      // Fire the scheduled batch timer
      scheduled[0]!();
      await Bun.sleep(20);
      expect(fake.sent.length).toBeGreaterThanOrEqual(1);
      expect(fake.sent[0]!.to).toBe("120363604@g.us");
      expect(restored.isDirty(colId)).toBe(false);
    } finally {
      globalThis.setTimeout = origSetTimeout;
    }
  });

  test("Should-fixes: react 30/hr cap in workerLogic, N2 member own provider, M9 real file delete, auto no-models error, unsupported file reply", async () => {
    env = await createTestEnv();

    // 1. React bucket (30/hr) in shared workerLogic.mjs never blocks 071 self_send
    const rlFile = join(env.dir, "rate-limit-r3.json");
    const limiter = createWaRateLimiter({ filePath: rlFile, maxPerHour: 20, maxReactsPerHour: 30 });
    const t0 = Date.now();
    for (let i = 0; i < 30; i++) {
      expect(limiter.check("120363@g.us", "react", t0 + i).ok).toBe(true);
      limiter.record("120363@g.us", "react", t0 + i);
    }
    expect(limiter.check("120363@g.us", "react", t0 + 31).ok).toBe(false);
    expect(limiter.check("60123456789@s.whatsapp.net", "self_send", t0 + 32).ok).toBe(true);

    // 2. N2 member room's own provider gets the call, HQ's does NOT
    let hqCalls = 0;
    let memberCalls = 0;
    const hqSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        hqCalls++;
        return Response.json({ choices: [{ message: { content: "{}" } }], usage: { total_tokens: 10 } });
      },
    });
    const memSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        memberCalls++;
        return Response.json({
          choices: [{ message: { content: JSON.stringify({ amount: 10, currency: "MYR", date_time: "2026-12-03T10:00:00+08:00", recipient_name: "Siti", recipient_account_last4: null, sender_name: "Ali", bank_or_app: "Maybank", ref_no: "R1", status_text: "Successful", looks_edited: false }) } }],
          usage: { total_tokens: 25 },
        });
      },
    });
    extraServers.push(hqSrv, memSrv);

    const encKey = env.hub.hub.secrets.encrypt("sk-test-key");
    env.hub.hub.db
      .insert(providers)
      .values([
        { id: "prv_hq_r3", workspace_id: "owner", slug: "hq-prov", name: "HQ", kind: "openai_compatible", base_url: `http://127.0.0.1:${hqSrv.port}`, api_key_enc: encKey, models: ["hq-model"], enabled: true },
        { id: "prv_mem_r3", workspace_id: "ws_member_own", slug: "mem-prov", name: "Member", kind: "openai_compatible", base_url: `http://127.0.0.1:${memSrv.port}`, api_key_enc: encKey, models: ["mem-model"], enabled: true },
      ])
      .run();

    const reader = createReceiptReader(env.hub.hub);
    const extracted = await reader({
      workspace_id: "ws_member_own",
      content_type: "image/jpeg",
      bytes: new Uint8Array(Buffer.from(TINY_JPG_B64, "base64")),
      name: "r.jpg",
    });
    expect(extracted.amount).toBe(10);
    expect(memberCalls).toBe(1);
    expect(hqCalls).toBe(0);

    // 3. "auto" with no model candidates -> clear error "Set model untuk provider ini dalam Settings"
    env.hub.hub.db
      .insert(providers)
      .values({
        id: "prv_nomodel_r3",
        workspace_id: "ws_nomodel",
        slug: "nomodel",
        name: "NoModel",
        kind: "openai_compatible",
        base_url: `http://127.0.0.1:${memSrv.port}`,
        api_key_enc: encKey,
        models: [],
        enabled: true,
      })
      .run();
    await expect(
      reader({
        workspace_id: "ws_nomodel",
        content_type: "image/jpeg",
        bytes: new Uint8Array(Buffer.from(TINY_JPG_B64, "base64")),
        name: "r.jpg",
      }),
    ).rejects.toThrow("Set model untuk provider ini dalam Settings");

    // 4. M9: real uploads/<id>.jpg file older than 90 days IS deleted from disk
    const uploadsDir = join(env.hub.hub.config.filesDir, "uploads");
    mkdirSync(uploadsDir, { recursive: true });
    const realFile = join(uploadsDir, "upl_real_old.jpg");
    writeFileSync(realFile, Buffer.from(TINY_JPG_B64, "base64"));
    const oldIso = new Date(Date.now() - 120 * 86_400_000).toISOString();
    env.hub.hub.db
      .insert(uploads)
      .values({
        id: "upl_real_old",
        workspace_id: "owner",
        name: "old.jpg",
        content_type: "image/jpeg",
        size: 12,
        path: "uploads/upl_real_old.jpg",
        created_at: oldIso,
      })
      .run();
    env.hub.hub.db
      .insert(settings)
      .values({ key: "kutipan.receipt_uploads", value: [{ id: "upl_real_old", created_at: oldIso }] })
      .onConflictDoUpdate({ target: settings.key, set: { value: [{ id: "upl_real_old", created_at: oldIso }] } })
      .run();
    expect(existsSync(realFile)).toBe(true);
    env.hub.hub.kutipan.purgeOldReceipts(new Date());
    expect(existsSync(realFile)).toBe(false);

    // 5. Unsupported file replies with "Format fail tidak disokong..."
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;
    await env.api("/api/kutipan/collections", {
      body: { name: "Apple Music", group_jid: "120363605@g.us", amount_sen: 700, due_day: 5 },
    });
    await env.hub.hub.kutipan.handleIncoming({
      chat_jid: "120363605@g.us",
      is_group: true,
      message_id: "msg_zip_1",
      message_key: {},
      sender_phone: "60123456789",
      sender_lid: null,
      push_name: "Ali",
      text: "",
      quoted_id: null,
      media: { content_type: "application/zip", name: "resit.zip", base64: "UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==", size: 22 },
      ts: Date.now(),
    });
    expect(fake.sent.some((s) => s.text.includes("Format fail tidak disokong"))).toBe(true);
  });

  test("Review 4 H1: hub-only restart with runner and open WA worker still alive re-reports open state on welcome and accepts /incoming", async () => {
    const { startHub } = await import("../src/server.ts");
    const { RunnerClient } = await import("../../../apps/runner/src/client.ts");
    const { setWaWorkerFactory } = await import("@agent-office/tools");
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");

    const dir = mkdtempSync(join(tmpdir(), "myofis-h1-restart-"));
    const seedEnv = await createTestEnv();
    const cfg = { ...seedEnv.hub.hub.config, port: 0, databasePath: join(dir, "hub.db"), filesDir: join(dir, "files") };
    await seedEnv.close();

    const fakeWorker = {
      state: "open",
      me: "6012•••999",
      async call() {
        return { id: 1, ok: true };
      },
      onState() {
        return () => {};
      },
      onMessage() {
        return () => {};
      },
      close() {},
    };
    setWaWorkerFactory(() => fakeWorker);

    let hub1 = startHub(cfg, { sweepMs: 60_000 });
    const port = hub1.port;
    const base = hub1.url;

    // Register runner directly in Hub #1 DB (persists across Hub #2 restart on same DB)
    const { hashToken } = await import("../src/crypto.ts");
    const paired = { runner_id: "rnr_h1_restart", token: "rnr_tok_h1_restart" };
    hub1.hub.db
      .insert(runners)
      .values({
        id: paired.runner_id,
        name: "pc-h1",
        token_hash: hashToken(paired.token),
        status: "offline",
        capabilities: { os: "win32", arch: "x64", programs: ["whatsapp"], max_concurrent_runs: 1 },
        created_at: new Date().toISOString(),
      })
      .run();

    const runner = new RunnerClient({
      hubUrl: base,
      token: paired.token,
      name: "pc-h1",
      workspacesDir: join(dir, "ws"),
      dataDir: join(dir, "runner-data"),
      maxConcurrentRuns: 1,
    });
    void runner.start();

    try {
      // Wait for runner to connect to Hub #1
      const waitUntil = async (fn: () => boolean, ms = 5000) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
          if (fn()) return true;
          await Bun.sleep(40);
        }
        return false;
      };
      expect(await waitUntil(() => hub1.hub.conns.has(paired.runner_id))).toBe(true);

      // Mark runner whatsapp-capable and attach the fake open worker via keep_alive
      hub1.hub.db
        .update(runners)
        .set({ capabilities: { os: "win32", arch: "x64", programs: ["whatsapp"], max_concurrent_runs: 1 } })
        .where(eq(runners.id, paired.runner_id))
        .run();
      const kaRes = await hub1.hub.sendKutipanCmd("keep_alive", { enabled: true });
      expect(kaRes.ok).toBe(true);
      expect(await waitUntil(() => hub1.hub.isOpenWaRunner(paired.runner_id))).toBe(true);

      // Stop Hub #1 (runner & fakeWorker stay alive!) and start Hub #2 on the SAME port & DB
      await hub1.stop();
      const hub2 = startHub({ ...cfg, port }, { sweepMs: 60_000 });
      try {
        // Fresh hub2 has empty in-memory #waRunnerStates before reconnect
        expect(hub2.hub.isOpenWaRunner(paired.runner_id)).toBe(false);

        // Wait for runner to reconnect to Hub #2 and report open state on welcome
        expect(await waitUntil(() => hub2.hub.isOpenWaRunner(paired.runner_id), 8000)).toBe(true);

        // Incoming receipt POST to Hub #2 must now succeed (200, NOT 403)
        const incRes = await fetch(`${hub2.url}/api/runner/kutipan/incoming`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${paired.token}` },
          body: JSON.stringify({
            chat_jid: "120363999@g.us",
            is_group: true,
            message_id: "msg_after_restart_1",
            message_key: {},
            sender_phone: "60123456789",
            sender_lid: null,
            push_name: "Ali",
            text: "hi",
            quoted_id: null,
            media: null,
            ts: Date.now(),
          }),
        });
        expect(incRes.status).toBe(202);
      } finally {
        await hub2.stop();
      }
    } finally {
      await runner.stop();
      setWaWorkerFactory(null);
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  });

  test("Review 4 L1: worker.mjs handle('logout') wiring removes listeners, ends socket, and emits only deliberate: true", async () => {
    const { mkdtempSync, rmSync, writeFileSync, existsSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const authDir = mkdtempSync(join(tmpdir(), "myofis-l1-worker-"));
    writeFileSync(join(authDir, "creds.json"), '{"fake":true}');
    writeFileSync(join(authDir, "rate-limit.json"), '{"hits":[]}');

    const prevAuth = process.env.WA_AUTH_DIR;
    const prevNoMain = process.env.WA_WORKER_NO_MAIN;
    process.env.WA_AUTH_DIR = authDir;
    process.env.WA_WORKER_NO_MAIN = "1";
    try {
      const workerMod = await import(`../../../packages/tools/whatsapp/worker.mjs?l1=${Date.now()}`);
      const eventsOut: Record<string, unknown>[] = [];
      const ev = new EventEmitter();
      let logoutCalled = false;
      let endCalled = false;
      let removeAllCalledWith: string | null = null;

      // Wire connection.update just like worker.mjs connect() does
      ev.on("connection.update", (u: { connection?: string; loggedOut?: boolean }) => {
        if (u.connection === "close" && u.loggedOut) {
          workerMod.logoutGuard.onCloseLoggedOut();
        }
      });
      const origRemoveAll = ev.removeAllListeners.bind(ev);
      ev.removeAllListeners = ((name?: string) => {
        removeAllCalledWith = name ?? null;
        return origRemoveAll(name);
      }) as typeof ev.removeAllListeners;

      const fakeSock = {
        ev,
        async logout() {
          logoutCalled = true;
          // Baileys emits close(loggedOut) synchronously during sock.logout()
          ev.emit("connection.update", { connection: "close", loggedOut: true });
        },
        end() {
          endCalled = true;
        },
      };

      workerMod.logoutGuard.onStart();
      workerMod.__testBindWorker({
        sock: fakeSock,
        state: "open",
        me: "60123456789@s.whatsapp.net",
        outSink: (obj: Record<string, unknown>) => eventsOut.push(obj),
      });

      const res = await workerMod.handle({ cmd: "logout" });
      expect(res).toEqual({ ok: true });
      expect(logoutCalled).toBe(true);
      expect(removeAllCalledWith as string | null).toBe("connection.update");
      expect(endCalled).toBe(true);
      // Late connection.update after logout must do nothing
      ev.emit("connection.update", { connection: "close", loggedOut: true });

      const loggedOutEvents = eventsOut.filter((e) => e.event === "state" && e.state === "logged_out");
      expect(loggedOutEvents).toHaveLength(1);
      expect(loggedOutEvents[0]!.deliberate).toBe(true);
      // Auth creds wiped, rate-limit.json preserved
      expect(existsSync(join(authDir, "creds.json"))).toBe(false);
      expect(existsSync(join(authDir, "rate-limit.json"))).toBe(true);
    } finally {
      if (prevAuth === undefined) delete process.env.WA_AUTH_DIR;
      else process.env.WA_AUTH_DIR = prevAuth;
      if (prevNoMain === undefined) delete process.env.WA_WORKER_NO_MAIN;
      else process.env.WA_WORKER_NO_MAIN = prevNoMain;
      try {
        rmSync(authDir, { recursive: true, force: true });
      } catch {}
    }
  });

  test("Review 4 L2: unsupported media reply respects test_mode (routes to owner, not real sender) and STOP (opt_out)", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;

    // Configure owner's WA number so test_mode routes DMs to owner
    env.hub.hub.whatsapp.saveSettings({ numbers: ["60199990000"] });

    const created = await env.api("/api/kutipan/collections", {
      body: { name: "iCloud+", group_jid: "120363606@g.us", amount_sen: 1200, due_day: 5 },
    });
    const colId = created.body.collection.id as string;

    // Add normal member Ali and opted-out member Siti
    const mAli = await env.api(`/api/kutipan/collections/${colId}/members`, {
      body: { name: "Ali", phone: "60121112222" },
    });
    expect(mAli.status).toBe(201);
    const mSiti = await env.api(`/api/kutipan/collections/${colId}/members`, {
      body: { name: "Siti", phone: "60123334444" },
    });
    expect(mSiti.status).toBe(201);
    // Opt Siti out via STOP
    const { collectionMembers } = await import("../src/db/schema.ts");
    env.hub.hub.db
      .update(collectionMembers)
      .set({ dm_opt_out: true })
      .where(eq(collectionMembers.id, mSiti.body.member.id as string))
      .run();

    // 1. In test_mode, Ali's unsupported file must NOT DM Ali (60121112222); it routes to owner with [UJIAN → Ali]
    await env.hub.hub.kutipan.handleIncoming({
      chat_jid: "120363606@g.us",
      is_group: true,
      message_id: "msg_l2_ali",
      message_key: {},
      sender_phone: "60121112222",
      sender_lid: null,
      push_name: "Ali",
      text: "",
      quoted_id: null,
      media: { content_type: "video/mp4", name: "clip.mp4", base64: "AAAA", size: 4 },
      ts: Date.now(),
    });
    expect(fake.sent.some((s) => s.to.includes("60121112222"))).toBe(false);
    expect(fake.sent.some((s) => s.to.includes("60199990000") && s.text.includes("[UJIAN → Ali]") && s.text.includes("Format fail tidak disokong"))).toBe(true);

    // 2. Opted-out Siti gets zero replies
    const countBefore = fake.sent.length;
    await env.hub.hub.kutipan.handleIncoming({
      chat_jid: "120363606@g.us",
      is_group: true,
      message_id: "msg_l2_siti",
      message_key: {},
      sender_phone: "60123334444",
      sender_lid: null,
      push_name: "Siti",
      text: "",
      quoted_id: null,
      media: { content_type: "video/mp4", name: "clip2.mp4", base64: "AAAA", size: 4 },
      ts: Date.now(),
    });
    expect(fake.sent.length).toBe(countBefore);
  });
});
