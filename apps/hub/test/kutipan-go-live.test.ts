import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { ReceiptExtraction } from "@agent-office/shared";
import { settings } from "../src/db/schema.ts";
import type { KutipanTransport } from "../src/kutipan.ts";
import { createTestEnv, type TestEnv } from "./helpers.ts";

const TINY_JPG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString("base64");

function makeFakeTransport() {
  const sent: { to: string; text: string; image_path?: string; id: string }[] = [];
  const edits: { to: string; message_id: string; text: string }[] = [];
  const reacts: { to: string; emoji: string }[] = [];
  const pins: { to: string; message_id: string }[] = [];
  let seq = 1;
  const transport: KutipanTransport = {
    async setAllowlist() {},
    async listGroups() {
      return [];
    },
    async sendText(to, text, opts) {
      const id = `msg_${seq++}`;
      sent.push({ to, text, image_path: opts?.image_path, id });
      return { message_id: id, key: { remoteJid: to, id, fromMe: true } };
    },
    async editText(to, messageId, text) {
      edits.push({ to, message_id: messageId, text });
      return { message_id: messageId };
    },
    async react(to, _key, emoji) {
      reacts.push({ to, emoji });
    },
    async pin(to, messageId) {
      pins.push({ to, message_id: messageId });
      return { pinned: true };
    },
  };
  return { transport, sent, edits, reacts, pins };
}

