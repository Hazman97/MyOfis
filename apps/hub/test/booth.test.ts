import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { freshFetch } from "@agent-office/shared";
import { decideSync, imageInfo, keepTabletCounters, normalizeShareCode } from "../src/booth.ts";
import { boothActions, uploads } from "../src/db/schema.ts";
import { createTestEnv, TOKEN, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(async () => {
  await env?.close();
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

function tabletSettings(over: Record<string, unknown> = {}) {
  return {
    events: [{ id: "ev1", name: "Ali & Siti", title: "Ali & Siti", sessionCount: 5, printCount: 4 }],
    activeEventId: "ev1",
    printer: { type: "none", mediaCapacity: 36, mediaUsed: 4 },
    adminPin: "1234",
    ...over,
  };
}

async function pairBooth() {
  const { body: code } = await env.api<{ code: string }>("/api/booths/pairing-code", { method: "POST" });
  const res = await env.api<{ boothId: string; token: string }>("/api/booth/pair", { body: { code: code.code.toLowerCase(), name: "Booth 1", protocol: 1 }, auth: null });
  expect(res.status).toBe(200);
  return { ...res.body, code: code.code };
}

const sync = (token: string, body: Record<string, unknown>) =>
  env.api<any>("/api/booth/sync", { body: { protocol: 1, now: Date.now(), status: {}, results: [], ...body }, auth: token });

describe("decideSync (pure)", () => {
  const hubNow = 1_000_000;
  test("first copy from the tablet is accepted", () => {
    expect(decideSync({ rev: 0, hasSettings: false, changedMs: 0 }, { baseRev: 0, hasSettings: true, changedAt: hubNow - 5, now: hubNow }, hubNow).accept).toBe(true);
  });
  test("no settings anywhere: ask the tablet", () => {
    expect(decideSync({ rev: 0, hasSettings: false, changedMs: 0 }, { baseRev: 0, hasSettings: false, now: hubNow }, hubNow).needSettings).toBe(true);
  });
  test("hub ahead, tablet unchanged: send", () => {
    expect(decideSync({ rev: 3, hasSettings: true, changedMs: 10 }, { baseRev: 2, hasSettings: false, now: hubNow }, hubNow).send).toBe(true);
  });
  test("in step: nothing to do", () => {
    const d = decideSync({ rev: 3, hasSettings: true, changedMs: 10 }, { baseRev: 3, hasSettings: false, now: hubNow }, hubNow);
    expect(d.accept || d.send || d.needSettings).toBe(false);
  });
  test("both changed: newest wins, with the tablet clock corrected", () => {
    // Tablet clock is 1 hour behind; its edit was 10 s ago, the hub's 60 s ago → tablet wins.
    const skew = -3_600_000;
    const tabletNow = hubNow + skew;
    const d = decideSync({ rev: 5, hasSettings: true, changedMs: hubNow - 60_000 }, { baseRev: 4, hasSettings: true, changedAt: tabletNow - 10_000, now: tabletNow }, hubNow);
    expect(d.accept).toBe(true);
    expect(d.changedMs).toBe(hubNow - 10_000);
    // Hub edit newer → hub wins.
    const d2 = decideSync({ rev: 5, hasSettings: true, changedMs: hubNow - 1_000 }, { baseRev: 4, hasSettings: true, changedAt: tabletNow - 10_000, now: tabletNow }, hubNow);
    expect(d2.send).toBe(true);
  });
  test("a change time from the future is clamped to now", () => {
    const d = decideSync({ rev: 1, hasSettings: true, changedMs: 0 }, { baseRev: 1, hasSettings: true, changedAt: hubNow + 99_999, now: hubNow }, hubNow);
    expect(d.changedMs).toBe(hubNow);
  });
  test("owner saves keep the tablet's counters", () => {
    const merged = keepTabletCounters(
      { events: [{ id: "ev1", name: "Baru", sessionCount: 0, printCount: 0 }, { id: "ev2", name: "Lain" }], printer: { mediaCapacity: 400, mediaUsed: 0 } },
      tabletSettings(),
    );
    expect((merged.events as any[])[0]).toMatchObject({ name: "Baru", sessionCount: 5, printCount: 4 });
    expect((merged.events as any[])[1]).toEqual({ id: "ev2", name: "Lain" });
    expect(merged.printer).toEqual({ mediaCapacity: 400, mediaUsed: 4 });
  });
});

describe("booth API", () => {
  test("pairing: single use, wrong code refused, owner sees the booth", async () => {
    env = await createTestEnv();
    const bad = await env.api("/api/booth/pair", { body: { code: "ZZZZ-ZZZZ", name: "x" }, auth: null });
    expect(bad.status).toBe(401);

    const b = await pairBooth();
    expect(b.boothId).toStartWith("bth_");
    const again = await env.api("/api/booth/pair", { body: { code: b.code, name: "x" }, auth: null });
    expect(again.status).toBe(401);

    const state = await env.api<any>(`/api/booths/pairing-code/${b.code}`);
    expect(state.body).toEqual({ used: true, booth_id: b.boothId });
    const list = await env.api<any>("/api/booths");
    expect(list.body.booths.map((x: any) => x.name)).toEqual(["Booth 1"]);
  });

  test("owner routes need the owner; tablet routes need the booth token", async () => {
    env = await createTestEnv();
    expect((await env.api("/api/booths", { auth: null })).status).toBe(401);
    expect((await sync("not-a-token", { baseRev: 0 })).status).toBe(401);
    // The owner's token is not a booth token.
    expect((await sync(TOKEN, { baseRev: 0 })).status).toBe(401);
  });

  test("two-way settings sync, counters, conflicts and status", async () => {
    env = await createTestEnv();
    const b = await pairBooth();

    // First sync: tablet seeds the hub.
    const first = await sync(b.token, {
      baseRev: 0,
      settings: tabletSettings(),
      changedAt: Date.now(),
      status: { battery: { level: 77, charging: true }, catalogHash: "h1", catalog: { themes: [{ id: "champagne_blush", name: "Champagne Blush" }], templates: [] } },
    });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ rev: 1, accepted: true, catalogHash: "h1", actions: [] });

    let detail = await env.api<any>(`/api/booths/${b.boothId}`);
    expect(detail.body.online).toBe(true);
    expect(detail.body.status.battery.level).toBe(77);
    expect(detail.body.status.catalog).toBeUndefined();
    expect(detail.body.catalog.themes[0].id).toBe("champagne_blush");
    expect(detail.body.active_event).toEqual({ id: "ev1", name: "Ali & Siti" });

    // Owner edits in MyOfis (sends stale counters on purpose).
    const edited = tabletSettings({ events: [{ id: "ev1", name: "Ali & Siti", title: "Majlis Baru", sessionCount: 0, printCount: 0 }] });
    const save = await env.api<any>(`/api/booths/${b.boothId}/settings`, { method: "PUT", body: { settings: edited, baseRev: 1 } });
    expect(save.body).toEqual({ rev: 2 });
    // A second save on the old revision is refused.
    const stale = await env.api<any>(`/api/booths/${b.boothId}/settings`, { method: "PUT", body: { settings: edited, baseRev: 1 } });
    expect(stale.status).toBe(409);
    // A bad PIN is refused.
    const badPin = await env.api<any>(`/api/booths/${b.boothId}/settings`, { method: "PUT", body: { settings: { ...edited, adminPin: "12" }, baseRev: 2 } });
    expect(badPin.status).toBe(400);

    // Tablet picks it up, counters intact.
    const pull = await sync(b.token, { baseRev: 1 });
    expect(pull.body.rev).toBe(2);
    expect(pull.body.settings.events[0]).toMatchObject({ title: "Majlis Baru", sessionCount: 5, printCount: 4 });

    // Tablet edits later → accepted as rev 3.
    const push = await sync(b.token, { baseRev: 2, settings: tabletSettings({ resultSeconds: 12 }), changedAt: Date.now() });
    expect(push.body).toMatchObject({ rev: 3, accepted: true });
    detail = await env.api<any>(`/api/booths/${b.boothId}`);
    expect(detail.body.settings.resultSeconds).toBe(12);
    expect(detail.body.rev).toBe(3);

    // Stale tablet edit (older than the hub's) loses and gets the hub copy.
    const old = await sync(b.token, { baseRev: 2, settings: tabletSettings({ resultSeconds: 99 }), changedAt: Date.now() - 600_000 });
    expect(old.body.accepted).toBeUndefined();
    expect(old.body.settings.resultSeconds).toBe(12);
  });

  test("actions are delivered once and results recorded", async () => {
    env = await createTestEnv();
    const b = await pairBooth();
    await sync(b.token, { baseRev: 0, settings: tabletSettings(), changedAt: Date.now() });

    const bad = await env.api(`/api/booths/${b.boothId}/actions`, { body: { type: "format_disk" } });
    expect(bad.status).toBe(400);
    const a = await env.api<any>(`/api/booths/${b.boothId}/actions`, { body: { type: "test_print" } });
    expect(a.status).toBe(201);

    const s1 = await sync(b.token, { baseRev: 1 });
    expect(s1.body.actions).toEqual([{ id: a.body.id, type: "test_print", args: {} }]);
    const s2 = await sync(b.token, { baseRev: 1, results: [{ id: a.body.id, ok: false, message: "Printer tiada kertas" }] });
    expect(s2.body.actions).toEqual([]);

    const detail = await env.api<any>(`/api/booths/${b.boothId}`);
    expect(detail.body.actions[0]).toMatchObject({ type: "test_print", state: "failed", result: "Printer tiada kertas" });
  });

  test("thumbnails: JPEG only, listed for the owner, deleted with the booth", async () => {
    env = await createTestEnv();
    const b = await pairBooth();
    const post = (bytes: Uint8Array, token = b.token) =>
      freshFetch(`${env.hub.url}/api/booth/photos?eventId=ev1&sessionId=s1&takenAt=${Date.now()}`, {
        timeoutMs: 10_000,
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "image/jpeg" },
        body: bytes,
      });

    expect((await post(new TextEncoder().encode("<script>alert(1)</script>"))).status).toBe(400);
    expect((await post(JPEG, "nope")).status).toBe(401);
    const ok = await post(JPEG);
    expect(ok.status).toBe(201);

    const photos = await env.api<any>(`/api/booths/${b.boothId}/photos`);
    expect(photos.body.photos).toHaveLength(1);
    const p = photos.body.photos[0];
    expect(p).toMatchObject({ event_id: "ev1", session_id: "s1" });
    const img = await freshFetch(`${env.hub.url}/api/uploads/${p.upload_id}`, { timeoutMs: 10_000, headers: { authorization: `Bearer ${TOKEN}` } });
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/jpeg");

    const list = await env.api<any>("/api/booths");
    expect(list.body.booths[0].last_photo.upload_id).toBe(p.upload_id);

    // Remove the booth: token dies, thumbnail rows and files go.
    expect((await env.api(`/api/booths/${b.boothId}`, { method: "DELETE" })).status).toBe(200);
    expect((await sync(b.token, { baseRev: 0 })).status).toBe(401);
    const db = env.hub.hub.db;
    expect(db.select().from(uploads).where(eq(uploads.id, p.upload_id)).get()).toBeUndefined();
    expect(db.select().from(boothActions).all()).toHaveLength(0);
  });

  test("full print + share code: attached to the session, found by code, deleted with the booth", async () => {
    env = await createTestEnv();
    const b = await pairBooth();
    const post = (q: string, bytes: Uint8Array = JPEG) =>
      freshFetch(`${env.hub.url}/api/booth/photos?eventId=ev1&sessionId=s9&takenAt=${Date.now()}&${q}`, {
        timeoutMs: 10_000,
        method: "POST",
        headers: { authorization: `Bearer ${b.token}`, "content-type": "image/jpeg" },
        body: bytes,
      });

    const thumb = await post("kind=thumb&code=K7MQ2X");
    expect(thumb.status).toBe(201);
    // A resent thumbnail (lost reply) does not make a second photo.
    expect((await post("kind=thumb&code=K7MQ2X")).status).toBe(201);
    expect((await post("kind=full&code=K7MQ2X")).status).toBe(201);
    // A resent full print replaces the first one.
    expect((await post("kind=full&code=K7MQ2X")).status).toBe(201);

    const photos = await env.api<any>(`/api/booths/${b.boothId}/photos`);
    expect(photos.body.photos).toHaveLength(1);
    const p = photos.body.photos[0];
    expect(p.share_code).toBe("K7MQ2X");
    expect(p.full_upload_id).toBeTruthy();
    expect(p.full_upload_id).not.toBe(p.upload_id);
    const db = env.hub.hub.db;
    // Only the latest full print is kept: thumbnail + one full.
    expect(db.select().from(uploads).all().filter((u) => u.name.startsWith("booth-s9"))).toHaveLength(2);

    // The owner finds it by the code the guest quotes, typed loosely.
    const hit = await env.api<any>("/api/booths/share/k7m-q2x");
    expect(hit.status).toBe(200);
    expect(hit.body.photo).toMatchObject({ id: p.id, full_upload_id: p.full_upload_id });
    expect((await env.api("/api/booths/share/ZZZZZZ")).status).toBe(404);

    expect((await env.api(`/api/booths/${b.boothId}`, { method: "DELETE" })).status).toBe(200);
    expect(db.select().from(uploads).where(eq(uploads.id, p.full_upload_id)).get()).toBeUndefined();
  });

  test("error log: stored once, a repeat reopens it, only this booth's, long text shortened", async () => {
    env = await createTestEnv();
    const b = await pairBooth();
    const other = await pairBooth();
    const send = (logs: unknown[], auth: string | null = b.token) => env.api<any>("/api/booth/logs", { body: { app: { version: "1.1.0", model: "TB351FU", eventId: "ev1" }, logs }, auth });
    const entry = { id: "e1", level: "error", area: "printer", message: "Kertas habis", detail: "x".repeat(20_000), at: Date.now() - 1000, lastAt: Date.now() - 1000, count: 1 };

    expect((await send([entry], null)).status).toBe(401);
    expect((await send([entry], TOKEN)).status).toBe(401);
    expect((await send([{ ...entry, level: "root" }])).status).toBe(400);
    expect((await send([entry, { ...entry, id: "e2", level: "report", message: "Skrin hitam" }, { ...entry, id: "e3", level: "warn" }])).status).toBe(200);
    expect((await send([entry])).status).toBe(200); // resent after a lost reply

    const list = async (q = "") => (await env.api<any>(`/api/booths/${b.boothId}/logs${q}`)).body.logs as any[];
    let logs = await list();
    expect(logs).toHaveLength(3);
    const e1 = logs.find((l) => l.entry_id === "e1");
    expect(e1).toMatchObject({ app_version: "1.1.0", model: "TB351FU", count: 1, resolved_at: null });
    expect(e1.detail).toHaveLength(8000);
    expect((await env.api<any>(`/api/booths/${b.boothId}`)).body.open_logs).toBe(2);
    expect((await env.api<any>(`/api/booths/${other.boothId}/logs`)).body.logs).toEqual([]);
    expect((await env.api(`/api/booths/${b.boothId}/logs`, { auth: b.token })).status).toBe(401);

    await env.api(`/api/booths/${b.boothId}/logs/resolve`, { body: { ids: [e1.id] } });
    expect(await list()).toHaveLength(2);
    expect(await list("?all=1")).toHaveLength(3);
    await send([{ ...entry, count: 1 }]);
    expect(await list()).toHaveLength(2);
    await send([{ ...entry, count: 4, lastAt: Date.now() }]);
    logs = await list();
    expect(logs[0]).toMatchObject({ entry_id: "e1", count: 4, resolved_at: null });
    await env.api(`/api/booths/${b.boothId}/logs/resolve`, { body: {} });
    expect(await list()).toEqual([]);
  });

  test("pictures: checked by content, only for the booth they belong to, kept while in use", async () => {
    env = await createTestEnv();
    const b = await pairBooth();
    const other = await pairBooth();
    const png = (w: number, h: number) => {
      const p = new Uint8Array(40);
      p.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
      new DataView(p.buffer).setUint32(16, w);
      new DataView(p.buffer).setUint32(20, h);
      return p;
    };
    const post = async (bytes: Uint8Array, auth = TOKEN) => {
      const r = await freshFetch(`${env.hub.url}/api/booths/${b.boothId}/assets?name=frame.png`, { timeoutMs: 10_000, method: "POST", headers: { authorization: `Bearer ${auth}`, "content-type": "image/png" }, body: bytes });
      return { status: r.status, body: (await r.json()) as any };
    };
    expect((await post(new TextEncoder().encode("<svg onload=alert(1)>"))).status).toBe(400);
    expect((await post(png(20_000, 20_000))).status).toBe(400);
    expect((await post(png(100, 100), b.token)).status).toBe(401);
    const { status, body } = await post(png(1200, 1800));
    expect(status).toBe(201);
    expect(body.asset.ref).toMatch(/^myofis:bas_[a-z0-9]+\.png$/);

    const file = body.asset.ref.slice(7);
    const get = (token: string, f = file) => freshFetch(`${env.hub.url}/api/booth/assets/${f}`, { timeoutMs: 10_000, headers: { authorization: `Bearer ${token}` } });
    const got = await get(b.token);
    expect(got.status).toBe(200);
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(png(1200, 1800));
    expect((await get(other.token)).status).toBe(404);
    expect((await get("nope")).status).toBe(401);

    // In use by an event: cannot be deleted until it is taken out.
    const events = (style: object) => [{ id: "ev1", name: "Ali", style }];
    await sync(b.token, { baseRev: 0, settings: tabletSettings({ events: events({ printOverlay: body.asset.ref }) }), changedAt: Date.now() });
    const del = () => env.api(`/api/booths/${b.boothId}/assets/${body.asset.id}`, { method: "DELETE" });
    expect((await del()).status).toBe(409);
    await sync(b.token, { baseRev: 1, settings: tabletSettings({ events: events({}) }), changedAt: Date.now() });
    expect((await del()).status).toBe(200);
    expect((await get(b.token)).status).toBe(404);
    expect(env.hub.hub.db.select().from(uploads).where(eq(uploads.id, body.asset.upload_id)).get()).toBeUndefined();
  });

  test("reprint and save look carry checked arguments", async () => {
    env = await createTestEnv();
    const b = await pairBooth();
    await sync(b.token, { baseRev: 0, settings: tabletSettings(), changedAt: Date.now() });
    const act = (body: unknown) => env.api<any>(`/api/booths/${b.boothId}/actions`, { body });
    expect((await act({ type: "reprint" })).status).toBe(400);
    expect((await act({ type: "save_look", args: { name: "  " } })).status).toBe(400);
    expect((await act({ type: "reprint", args: { eventId: "ev1", sessionId: "s1" } })).status).toBe(201);
    const s = await sync(b.token, { baseRev: 1 });
    expect(s.body.actions[0]).toMatchObject({ type: "reprint", args: { eventId: "ev1", sessionId: "s1" } });
  });

  test("image headers", () => {
    expect(imageInfo(JPEG)).toBeNull(); // no size in it
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 11, 8, 0x01, 0x2c, 0x02, 0x58, 3, 0, 0]);
    expect(imageInfo(jpg)).toEqual({ ext: "jpg", width: 600, height: 300 });
    expect(imageInfo(new Uint8Array(0))).toBeNull();
  });

  test("share codes are normalised", () => {
    expect(normalizeShareCode(" k7m-q2x ")).toBe("K7MQ2X");
    expect(normalizeShareCode(undefined)).toBe("");
    expect(normalizeShareCode("<script>")).toBe("SCRIPT");
  });
});
