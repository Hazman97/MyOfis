import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { AdminCommand, ReceiptExtraction } from "@agent-office/shared";
import type { KutipanGroupInfo, KutipanTransport } from "../src/kutipan.ts";
import { collectionPayments, uploads, workspaces } from "../src/db/schema.ts";
import { createTestEnv, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(async () => {
  await env?.close();
});

const TINY_JPG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString("base64");

function makeFakeTransport(groups: KutipanGroupInfo[] = []) {
  const sent: { to: string; text: string; image_path?: string }[] = [];
  const edits: { to: string; messageId: string; text: string }[] = [];
  const reacts: { to: string; emoji: string }[] = [];
  const pins: { to: string; messageId: string }[] = [];
  let allowlist = { groups: [] as string[], dms: [] as string[] };
  let seq = 1;

  const transport: KutipanTransport = {
    async setAllowlist(g, d) {
      allowlist = { groups: g, dms: d };
    },
    async listGroups() {
      return groups;
    },
    async sendText(to, text, opts) {
      const id = `wa_msg_${seq++}`;
      sent.push({ to, text, image_path: opts?.image_path });
      return { message_id: id, key: { remoteJid: to, id, fromMe: true } };
    },
    async editText(to, messageId, text) {
      edits.push({ to, messageId, text });
      return { message_id: messageId };
    },
    async react(to, _key, emoji) {
      reacts.push({ to, emoji });
    },
    async pin(to, messageId) {
      pins.push({ to, messageId });
      return { pinned: true };
    },
  };
  return { transport, sent, edits, reacts, pins, getAllowlist: () => allowlist };
}

describe("Task 057: Kutipan WhatsApp collection bot (end-to-end with fake transport)", () => {
  test("1. Receipt flow via LID, spouse name note, multi-month paid_until, paying for others, and edit-vs-new status list", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport([
      {
        jid: "120363001@g.us",
        subject: "Netflix Family",
        participants: [
          { id: "1001@lid", lid: "1001@lid", phone: "60111111111", notify: "Ali" },
          { id: "1002@lid", lid: "1002@lid", phone: "60122222222", notify: "Siti" },
          { id: "1003@lid", lid: "1003@lid", phone: "60133333333", notify: "Mira" },
        ],
      },
    ]);
    env.hub.hub.kutipan.transport = fake.transport;

    const created = await env.api("/api/kutipan/collections", {
      body: {
        name: "Netflix Family",
        group_jid: "120363001@g.us",
        amount_sen: 1414,
        due_day: 5,
        payee_names: ["Siti Ahmad", "7890"],
        payee_line: "Maybank 1234••••7890 (Siti)",
        admins: ["0123456789"],
        batch_minutes: 10,
      },
    });
    expect(created.status).toBe(201);
    const colId = created.body.collection.id as string;

    // Import members from group (stores both phone + LID)
    const imp = await env.api(`/api/kutipan/collections/${colId}/members/import`, {
      body: {
        members: [
          { name: "Ali", phone: "60111111111", lid: "1001@lid" },
          { name: "Siti", phone: "60122222222", lid: "1002@lid" },
          { name: "Mira", phone: "60133333333", lid: "1003@lid" },
        ],
      },
    });
    expect(imp.status).toBe(201);
    expect(imp.body.members).toHaveLength(3);

    // Receipt 1: Ali sends via LID only (no phone in message), spouse name on receipt, 3x share -> +3 months prepaid!
    let nextReceipt: ReceiptExtraction = {
      amount: 42.42,
      currency: "MYR",
      date_time: "2026-12-03T10:00:00+08:00",
      recipient_name: "SITI AHMAD",
      recipient_account_last4: "7890",
      sender_name: "Pasangan Ali",
      bank_or_app: "Maybank2u",
      ref_no: "REF-ALI-3M",
      status_text: "Successful",
      looks_edited: false,
    };
    env.hub.hub.kutipan.readReceipt = async () => nextReceipt;

    const t0 = new Date("2026-12-03T02:00:00Z"); // 10:00 KL
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "120363001@g.us",
        is_group: true,
        message_id: "m1",
        message_key: { remoteJid: "120363001@g.us", id: "m1" },
        sender_phone: null,
        sender_lid: "1001@lid",
        push_name: "Random Nickname",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "ali.jpg", base64: TINY_JPG_B64, size: 12 },
        ts: t0.getTime(),
      },
      t0,
    );

    expect(fake.reacts.map((r) => r.emoji)).toEqual(["⏳", "✅"]);
    const list1 = (await env.api("/api/kutipan")).body.collections[0];
    expect(list1.paid_count).toBe(1);
    const ali = list1.members.find((m: { name: string }) => m.name === "Ali");
    expect(ali.paid_until).toBe("2027-02-05"); // Dec + 2 extra months = Feb 2027

    // Flush status list -> posts new message + pins it
    const f1 = await env.hub.hub.kutipan.flushStatusList(colId, t0.getTime());
    expect(f1.action).toBe("new");
    expect(fake.pins).toHaveLength(1);

    // Receipt 2: Ali pays for Siti + Mira (2x share, caption names both)
    nextReceipt = {
      ...nextReceipt,
      amount: 28.28,
      ref_no: "REF-SITI-MIRA",
    };
    const t5min = new Date(t0.getTime() + 5 * 60_000);
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "120363001@g.us",
        is_group: true,
        message_id: "m2",
        message_key: { remoteJid: "120363001@g.us", id: "m2" },
        sender_phone: "60111111111",
        sender_lid: null,
        push_name: "Ali",
        text: "untuk Siti + Mira",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "both.jpg", base64: Buffer.from("receipt-2").toString("base64"), size: 9 },
        ts: t5min.getTime(),
      },
      t5min,
    );

    // Flush at +5 min (< 15 min) -> EDITS the existing message (never deletes!)
    const f2 = await env.hub.hub.kutipan.flushStatusList(colId, t5min.getTime());
    expect(f2.action).toBe("edit");
    expect(fake.edits).toHaveLength(1);
    expect(fake.edits[0]!.text).toContain("Siti ✅");
    expect(fake.edits[0]!.text).toContain("Mira ✅");

    // Flush at +20 min (> 15 min) -> posts a NEW message (never deletes!)
    const f3 = await env.hub.hub.kutipan.flushStatusList(colId, t0.getTime() + 20 * 60_000, true);
    expect(f3.action).toBe("new");
  });

  test("2. Unknown sender + admin review reply (1/2/3, non-admin ignored, double reply idempotent)", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    const tgMsgs: string[] = [];
    env.hub.hub.kutipan.transport = fake.transport;
    env.hub.hub.kutipan.telegramNotify = async (t) => {
      tgMsgs.push(t);
    };

    const col = (
      await env.api("/api/kutipan/collections", {
        body: {
          name: "Netflix Family",
          group_jid: "120363002@g.us",
          amount_sen: 1414,
          due_day: 5,
          payee_names: ["Siti"],
          admins: ["60123456789"],
          batch_minutes: 0,
        },
      })
    ).body.collection;

    env.hub.hub.kutipan.readReceipt = async () => ({
      amount: 14.14,
      currency: "MYR",
      date_time: "2026-12-03T10:00:00+08:00",
      recipient_name: "Siti",
      recipient_account_last4: "7890",
      sender_name: "Mira K",
      bank_or_app: "TNG",
      ref_no: "TNG-001",
      status_text: "Successful",
      looks_edited: false,
    });

    const now = new Date("2026-12-03T02:00:00Z");
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "120363002@g.us",
        is_group: true,
        message_id: "m_unk",
        message_key: { remoteJid: "120363002@g.us", id: "m_unk" },
        sender_phone: "60149998888",
        sender_lid: "8888@lid",
        push_name: "Mira K",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "mira.jpg", base64: TINY_JPG_B64, size: 12 },
        ts: now.getTime(),
      },
      now,
    );

    expect(fake.reacts.map((r) => r.emoji)).toEqual(["⏳", "❓"]);
    expect(fake.sent.some((s) => s.to === "60123456789@s.whatsapp.net" && s.text.includes("tambah sebagai ahli + sah"))).toBe(true);
    expect(tgMsgs.length).toBeGreaterThan(0);

    // Non-admin replying "1" is ignored
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60199999999@s.whatsapp.net",
        is_group: false,
        message_id: "dm_stranger",
        message_key: {},
        sender_phone: "60199999999",
        sender_lid: null,
        push_name: "Stranger",
        text: "1",
        quoted_id: null,
        media: null,
        ts: now.getTime(),
      },
      now,
    );
    expect((await env.api("/api/kutipan")).body.collections[0].member_count).toBe(0);
    expect((await env.api("/api/kutipan")).body.collections[0].pending_review_count).toBe(1);

    // Admin replies "1" -> adds Mira K + marks paid + reacts ✅
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60123456789@s.whatsapp.net",
        is_group: false,
        message_id: "dm_admin_1",
        message_key: {},
        sender_phone: "60123456789",
        sender_lid: null,
        push_name: "Admin",
        text: "1",
        quoted_id: null,
        media: null,
        ts: now.getTime(),
      },
      now,
    );
    const after1 = (await env.api("/api/kutipan")).body.collections[0];
    expect(after1.members).toHaveLength(1);
    expect(after1.paid_count).toBe(1);
    expect(fake.reacts.at(-1)?.emoji).toBe("✅");

    // Double reply "1" -> idempotent (still 1 member, replies already decided)
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60123456789@s.whatsapp.net",
        is_group: false,
        message_id: "dm_admin_dup",
        message_key: {},
        sender_phone: "60123456789",
        sender_lid: null,
        push_name: "Admin",
        text: "1",
        quoted_id: null,
        media: null,
        ts: now.getTime(),
      },
      now,
    );
    expect((await env.api("/api/kutipan")).body.collections[0].members).toHaveLength(1);
    expect(fake.sent.at(-1)?.text).toContain("sudah diputuskan");
  });

  test("3. Many collections on one bot: same-group disambiguation, admin DM multi-collection, merged reminders, pause", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;

    const nf = (
      await env.api("/api/kutipan/collections", {
        body: { name: "Netflix", group_jid: "120363003@g.us", amount_sen: 1414, due_day: 5, payee_names: ["Siti"], admins: ["60123456789"], options: { test_mode: false, intro_sent_at: "2026-11-01T00:00:00Z" } },
      })
    ).body.collection;
    const yt = (
      await env.api("/api/kutipan/collections", {
        body: { name: "YouTube Premium", group_jid: "120363003@g.us", amount_sen: 500, due_day: 5, payee_names: ["Siti"], admins: ["60123456789"], options: { test_mode: false, intro_sent_at: "2026-11-01T00:00:00Z" } },
      })
    ).body.collection;

    await env.api(`/api/kutipan/collections/${nf.id}/members`, { body: { name: "Siti", phone: "60133333333" } });
    await env.api(`/api/kutipan/collections/${yt.id}/members`, { body: { name: "Siti", phone: "60133333333" } });

    // Paying RM14.14 in the shared group matches Netflix ONLY (never ticks YouTube!)
    env.hub.hub.kutipan.readReceipt = async () => ({
      amount: 14.14,
      currency: "MYR",
      date_time: "2026-12-02T10:00:00+08:00",
      recipient_name: "Siti",
      recipient_account_last4: null,
      sender_name: "Siti",
      bank_or_app: "CIMB",
      ref_no: "CIMB-NF-1",
      status_text: "Berjaya",
      looks_edited: false,
    });
    const tDueMinus3 = new Date("2026-12-02T02:00:00Z"); // 10:00 KL, 3 days before 5hb
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "120363003@g.us",
        is_group: true,
        message_id: "m_nf",
        message_key: {},
        sender_phone: "60133333333",
        sender_lid: null,
        push_name: "Siti",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "nf.jpg", base64: TINY_JPG_B64, size: 12 },
        ts: tDueMinus3.getTime(),
      },
      tDueMinus3,
    );

    const colsAfter = (await env.api("/api/kutipan")).body.collections;
    expect(colsAfter.find((c: { id: string }) => c.id === nf.id).paid_count).toBe(1);
    expect(colsAfter.find((c: { id: string }) => c.id === yt.id).paid_count).toBe(0);

    // Admin DM without collection name asks back with numbered list; "semua: siapa belum bayar?" answers for both
    env.hub.hub.kutipan.parseAdminCommand = async (): Promise<AdminCommand> => ({ action: "who_unpaid" });
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60123456789@s.whatsapp.net",
        is_group: false,
        message_id: "dm_amb",
        message_key: {},
        sender_phone: "60123456789",
        sender_lid: null,
        push_name: "Admin",
        text: "siapa belum bayar?",
        quoted_id: null,
        media: null,
        ts: tDueMinus3.getTime(),
      },
      tDueMinus3,
    );
    expect(fake.sent.at(-1)?.text).toContain("Nyatakan nama kutipan");

    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60123456789@s.whatsapp.net",
        is_group: false,
        message_id: "dm_all",
        message_key: {},
        sender_phone: "60123456789",
        sender_lid: null,
        push_name: "Admin",
        text: "semua: siapa belum bayar?",
        quoted_id: null,
        media: null,
        ts: tDueMinus3.getTime(),
      },
      tDueMinus3,
    );
    expect(fake.sent.at(-1)?.text).toContain("Netflix");
    expect(fake.sent.at(-1)?.text).toContain("YouTube Premium");

    // Add Mira to both -> runReminders merges Netflix + YouTube into ONE DM for Mira!
    await env.api(`/api/kutipan/collections/${nf.id}/members`, { body: { name: "Mira", phone: "60144444444" } });
    await env.api(`/api/kutipan/collections/${yt.id}/members`, { body: { name: "Mira", phone: "60144444444" } });
    fake.sent.length = 0;
    const rem = await env.hub.hub.kutipan.runReminders(tDueMinus3);
    // Siti gets 1 DM (YouTube only, already paid Netflix); Mira gets 1 MERGED DM (Netflix + YouTube)
    expect(rem.sent).toBe(2);
    const miraDm = fake.sent.find((s) => s.to === "60144444444@s.whatsapp.net")!;
    expect(miraDm.text).toContain("Netflix");
    expect(miraDm.text).toContain("YouTube Premium");
  });

  test("4. Every bot switch (collections.options) off stops its matching message; flipping mid-month takes effect immediately", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    const tgMsgs: string[] = [];
    env.hub.hub.kutipan.transport = fake.transport;
    env.hub.hub.kutipan.telegramNotify = async (t) => {
      tgMsgs.push(t);
    };

    const col = (
      await env.api("/api/kutipan/collections", {
        body: {
          name: "Spotify",
          group_jid: "120363004@g.us",
          amount_sen: 1000,
          due_day: 5,
          payee_line: "Maybank 1234567890",
          payee_names: ["Siti"],
          admins: ["60123456789"],
          batch_minutes: 0,
          options: {
            test_mode: false,
            intro_sent_at: "2026-11-01T00:00:00Z",
            dm_reminders: false,
            thank_you_dm: false,
            admin_review_dm: false,
            telegram_copy: false,
            monthly_summary_dm: false,
            member_dm_paid: false,
            admin_dm_commands: false,
            group_react: false,
            group_status_list: false,
            group_pin_list: false,
            group_due_nudge: false,
            auto_approve: false,
          },
        },
      })
    ).body.collection;
    await env.api(`/api/kutipan/collections/${col.id}/members`, { body: { name: "Abu", phone: "60155555555" } });

    env.hub.hub.kutipan.readReceipt = async () => ({
      amount: 10,
      currency: "MYR",
      date_time: "2026-12-03T10:00:00+08:00",
      recipient_name: "Siti",
      recipient_account_last4: null,
      sender_name: "Abu",
      bank_or_app: "GXBank",
      ref_no: "GX-1",
      status_text: "Successful",
      looks_edited: false,
    });

    const t = new Date("2026-12-05T02:00:00Z"); // due day 10:00 KL
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "120363004@g.us",
        is_group: true,
        message_id: "m_sw1",
        message_key: {},
        sender_phone: "60155555555",
        sender_lid: null,
        push_name: "Abu",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "gx.jpg", base64: TINY_JPG_B64, size: 12 },
        ts: t.getTime(),
      },
      t,
    );
    await env.hub.hub.kutipan.runReminders(t);
    await env.hub.hub.kutipan.runMonthlySummaries(new Date("2026-12-06T02:00:00Z"));

    // Every switch off -> 0 reacts, 0 sent DMs/group messages, 0 pins, 0 Telegram copies!
    expect(fake.reacts).toHaveLength(0);
    expect(fake.sent).toHaveLength(0);
    expect(fake.pins).toHaveLength(0);
    expect(tgMsgs).toHaveLength(0);

    // Flip thank_you_dm + auto_approve + group_react ON mid-month -> takes effect immediately on next send!
    await env.api(`/api/kutipan/collections/${col.id}`, {
      method: "PATCH",
      body: { options: { auto_approve: true, thank_you_dm: true, group_react: true } },
    });
    env.hub.hub.kutipan.readReceipt = async () => ({
      amount: 10,
      currency: "MYR",
      date_time: "2026-12-05T10:00:00+08:00",
      recipient_name: "Siti",
      recipient_account_last4: null,
      sender_name: "Abu",
      bank_or_app: "GXBank",
      ref_no: "GX-2",
      status_text: "Successful",
      looks_edited: false,
    });
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "120363004@g.us",
        is_group: true,
        message_id: "m_sw2",
        message_key: {},
        sender_phone: "60155555555",
        sender_lid: null,
        push_name: "Abu",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "gx2.jpg", base64: Buffer.from("gx-2").toString("base64"), size: 4 },
        ts: t.getTime(),
      },
      t,
    );
    expect(fake.reacts.map((r) => r.emoji)).toEqual(["⏳", "✅"]);
    expect(fake.sent.some((s) => s.to === "60155555555@s.whatsapp.net" && s.text.includes("Terima kasih"))).toBe(true);
  });

  test("5. Room isolation, CSV export, and 90-day receipt upload privacy purge", async () => {
    env = await createTestEnv();
    const col = (
      await env.api("/api/kutipan/collections", {
        body: { name: "Apple Music", amount_sen: 1200, due_day: 5, payee_names: ["Siti"], admins: ["60123456789"] },
      })
    ).body.collection;
    const m = (await env.api(`/api/kutipan/collections/${col.id}/members`, { body: { name: "Ali", phone: "60111111111" } })).body.member;
    const period = env.hub.hub.kutipan.ensureCurrentPeriod(col.id);
    const up = env.hub.hub.publisher.saveUpload("old-receipt.jpg", "image/jpeg", new Uint8Array(16), "owner");
    const oldDate = new Date(Date.now() - 100 * 86_400_000).toISOString();
    env.hub.hub.db
      .insert(collectionPayments)
      .values({
        id: "kpy_old",
        period_id: period.id,
        member_id: m.id,
        status: "paid",
        amount_sen: 1200,
        paid_at: oldDate,
        ref_no: "OLD-REF",
        receipt_upload_id: up.id,
        decided_by: "ai",
        created_at: oldDate,
      })
      .run();

    // CSV export works
    const csv = env.hub.hub.kutipan.exportCsv("owner", col.id);
    expect(csv).toContain("Apple Music");
    expect(csv).toContain("OLD-REF");

    // 90-day purge deletes old receipt upload while keeping payment record
    const purged = env.hub.hub.kutipan.purgeOldReceipts();
    expect(purged).toBe(1);
    expect(env.hub.hub.db.select().from(uploads).where(eq(uploads.id, up.id)).get()).toBeUndefined();
    expect(env.hub.hub.db.select().from(collectionPayments).where(eq(collectionPayments.id, "kpy_old")).get()?.receipt_upload_id).toBeNull();

    // Another room cannot access owner's collection (404)
    env.hub.hub.db.insert(workspaces).values({ id: "ws_wife", name: "Wife Room", kind: "personal" }).run();
    expect(() => env.hub.hub.kutipan.exportCsv("ws_wife", col.id)).toThrow(/not found/i);
  });
});