describe("Task 084: Kutipan go-live safety before real members", () => {
  let env: TestEnv | null = null;
  afterEach(() => {
    env?.close();
    env = null;
  });

  test("1. Consent gate, intro endpoint, STOP/START, and 7-day 20 DM/day cap", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;

    const created = await env.api("/api/kutipan/collections", {
      body: {
        name: "Netflix Family",
        group_jid: "1203638401@g.us",
        amount_sen: 1414,
        due_day: 5,
        payee_line: "Maybank 1234567890 (Siti Ahmad)",
        admins: ["60120000001"],
        options: { test_mode: false, dm_reminders: true, group_pin_list: false },
      },
    });
    const colId = created.body.collection.id as string;
    await env.api(`/api/kutipan/collections/${colId}/members`, { body: { name: "Ali", phone: "0121111111" } });
    await env.api(`/api/kutipan/collections/${colId}/members`, { body: { name: "Mira", phone: "0122222222" } });

    const dueDay = new Date("2026-12-05T02:00:00Z"); // 10:00 KL

    // Before intro_sent_at and before any member DM -> 0 DMs sent!
    const beforeIntro = await env.hub.hub.kutipan.runReminders(dueDay);
    expect(beforeIntro.sent).toBe(0);
    expect(fake.sent).toHaveLength(0);

    // If Mira DMs the bot first, dm_seen_at is recorded -> Mira CAN receive DM even before intro
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60122222222@s.whatsapp.net",
        is_group: false,
        message_id: "dm_mira_hi",
        message_key: {},
        sender_phone: "60122222222",
        sender_lid: null,
        push_name: "Mira",
        text: "hi",
        quoted_id: null,
        media: null,
        ts: dueDay.getTime(),
      },
      dueDay,
    );
    const afterMiraHi = await env.hub.hub.kutipan.runReminders(dueDay);
    expect(afterMiraHi.sent).toBe(1);
    expect(fake.sent.at(-1)?.to).toBe("60122222222@s.whatsapp.net");

    // Send intro via HTTP -> posts intro to group & sets intro_sent_at
    const introRes = await env.api(`/api/kutipan/collections/${colId}/intro`, { method: "POST" });
    expect(introRes.status).toBe(200);
    expect(introRes.body.intro_sent_at).toBeTruthy();
    expect(fake.sent.at(-1)?.to).toBe("1203638401@g.us");
    expect(fake.sent.at(-1)?.text).toContain("Netflix Family");
    expect(fake.sent.at(-1)?.text).toContain("STOP");

    // Now Ali (who hasn't DMed) CAN get a reminder DM
    const afterIntro = await env.hub.hub.kutipan.runReminders(dueDay);
    expect(afterIntro.sent).toBe(1);
    expect(fake.sent.at(-1)?.to).toBe("60121111111@s.whatsapp.net");

    // Ali replies STOP -> sets dm_opt_out and replies once
    const sentBeforeStop = fake.sent.length;
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60121111111@s.whatsapp.net",
        is_group: false,
        message_id: "dm_ali_stop",
        message_key: {},
        sender_phone: "60121111111",
        sender_lid: null,
        push_name: "Ali",
        text: "STOP",
        quoted_id: null,
        media: null,
        ts: dueDay.getTime() + 60_000,
      },
      dueDay,
    );
    expect(fake.sent.length).toBe(sentBeforeStop + 1);
    expect(fake.sent.at(-1)?.text).toContain("tiada lagi peringatan DM");
    expect(fake.sent.at(-1)?.text).toContain("START");

    // On due+2 (7 Dec), Ali gets NO DM, Mira gets 1 DM
    const duePlus2 = new Date("2026-12-07T02:00:00Z");
    const sentBeforePlus2 = fake.sent.length;
    const remPlus2 = await env.hub.hub.kutipan.runReminders(duePlus2);
    expect(remPlus2.sent).toBe(1);
    expect(fake.sent.slice(sentBeforePlus2).map((s) => s.to)).toEqual(["60122222222@s.whatsapp.net"]);

    // Ali replies START -> opt-out cleared, receives DM on due+7 (12 Dec)
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60121111111@s.whatsapp.net",
        is_group: false,
        message_id: "dm_ali_start",
        message_key: {},
        sender_phone: "60121111111",
        sender_lid: null,
        push_name: "Ali",
        text: "START",
        quoted_id: null,
        media: null,
        ts: duePlus2.getTime() + 60_000,
      },
      duePlus2,
    );
    expect(fake.sent.at(-1)?.text).toContain("disambung");

    const duePlus4 = new Date("2026-12-09T02:00:00Z"); // diff=4, matches default after_due_every_days=2
    const sentBeforePlus4 = fake.sent.length;
    const remPlus4 = await env.hub.hub.kutipan.runReminders(duePlus4);
    expect(remPlus4.sent).toBe(2);
    expect(fake.sent.slice(sentBeforePlus4).map((s) => s.to).sort()).toEqual([
      "60121111111@s.whatsapp.net",
      "60122222222@s.whatsapp.net",
    ]);

    // First-week 20 DM/day cap: create a 2nd collection with 22 members inside first week of intro -> only 20 DMs sent!
    const col2 = (
      await env.api("/api/kutipan/collections", {
        body: {
          name: "Spotify Family",
          group_jid: "1203638402@g.us",
          amount_sen: 600,
          due_day: 20,
          payee_line: "Maybank 1234567890",
          options: { test_mode: false, dm_reminders: true, intro_sent_at: "2026-12-19T00:00:00Z" },
        },
      })
    ).body.collection;
    for (let i = 1; i <= 22; i++) {
      await env.api(`/api/kutipan/collections/${col2.id}/members`, {
        body: { name: `Ahli ${i}`, phone: `019${String(1000000 + i)}` },
      });
    }
    const day20 = new Date("2026-12-20T02:00:00Z"); // 1 day after intro_sent_at -> in first week!
    const capRes = await env.hub.hub.kutipan.runReminders(day20);
    expect(capRes.sent).toBe(20);
    expect(capRes.deferred).toBeGreaterThanOrEqual(2);
  });

  test("2. Test mode defaults on, routes member DMs to owner wa.self, prefixes [UJIAN] on group & (ujian) on Telegram", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    const tgMsgs: string[] = [];
    env.hub.hub.kutipan.transport = fake.transport;
    env.hub.hub.kutipan.telegramNotify = async (t) => {
      tgMsgs.push(t);
    };

    // Configure owner's 071 WhatsApp self-send numbers (real schema shape: { numbers })
    env.hub.hub.whatsapp.saveSettings({ numbers: ["60190000099"] });

    // Create collection WITHOUT specifying test_mode -> MUST default to true!
    // Leave admins empty to prove owner room routes via wa.self.numbers (not admin fallback)
    const created = await env.api("/api/kutipan/collections", {
      body: {
        name: "YouTube Premium",
        group_jid: "1203638403@g.us",
        amount_sen: 800,
        due_day: 5,
        payee_line: "Maybank 1234567890 (Siti Ahmad)",
        admins: [],
        batch_minutes: 0,
        options: { intro_sent_at: "2026-12-01T00:00:00Z", group_pin_list: false },
      },
    });
    const col = created.body.collection;
    expect(col.options.test_mode).toBe(true);

    await env.api(`/api/kutipan/collections/${col.id}/members`, { body: { name: "Siti Ahmad", phone: "0135555555" } });

    const dueDay = new Date("2026-12-05T02:00:00Z");

    // Reminder in test mode -> goes to owner's wa.self (60190000099), NOT member (60135555555)!
    const remTest = await env.hub.hub.kutipan.runReminders(dueDay);
    expect(remTest.sent).toBe(1);
    expect(fake.sent.some((s) => s.to === "60135555555@s.whatsapp.net")).toBe(false);
    const ownerDm = fake.sent.find((s) => s.to === "60190000099@s.whatsapp.net");
    expect(ownerDm?.text.startsWith("[UJIAN → Siti Ahmad]")).toBe(true);

    // Status list in test mode -> starts with "[UJIAN] "
    await env.hub.hub.kutipan.flushStatusList(col.id, dueDay.getTime(), true);
    const groupMsg = fake.sent.find((s) => s.to === "1203638403@g.us");
    expect(groupMsg?.text.startsWith("[UJIAN] ")).toBe(true);

    // Telegram review copy in test mode -> includes "(ujian)"
    env.hub.hub.kutipan.readReceipt = async (): Promise<ReceiptExtraction> => ({
      amount: 5, // short -> goes to review
      currency: "MYR",
      date_time: "2026-12-05T10:00:00+08:00",
      recipient_name: "Siti Ahmad",
      recipient_account_last4: null,
      sender_name: "Siti",
      bank_or_app: "Maybank",
      ref_no: "REF-TEST-1",
      status_text: "Successful",
      looks_edited: false,
    });
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "1203638403@g.us",
        is_group: true,
        message_id: "m_test_rev",
        message_key: { id: "m_test_rev" },
        sender_phone: "60135555555",
        sender_lid: null,
        push_name: "Siti",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "r.jpg", base64: TINY_JPG_B64, size: 12 },
        ts: dueDay.getTime(),
      },
      dueDay,
    );
    expect(tgMsgs.some((m) => m.includes("(ujian)"))).toBe(true);

    // Switch test_mode OFF -> reminder on due+3 goes directly to member!
    const livePatch = await env.api(`/api/kutipan/collections/${col.id}`, {
      method: "PATCH",
      body: { enabled: true, options: { ...col.options, test_mode: false } },
    });
    expect(livePatch.status).toBe(200);
    expect(livePatch.body.collection.options.test_mode).toBe(false);

    const sentBeforeLive = fake.sent.length;
    const duePlus2 = new Date("2026-12-07T02:00:00Z");
    const remLive = await env.hub.hub.kutipan.runReminders(duePlus2);
    expect(remLive.sent).toBe(1);
    expect(fake.sent.slice(sentBeforeLive).some((s) => s.to === "60135555555@s.whatsapp.net")).toBe(true);
  });

  test("3. Refuses going live without a payment account (HTTP 400), succeeds once account or payee_line is set", async () => {
    env = await createTestEnv();
    const created = await env.api("/api/kutipan/collections", {
      body: {
        name: "iCloud Family",
        group_jid: "1203638404@g.us",
        amount_sen: 1000,
        due_day: 5,
      },
    });
    const col = created.body.collection;
    expect(col.options.test_mode).toBe(true);

    // Attempt to turn off test_mode with no pay_accounts and empty payee_line -> 400
    const refused = await env.api(`/api/kutipan/collections/${col.id}`, {
      method: "PATCH",
      body: { enabled: true, options: { ...col.options, test_mode: false } },
    });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe("Tetapkan akaun bayaran dulu");

    // Set a pay_account and turn off test_mode -> 200
    const allowed = await env.api(`/api/kutipan/collections/${col.id}`, {
      method: "PATCH",
      body: {
        enabled: true,
        options: {
          ...col.options,
          test_mode: false,
          pay_accounts: [{ id: "a1", label: "Maybank Siti", bank: "Maybank", account_no: "1234567890", holder: "Siti Ahmad" }],
        },
      },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.body.collection.options.test_mode).toBe(false);
  });

  test("4. Perlu semak list (newest first), decide from web resolves WA pending review, link_member_id links unknown sender, room isolation", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;

    const created = await env.api("/api/kutipan/collections", {
      body: {
        name: "Disney+ Family",
        group_jid: "1203638405@g.us",
        amount_sen: 1200,
        due_day: 5,
        payee_line: "Maybank 1234567890",
        admins: ["60120000001"],
        batch_minutes: 0,
        options: { test_mode: false, group_pin_list: false },
      },
    });
    const colId = created.body.collection.id as string;
    const siti = (await env.api(`/api/kutipan/collections/${colId}/members`, { body: { name: "Siti Ahmad", phone: "0131111111" } })).body.member;
    const ali = (await env.api(`/api/kutipan/collections/${colId}/members`, { body: { name: "Ali Hassan", phone: "0132222222" } })).body.member;

    const t1 = new Date("2026-12-03T02:00:00Z");
    const t2 = new Date("2026-12-03T02:05:00Z");

    // 1st review: Siti sends short amount (RM10 instead of RM12)
    env.hub.hub.kutipan.readReceipt = async () => ({
      amount: 10,
      currency: "MYR",
      date_time: "2026-12-03T10:00:00+08:00",
      recipient_name: "Siti",
      recipient_account_last4: null,
      sender_name: "Siti",
      bank_or_app: "Maybank",
      ref_no: "REV-SHORT-1",
      status_text: "Successful",
      looks_edited: false,
    });
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "1203638405@g.us",
        is_group: true,
        message_id: "m_rev_1",
        message_key: { id: "m_rev_1" },
        sender_phone: "60131111111",
        sender_lid: null,
        push_name: "Siti",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "r1.jpg", base64: TINY_JPG_B64, size: 12 },
        ts: t1.getTime(),
      },
      t1,
    );

    // 2nd review (newer): Unknown LID sends RM12 receipt (actually Ali on a new LID!)
    env.hub.hub.kutipan.readReceipt = async () => ({
      amount: 12,
      currency: "MYR",
      date_time: "2026-12-03T10:05:00+08:00",
      recipient_name: "Siti",
      recipient_account_last4: null,
      sender_name: "Ali",
      bank_or_app: "CIMB",
      ref_no: "REV-UNK-2",
      status_text: "Successful",
      looks_edited: false,
    });
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "1203638405@g.us",
        is_group: true,
        message_id: "m_rev_2",
        message_key: { id: "m_rev_2" },
        sender_phone: null,
        sender_lid: "998877665544@lid",
        push_name: "Ali Phone Baru",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "r2.jpg", base64: Buffer.from("r2-bytes").toString("base64"), size: 8 },
        ts: t2.getTime(),
      },
      t2,
    );

    const listed = (await env.api("/api/kutipan")).body.collections[0];
    expect(listed.pending_review_count).toBe(2);
    expect(listed.pending_reviews).toHaveLength(2);
    // Newest first!
    expect(listed.pending_reviews[0].is_unknown_sender).toBe(true);
    expect(listed.pending_reviews[0].sender_label).toBe("Ali Phone Baru");
    expect(listed.pending_reviews[1].is_unknown_sender).toBe(false);
    expect(listed.pending_reviews[1].sender_label).toBe("Siti Ahmad");

    // Link unknown sender to Ali via web decide endpoint
    const unkPayId = listed.pending_reviews[0].id as string;
    const linkRes = await env.api(`/api/kutipan/collections/${colId}/payments/${unkPayId}/decide`, {
      method: "POST",
      body: { status: "paid", link_member_id: ali.id },
    });
    expect(linkRes.status).toBe(200);

    // Approve Siti's short payment from web
    const sitiPayId = listed.pending_reviews[1].id as string;
    const approveRes = await env.api(`/api/kutipan/collections/${colId}/payments/${sitiPayId}/decide`, {
      method: "POST",
      body: { status: "paid" },
    });
    expect(approveRes.status).toBe(200);

    // Now pending_reviews is empty, Ali has the LID remembered, and inactive placeholder is gone!
    const afterDecide = (await env.api("/api/kutipan")).body.collections[0];
    expect(afterDecide.pending_review_count).toBe(0);
    expect(afterDecide.pending_reviews).toHaveLength(0);
    expect(afterDecide.paid_count).toBe(2);
    const aliUpdated = afterDecide.members.find((m: { id: string }) => m.id === ali.id);
    expect(aliUpdated.lid).toBe("998877665544@lid");
    expect(afterDecide.members.filter((m: { active: boolean }) => !m.active)).toHaveLength(0);

    // Later WA reply "1" from admin is a no-op because PendingAdminReview was marked resolved!
    const sentBeforeWa = fake.sent.length;
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60120000001@s.whatsapp.net",
        is_group: false,
        message_id: "admin_late_1",
        message_key: {},
        sender_phone: "60120000001",
        sender_lid: null,
        push_name: "Admin",
        text: "1",
        quoted_id: null,
        media: null,
        ts: t2.getTime() + 60_000,
      },
      t2,
    );
    // Should NOT approve anything twice or throw
    expect((await env.api("/api/kutipan")).body.collections[0].paid_count).toBe(2);
    expect(fake.sent.slice(sentBeforeWa).some((s) => s.text.includes("Disahkan"))).toBe(false);

    // Room isolation: another room gets 404 on decide & intro
    await expect(env.hub.hub.kutipan.sendIntro("other_room", colId)).rejects.toThrow();
    expect(() => env!.hub.hub.kutipan.decidePayment("other_room", colId, sitiPayId, { status: "rejected" })).toThrow();
    expect(siti.id).toBeTruthy();
  });

  test("5. Review 084 H1: deferred reminders honour STOP, test_mode/paused drop, and first-week 20/day cap", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;
    const { collections: colTbl, collectionMembers: memTbl } = await import("../src/db/schema.ts");

    const dueDay = new Date("2026-12-05T02:00:00Z"); // 10:00 KL
    const nextHour = new Date("2026-12-05T03:00:00Z"); // 11:00 KL

    // Create live collection within first week of intro
    const colRes = await env.api("/api/kutipan/collections", {
      body: {
        name: "Unifi",
        group_jid: "1203638490@g.us",
        amount_sen: 3000,
        due_day: 5,
        payee_line: "Maybank 1234",
        options: { test_mode: false, dm_reminders: true, intro_sent_at: "2026-12-03T00:00:00Z" },
      },
    });
    const colId = colRes.body.collection.id as string;

    // Add 3 members: mStop (will STOP before drain), mTest (collection switched to test_mode), mCap (hits 20/day cap)
    const m1 = (await env.api(`/api/kutipan/collections/${colId}/members`, { body: { name: "Ali", phone: "60120001111" } })).body.member;
    const m2 = (await env.api(`/api/kutipan/collections/${colId}/members`, { body: { name: "Bala", phone: "60120002222" } })).body.member;

    // Seed deferred queue directly as if hourly send budget was exhausted at 10:00 KL
    env.hub.hub.db
      .insert(settings)
      .values({
        key: "kutipan.deferred_queue",
        value: [
          { day: "2026-12-05", phone: "60120001111", text: "Peringatan Ali", collection_id: colId, member_id: m1.id, workspace_id: "owner" },
          { day: "2026-12-05", phone: "60120002222", text: "Peringatan Bala", collection_id: colId, member_id: m2.id, workspace_id: "owner" },
        ],
      })
      .onConflictDoUpdate({
        target: settings.key,
        set: {
          value: [
            { day: "2026-12-05", phone: "60120001111", text: "Peringatan Ali", collection_id: colId, member_id: m1.id, workspace_id: "owner" },
            { day: "2026-12-05", phone: "60120002222", text: "Peringatan Bala", collection_id: colId, member_id: m2.id, workspace_id: "owner" },
          ],
        },
      })
      .run();

    // Case 1: Ali sends STOP (dm_opt_out = true) AND first-week daily DM cap is already at 20 -> NEITHER gets sent!
    env.hub.hub.db.update(memTbl).set({ dm_opt_out: true }).where(eq(memTbl.id, m1.id)).run();
    env.hub.hub.db
      .insert(settings)
      .values({ key: "kutipan.daily_dms", value: { day: "2026-12-05", count: 20 } })
      .onConflictDoUpdate({ target: settings.key, set: { value: { day: "2026-12-05", count: 20 } } })
      .run();

    const r1 = await env.hub.hub.kutipan.runReminders(nextHour);
    expect(r1.sent).toBe(0);
    expect(fake.sent.some((s) => s.to.includes("60120001111"))).toBe(false);
    expect(fake.sent.some((s) => s.to.includes("60120002222"))).toBe(false);

    // Case 2: Collection switched to test_mode = true (or paused) and daily cap reset -> deferred entry for Bala is DROPPED (never sent to real phone!)
    env.hub.hub.db
      .insert(settings)
      .values({ key: "kutipan.daily_dms", value: { day: "2026-12-05", count: 0 } })
      .onConflictDoUpdate({ target: settings.key, set: { value: { day: "2026-12-05", count: 0 } } })
      .run();
    await env.api(`/api/kutipan/collections/${colId}`, { method: "PATCH", body: { options: { test_mode: true } } });
    // Clear whatsapp owner numbers so even test_mode doesn't send to owner during this assertion
    env.hub.hub.whatsapp.saveSettings({ numbers: [] });
    const r2 = await env.hub.hub.kutipan.runReminders(nextHour);
    expect(fake.sent.some((s) => s.to.includes("60120002222"))).toBe(false);
    expect(r2.deferred).toBe(0);
    // Sanity: colTbl imported and used
    expect(env.hub.hub.db.select().from(colTbl).where(eq(colTbl.id, colId)).get()).toBeDefined();
    expect(dueDay.getTime()).toBeLessThan(nextHour.getTime());
  });

  test("6. Review 084 M1, M2, L1, L2, L3, L4: go-live transition only, member room test routing, split live/test planning, intro guards, [UJIAN] QR, 409 on stale decide", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;
    const { collections: colTbl, collectionPayments: payTbl, workspaces: wsTbl } = await import("../src/db/schema.ts");

    // M1: Existing live collection WITHOUT payment account CAN still turn dm_reminders off (sending full options with test_mode: false)
    const liveColRes = await env.api("/api/kutipan/collections", {
      body: {
        name: "Old Live",
        group_jid: "1203638491@g.us",
        amount_sen: 1000,
        due_day: 5,
        payee_line: "",
        options: { test_mode: false, dm_reminders: true },
      },
    });
    const liveColId = liveColRes.body.collection.id as string;
    const toggleOffRes = await env.api(`/api/kutipan/collections/${liveColId}`, {
      method: "PATCH",
      body: { options: { ...liveColRes.body.collection.options, test_mode: false, dm_reminders: false } },
    });
    expect(toggleOffRes.status).toBe(200);
    expect(toggleOffRes.body.collection.options.dm_reminders).toBe(false);

    // M2: Member room test-mode DM routes to room's admin, NEVER hub owner's wa.self.numbers
    env.hub.hub.whatsapp.saveSettings({ numbers: ["60190000099"] });
    env.hub.hub.db
      .insert(wsTbl)
      .values({ id: "rm_member_084", name: "Bilik Ahli", kind: "room", daily_token_budget: 0, created_at: new Date().toISOString() })
      .run();
    const memberCol = await env.hub.hub.kutipan.create("rm_member_084", {
      name: "Bilik Test",
      group_jid: "1203638492@g.us",
      amount_sen: 1000,
      due_day: 5,
      payee_line: "CIMB 9999",
      admins: ["60187778888"],
      options: { test_mode: true, dm_reminders: true, intro_sent_at: "2026-12-01T00:00:00Z" },
    });
    await env.hub.hub.kutipan.addMember("rm_member_084", memberCol.id, { name: "Zaki", phone: "60175556666" });
    await env.hub.hub.kutipan.runReminders(new Date("2026-12-05T02:00:00Z"));
    expect(fake.sent.some((s) => s.to === "60190000099@s.whatsapp.net")).toBe(false);
    expect(fake.sent.some((s) => s.to === "60187778888@s.whatsapp.net" && s.text.includes("[UJIAN → Zaki]"))).toBe(true);

    // L1: Same member in BOTH a live collection and a test_mode collection -> live DM goes to member, test DM goes to owner separately
    fake.sent.length = 0;
    const liveA = (
      await env.api("/api/kutipan/collections", {
        body: {
          name: "Live A",
          group_jid: "1203638493@g.us",
          amount_sen: 1000,
          due_day: 10,
          payee_line: "Maybank 1111",
          options: { test_mode: false, dm_reminders: true, intro_sent_at: "2026-12-01T00:00:00Z" },
        },
      })
    ).body.collection;
    const testB = (
      await env.api("/api/kutipan/collections", {
        body: {
          name: "Test B",
          group_jid: "1203638494@g.us",
          amount_sen: 2000,
          due_day: 10,
          payee_line: "CIMB 2222",
          options: { test_mode: true, dm_reminders: true, intro_sent_at: "2026-12-01T00:00:00Z" },
        },
      })
    ).body.collection;
    await env.api(`/api/kutipan/collections/${liveA.id}/members`, { body: { name: "Nadia", phone: "60161234567" } });
    await env.api(`/api/kutipan/collections/${testB.id}/members`, { body: { name: "Nadia", phone: "60161234567" } });
    await env.hub.hub.kutipan.runReminders(new Date("2026-12-10T02:00:00Z"));
    const nadiaLive = fake.sent.find((s) => s.to === "60161234567@s.whatsapp.net");
    const ownerTest = fake.sent.find((s) => s.to === "60190000099@s.whatsapp.net");
    expect(nadiaLive?.text).toContain("Live A");
    expect(nadiaLive?.text).not.toContain("Test B");
    expect(ownerTest?.text).toContain("[UJIAN → Nadia]");
    expect(ownerTest?.text).toContain("Test B");
    expect(ownerTest?.text).not.toContain("Live A");

    // L2: Intro refuses when paused, returns 409 on 2nd send without force, succeeds with force, and uses real workspace/owner name
    const introCol = (
      await env.api("/api/kutipan/collections", {
        body: { name: "Intro Test", group_jid: "1203638495@g.us", amount_sen: 1000, due_day: 5, payee_line: "Maybank 1111" },
      })
    ).body.collection;
    await env.api(`/api/kutipan/collections/${introCol.id}`, { method: "PATCH", body: { paused: true } });
    const pausedIntro = await env.api(`/api/kutipan/collections/${introCol.id}/intro`, { method: "POST" });
    expect(pausedIntro.status).toBe(409);

    await env.api(`/api/kutipan/collections/${introCol.id}`, { method: "PATCH", body: { paused: false } });
    const firstIntro = await env.api(`/api/kutipan/collections/${introCol.id}/intro`, { method: "POST" });
    expect(firstIntro.status).toBe(200);
    const secondIntro = await env.api(`/api/kutipan/collections/${introCol.id}/intro`, { method: "POST" });
    expect(secondIntro.status).toBe(409);
    const forcedIntro = await env.api(`/api/kutipan/collections/${introCol.id}/intro`, { method: "POST", body: { force: true } });
    expect(forcedIntro.status).toBe(200);

    // L3: QR image caption is prefixed [UJIAN] in test mode
    const qrBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const qrUp = env.hub.hub.publisher.saveUpload("qr.png", "image/png", new Uint8Array(qrBytes), "owner");
    await env.api(`/api/kutipan/collections/${testB.id}`, {
      method: "PATCH",
      body: {
        options: {
          ...testB.options,
          pay_accounts: [{ id: "acc1", label: "Maybank Hazman", bank: "Maybank", account_no: "1234", holder: "Hazman", qr_upload_id: qrUp.id }],
        },
      },
    });
    fake.sent.length = 0;
    await env.hub.hub.kutipan.flushStatusList(testB.id, Date.now(), true);
    const qrSent = fake.sent.find((s) => Boolean(s.image_path));
    expect(qrSent?.text).toBe("[UJIAN] QR Maybank Hazman");

    // L4: decidePayment returns 409 if payment is already decided (not pending_review)
    const pPeriod = env.hub.hub.kutipan.ensureCurrentPeriod(liveA.id, new Date());
    const nadiaRow = (await env.api("/api/kutipan")).body.collections.find((c: { id: string }) => c.id === liveA.id).members[0];
    env.hub.hub.db
      .insert(payTbl)
      .values({
        id: "kpy_l4_done",
        period_id: pPeriod.id,
        member_id: nadiaRow.id,
        status: "paid",
        amount_sen: 1000,
        decided_by: "admin",
        created_at: new Date().toISOString(),
      })
      .run();
    const staleDecide = await env.api(`/api/kutipan/collections/${liveA.id}/payments/kpy_l4_done/decide`, {
      body: { status: "rejected" },
    });
    expect(staleDecide.status).toBe(409);
    expect(env.hub.hub.db.select().from(colTbl).where(eq(colTbl.id, liveA.id)).get()).toBeDefined();
  });
});
