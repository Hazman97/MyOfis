import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { freshFetch, type ReceiptExtraction } from "@agent-office/shared";
import type { KutipanTransport } from "../src/kutipan.ts";
import { collectionMembers, collectionPayments, collections, uploads } from "../src/db/schema.ts";
import { createTestEnv, TOKEN, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(async () => {
  await env?.close();
});

const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
]);
const TINY_JPG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString("base64");

function makeFakeTransport() {
  const sent: Array<{ to: string; text: string; image_path?: string }> = [];
  const edits: Array<{ to: string; messageId: string; text: string }> = [];
  const reacts: Array<{ to: string; emoji: string }> = [];
  let seq = 1;
  const transport: KutipanTransport = {
    async setAllowlist() {},
    async listGroups() {
      return [];
    },
    async sendText(to, text, opts) {
      sent.push({ to, text, image_path: opts?.image_path });
      const id = `msg_${seq++}`;
      return { message_id: id, key: { remoteJid: to, id, fromMe: true } };
    },
    async editText(to, messageId, text) {
      edits.push({ to, messageId, text });
      return { message_id: messageId };
    },
    async react(to, _key, emoji) {
      reacts.push({ to, emoji });
    },
    async pin() {
      return { pinned: true };
    },
  };
  return { transport, sent, edits, reacts };
}

