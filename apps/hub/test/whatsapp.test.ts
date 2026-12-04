import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUTTON_ONLY_TOOLS, setWaWorkerFactory, type WaWorker } from "@agent-office/tools";
import { uploads, settings } from "../src/db/schema.ts";
import { createTestEnv, waitFor, type TestEnv } from "./helpers.ts";
import { startFakeTelegram, type FakeTelegram } from "./fakeTelegram.ts";

let env: TestEnv | null = null;
let tg: FakeTelegram | null = null;
afterEach(async () => {
  setWaWorkerFactory(null);
  await env?.close();
  env = null;
  tg?.stop();
  tg = null;
});

/** A WhatsApp worker that never talks to WhatsApp: records sends, plays the pairing dance. */
class FakeWorker implements WaWorker {
  state = "connecting";
  me: string | null = null;
  sent: Record<string, unknown>[] = [];
  failSends = false;
  failPair = false;
  #listeners = new Set<(s: { event: "state"; state: string; me?: string | null; qr?: string }) => void>();
  scanAfterMs = 900;
  pairCalls = 0;
  constructor(private readonly linked: boolean) {}
  #set(state: string, me: string | null = this.me, qr?: string) {
    this.state = state;
    this.me = me;
    for (const fn of this.#listeners) fn({ event: "state", state, me, ...(qr ? { qr } : {}) });
  }
  async call(cmd: string, args: Record<string, unknown> = {}) {
    if (cmd === "start") {
      setTimeout(() => (this.linked ? this.#set("open", "6011•••999") : this.#set("need_pairing")), 20);
      return { id: 1, ok: true };
    }
    if (cmd === "qr") {
      // WhatsApp rotates the QR, then the owner scans it
      setTimeout(() => this.#set("need_pairing", null, "2@second-qr"), 300);
      setTimeout(() => this.#set("open", "6011•••999"), this.scanAfterMs);
      return { id: 6, ok: true, qr: "2@first-qr" };
    }
    if (cmd === "pair") {
      this.pairCalls++;
      if (this.failPair) return { id: 2, ok: false, error: "Connection Closed" };
      // the owner types the code on the bot phone a moment later
      setTimeout(() => this.#set("open", "6011•••999"), 300);
      return { id: 2, ok: true, code: "ABCD1234" };
    }
    if (cmd === "send") {
      this.sent.push(args);
      return this.failSends ? { id: 3, ok: false, error: "not connected (closed)" } : { id: 3, ok: true, message_id: "m1" };
    }
    if (cmd === "logout") {
      this.#set("logged_out", null);
      return { id: 4, ok: true };
    }
    return { id: 5, ok: true };
  }
  onState(fn: (s: { event: "state"; state: string; me?: string | null; qr?: string }) => void) {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }
  close() {}
}

/** Like waitFor, for async checks (HTTP). */
async function poll<T>(fn: () => Promise<T | null>, ms: number, label: string): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(100);
  }
}

/** A finished video in the owner's room (as Video HD would leave it). */
function addVideo(e: TestEnv, name: string, opts: { run_id?: string | null; size?: number } = {}): string {
  const id = `up_${name.replace(/\W/g, "")}_${Math.random().toString(36).slice(2, 8)}`;
  const filesDir = join(e.dir, "files");
  const rel = join("uploads", `${id}.mp4`);
  mkdirSync(join(filesDir, "uploads"), { recursive: true });
  const bytes = new Uint8Array(opts.size ?? 2048).fill(7);
  writeFileSync(join(filesDir, rel), bytes);
  e.hub.hub.db.insert(uploads).values({ id, workspace_id: "owner", name, content_type: "video/mp4", size: bytes.length, path: rel, run_id: opts.run_id ?? null }).run();
  return id;
}

describe("WhatsApp to me (task 071)", () => {
  test("numbers are normalised, capped at 3, and the bot's own number is refused as a recipient", async () => {
    env = await createTestEnv();
    const saved = await env.api("/api/whatsapp/settings", { method: "PUT", body: { numbers: ["012-345 6789", "+60123456789", "0198765432"] } });
    expect(saved.status).toBe(200);
    expect(saved.body.settings.numbers).toEqual(["60123456789", "60198765432"]);
    expect((await env.api("/api/whatsapp/settings", { method: "PUT", body: { numbers: ["hello"] } })).status).toBe(400);
    expect((await env.api("/api/whatsapp/settings", { method: "PUT", body: { numbers: ["0111", "0122", "0133", "0144"] } })).status).toBe(400);
    // linking one of the owner's own numbers as the bot is refused
    expect((await env.api("/api/whatsapp/link", { body: { phone: "0123456789" } })).status).toBe(400);
    const view = await env.api("/api/whatsapp");
    expect(view.body.numbers.map((n: { masked: string }) => n.masked)).toEqual(["+6012•••789", "+6019•••432"]);
    expect(view.body.status.state).toBe("unlinked");
  });

  test("sending needs a number first; the AI runtime never gets the button tools", async () => {
    env = await createTestEnv();
    const id = addVideo(env, "promo.mp4");
    const r = await env.api("/api/whatsapp/send", { body: { upload_ids: [id] } });
    expect(r.status).toBe(409);
    expect(String(r.body.error)).toContain("number");
    expect([...BUTTON_ONLY_TOOLS].sort()).toEqual(["whatsapp_link", "whatsapp_send"]);
  });

  test("link with a pairing code: the code shows in Settings, then linked", async () => {
    const fake = new FakeWorker(false);
    setWaWorkerFactory(() => fake);
    env = await createTestEnv();
    await env.pairRunner("main-pc", { programs: ["whatsapp", "ffmpeg", "node"] });
    const r = await env.api("/api/whatsapp/link", { body: { phone: "011-1222 3999" } });
    expect(r.status).toBe(201);
    const pairing = await poll(async () => {
      const v = await env!.api("/api/whatsapp");
      return v.body.status.code === "ABCD1234" || v.body.status.state === "linked" ? v.body.status : null;
    }, 8000, "pairing code");
    expect(["pairing", "linked"]).toContain(pairing.state);
    const linked = await poll(async () => {
      const v = await env!.api("/api/whatsapp");
      return v.body.status.state === "linked" ? v.body.status : null;
    }, 8000, "linked");
    expect(linked.me).toBe("6011•••999");
    expect(linked.code).toBeNull();
  }, 20_000);

  test("send: one video to the owner's number as a video message; rate limit answers 429", async () => {
    const fake = new FakeWorker(true);
    setWaWorkerFactory(() => fake);
    env = await createTestEnv();
    await env.pairRunner("main-pc", { programs: ["whatsapp", "ffmpeg", "node"] });
    await env.api("/api/whatsapp/settings", { method: "PUT", body: { numbers: ["0123456789"] } });
    const id = addVideo(env, "status-cut.mp4");
    const r = await env.api("/api/whatsapp/send", { body: { upload_ids: [id] } });
    expect(r.status).toBe(201);
    const jobId = r.body.job.id as string;
    const done = await poll(async () => {
      const s = await env!.api(`/api/whatsapp/jobs/${jobId}`);
      return s.body.status === "done" || s.body.status === "failed" ? s.body : null;
    }, 10_000, "send job");
    expect(done.status).toBe("done");
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({ to: "60123456789@s.whatsapp.net", kind: "video", caption: "status-cut.mp4", mimetype: "video/mp4" });
    expect(String(fake.sent[0]!.path)).toEndWith(".mp4");

    // 20 an hour: fill the log, then one more is refused before any job is made
    env.hub.hub.db
      .insert(settings)
      .values({ key: "wa.sent_log", value: Array.from({ length: 20 }, () => Date.now()) })
      .onConflictDoUpdate({ target: settings.key, set: { value: Array.from({ length: 20 }, () => Date.now()) } })
      .run();
    const limited = await env.api("/api/whatsapp/send", { body: { upload_ids: [id] } });
    expect(limited.status).toBe(429);
    expect(String(limited.body.error)).toContain("sejam");
  }, 20_000);

  test("files of another room or unknown ids are refused", async () => {
    env = await createTestEnv();
    await env.api("/api/whatsapp/settings", { method: "PUT", body: { numbers: ["0123456789"] } });
    expect((await env.api("/api/whatsapp/send", { body: { upload_ids: ["nope"] } })).status).toBe(404);
    expect((await env.api("/api/whatsapp/send", { body: {} })).status).toBe(400);
  });

  test("auto-send after Video HD: only chosen targets, only once per run", async () => {
    env = await createTestEnv();
    const wa = env.hub.hub.whatsapp;
    wa.saveSettings({ numbers: ["0123456789"], auto: { enabled: true, targets: ["whatsapp_status"] } });
    const count = () => wa.recentJobs().filter((j) => j.type === "wa_send").length;
    addVideo(env, "story_1.mp4", { run_id: "run_hd1" });
    addVideo(env, "story_2.mp4", { run_id: "run_hd1" });
    wa.autoAfterHd("run_hd1", { id: "job_hd1", workspace_id: "owner", input: { target: "whatsapp_status" } });
    expect(count()).toBe(1);
    const job = wa.recentJobs()[0]!;
    expect(job.source_job_id).toBe("job_hd1");
    // the same run again: nothing new
    wa.autoAfterHd("run_hd1", { id: "job_hd1", workspace_id: "owner", input: { target: "whatsapp_status" } });
    expect(count()).toBe(1);
    // a target the owner did not pick
    addVideo(env, "tiktok.mp4", { run_id: "run_hd2" });
    wa.autoAfterHd("run_hd2", { id: "job_hd2", workspace_id: "owner", input: { target: "tiktok" } });
    expect(count()).toBe(1);
  });

  test("link by QR: each new QR reaches the page, then linked; no phone number needed", async () => {
    const fake = new FakeWorker(false);
    fake.scanAfterMs = 2500;
    setWaWorkerFactory(() => fake);
    env = await createTestEnv();
    await env.pairRunner("main-pc", { programs: ["whatsapp", "ffmpeg", "node"] });
    const r = await env.api("/api/whatsapp/link", { body: { method: "qr" } });
    expect(r.status).toBe(201);
    const second = await poll(async () => {
      const v = await env!.api("/api/whatsapp");
      return v.body.status.qr === "2@second-qr" ? v.body.status : null;
    }, 8000, "rotated QR");
    expect(second.state).toBe("pairing");
    const linked = await poll(async () => {
      const v = await env!.api("/api/whatsapp");
      return v.body.status.state === "linked" ? v.body.status : null;
    }, 8000, "linked");
    expect(linked.qr).toBeNull();
    expect(linked.me).toBe("6011•••999");
  }, 20_000);

  test("a second link request cancels the first, and the first cannot overwrite the new status", async () => {
    const fake = new FakeWorker(false);
    fake.scanAfterMs = 60_000;
    setWaWorkerFactory(() => fake);
    env = await createTestEnv();
    await env.pairRunner("main-pc", { programs: ["whatsapp", "ffmpeg", "node"] });
    const first = await env.api("/api/whatsapp/link", { body: { method: "qr" } });
    await poll(async () => ((await env!.api("/api/whatsapp")).body.status.qr ? true : null), 8000, "first QR");
    const second = await env.api("/api/whatsapp/link", { body: { phone: "011-1222 3999" } });
    expect(second.status).toBe(201);
    const j1 = await poll(async () => {
      const s = await env!.api(`/api/whatsapp/jobs/${first.body.job.id}`);
      return s.body.status === "cancelled" ? s.body : null;
    }, 8000, "first job cancelled");
    expect(j1.status).toBe("cancelled");
    const st = await poll(async () => {
      const v = await env!.api("/api/whatsapp");
      return v.body.status.code === "ABCD1234" || v.body.status.state === "linked" ? v.body.status : null;
    }, 8000, "second request's code");
    expect(st.error).toBeNull();
    // the replaced QR request ended, but it must not have reset the new request's status
    await Bun.sleep(500);
    const now = (await env.api("/api/whatsapp")).body.status;
    expect(["pairing", "linked"]).toContain(now.state);
  }, 25_000);

  test("pairing fails: the page stops saying 'connecting' and shows why", async () => {
    const fake = new FakeWorker(false);
    fake.failPair = true;
    setWaWorkerFactory(() => fake);
    env = await createTestEnv();
    await env.pairRunner("main-pc", { programs: ["whatsapp", "ffmpeg", "node"] });
    const r = await env.api("/api/whatsapp/link", { body: { phone: "011-1222 3999" } });
    expect(r.status).toBe(201);
    expect((await env.api("/api/whatsapp")).body.status.state).toBe("connecting");
    const st = await poll(async () => {
      const v = await env!.api("/api/whatsapp");
      return v.body.status.state !== "connecting" ? v.body.status : null;
    }, 10_000, "status after failed pairing");
    expect(st.state).toBe("unlinked");
    expect(String(st.error)).toContain("Connection Closed");
    expect(st.code).toBeNull();
  }, 20_000);

  test("WhatsApp fails: the files go to Telegram instead, with the reason", async () => {
    tg = startFakeTelegram();
    const fake = new FakeWorker(true);
    fake.failSends = true;
    setWaWorkerFactory(() => fake);
    env = await createTestEnv({}, { telegramApiBase: tg.url });
    await env.api("/api/settings/integrations/telegram", { method: "PUT", body: { token: tg.token, chat_id: "777001" } });
    await env.pairRunner("main-pc", { programs: ["whatsapp", "ffmpeg", "node"] });
    await env.api("/api/whatsapp/settings", { method: "PUT", body: { numbers: ["0123456789"] } });
    const id = addVideo(env, "fallback.mp4");
    const r = await env.api("/api/whatsapp/send", { body: { upload_ids: [id] } });
    const jobId = r.body.job.id as string;
    const failed = await poll(async () => {
      const s = await env!.api(`/api/whatsapp/jobs/${jobId}`);
      return s.body.status === "failed" ? s.body : null;
    }, 10_000, "failed job");
    expect(String(failed.error)).toContain("WhatsApp send failed");
    const video = await waitFor(() => tg!.sent.find((s) => s.method === "sendVideo"), 8000, "telegram video");
    expect(String(video.body.caption)).toContain("WhatsApp tak dapat hantar");
  }, 20_000);
});
