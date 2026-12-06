import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { freshFetch } from "@agent-office/shared";
import { createPersistentWaRateLimiter, setWaWorkerFactory, type WaWorker } from "@agent-office/tools";
import { agents, collectionMembers, providers, runners, settings, uploads, workspaces } from "../src/db/schema.ts";
import { KutipanService, type KutipanTransport } from "../src/kutipan.ts";
import { createReceiptReader } from "../src/kutipanAi.ts";
import { roomBudgetLeft } from "../src/scope.ts";
import { TOKEN, createTestEnv, type TestEnv } from "./helpers.ts";

let env: TestEnv | null = null;
const temps: string[] = [];
const makeTemp = () => {
  const d = mkdtempSync(join(tmpdir(), "myofis-057-rr-"));
  temps.push(d);
  return d;
};

afterEach(async () => {
  setWaWorkerFactory(null);
  if (env) {
    await env.close();
    env = null;
  }
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

function makeFakeTransport() {
  const sent: { to: string; text: string }[] = [];
  const allowlists: { groups: string[]; dms: string[] }[] = [];
  const transport: KutipanTransport = {
    async setAllowlist(g, d) {
      allowlists.push({ groups: g, dms: d });
    },
    async listGroups() {
      return [];
    },
    async sendText(to, text) {
      sent.push({ to, text });
      return { message_id: `m_${sent.length}` };
    },
    async editText(_to, id) {
      return { message_id: id };
    },
    async react() {},
    async pin() {
      return { pinned: true };
    },
  };
  return { transport, sent, allowlists };
}

describe("057 Re-review Fixes (N1, N2, Forged Runner, N5–N12, M9)", () => {
  test("N1: monthly summary fires on the 1st at 00:05 KL for the previous month's period", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;
    const tgMsgs: string[] = [];
    env.hub.hub.kutipan.telegramNotify = async (t) => {
      tgMsgs.push(t);
    };

    const col = (
      await env.api("/api/kutipan/collections", {
        body: { name: "Netflix N1", group_jid: "1203630999@g.us", amount_sen: 1500, due_day: 5, admins: ["0123456789"] },
      })
    ).body.collection;
    await env.api(`/api/kutipan/collections/${col.id}/members`, { body: { name: "Ali", phone: "0111111111" } });

    // Create November period (2026-11, due 2026-11-05)
    env.hub.hub.kutipan.ensureCurrentPeriod(col.id, new Date("2026-11-10T10:00:00+08:00"));

    // Run 1st-of-month cron logic at 2026-12-01 00:05 KL
    const dec1 = new Date("2026-12-01T00:05:00+08:00");
    env.hub.hub.kutipan.ensureAllCurrentPeriods(dec1);
    const count = await env.hub.hub.kutipan.runMonthlySummaries(dec1);
    expect(count).toBe(1);
    expect(fake.sent.some((s) => s.text.includes("2026-11") && s.text.includes("0/1 dah bayar"))).toBe(true);
    expect(tgMsgs.some((m) => m.includes("2026-11"))).toBe(true);

    // Running again on the 1st is idempotent (0 sent)
    expect(await env.hub.hub.kutipan.runMonthlySummaries(dec1)).toBe(0);
  });

  test("N2: receipt reader is strictly room-scoped, resolves 'auto' model, and counts tokens against room budget", async () => {
    env = await createTestEnv();
    const hqCalls: { model: string }[] = [];
    const memberCalls: { model: string }[] = [];

    const hqSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const b = (await req.json()) as { model: string };
        hqCalls.push({ model: b.model });
        return Response.json({
          choices: [{ message: { content: JSON.stringify({ amount: 15, date_time: null, recipient_name: null, recipient_account_last4: null, sender_name: null, bank_or_app: null, ref_no: "HQ1", status_text: "OK", looks_edited: false }) } }],
          usage: { prompt_tokens: 400, completion_tokens: 100, total_tokens: 500 },
        });
      },
    });
    const memSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const b = (await req.json()) as { model: string };
        memberCalls.push({ model: b.model });
        return Response.json({
          choices: [{ message: { content: JSON.stringify({ amount: 20, date_time: null, recipient_name: null, recipient_account_last4: null, sender_name: null, bank_or_app: null, ref_no: "MEM1", status_text: "OK", looks_edited: false }) } }],
          usage: { total_tokens: 100 },
        });
      },
    });

    try {
      // Create a personal member workspace (no provider) and a second personal workspace WITH its own provider
      env.hub.hub.db.insert(workspaces).values({ id: "ws_empty_personal", name: "Empty Personal", kind: "personal", daily_token_budget: 0 }).run();
      env.hub.hub.db.insert(workspaces).values({ id: "ws_member_own", name: "Member Own", kind: "personal", daily_token_budget: 0 }).run();
      // Create an owner-made shared room (kind: "room") with a 500-token daily budget
      env.hub.hub.db.insert(workspaces).values({ id: "ws_shared_room", name: "Shared Room", kind: "room", daily_token_budget: 500 }).run();

      env.hub.hub.db
        .insert(providers)
        .values({
          id: "prv_hq_n2",
          workspace_id: "owner",
          slug: "hq-prov",
          name: "HQ Prov",
          kind: "openai_compatible",
          base_url: `http://127.0.0.1:${hqSrv.port}/v1`,
          api_key_enc: env.hub.hub.secrets.encrypt("hq-key"),
          models: ["gpt-4o-mini"],
          enabled: true,
        })
        .run();

      env.hub.hub.db
        .insert(providers)
        .values({
          id: "prv_mem_n2",
          workspace_id: "ws_member_own",
          slug: "mem-prov",
          name: "Mem Prov",
          kind: "openai_compatible",
          base_url: `http://127.0.0.1:${memSrv.port}/v1`,
          api_key_enc: env.hub.hub.secrets.encrypt("mem-key"),
          models: ["member-vision-1"],
          enabled: true,
        })
        .run();

      // Set an enabled HQ agent with model: "auto" so we verify "auto" resolves to "gpt-4o-mini"
      env.hub.hub.db.update(agents).set({ provider: "hq-prov", model: "auto" }).where(eq(agents.slug, "echo")).run();

      const reader = createReceiptReader(env.hub.hub);
      const dummyImg = new Uint8Array(Buffer.from("fake-jpg"));

      // 1) Empty personal room NEVER falls back to HQ provider
      await expect(
        reader({ workspace_id: "ws_empty_personal", content_type: "image/jpeg", bytes: dummyImg, name: "r.jpg" }),
      ).rejects.toThrow(/no LLM provider/);
      expect(hqCalls).toHaveLength(0);

      // 2) HQ uses HQ provider (never member's base_url) and resolves "auto" -> "gpt-4o-mini"
      const hqRes = await reader({ workspace_id: "owner", content_type: "image/jpeg", bytes: dummyImg, name: "r.jpg" });
      expect(hqRes.ref_no).toBe("HQ1");
      expect(hqCalls).toHaveLength(1);
      expect(hqCalls[0]!.model).toBe("gpt-4o-mini");
      expect(memberCalls).toHaveLength(0);

      // 3) Shared room (kind: "room") uses HQ AI and counts 500 tokens against its 500-token budget
      expect(roomBudgetLeft(env.hub.hub.db, "ws_shared_room")).toBe(500);
      await reader({ workspace_id: "ws_shared_room", content_type: "image/jpeg", bytes: dummyImg, name: "r.jpg" });
      expect(roomBudgetLeft(env.hub.hub.db, "ws_shared_room")).toBe(0);
      // Next call in that room is blocked by budget!
      await expect(
        reader({ workspace_id: "ws_shared_room", content_type: "image/jpeg", bytes: dummyImg, name: "r.jpg" }),
      ).rejects.toThrow(/budget exceeded/);
    } finally {
      hqSrv.stop(true);
      memSrv.stop(true);
    }
  });

  test("Forged runner incoming -> 403, N6 no non-WA fallback & prefers open WA runner, N11 202, N12 deliberate unlink no alert", async () => {
    env = await createTestEnv();
    const tgMsgs: string[] = [];
    env.hub.hub.kutipan.telegramNotify = async (t) => {
      tgMsgs.push(t);
    };

    setWaWorkerFactory((): WaWorker => ({
      state: "open",
      me: "6012•••000",
      async call() {
        return { id: 1, ok: true, groups: [] };
      },
      onState() {
        return () => {};
      },
      onMessage() {
        return () => {};
      },
      close() {},
    }));

    // Connect a runner WITHOUT whatsapp first
    const { body: code1 } = await env.api<{ code: string }>("/api/runners/pairing-code", { method: "POST" });
    const { body: pair1 } = await env.api<{ token: string; runner_id: string }>("/api/runners/pair", { body: { code: code1.code, name: "plain-pc" }, auth: null });
    const { RunnerClient } = await import("../../runner/src/client.ts");
    const plainRunner = new RunnerClient({ hubUrl: env.hub.url, token: pair1.token, name: "plain-pc", workspacesDir: join(env.dir, "w1"), programs: ["ffmpeg"], log: () => {} });
    await plainRunner.start();

    try {
      // N6: With only a non-whatsapp runner online, sendKutipanCmd refuses instead of falling back
      const noWa = await env.hub.hub.sendKutipanCmd("groups", {});
      expect(noWa.ok).toBe(false);
      expect(noWa.error).toContain("no runner with WhatsApp");

      // Connect a WA-capable runner
      const { body: code2 } = await env.api<{ code: string }>("/api/runners/pairing-code", { method: "POST" });
      const { body: pair2 } = await env.api<{ token: string; runner_id: string }>("/api/runners/pair", { body: { code: code2.code, name: "wa-pc" }, auth: null });
      const waRunner = new RunnerClient({ hubUrl: env.hub.url, token: pair2.token, name: "wa-pc", workspacesDir: join(env.dir, "w2"), programs: ["whatsapp"], log: () => {} });
      await waRunner.start();

      try {
        // Forged incoming from non-WA runner -> 403
        const forgedIn = await freshFetch(`${env.hub.url}/api/runner/kutipan/incoming`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${pair1.token}` },
          body: JSON.stringify({
            chat_jid: "1203630001@g.us",
            is_group: true,
            message_id: "forged_1",
            message_key: {},
            sender_phone: "60111111111",
            sender_lid: null,
            push_name: "Evil",
            text: "",
            quoted_id: null,
            media: null,
            ts: Date.now(),
          }),
        });
        expect(forgedIn.status).toBe(403);

        const forgedState = await freshFetch(`${env.hub.url}/api/runner/kutipan/state`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${pair1.token}` },
          body: JSON.stringify({ state: "logged_out" }),
        });
        expect(forgedState.status).toBe(403);

        // WA runner reports open, then legit incoming -> 202 (N11 + 057-review-3 #1)
        const openState = await freshFetch(`${env.hub.url}/api/runner/kutipan/state`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${pair2.token}` },
          body: JSON.stringify({ state: "open" }),
        });
        expect(openState.status).toBe(200);
        const legitIn = await freshFetch(`${env.hub.url}/api/runner/kutipan/incoming`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${pair2.token}` },
          body: JSON.stringify({
            chat_jid: "1203630001@g.us",
            is_group: true,
            message_id: "legit_202",
            message_key: {},
            sender_phone: "60111111111",
            sender_lid: null,
            push_name: "Ali",
            text: "",
            quoted_id: null,
            media: null,
            ts: Date.now(),
          }),
        });
        expect(legitIn.status).toBe(202);

        // N12: Deliberate unlink sends NO logged_out Telegram alert
        const delib = await freshFetch(`${env.hub.url}/api/runner/kutipan/state`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${pair2.token}` },
          body: JSON.stringify({ state: "logged_out", deliberate: true }),
        });
        expect(delib.status).toBe(200);
        expect(tgMsgs).toHaveLength(0);

        // N6: With a second WA runner that reports "open", pickKutipanRunner prefers the open one
        const { body: code3 } = await env.api<{ code: string }>("/api/runners/pairing-code", { method: "POST" });
        const { body: pair3 } = await env.api<{ token: string; runner_id: string }>("/api/runners/pair", { body: { code: code3.code, name: "wa-pc-2" }, auth: null });
        const waRunner2 = new RunnerClient({ hubUrl: env.hub.url, token: pair3.token, name: "wa-pc-2", workspacesDir: join(env.dir, "w3"), programs: ["whatsapp"], log: () => {} });
        await waRunner2.start();
        try {
          const allRunners = env.hub.hub.db.select().from(runners).all();
          const r2 = allRunners.find((r) => r.name === "wa-pc-2")!;
          env.hub.hub.reportWaRunnerState(r2.id, "open");
          expect(env.hub.hub.pickKutipanRunner()?.runnerId).toBe(r2.id);
        } finally {
          await waRunner2.stop();
        }
      } finally {
        await waRunner.stop();
      }
    } finally {
      await plainRunner.stop();
    }
  });

  test("N5, M9, N7, N8, N9, N10: 20 reacts don't block 071 send, purge path guard, placeholder reuse, persisted dirty flag, retry after throw, CSV formula escape", async () => {
    // N5: 20 reacts do not block one 071 self_send
    const rlFile = join(makeTemp(), "rate-limit.json");
    const rl = createPersistentWaRateLimiter(rlFile, 20);
    for (let i = 0; i < 20; i++) {
      expect(rl.checkAndRecord("1203630001@g.us", 1000 + i, "react").ok).toBe(true);
    }
    expect(rl.checkAndRecord("60123456789@s.whatsapp.net", 2000, "self_send").ok).toBe(true);

    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;
    const now = new Date("2026-12-05T10:00:00+08:00");

    const col = (
      await env.api("/api/kutipan/collections", {
        body: {
          name: "=HYPERLINK(\"bad\")", // N10 formula injection test
          group_jid: "1203630777@g.us",
          amount_sen: 1500,
          due_day: 5,
          payee_names: ["Hazman"],
          admins: ["0123456789"],
          batch_minutes: 5,
        },
      })
    ).body.collection;

    // N7: Two receipts from same unknown sender reuse ONE inactive placeholder; approving re-runs syncAllowlist
    env.hub.hub.kutipan.readReceipt = async () => ({
      amount: 15,
      currency: "MYR",
      date_time: "2026-12-05T10:00:00+08:00",
      recipient_name: "Hazman",
      recipient_account_last4: null,
      sender_name: "NewGuy",
      bank_or_app: "Maybank",
      ref_no: `REF_${Math.random()}`,
      status_text: "Successful",
      looks_edited: false,
    });
    for (const mid of ["unk_1", "unk_2"]) {
      await env.hub.hub.kutipan.handleIncoming(
        {
          chat_jid: "1203630777@g.us",
          is_group: true,
          message_id: mid,
          message_key: { id: mid },
          sender_phone: "60188888888",
          sender_lid: null,
          push_name: "NewGuy",
          text: "",
          quoted_id: null,
          media: { content_type: "image/jpeg", name: `${mid}.jpg`, base64: Buffer.from(mid).toString("base64"), size: 5 },
          ts: now.getTime(),
        },
        now,
      );
    }
    const placeholders = env.hub.hub.db.select().from(collectionMembers).where(eq(collectionMembers.collection_id, col.id)).all();
    expect(placeholders).toHaveLength(1);
    expect(placeholders[0]!.active).toBe(false);

    // Approve via web decidePayment -> activates placeholder & calls syncAllowlist
    const allowBefore = fake.allowlists.length;
    const payId = (await env.api("/api/kutipan")).body.collections[0].payments[0].id;
    await env.api(`/api/kutipan/collections/${col.id}/payments/${payId}/decide`, { body: { status: "paid", note: "+SUM(1,2)" } });
    await Bun.sleep(30);
    expect(fake.allowlists.length).toBeGreaterThan(allowBefore);

    // N10: CSV escapes cells starting with =, +, -, @
    const csvRes = await freshFetch(`${env.hub.url}/api/kutipan/collections/${col.id}/export.csv`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    const csvText = await csvRes.text();
    expect(csvText).toContain(`"'=HYPERLINK(""bad"")"`);
    expect(csvText).toContain(`"'+SUM(1,2)"`);

    // N8: Dirty flag persists across a simulated restart (new KutipanService instance)
    env.hub.hub.kutipan.scheduleStatusList(col.id, now.getTime());
    const restartedService = new KutipanService(env.hub.hub);
    expect(restartedService.isDirty(col.id)).toBe(true);

    // N9: If handleIncoming throws, message_id is NOT permanently locked — retry succeeds
    const origSave = env.hub.hub.publisher.saveUpload.bind(env.hub.hub.publisher);
    let failOnce = true;
    env.hub.hub.publisher.saveUpload = ((...args: Parameters<typeof origSave>) => {
      if (failOnce) {
        failOnce = false;
        throw new Error("unsupported file type");
      }
      return origSave(...args);
    }) as typeof origSave;

    const retryMsg = {
      chat_jid: "1203630777@g.us",
      is_group: true,
      message_id: "retryable_msg_1",
      message_key: { id: "retryable_msg_1" },
      sender_phone: "60188888888",
      sender_lid: null,
      push_name: "NewGuy",
      text: "",
      quoted_id: null,
      media: { content_type: "image/jpeg", name: "retry.jpg", base64: Buffer.from("retry-ok").toString("base64"), size: 8 },
      ts: now.getTime(),
    };
    await expect(env.hub.hub.kutipan.handleIncoming(retryMsg, now)).rejects.toThrow(/unsupported file type/);
    // Retry with same message_id succeeds now!
    await env.hub.hub.kutipan.handleIncoming(retryMsg, now);

    // M9: Purge skips deleting any file whose path escapes filesDir/uploads
    const outsideFile = join(env.hub.hub.config.filesDir, "do-not-delete.txt");
    writeFileSync(outsideFile, "important", "utf8");
    env.hub.hub.db
      .insert(uploads)
      .values({
        id: "upl_escape_test",
        workspace_id: "owner",
        name: "escape.jpg",
        content_type: "image/jpeg",
        size: 9,
        path: "do-not-delete.txt", // outside filesDir/uploads!
      })
      .run();
    env.hub.hub.db
      .insert(settings)
      .values({ key: "kutipan.receipt_uploads", value: [{ id: "upl_escape_test", created_at: "2025-01-01T00:00:00.000Z" }] })
      .onConflictDoUpdate({ target: settings.key, set: { value: [{ id: "upl_escape_test", created_at: "2025-01-01T00:00:00.000Z" }] } })
      .run();
    env.hub.hub.kutipan.purgeOldReceipts(new Date("2026-12-05T00:00:00Z"));
    expect(existsSync(outsideFile)).toBe(true);
  });
});
