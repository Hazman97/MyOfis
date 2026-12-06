import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from "jose";
import { freshFetch } from "@agent-office/shared";
import { createPersistentWaRateLimiter, ffmpegBin, setWaWorkerFactory, type WaMessageEvent, type WaWorker } from "@agent-office/tools";
import { collectionPayments, providers, settings, uploads } from "../src/db/schema.ts";
import { createAdminCommandParser, createReceiptReader } from "../src/kutipanAi.ts";
import type { KutipanGroupInfo, KutipanTransport } from "../src/kutipan.ts";
import { createTestEnv, type TestEnv } from "./helpers.ts";

const TEAM = "myofis.cloudflareaccess.com";
const AUD = "aud-kutipan-review-test";
const OWNER_EMAIL = "owner@example.com";
const MEMBER_EMAIL = "siti@example.com";
let jwtKey: CryptoKey;
let jwksSrv: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  jwtKey = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  jwksSrv = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ keys: [jwk] }) });
});
afterAll(() => jwksSrv?.stop(true));

const signJwt = (email: string) =>
  new SignJWT({ email }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(`https://${TEAM}`).setAudience(AUD).setIssuedAt().setExpirationTime("1h").sign(jwtKey);

let env: TestEnv | null = null;
const temps: string[] = [];
const makeTemp = () => {
  const d = mkdtempSync(join(tmpdir(), "myofis-057-fix-"));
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

function makeFakeTransport(groups: KutipanGroupInfo[] = []) {
  const sent: { to: string; text: string }[] = [];
  const reacts: { to: string; emoji: string }[] = [];
  const allowlists: { groups: string[]; dms: string[] }[] = [];
  let failNextSend = false;
  let seq = 1;
  const transport: KutipanTransport = {
    async setAllowlist(g, d) {
      allowlists.push({ groups: g, dms: d });
    },
    async listGroups() {
      return groups;
    },
    async sendText(to, text) {
      if (failNextSend) {
        failNextSend = false;
        throw new Error("simulated WA send failure");
      }
      const id = `m_${seq++}`;
      sent.push({ to, text });
      return { message_id: id, key: { remoteJid: to, id, fromMe: true } };
    },
    async editText(_to, id) {
      if (failNextSend) {
        failNextSend = false;
        throw new Error("simulated WA send failure");
      }
      return { message_id: id };
    },
    async react(to, _key, emoji) {
      reacts.push({ to, emoji });
    },
    async pin() {
      return { pinned: true };
    },
    async setKeepAlive() {},
  };
  return {
    transport,
    sent,
    reacts,
    allowlists,
    setFailNextSend(v: boolean) {
      failNextSend = v;
    },
  };
}

/** Build a minimal valid PDF containing `text` that `unpdf` can extract cleanly. */
function makeMinimalTextPdf(text: string): Uint8Array {
  const safe = text.replace(/[()\\]/g, " ");
  const stream = `BT /F1 12 Tf 40 700 Td (${safe}) Tj ET`;
  const objs = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj\n`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += o;
  }
  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, "utf8"));
}

function makeReceiptPng(): Uint8Array {
  const dir = makeTemp();
  const out = join(dir, "receipt.png");
  const bin = ffmpegBin();
  if (!bin) throw new Error("ffmpeg not found");
  const p = Bun.spawnSync(
    [bin, "-hide_banner", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x480:d=0.1", "-frames:v", "1", "-y", out],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (p.exitCode !== 0 || !existsSync(out)) throw new Error("failed generating PNG fixture");
  return new Uint8Array(Bun.file(out).size ? require("node:fs").readFileSync(out) : Buffer.alloc(0));
}

describe("057 Review Fixes (H1–H2, M3–M9, L10–L15)", () => {
  test("H1: runner <-> hub bridge (group receipt -> react + list, admin DM, non-enabled group dropped, logged_out -> Telegram)", async () => {
    env = await createTestEnv();
    const telegramMsgs: string[] = [];
    env.hub.hub.kutipan.telegramNotify = async (t) => {
      telegramMsgs.push(t);
    };

    const workerCalls: { cmd: string; args: Record<string, unknown> }[] = [];
    let emitMessage: ((m: WaMessageEvent) => void) | null = null;
    let emitState: ((s: { event: "state"; state: string; me?: string | null }) => void) | null = null;
    const allowedGroups = new Set<string>();

    setWaWorkerFactory((): WaWorker => ({
      state: "open",
      me: "6012•••000",
      async call(cmd, args = {}) {
        workerCalls.push({ cmd, args });
        if (cmd === "set_allowlist") {
          allowedGroups.clear();
          for (const g of (args.groups as string[]) ?? []) allowedGroups.add(g);
        }
        if (cmd === "groups") return { id: 1, ok: true, groups: [] };
        if (cmd === "send_text") return { id: 1, ok: true, message_id: "wa_msg_1", key: { id: "wa_msg_1" } };
        return { id: 1, ok: true };
      },
      onState(fn) {
        emitState = fn;
        return () => {
          emitState = null;
        };
      },
      onMessage(fn) {
        emitMessage = fn;
        return () => {
          emitMessage = null;
        };
      },
      close() {},
    }));

    // Connect real RunnerClient with "whatsapp" capability
    await env.pairRunner("wa-runner", { programs: ["whatsapp"] });

    // Create collection + member
    const col = (
      await env.api("/api/kutipan/collections", {
        body: {
          name: "Netflix Bridge",
          group_jid: "1203630001@g.us",
          amount_sen: 1500,
          due_day: 5,
          payee_names: ["Hazman"],
          admins: ["0123456789"],
          batch_minutes: 0,
        },
      })
    ).body.collection;
    await env.api(`/api/kutipan/collections/${col.id}/members`, {
      body: { name: "Ali", phone: "0111111111" },
    });

    await env.hub.hub.kutipan.syncAllowlist();
    expect(workerCalls.some((c) => c.cmd === "set_allowlist")).toBe(true);
    expect(emitMessage).not.toBeNull();

    env.hub.hub.kutipan.readReceipt = async () => ({
      amount: 15,
      currency: "MYR",
      date_time: "2026-12-05T10:00:00+08:00",
      recipient_name: "Hazman",
      recipient_account_last4: null,
      sender_name: "Ali",
      bank_or_app: "Maybank",
      ref_no: "BRIDGE001",
      status_text: "Successful",
      looks_edited: false,
    });

    // 1) Group receipt from enabled group flows worker -> runner -> hub -> react ✅ + status list send_text
    emitMessage!({
      event: "message",
      chat_jid: "1203630001@g.us",
      is_group: true,
      message_id: "bridge_rec_1",
      message_key: { remoteJid: "1203630001@g.us", id: "bridge_rec_1" },
      sender_phone: "60111111111",
      sender_lid: null,
      push_name: "Ali",
      text: "",
      quoted_id: null,
      media: { content_type: "image/jpeg", name: "r.jpg", base64: Buffer.from("img").toString("base64"), size: 3 },
      ts: Date.now(),
    });

    // Wait for async runner->hub->runner roundtrip
    for (let i = 0; i < 40 && !workerCalls.some((c) => c.cmd === "react" && c.args.emoji === "✅"); i++) {
      await Bun.sleep(50);
    }
    expect(workerCalls.some((c) => c.cmd === "react" && c.args.emoji === "✅")).toBe(true);
    expect(workerCalls.some((c) => c.cmd === "send_text" && c.args.to === "1203630001@g.us")).toBe(true);

    // 2) Admin DM command flows through bridge and gets reply
    emitMessage!({
      event: "message",
      chat_jid: "60123456789@s.whatsapp.net",
      is_group: false,
      message_id: "bridge_dm_1",
      message_key: {},
      sender_phone: "60123456789",
      sender_lid: null,
      push_name: "Admin",
      text: "siapa belum bayar?",
      quoted_id: null,
      media: null,
      ts: Date.now(),
    });
    for (let i = 0; i < 40 && !workerCalls.some((c) => c.cmd === "send_text" && c.args.to === "60123456789@s.whatsapp.net"); i++) {
      await Bun.sleep(50);
    }
    expect(workerCalls.some((c) => c.cmd === "send_text" && c.args.to === "60123456789@s.whatsapp.net")).toBe(true);

    // 3) Non-enabled group is NOT in allowlist
    expect(allowedGroups.has("9999999999@g.us")).toBe(false);

    // 4) Worker logged_out -> Telegram alert to owner
    emitState!({ event: "state", state: "logged_out", me: null });
    for (let i = 0; i < 40 && telegramMsgs.length === 0; i++) {
      await Bun.sleep(50);
    }
    expect(telegramMsgs.some((m) => m.includes("logged_out"))).toBe(true);
  });

  test("H1: real PNG + text PDF receipt fixtures through createReceiptReader & LLM admin parser (fake OpenAI server)", async () => {
    env = await createTestEnv();
    let failServer = false;
    const seenPayloads: unknown[] = [];

    const fakeLlm = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        if (failServer) return new Response("upstream error", { status: 500 });
        const body = (await req.json()) as { messages: { role: string; content: unknown }[] };
        seenPayloads.push(body);
        const sys = String(body.messages[0]?.content ?? "");
        if (sys.includes("admin WhatsApp DM commands")) {
          return Response.json({
            choices: [
              {
                message: {
                  content: JSON.stringify({ action: "who_unpaid", collection: "Netflix" }),
                },
              },
            ],
          });
        }
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  amount: 15,
                  date_time: "2026-12-05T10:00:00+08:00",
                  recipient_name: "Hazman",
                  recipient_account_last4: "4321",
                  sender_name: "Ali",
                  bank_or_app: "Maybank MAE",
                  ref_no: "MBB20261205",
                  status_text: "Successful",
                  looks_edited: false,
                }),
              },
            },
          ],
        });
      },
    });

    try {
      // Configure an OpenAI-compatible provider pointing at fakeLlm
      env.hub.hub.db
        .insert(providers)
        .values({
          id: "prv_fake_kutipan",
          workspace_id: "owner",
          slug: "fake-vision",
          name: "Fake Vision",
          kind: "openai_compatible",
          base_url: `http://127.0.0.1:${fakeLlm.port}/v1`,
          api_key_enc: env.hub.hub.secrets.encrypt("test-key-123"),
          models: ["gpt-4o-mini"],
          enabled: true,
        })
        .run();

      const reader = createReceiptReader(env.hub.hub);

      // 1) Real PNG fixture -> sends image_url to vision
      const pngBytes = makeReceiptPng();
      const pngExt = await reader({ workspace_id: "owner", content_type: "image/png", bytes: pngBytes, name: "mae.png" });
      expect(pngExt.amount).toBe(15);
      expect(pngExt.ref_no).toBe("MBB20261205");
      expect(JSON.stringify(seenPayloads.at(-1))).toContain("data:image/png;base64,");

      // 2) Real text PDF fixture -> unpdf extracts text and sends to LLM
      const pdfBytes = makeMinimalTextPdf("Maybank DuitNow Transfer RM 15.00 Ref MBB20261205 Successful to Hazman");
      const pdfExt = await reader({ workspace_id: "owner", content_type: "application/pdf", bytes: pdfBytes, name: "receipt.pdf" });
      expect(pdfExt.amount).toBe(15);
      expect(JSON.stringify(seenPayloads.at(-1))).toContain("MBB20261205");

      // 3) LLM admin parser returns strict zod-validated AdminCommand
      const parser = createAdminCommandParser(env.hub.hub);
      const parsedCmd = await parser({
        workspace_id: "owner",
        text: "tolong check kan geng netflix yang belum settle lagi",
        collections: ["Netflix"],
        members: ["Ali"],
      });
      expect(parsedCmd).toEqual({ action: "who_unpaid", collection: "Netflix" });

      // 4) Provider failure -> throws so handleIncoming routes to review (never silently drops)
      failServer = true;
      await expect(
        reader({ workspace_id: "owner", content_type: "image/png", bytes: pngBytes, name: "mae.png" }),
      ).rejects.toThrow();
    } finally {
      fakeLlm.stop(true);
    }
  });

  test("H2 & M7: member gets no qr/code, masked numbers only, no cross-room groups, and cannot target foreign groups or random numbers", async () => {
    env = await createTestEnv(
      {},
      {
        authMode: "cf-access",
        cfAccess: {
          teamDomain: TEAM,
          aud: AUD,
          ownerEmail: OWNER_EMAIL,
          certsUrl: `http://127.0.0.1:${jwksSrv.port}/certs`,
        },
      },
    );
    const asUser = async (email: string) => {
      const tok = await signJwt(email);
      return async (path: string, init?: { method?: string; body?: unknown }): Promise<{ status: number; body: any }> => {
        const r = await freshFetch(`${env!.hub.url}${path}`, {
          method: init?.method ?? (init?.body ? "POST" : "GET"),
          headers: {
            "cf-access-jwt-assertion": tok,
            origin: env!.hub.url,
            ...(init?.body ? { "content-type": "application/json" } : {}),
          },
          body: init?.body ? JSON.stringify(init.body) : undefined,
          timeoutMs: 15_000,
        });
        return { status: r.status, body: await r.json().catch(() => ({})) };
      };
    };
    const ownerApi = await asUser(OWNER_EMAIL);
    const mApi = await asUser(MEMBER_EMAIL);

    const fake = makeFakeTransport([
      {
        jid: "1203630001@g.us",
        subject: "Owner Group",
        participants: [{ id: "60123456789@s.whatsapp.net", lid: null, phone: "60123456789", notify: "Owner" }],
      },
      {
        jid: "1203630002@g.us",
        subject: "Member Group",
        participants: [
          { id: "60133333333@s.whatsapp.net", lid: null, phone: "60133333333", notify: "MemberAdmin" },
          { id: "60144444444@s.whatsapp.net", lid: null, phone: "60144444444", notify: "MemberFriend" },
        ],
      },
    ]);
    env.hub.hub.kutipan.transport = fake.transport;

    // Seed live QR & pairing code in whatsapp status
    env.hub.hub.db
      .insert(settings)
      .values({
        key: "wa.status",
        value: { state: "linking", me: null, code: "ABCD-EFGH", qr: "2@LIVE_SECRET_QR_DATA", updated_at: new Date().toISOString() },
      })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: { state: "linking", me: null, code: "ABCD-EFGH", qr: "2@LIVE_SECRET_QR_DATA", updated_at: new Date().toISOString() } },
      })
      .run();

    // Owner creates collection in owner room on Owner Group, and invites Siti
    await ownerApi("/api/kutipan/collections", {
      body: { name: "Owner Col", group_jid: "1203630001@g.us", amount_sen: 1000, due_day: 5, admins: ["0123456789"] },
    });
    const inv = await ownerApi("/api/members", { body: { name: "Siti", email: MEMBER_EMAIL } });
    expect(inv.status).toBe(201);

    // M7: Member cannot target Owner Group (cross-room)
    const crossRoom = await mApi("/api/kutipan/collections", {
      body: { name: "Hijack", group_jid: "1203630001@g.us", amount_sen: 1000, due_day: 5, admins: ["0133333333"] },
    });
    expect(crossRoom.status).toBe(403);

    // M7: Member cannot target a group the bot is not in
    const unknownGroup = await mApi("/api/kutipan/collections", {
      body: { name: "Fake", group_jid: "9999999@g.us", amount_sen: 1000, due_day: 5, admins: ["0133333333"] },
    });
    expect(unknownGroup.status).toBe(403);

    // M7: Member CAN create on Member Group with participant admin
    const okCol = await mApi("/api/kutipan/collections", {
      body: { name: "Siti Col", group_jid: "1203630002@g.us", amount_sen: 1000, due_day: 5, admins: ["0133333333"] },
    });
    expect(okCol.status).toBe(201);

    // M7: Member cannot add a random non-participant phone
    const badMember = await mApi(`/api/kutipan/collections/${okCol.body.collection.id}/members`, {
      body: { name: "Stranger", phone: "0199999999" },
    });
    expect(badMember.status).toBe(403);

    // Member CAN add a participant of Member Group
    const okMember = await mApi(`/api/kutipan/collections/${okCol.body.collection.id}/members`, {
      body: { name: "Friend", phone: "0144444444" },
    });
    expect(okMember.status).toBe(201);

    // H2: Member GET /api/kutipan strips qr/code & masks phone numbers
    const mList = await mApi("/api/kutipan");
    expect(mList.status).toBe(200);
    expect(mList.body.whatsapp.qr).toBeNull();
    expect(mList.body.whatsapp.code).toBeNull();
    expect(JSON.stringify(mList.body)).not.toContain("60144444444");
    expect(JSON.stringify(mList.body)).not.toContain("60133333333");
    expect(JSON.stringify(mList.body)).not.toContain("LIVE_SECRET_QR_DATA");
    expect(JSON.stringify(mList.body)).not.toContain("ABCD-EFGH");

    // H2: Member GET /api/kutipan/groups sees ONLY their room's group, with masked numbers
    const mGroups = await mApi("/api/kutipan/groups");
    expect(mGroups.status).toBe(200);
    expect(mGroups.body.groups).toHaveLength(1);
    expect(mGroups.body.groups[0].jid).toBe("1203630002@g.us");
    expect(JSON.stringify(mGroups.body.groups)).not.toContain("60133333333");
    expect(JSON.stringify(mGroups.body.groups)).not.toContain("60144444444");
    expect(mGroups.body.groups[0].participants[0].phone).toContain("•••");
  });

  test("M3, M4, M5, M6, M8, M9 & L10–L15: ambiguous reply, duplicate guard, non-receipt, next-month, rate limiter, dirty flag, purge & lows", async () => {
    env = await createTestEnv();
    const fake = makeFakeTransport();
    env.hub.hub.kutipan.transport = fake.transport;
    const now = new Date("2026-11-29T10:00:00+08:00"); // Nov 29 (3 days before Dec 2 for L15!)

    // Create 2 collections on the same group with same amount (for M3 ambiguous + L10 group_react)
    const c1 = (
      await env.api("/api/kutipan/collections", {
        body: {
          name: "Netflix",
          group_jid: "1203630111@g.us",
          amount_sen: 1500,
          due_day: 2, // L15: due_day <= 3
          payee_names: ["Hazman"],
          admins: ["0123456789"],
          batch_minutes: 0,
          options: { group_react: false, group_status_list: false, merge_reminders: false, test_mode: false, intro_sent_at: "2026-11-01T00:00:00Z" }, // L10, L11, L13
        },
      })
    ).body.collection;
    const c2 = (
      await env.api("/api/kutipan/collections", {
        body: {
          name: "Spotify",
          group_jid: "1203630111@g.us",
          amount_sen: 1500,
          due_day: 2,
          payee_names: ["Hazman"],
          admins: ["0123456789"],
          batch_minutes: 0,
          options: { group_react: true, merge_reminders: false, test_mode: false, intro_sent_at: "2026-11-01T00:00:00Z" },
        },
      })
    ).body.collection;

    const aliC1 = (await env.api(`/api/kutipan/collections/${c1.id}/members`, { body: { name: "Ali", phone: "0111111111" } })).body.member;
    await env.api(`/api/kutipan/collections/${c2.id}/members`, { body: { name: "Ali", phone: "0111111111" } });

    // M5: Non-receipt image -> react "", upload deleted from disk & DB, no admin DM
    env.hub.hub.kutipan.readReceipt = async () => ({
      amount: null,
      currency: "MYR",
      date_time: null,
      recipient_name: null,
      recipient_account_last4: null,
      sender_name: null,
      bank_or_app: null,
      ref_no: null,
      status_text: null,
      looks_edited: false,
    });
    const uploadsBefore = env.hub.hub.db.select().from(uploads).all().length;
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "1203630111@g.us",
        is_group: true,
        message_id: "non_receipt_1",
        message_key: { id: "non_receipt_1" },
        sender_phone: "60111111111",
        sender_lid: null,
        push_name: "Ali",
        text: "selfie je",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "selfie.jpg", base64: Buffer.from("selfie").toString("base64"), size: 6 },
        ts: now.getTime(),
      },
      now,
    );
    expect(fake.reacts.at(-1)?.emoji).toBe("");
    expect(env.hub.hub.db.select().from(uploads).all().length).toBe(uploadsBefore);
    expect(fake.sent).toHaveLength(0);

    // M3: Ambiguous receipt across Netflix & Spotify -> admin replies "2" -> matches Spotify & marks paid!
    env.hub.hub.kutipan.readReceipt = async () => ({
      amount: 15,
      currency: "MYR",
      date_time: "2026-11-29T10:00:00+08:00",
      recipient_name: "Hazman",
      recipient_account_last4: null,
      sender_name: "Ali",
      bank_or_app: "Maybank",
      ref_no: "AMB001",
      status_text: "Successful",
      looks_edited: false,
    });
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "1203630111@g.us",
        is_group: true,
        message_id: "amb_msg_1",
        message_key: { id: "amb_msg_1" },
        sender_phone: "60111111111",
        sender_lid: null,
        push_name: "Ali",
        text: "",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "amb.jpg", base64: Buffer.from("amb").toString("base64"), size: 3 },
        ts: now.getTime(),
      },
      now,
    );
    // Admin replies "2" -> Spotify
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60123456789@s.whatsapp.net",
        is_group: false,
        message_id: "amb_reply_2",
        message_key: {},
        sender_phone: "60123456789",
        sender_lid: null,
        push_name: "Admin",
        text: "2",
        quoted_id: null,
        media: null,
        ts: now.getTime(),
      },
      now,
    );
    const listAfterAmb = env.hub.hub.kutipan.list("owner", now).collections;
    expect(listAfterAmb.find((x) => x.id === c2.id)?.paid_count).toBe(1);
    expect(listAfterAmb.find((x) => x.id === c1.id)?.paid_count).toBe(0);

    // M4 + L10: Deliver exact same message_id twice on Netflix (group_react: false -> no react; duplicate returns early)
    const reactsBefore = fake.reacts.length;
    env.hub.hub.kutipan.readReceipt = async () => ({
      amount: 15,
      currency: "MYR",
      date_time: "2026-11-29T10:00:00+08:00",
      recipient_name: "Hazman",
      recipient_account_last4: null,
      sender_name: "Ali",
      bank_or_app: "Maybank",
      ref_no: "DUPMSG001",
      status_text: "Successful",
      looks_edited: false,
    });
    const dupMsg = {
      chat_jid: "1203630111@g.us",
      is_group: true,
      message_id: "same_msg_id_42",
      message_key: { id: "same_msg_id_42" },
      sender_phone: "60111111111",
      sender_lid: null,
      push_name: "Ali",
      text: "netflix",
      quoted_id: null,
      media: { content_type: "image/jpeg", name: "n.jpg", base64: Buffer.from("n1").toString("base64"), size: 2 },
      ts: now.getTime(),
    };
    await env.hub.hub.kutipan.handleIncoming(dupMsg, now);
    await env.hub.hub.kutipan.handleIncoming(dupMsg, now);
    // L10: Netflix has group_react: false -> 0 reacts!
    expect(fake.reacts.length).toBe(reactsBefore);
    // M4: Only 1 payment row for DUPMSG001, no ❓ over it
    const dupPays = env.hub.hub.db.select().from(collectionPayments).where(eq(collectionPayments.ref_no, "DUPMSG001")).all();
    expect(dupPays).toHaveLength(1);
    expect(dupPays[0]!.status).toBe("paid");

    // L11: send_list with group_status_list off tells admin it is off
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60123456789@s.whatsapp.net",
        is_group: false,
        message_id: "cmd_send_list_off",
        message_key: {},
        sender_phone: "60123456789",
        sender_lid: null,
        push_name: "Admin",
        text: "netflix: hantar senarai",
        quoted_id: null,
        media: null,
        ts: now.getTime(),
      },
      now,
    );
    expect(fake.sent.at(-1)?.text).toContain("dimatikan");
    expect(fake.sent.at(-1)?.text).not.toContain("telah dihantar");

    // M6: "3 = sah untuk bulan depan" moves payment to next month's period; does NOT pay this month
    const bob = (await env.api(`/api/kutipan/collections/${c2.id}/members`, { body: { name: "Bob", phone: "0122222222" } })).body.member;
    env.hub.hub.kutipan.readReceipt = async () => ({
      amount: 10, // wrong amount -> goes to pending_review
      currency: "MYR",
      date_time: "2026-11-29T10:00:00+08:00",
      recipient_name: "Hazman",
      recipient_account_last4: null,
      sender_name: "Bob",
      bank_or_app: "CIMB",
      ref_no: "NEXTMON001",
      status_text: "Successful",
      looks_edited: false,
    });
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "1203630111@g.us",
        is_group: true,
        message_id: "bob_next_mon",
        message_key: { id: "bob_next_mon" },
        sender_phone: "60122222222",
        sender_lid: null,
        push_name: "Bob",
        text: "spotify",
        quoted_id: null,
        media: { content_type: "image/jpeg", name: "bob.jpg", base64: Buffer.from("bob").toString("base64"), size: 3 },
        ts: now.getTime(),
      },
      now,
    );
    // Admin replies "3" (L12: picks newest OPEN review without quote!)
    await env.hub.hub.kutipan.handleIncoming(
      {
        chat_jid: "60123456789@s.whatsapp.net",
        is_group: false,
        message_id: "admin_reply_3",
        message_key: {},
        sender_phone: "60123456789",
        sender_lid: null,
        push_name: "Admin",
        text: "3",
        quoted_id: null,
        media: null,
        ts: now.getTime(),
      },
      now,
    );
    const histC2 = (await env.api(`/api/kutipan/collections/${c2.id}/history`)).body.history as {
      period: string;
      payments: { member_id: string; status: string }[];
    }[];
    const novPeriod = histC2.find((p) => p.period === "2026-11");
    const decPeriod = histC2.find((p) => p.period === "2026-12");
    expect(novPeriod?.payments.some((p) => p.member_id === bob.id && p.status === "paid")).toBe(false);
    expect(decPeriod?.payments.some((p) => p.member_id === bob.id && p.status === "paid")).toBe(true);

    // L13 & L15: On Nov 29 with due_day = 2 (3 days before Dec 2) & merge_reminders = false -> at most 1 DM per phone per day!
    const bobC1 = (await env.api(`/api/kutipan/collections/${c1.id}/members`, { body: { name: "Bob", phone: "0122222222" } })).body.member;
    const sentBeforeRem = fake.sent.length;
    const remRes = await env.hub.hub.kutipan.runReminders(now);
    const bobDms = fake.sent.slice(sentBeforeRem).filter((s) => s.to === "60122222222@s.whatsapp.net");
    expect(remRes.sent).toBeGreaterThanOrEqual(1);
    expect(bobDms).toHaveLength(1);

    // L14: Web DELETE member deactivates (never hard-deletes payment history)
    await env.api(`/api/kutipan/collections/${c1.id}/members/${aliC1.id}`, { method: "DELETE" });
    const histAfterDel = (await env.api(`/api/kutipan/collections/${c1.id}/history`)).body.history as {
      payments: { member_id: string }[];
    }[];
    expect(histAfterDel.some((p) => p.payments.some((pay) => pay.member_id === aliC1.id))).toBe(true);
    expect(bobC1.id).toBeTruthy();

    // M8: Persistent per-number rate limiter survives restart
    const rlFile = join(makeTemp(), "rate-limit.json");
    const rl1 = createPersistentWaRateLimiter(rlFile, 2);
    expect(rl1.checkAndRecord("60111111111@s.whatsapp.net", 1000).ok).toBe(true);
    expect(rl1.checkAndRecord("60111111111@s.whatsapp.net", 2000).ok).toBe(true);
    // Simulate restart with a fresh instance reading same file
    const rl2 = createPersistentWaRateLimiter(rlFile, 2);
    expect(rl2.checkAndRecord("60111111111@s.whatsapp.net", 3000).ok).toBe(false);

    // M8: flushStatusList keeps dirty flag when sendText fails, clears only after success
    await env.api(`/api/kutipan/collections/${c2.id}`, { method: "PATCH", body: { batch_minutes: 5 } });
    env.hub.hub.kutipan.scheduleStatusList(c2.id, now.getTime());
    fake.setFailNextSend(true);
    await expect(env.hub.hub.kutipan.flushStatusList(c2.id, now.getTime(), true)).rejects.toThrow(/simulated/);
    expect(env.hub.hub.kutipan.isDirty(c2.id)).toBe(true);
    await env.hub.hub.kutipan.flushStatusList(c2.id, now.getTime(), true);
    expect(env.hub.hub.kutipan.isDirty(c2.id)).toBe(false);

    // M9: Purge deletes file on disk AND orphan receipt uploads older than 90 days
    const orphanFile = env.hub.hub.publisher.saveUpload("old-orphan.jpg", "image/jpeg", new Uint8Array(Buffer.from("old")), "owner");
    const fullOrphanPath = join(env.hub.hub.config.filesDir, orphanFile.path);
    expect(existsSync(fullOrphanPath)).toBe(true);
    const oldDateIso = "2026-01-01T00:00:00.000Z";
    const { settings } = await import("../src/db/schema.ts");
    env.hub.hub.db
      .insert(settings)
      .values({ key: "kutipan.receipt_uploads", value: [{ id: orphanFile.id, created_at: oldDateIso }] })
      .onConflictDoUpdate({ target: settings.key, set: { value: [{ id: orphanFile.id, created_at: oldDateIso }] } })
      .run();
    const purged = env.hub.hub.kutipan.purgeOldReceipts(new Date("2026-12-05T00:00:00Z"));
    expect(purged).toBeGreaterThanOrEqual(1);
    expect(existsSync(fullOrphanPath)).toBe(false);
    expect(env.hub.hub.db.select().from(uploads).where(eq(uploads.id, orphanFile.id)).get()).toBeUndefined();
  });
});
