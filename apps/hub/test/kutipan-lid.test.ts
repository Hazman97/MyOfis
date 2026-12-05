import { afterEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { ReceiptExtraction } from "@agent-office/shared";
import type { KutipanTransport } from "../src/kutipan.ts";
import { collectionMembers, collectionPayments } from "../src/db/schema.ts";
import { createTestEnv, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(async () => {
  await env?.close();
});

const TINY_JPG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString("base64");

// 2026-12-05: the owner added himself by phone; his receipt came from a LID group and became "unknown sender".
test("a member added by phone is matched when the receipt carries the LID + phone, and the LID is remembered for LID-only messages", async () => {
  env = await createTestEnv();
  const reacts: string[] = [];
  const transport: KutipanTransport = {
    async setAllowlist() {},
    async listGroups() {
      return [];
    },
    async sendText(to) {
      return { message_id: "x", key: { remoteJid: to, id: "x", fromMe: true } };
    },
    async editText(_to, messageId) {
      return { message_id: messageId };
    },
    async react(_to, _key, emoji) {
      reacts.push(emoji);
    },
    async pin() {
      return { pinned: true };
    },
  };
  env.hub.hub.kutipan.transport = transport;

  const created = await env.api("/api/kutipan/collections", {
    body: { name: "YouTube Premium", group_jid: "120363999@g.us", amount_sen: 100, due_day: 5, batch_minutes: 0, payee_names: ["Siti Ahmad"] },
  });
  expect(created.status).toBe(201);
  const colId = created.body.collection.id as string;
  const add = await env.api(`/api/kutipan/collections/${colId}/members`, { body: { name: "hazman", phone: "0161234092" } });
  expect(add.status).toBe(201);

  let ref = 1;
  env.hub.hub.kutipan.readReceipt = async (): Promise<ReceiptExtraction> => ({
    amount: 1,
    currency: "MYR",
    date_time: "2026-12-05T09:58:00+08:00",
    recipient_name: "SITI AHMAD",
    recipient_account_last4: null,
    sender_name: "HAZMAN",
    bank_or_app: "Maybank2u",
    ref_no: `REF-${ref++}`,
    status_text: "Successful",
    looks_edited: false,
  });
  const receipt = (id: string, phone: string | null) =>
    env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "120363999@g.us",
        is_group: true,
        message_id: id,
        message_key: { remoteJid: "120363999@g.us", id },
        sender_phone: phone,
        sender_lid: "109697977852143@lid",
        push_name: "Hazman",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "r.jpg", base64: TINY_JPG_B64, size: 12 },
        ts: Date.now(),
      },
      new Date("2026-12-05T02:00:00Z"),
    );

  // First receipt: the worker resolved the phone from the LID
  await receipt("m1", "60161234092");
  expect(reacts).not.toContain("❓");
  const mems = env.hub.hub.db.select().from(collectionMembers).where(eq(collectionMembers.collection_id, colId)).all();
  expect(mems).toHaveLength(1); // no "unknown sender" placeholder
  expect(mems[0]!.lid).toBe("109697977852143@lid");

  // Second receipt: LID only (WhatsApp did not share the phone this time) → still the same member
  // (it goes to review as a second payment this month, but it is NOT an unknown sender)
  await receipt("m2", null);
  const pays = env.hub.hub.db.select().from(collectionPayments).all();
  expect(pays).toHaveLength(2);
  expect(new Set(pays.map((p) => p.member_id))).toEqual(new Set([mems[0]!.id]));
  expect(env.hub.hub.db.select().from(collectionMembers).where(eq(collectionMembers.collection_id, colId)).all()).toHaveLength(1);
});