async function uploadQrHttp(colId: string, bytes: Uint8Array, name: string, type: string): Promise<{ status: number; body: any }> {
  const form = new FormData();
  form.append("file", new File([bytes], name, { type }));
  const res = await freshFetch(`${env.hub.url}/api/kutipan/collections/${colId}/qr`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, origin: env.hub.url },
    body: form,
    timeoutMs: 15_000,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

describe("Task 083: Kutipan payment accounts, QR, LID-safe replies & member edit", () => {
  test("QR upload validates type/size, refuses other room, and 90-day purge keeps QR intact", async () => {
    env = await createTestEnv();
    const created = await env.api("/api/kutipan/collections", {
      body: { name: "Netflix Family", group_jid: "120363001@g.us", amount_sen: 1414, due_day: 5 },
    });
    expect(created.status).toBe(201);
    const colId = created.body.collection.id as string;

    // 1. Valid PNG -> 201
    const ok = await uploadQrHttp(colId, TINY_PNG, "duitnow.png", "image/png");
    expect(ok.status).toBe(201);
    const qrUploadId = ok.body.upload_id as string;
    expect(qrUploadId).toBeTruthy();

    // Attach QR to collection's pay_accounts
    const patch = await env.api(`/api/kutipan/collections/${colId}`, {
      method: "PATCH",
      body: {
        options: {
          pay_accounts: [
            { id: "acc_1", label: "Maybank Siti", bank: "Maybank", account_no: "1234567890", holder: "Siti Ahmad", qr_upload_id: qrUploadId },
          ],
        },
      },
    });
    expect(patch.status).toBe(200);

    // 2. Bad type (text/plain) -> 400
    const badType = await uploadQrHttp(colId, new TextEncoder().encode("not an image"), "fake.txt", "text/plain");
    expect(badType.status).toBe(400);

    // 3. Oversize (> 2 MB) -> 400
    const big = new Uint8Array(2 * 1024 * 1024 + 10);
    big.set(TINY_PNG, 0);
    const tooBig = await uploadQrHttp(colId, big, "huge.png", "image/png");
    expect(tooBig.status).toBe(400);

    // 4. Another room cannot upload QR to owner's collection -> 404
    expect(() =>
      env.hub.hub.kutipan.uploadQr("mem_other_room", colId, { name: "qr.png", contentType: "image/png", bytes: TINY_PNG }),
    ).toThrow();

    // 5. 90-day receipt purge NEVER deletes the QR upload (even 120 days later)
    const future = new Date(Date.now() + 120 * 86_400_000);
    env.hub.hub.kutipan.purgeOldReceipts(future);
    const stillThere = env.hub.hub.db.select().from(uploads).where(eq(uploads.id, qrUploadId)).get();
    expect(stillThere).toBeDefined();
  });

  test("new status list sends QR images after it, edit does not, send_qr: false sends none, and DM reminder carries first QR", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;

    const created = await env.api("/api/kutipan/collections", {
      body: {
        name: "Spotify Family",
        group_jid: "120363002@g.us",
        amount_sen: 600,
        due_day: 5,
        batch_minutes: 0,
        options: { group_pin_list: false, test_mode: false, intro_sent_at: "2026-11-01T00:00:00Z" },
      },
    });
    const colId = created.body.collection.id as string;
    const qr1 = (await uploadQrHttp(colId, TINY_PNG, "qr1.png", "image/png")).body.upload_id as string;
    const qr2 = (await uploadQrHttp(colId, TINY_PNG, "qr2.png", "image/png")).body.upload_id as string;

    await env.api(`/api/kutipan/collections/${colId}`, {
      method: "PATCH",
      body: {
        options: {
          group_pin_list: false,
          send_qr: true,
          pay_accounts: [
            { id: "a1", label: "Maybank Siti", bank: "Maybank", account_no: "1234567890", holder: "Siti Ahmad", qr_upload_id: qr1 },
            { id: "a2", label: "CIMB Ali", bank: "CIMB", account_no: "9876543210", holder: "Ali Hassan", qr_upload_id: qr2 },
          ],
        },
      },
    });
    await env.api(`/api/kutipan/collections/${colId}/members`, { body: { name: "Mira", phone: "0123456789" } });

    // 1. New status list -> list text + 2 QR images
    const t0 = Date.parse("2026-12-05T02:00:00Z"); // 10:00 KL (due day)
    const r1 = await env.hub.hub.kutipan.flushStatusList(colId, t0, true);
    expect(r1.action).toBe("new");
    expect(fake.sent).toHaveLength(3);
    expect(fake.sent[0]!.text).toContain("🏦 Maybank 1234567890 (Siti Ahmad)");
    expect(fake.sent[0]!.text).toContain("🏦 CIMB 9876543210 (Ali Hassan)");
    expect(fake.sent[0]!.text).toContain("📷 QR: lihat gambar di bawah");
    expect(fake.sent[0]!.image_path).toBeUndefined();
    expect(fake.sent[1]!.text).toBe("QR Maybank Siti");
    expect(fake.sent[1]!.image_path).toBeTruthy();
    expect(fake.sent[2]!.text).toBe("QR CIMB Ali");
    expect(fake.sent[2]!.image_path).toBeTruthy();

    // 2. Edit within 15 min -> edits list, does NOT re-send QR images
    const r2 = await env.hub.hub.kutipan.flushStatusList(colId, t0 + 60_000, true);
    expect(r2.action).toBe("edit");
    expect(fake.edits).toHaveLength(1);
    expect(fake.sent).toHaveLength(3); // unchanged!

    // 3. DM reminder carries account lines + first QR as image_path
    const rem = await env.hub.hub.kutipan.runReminders(new Date(t0));
    expect(rem.sent).toBe(1);
    const dm = fake.sent[3]!;
    expect(dm.to).toBe("60123456789@s.whatsapp.net");
    expect(dm.text).toContain("🏦 Maybank 1234567890 (Siti Ahmad)");
    expect(dm.image_path).toBeTruthy();

    // 4. send_qr: false -> new list after 16 min sends list ONLY, no QR images
    await env.api(`/api/kutipan/collections/${colId}`, {
      method: "PATCH",
      body: { options: { send_qr: false } },
    });
    const beforeCount = fake.sent.length;
    const r3 = await env.hub.hub.kutipan.flushStatusList(colId, t0 + 20 * 60_000, true);
    expect(r3.action).toBe("new");
    expect(fake.sent.length).toBe(beforeCount + 1); // list only, 0 QR images
  });

  test("recipient check accepts receipt paid to 2nd account holder even when payee_names is empty", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;

    const created = await env.api("/api/kutipan/collections", {
      body: {
        name: "YouTube Family",
        group_jid: "120363003@g.us",
        amount_sen: 800,
        due_day: 5,
        batch_minutes: 0,
        payee_names: [],
        options: {
          pay_accounts: [
            { id: "a1", label: "Maybank Siti", bank: "Maybank", account_no: "1234567890", holder: "Siti Ahmad" },
            { id: "a2", label: "CIMB Ali", bank: "CIMB", account_no: "9876543210", holder: "Ali Hassan" },
          ],
        },
      },
    });
    const colId = created.body.collection.id as string;
    await env.api(`/api/kutipan/collections/${colId}/members`, { body: { name: "Mira", phone: "0123456789" } });

    env.hub.hub.kutipan.readReceipt = async (): Promise<ReceiptExtraction> => ({
      amount: 8,
      currency: "MYR",
      date_time: "2026-12-03T10:00:00+08:00",
      recipient_name: "ALI HASSAN",
      recipient_account_last4: "3210",
      sender_name: "MIRA",
      bank_or_app: "CIMB Clicks",
      ref_no: "REF-ACC2-1",
      status_text: "Successful",
      looks_edited: false,
    });

    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "120363003@g.us",
        is_group: true,
        message_id: "m_acc2",
        message_key: { remoteJid: "120363003@g.us", id: "m_acc2" },
        sender_phone: "60123456789",
        sender_lid: null,
        push_name: "Mira",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "r.jpg", base64: TINY_JPG_B64, size: 12 },
        ts: Date.now(),
      },
      new Date("2026-12-03T02:00:00Z"),
    );

    expect(fake.reacts.map((r) => r.emoji)).toContain("✅");
    const pays = env.hub.hub.db.select().from(collectionPayments).all();
    expect(pays).toHaveLength(1);
    expect(pays[0]!.status).toBe("paid");
  });

  test("unknown sender with LID: Telegram/DM has no @lid, lists active members, and replies 1 / 2 / 3 n work", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    const tgMsgs: string[] = [];
    env.hub.hub.kutipan.transport = fake.transport;
    env.hub.hub.kutipan.telegramNotify = async (text) => {
      tgMsgs.push(text);
    };

    const created = await env.api("/api/kutipan/collections", {
      body: {
        name: "Disney+",
        group_jid: "120363004@g.us",
        amount_sen: 1000,
        due_day: 5,
        batch_minutes: 0,
        admins: ["0199999999"],
        payee_names: ["Siti Ahmad"],
      },
    });
    const colId = created.body.collection.id as string;
    const m1 = (await env.api(`/api/kutipan/collections/${colId}/members`, { body: { name: "Ahmad", phone: "0111111111" } })).body.member;
    const m2 = (await env.api(`/api/kutipan/collections/${colId}/members`, { body: { name: "Farah", phone: "0122222222" } })).body.member;

    let ref = 1;
    env.hub.hub.kutipan.readReceipt = async (): Promise<ReceiptExtraction> => ({
      amount: 10,
      currency: "MYR",
      date_time: "2026-12-03T10:00:00+08:00",
      recipient_name: "SITI AHMAD",
      recipient_account_last4: null,
      sender_name: "FARAH",
      bank_or_app: "Maybank2u",
      ref_no: `REF-LID-${ref++}`,
      status_text: "Successful",
      looks_edited: false,
    });

    const now = new Date("2026-12-03T02:00:00Z");

    // Case A: Unknown LID sender -> reply "3 2" links LID to member #2 (Farah) and marks paid
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "120363004@g.us",
        is_group: true,
        message_id: "m_lid_1",
        message_key: { remoteJid: "120363004@g.us", id: "m_lid_1" },
        sender_phone: null,
        sender_lid: "998877665544@lid",
        push_name: "Fara",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "r1.jpg", base64: TINY_JPG_B64, size: 12 },
        ts: now.getTime(),
      },
      now,
    );

    expect(tgMsgs).toHaveLength(1);
    expect(tgMsgs[0]).not.toContain("@lid");
    expect(tgMsgs[0]).not.toContain("998877665544");
    expect(tgMsgs[0]).toContain("nama WA: Fara (nombor tak dikongsi WhatsApp)");
    expect(tgMsgs[0]).toContain("1. Ahmad");
    expect(tgMsgs[0]).toContain("2. Farah");

    // Admin replies "3 2" -> links LID to Farah, marks paid, removes inactive placeholder
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60199999999@s.whatsapp.net",
        is_group: false,
        message_id: "dm_reply_3_2",
        message_key: { remoteJid: "60199999999@s.whatsapp.net", id: "dm_reply_3_2" },
        sender_phone: "60199999999",
        sender_lid: null,
        push_name: "Admin",
        text: "3 2",
        quoted_id: null,
        media: null,
        ts: now.getTime() + 1000,
      },
      new Date(now.getTime() + 1000),
    );

    const updatedFarah = env.hub.hub.db.select().from(collectionMembers).where(eq(collectionMembers.id, m2.id)).get()!;
    expect(updatedFarah.lid).toBe("998877665544@lid");
    const allMemsAfter3 = env.hub.hub.db.select().from(collectionMembers).where(eq(collectionMembers.collection_id, colId)).all();
    expect(allMemsAfter3).toHaveLength(2); // no leftover placeholder!
    const paysAfter3 = env.hub.hub.db.select().from(collectionPayments).all();
    expect(paysAfter3).toHaveLength(1);
    expect(paysAfter3[0]!.member_id).toBe(m2.id);
    expect(paysAfter3[0]!.status).toBe("paid");

    // Case B: Another unknown sender -> reply "1" adds as new member + paid
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "120363004@g.us",
        is_group: true,
        message_id: "m_lid_2",
        message_key: { remoteJid: "120363004@g.us", id: "m_lid_2" },
        sender_phone: null,
        sender_lid: "112233445566@lid",
        push_name: "Zul",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "r2.jpg", base64: Buffer.from([...Buffer.from(TINY_JPG_B64, "base64"), 2]).toString("base64"), size: 13 },
        ts: now.getTime() + 2000,
      },
      new Date(now.getTime() + 2000),
    );
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60199999999@s.whatsapp.net",
        is_group: false,
        message_id: "dm_reply_1",
        message_key: { remoteJid: "60199999999@s.whatsapp.net", id: "dm_reply_1" },
        sender_phone: "60199999999",
        sender_lid: null,
        push_name: "Admin",
        text: "1",
        quoted_id: null,
        media: null,
        ts: now.getTime() + 3000,
      },
      new Date(now.getTime() + 3000),
    );
    const activeAfter1 = env.hub.hub.db
      .select()
      .from(collectionMembers)
      .where(eq(collectionMembers.collection_id, colId))
      .all()
      .filter((m) => m.active);
    expect(activeAfter1).toHaveLength(3);

    // Case C: Another unknown sender -> reply "2" ignores/rejects
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "120363004@g.us",
        is_group: true,
        message_id: "m_lid_3",
        message_key: { remoteJid: "120363004@g.us", id: "m_lid_3" },
        sender_phone: null,
        sender_lid: "777788889999@lid",
        push_name: "Spam",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "r3.jpg", base64: Buffer.from([...Buffer.from(TINY_JPG_B64, "base64"), 3]).toString("base64"), size: 13 },
        ts: now.getTime() + 4000,
      },
      new Date(now.getTime() + 4000),
    );
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60199999999@s.whatsapp.net",
        is_group: false,
        message_id: "dm_reply_2",
        message_key: { remoteJid: "60199999999@s.whatsapp.net", id: "dm_reply_2" },
        sender_phone: "60199999999",
        sender_lid: null,
        push_name: "Admin",
        text: "2",
        quoted_id: null,
        media: null,
        ts: now.getTime() + 5000,
      },
      new Date(now.getTime() + 5000),
    );
    const rejectedPay = env.hub.hub.db.select().from(collectionPayments).all().find((p) => p.status === "rejected");
    expect(rejectedPay).toBeDefined();

    // Case D: PATCH member fixes typo in name & phone without deleting member
    const patchMem = await env.api(`/api/kutipan/collections/${colId}/members/${m1.id}`, {
      method: "PATCH",
      body: { name: "Ahmad Kamil", phone: "0135556666" },
    });
    expect(patchMem.status).toBe(200);
    expect(patchMem.body.member.name).toBe("Ahmad Kamil");
    expect(patchMem.body.member.phone).toBe("60135556666");
  });

  test("Review 083 fixes: M1 preserves other placeholder payments, M2 preserves existing target LID, L1 room-scoped QR PATCH, L2 send_qr:false omits QR line, and list_due_at", async () => {
    const { formatPayeeLine } = await import("@agent-office/shared");
    const { uploads } = await import("../src/db/schema.ts");

    // L2: formatPayeeLine omits QR line when send_qr is false
    const lineWithQr = formatPayeeLine({
      payee_line: "",
      options: {
        pay_accounts: [{ id: "a1", label: "Maybank", bank: "Maybank", account_no: "1234", holder: "Hazman", qr_upload_id: "upl_qr_1" }],
        send_qr: true,
      },
    });
    expect(lineWithQr).toContain("📷 QR: lihat gambar di bawah");

    const lineNoQr = formatPayeeLine({
      payee_line: "",
      options: {
        pay_accounts: [{ id: "a1", label: "Maybank", bank: "Maybank", account_no: "1234", holder: "Hazman", qr_upload_id: "upl_qr_1" }],
        send_qr: false,
      },
    });
    expect(lineNoQr).not.toContain("📷 QR: lihat gambar di bawah");

    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;

    const created = await env.api("/api/kutipan/collections", {
      body: { name: "Netflix", group_jid: "120363099@g.us", amount_sen: 1500, due_day: 5, batch_minutes: 15 },
    });
    const colId = created.body.collection.id as string;

    // L1: PATCH with a QR upload belonging to another workspace is refused (400)
    env.hub.hub.db
      .insert(uploads)
      .values({
        id: "upl_foreign_qr",
        workspace_id: "rm_other_ws",
        name: "foreign-qr.png",
        content_type: "image/png",
        size: 100,
        path: "uploads/foreign-qr.png",
        created_at: new Date().toISOString(),
      })
      .run();
    const badPatch = await env.api(`/api/kutipan/collections/${colId}`, {
      method: "PATCH",
      body: {
        options: {
          pay_accounts: [{ id: "a1", label: "Maybank", bank: "Maybank", account_no: "1234", holder: "Hazman", qr_upload_id: "upl_foreign_qr" }],
        },
      },
    });
    expect(badPatch.status).toBe(400);

    // M1 & M2: target member already has stored LID; inactive placeholder has 2 pending payments
    const targetRes = await env.api(`/api/kutipan/collections/${colId}/members`, {
      body: { name: "Siti", phone: "60123334444", lid: "existing111@lid" },
    });
    const targetId = targetRes.body.member.id as string;

    const placeholderRes = await env.api(`/api/kutipan/collections/${colId}/members`, {
      body: { name: "Unknown WA", phone: "", lid: "new222@lid", active: false },
    });
    const placeholderId = placeholderRes.body.member.id as string;

    const period = env.hub.hub.kutipan.ensureCurrentPeriod(colId, new Date());
    env.hub.hub.db
      .insert(collectionPayments)
      .values([
        {
          id: "kpy_m1_first",
          period_id: period.id,
          member_id: placeholderId,
          status: "pending_review",
          amount_sen: 1500,
          decided_by: "ai",
          created_at: new Date().toISOString(),
        },
        {
          id: "kpy_m1_second",
          period_id: period.id,
          member_id: placeholderId,
          status: "pending_review",
          amount_sen: 1500,
          decided_by: "ai",
          created_at: new Date().toISOString(),
        },
      ])
      .run();

    // Link first payment to Siti via page decide endpoint
    const linkRes = await env.api(`/api/kutipan/collections/${colId}/payments/kpy_m1_first/decide`, {
      body: { status: "paid", link_member_id: targetId },
    });
    expect(linkRes.status).toBe(200);

    // M1: Second pending payment was moved to Siti (NOT cascade-deleted!)
    const secondAfter = env.hub.hub.db
      .select()
      .from(collectionPayments)
      .where(eq(collectionPayments.id, "kpy_m1_second"))
      .get();
    expect(secondAfter).toBeDefined();
    expect(secondAfter!.member_id).toBe(targetId);

    // M2: Siti's existing LID was NOT overwritten by new222@lid
    const sitiAfter = env.hub.hub.db
      .select()
      .from(collectionMembers)
      .where(eq(collectionMembers.id, targetId))
      .get()!;
    expect(sitiAfter.lid).toBe("existing111@lid");

    // List update timing: scheduleStatusList exposes list_due_at in GET /api/kutipan, flush clears it
    const listBeforeFlush = await env.api("/api/kutipan");
    const colView = (listBeforeFlush.body.collections as Array<{ id: string; list_due_at?: string | null; batch_minutes: number }>).find((c) => c.id === colId)!;
    expect(colView.batch_minutes).toBe(15);
    expect(colView.list_due_at).toBeTruthy();

    await env.hub.hub.kutipan.flushStatusList(colId);
    const listAfterFlush = await env.api("/api/kutipan");
    const colViewAfter = (listAfterFlush.body.collections as Array<{ id: string; list_due_at?: string | null }>).find((c) => c.id === colId)!;
    expect(colViewAfter.list_due_at).toBeNull();
  });
});
