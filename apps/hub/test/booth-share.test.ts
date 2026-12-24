import { afterEach, describe, expect, test } from "bun:test";
import { freshFetch } from "@agent-office/shared";
import { createReplyGate } from "../../../packages/tools/whatsapp/workerLogic.mjs";
import { codesInMessage, shareKeyHash, type BoothWaEvents } from "../src/boothShare.ts";
import { boothPhotos, settings } from "../src/db/schema.ts";
import { createTestEnv, waitFor, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(async () => {
  await env?.close();
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const KEY = "k3y_K3Y-k3yk3yk3yk3yk3";
const GUEST = "60111111111@s.whatsapp.net";

async function pairBooth() {
  const { body } = await env.api<{ code: string }>("/api/booths/pairing-code", { method: "POST" });
  const res = await env.api<{ boothId: string; token: string }>("/api/booth/pair", { body: { code: body.code, name: "B", protocol: 1 }, auth: null });
  return res.body;
}
const sync = (token: string, body: Record<string, unknown> = {}) =>
  env.api<any>("/api/booth/sync", { body: { protocol: 1, baseRev: 0, now: Date.now(), status: {}, results: [], ...body }, auth: token });
const post = (token: string, q: string) =>
  freshFetch(`${env.hub.url}/api/booth/photos?eventId=ev1&${q}`, { timeoutMs: 10_000, method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "image/jpeg" }, body: JPEG });
const get = (path: string) => freshFetch(env.hub.url + path, { timeoutMs: 10_000 });

function fakeWa() {
  const calls: { cmd: string; args: any }[] = [];
  let on!: BoothWaEvents;
  env.hub.hub.boothShare.factory = (events) => {
    on = events;
    return {
      async call(cmd, args = {}) {
        calls.push({ cmd, args });
        return cmd === "qr" ? { ok: true, qr: "QR-TEXT" } : { ok: true };
      },
      close() {},
    };
  };
  return { calls, replies: () => calls.filter((c) => c.cmd === "reply").map((c) => c.args), on: () => on };
}

describe("guest photo page", () => {
  test("off by default; then only the right key opens the one photo, without login", async () => {
    env = await createTestEnv();
    const b = await pairBooth();
    expect((await sync(b.token)).body.share).toEqual({ web: "", whatsapp: "" });
    await post(b.token, `sessionId=s1&kind=thumb&code=K7MQ2X&key=${KEY}`);
    await post(b.token, `sessionId=s1&kind=full&code=K7MQ2X&key=${KEY}`);
    expect((await get(`/foto/${KEY}`)).status).toBe(404);

    expect((await env.api("/api/booths/guest-delivery", { method: "PUT", body: { web: true }, auth: null })).status).toBe(401);
    expect((await env.api("/api/booths/guest-delivery", { method: "PUT", body: { web: true } })).status).toBe(200);
    expect((await sync(b.token, { settings: { events: [{ id: "ev1", name: "x", title: "<b>Ali</b>" }], activeEventId: "ev1" } })).body.share.web).toEndWith("/foto/");

    const page = await get(`/foto/${KEY}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("x-robots-tag")).toContain("noindex");
    expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
    const html = await page.text();
    expect(html).not.toContain("<b>Ali</b>");
    const img = await get(`/foto/${KEY}/gambar.jpg?download=1`);
    expect(img.status).toBe(200);
    expect(img.headers.get("content-disposition")).toContain("attachment");
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(JPEG);

    // The short code is not a key, and guesses learn nothing.
    for (const bad of ["K7MQ2X", "k3y_K3Y-k3yk3yk3yk3yk4", "..%2F..%2F.env"]) {
      expect((await get(`/foto/${bad}`)).status).toBe(404);
      expect((await get(`/foto/${bad}/gambar.jpg`)).status).toBe(404);
    }
    // The key is stored hashed, and no API answer carries it or its hash.
    const row = env.hub.hub.db.select().from(boothPhotos).get()!;
    expect(row.share_key_hash).toBe(shareKeyHash(KEY));
    const list = JSON.stringify((await env.api(`/api/booths/${b.boothId}/photos`)).body) + JSON.stringify((await env.api("/api/booths/share/K7MQ2X")).body);
    expect(list).not.toContain(KEY);
    expect(list).not.toContain(row.share_key_hash);

    // After 30 days the link is dead, the photo itself stays for the owner.
    env.hub.hub.db.update(boothPhotos).set({ created_at: new Date(Date.now() - 31 * 86_400_000).toISOString() }).run();
    expect((await get(`/foto/${KEY}`)).status).toBe(410);
    expect((await get(`/foto/${KEY}/gambar.jpg`)).status).toBe(404);
  });

  test("scanned before the print arrives: waits and refreshes; weak keys are not stored", async () => {
    env = await createTestEnv();
    const b = await pairBooth();
    await env.api("/api/booths/guest-delivery", { method: "PUT", body: { web: true } });
    await post(b.token, `sessionId=s1&kind=thumb&code=K7MQ2X&key=${KEY}`);
    expect(await (await get(`/foto/${KEY}`)).text()).toContain('http-equiv="refresh"');
    await post(b.token, "sessionId=s2&kind=full&code=AAAAA2&key=short");
    expect(shareKeyHash("short")).toBe("");
    expect((await get("/foto/short")).status).toBe(404);
  });
});

describe("guest WhatsApp", () => {
  test("link, tablet gets the number, guest writes first and gets the print", async () => {
    env = await createTestEnv();
    const wa = fakeWa();
    const b = await pairBooth();
    const linked = await env.api<any>("/api/booths/guest-delivery/whatsapp/link", { method: "POST" });
    expect(linked.body).toMatchObject({ state: "pairing", qr: "QR-TEXT" });
    expect((await sync(b.token)).body.share.whatsapp).toBe("");
    wa.on().state({ state: "open", number: "60122222222" });
    expect((await sync(b.token)).body.share.whatsapp).toBe("60122222222");

    await post(b.token, "sessionId=s1&kind=thumb&code=K7MQ2X");
    // Asked before the full print is here: told to wait once, then it comes by itself.
    wa.on().message({ chat: GUEST, text: "Hai! Saya nak gambar saya. Kod: K7MQ2X" });
    wa.on().message({ chat: GUEST, text: "Kod: k7m-q2x" });
    await waitFor(() => wa.replies().length === 1);
    expect(wa.replies()[0].image_path).toBeUndefined();
    await post(b.token, "sessionId=s1&kind=full&code=K7MQ2X");
    await waitFor(() => wa.replies().length === 2);
    expect(wa.replies()[1]).toMatchObject({ to: GUEST });
    expect(wa.replies()[1].image_path).toEndWith(".jpg");
    // Asked after it is here: at once.
    wa.on().message({ chat: "9999@lid", text: "K7MQ2X" });
    await waitFor(() => wa.replies().length === 3);

    // Normal chats get no answer, even with something that looks like a code.
    for (const text of ["hello gambar", "terima kasih", "kereta VHB123 dah siap?", "012345", "123 456"]) {
      wa.on().message({ chat: "60133333333@s.whatsapp.net", text });
    }
    await Bun.sleep(50);
    expect(wa.replies()).toHaveLength(3);

    // Guests' numbers are not stored anywhere.
    expect(JSON.stringify(env.hub.hub.db.select().from(settings).all())).not.toContain("60111111111");

    // Logged out from the phone: the tablet stops showing the WhatsApp QR.
    wa.on().state({ state: "logged_out", deliberate: false });
    expect((await sync(b.token)).body.share.whatsapp).toBe("");
  });

  test("codes in messages", () => {
    expect(codesInMessage("Hai! Saya nak gambar saya. Kod: K7MQ2X").explicit).toBe("K7MQ2X");
    expect(codesInMessage("Hi! My photo please. Code: ABCDEF").explicit).toBe("ABCDEF");
    expect(codesInMessage("k7m-q2x").explicit).toBe("K7MQ2X");
    expect(codesInMessage("nak gambar").explicit).toBeNull();
    expect(codesInMessage("kereta VHB123").explicit).toBeNull();
    expect(codesInMessage("nak gambar").candidates).toEqual(["GAMBAR"]);
  });

  test("the reply gate: never first, only within 24 h, limited", () => {
    const g = createReplyGate({ perChatPerHour: 2, inboundPerHour: 3 });
    const t = 1_000_000_000;
    expect(g.take("a", t).ok).toBe(false);
    expect(g.inbound("a", t)).toBe(true);
    expect(g.take("b", t).ok).toBe(false);
    expect([g.take("a", t).ok, g.take("a", t).ok, g.take("a", t).ok]).toEqual([true, true, false]);
    expect([g.inbound("a", t), g.inbound("a", t), g.inbound("a", t)]).toEqual([true, true, false]);
    expect(g.take("a", t + 25 * 3_600_000).ok).toBe(false);
  });
});

describe("worker modes", () => {
  const run = async (booth: string, cmds: object[]) => {
    const dir = (await import("node:fs")).mkdtempSync((await import("node:os")).tmpdir() + "/bwa-");
    const p = Bun.spawn(["node", `${import.meta.dir}/../../../packages/tools/whatsapp/worker.mjs`], { env: { ...process.env, WA_AUTH_DIR: dir, WA_BOOTH: booth }, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
    for (const c of cmds) p.stdin.write(`${JSON.stringify(c)}\n`);
    p.stdin.end();
    const text = await new Response(p.stdout).text();
    return text.trim().split("\n").map((l) => JSON.parse(l));
  };
  test("booth mode refuses Kutipan commands; normal mode refuses reply (no connection is made)", async () => {
    const booth = await run("1", [{ id: 1, cmd: "send_text", to: GUEST }, { id: 2, cmd: "send", to: GUEST }, { id: 3, cmd: "groups" }, { id: 4, cmd: "reply", to: "123-4@g.us" }, { id: 5, cmd: "reply", to: GUEST, text: "x" }]);
    expect(booth.every((a) => a.ok === false)).toBe(true);
    expect(booth.find((a) => a.id === 4).error).toContain("one-to-one");
    const normal = await run("", [{ id: 1, cmd: "reply", to: GUEST, text: "x" }]);
    expect(normal[0].error).toContain("refused");
  });
});
