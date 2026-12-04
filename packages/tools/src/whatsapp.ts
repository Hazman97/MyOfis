import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { WaSendInput, isUserJid, waGapMs } from "@agent-office/shared";
import { scrubbedEnv } from "./safety.ts";
import { ToolDenied, defineTool, type ToolContext } from "./types.ts";
import { mediaDir } from "./video.ts";

/**
 * Task 071 (first part of 057): one WhatsApp linked device per runner PC, driven by a Node worker
 * (`packages/tools/whatsapp/worker.mjs`, Baileys). These tools only run as direct jobs started by the
 * owner's buttons (`wa_link`, `wa_send`); no agent is given them, and the AI runtime refuses them.
 */

const TOOLS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORKER = join(TOOLS_DIR, "whatsapp", "worker.mjs");
/** The worker stays up this long after its last use (RAM), then exits. The link itself stays saved. */
const IDLE_MS = 10 * 60_000;

/** The session folder on this PC (the bot's login keys; delete it to unlink). */
export const waAuthDir = (): string =>
  process.env.WA_AUTH_DIR || join(process.env.LOCALAPPDATA || join(homedir(), ".local", "share"), "MyOfis", "whatsapp", "bot");

/** This runner can drive WhatsApp: Node is on PATH and the worker's Baileys is installed (a repo checkout, not the one-file install). */
export function whatsappAvailable(): boolean {
  if (process.env.WA_DISABLED === "1") return false;
  return !!Bun.which("node") && existsSync(WORKER) && existsSync(join(TOOLS_DIR, "node_modules", "baileys", "package.json"));
}

type Answer = { id: number; ok: boolean; error?: string; [k: string]: unknown };
type StateEvent = { event: "state"; state: string; me?: string | null; qr?: string };

/** The running worker (one per runner process). Tests replace it with `setWaWorkerFactory`. */
export interface WaWorker {
  call(cmd: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<Answer>;
  onState(fn: (s: StateEvent) => void): () => void;
  readonly state: string;
  /** The bot's number, masked ("6012•••789"), once linked. */
  readonly me: string | null;
  close(): void;
}

class NodeWaWorker implements WaWorker {
  #proc: ReturnType<typeof Bun.spawn>;
  #next = 1;
  #waiting = new Map<number, (a: Answer) => void>();
  #listeners = new Set<(s: StateEvent) => void>();
  state = "closed";
  me: string | null = null;

  constructor(authDir: string) {
    mkdirSync(authDir, { recursive: true });
    this.#proc = Bun.spawn(["node", WORKER], {
      cwd: TOOLS_DIR,
      env: { ...scrubbedEnv(), WA_AUTH_DIR: authDir },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    void this.#read(this.#proc.stdout as ReadableStream<Uint8Array>, (line) => this.#line(line));
    void this.#read(this.#proc.stderr as ReadableStream<Uint8Array>, (line) => console.log(line));
    void this.#proc.exited.then(() => {
      this.state = "closed";
      for (const [, resolve] of this.#waiting) resolve({ id: 0, ok: false, error: "the WhatsApp worker stopped" });
      this.#waiting.clear();
      if (current === this) current = null;
    });
  }

  async #read(stream: ReadableStream<Uint8Array>, onLine: (l: string) => void) {
    const dec = new TextDecoder();
    let buf = "";
    for await (const chunk of stream) {
      buf += dec.decode(chunk, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) onLine(line);
      }
    }
  }

  #line(line: string) {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    if (msg.event === "state") {
      const ev = msg as unknown as StateEvent;
      this.state = ev.state;
      this.me = ev.state === "logged_out" ? null : (ev.me ?? this.me);
      for (const fn of this.#listeners) fn(ev);
      return;
    }
    const a = msg as unknown as Answer;
    this.#waiting.get(a.id)?.(a);
    this.#waiting.delete(a.id);
  }

  call(cmd: string, args: Record<string, unknown> = {}, timeoutMs = 60_000): Promise<Answer> {
    const id = this.#next++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        resolve({ id, ok: false, error: `WhatsApp worker did not answer "${cmd}" in ${Math.round(timeoutMs / 1000)} s` });
      }, timeoutMs);
      this.#waiting.set(id, (a) => {
        clearTimeout(timer);
        resolve(a);
      });
      const stdin = this.#proc.stdin as import("bun").FileSink;
      stdin.write(`${JSON.stringify({ id, cmd, ...args })}\n`);
      stdin.flush();
    });
  }

  onState(fn: (s: StateEvent) => void) {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  close() {
    try {
      (this.#proc.stdin as import("bun").FileSink).end();
    } catch {
      /* already closed */
    }
    setTimeout(() => this.#proc.kill(), 3_000).unref?.();
  }
}

let current: WaWorker | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let factory: () => WaWorker = () => new NodeWaWorker(waAuthDir());

/** Tests: use a fake worker. */
export function setWaWorkerFactory(f: (() => WaWorker) | null): void {
  current?.close();
  current = null;
  factory = f ?? (() => new NodeWaWorker(waAuthDir()));
}

/** The worker, started on first use; stays up IDLE_MS after the last use. */
async function worker(): Promise<WaWorker> {
  if (idleTimer) clearTimeout(idleTimer);
  if (!current) {
    current = factory();
    const started = await current.call("start", {}, 30_000);
    if (!started.ok) throw new Error(started.error ?? "WhatsApp worker failed to start");
  }
  return current;
}

function idleLater() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    current?.call("stop", {}, 5_000).finally(() => current?.close());
  }, IDLE_MS);
  idleTimer.unref?.();
}

/** Wait until the worker reports `want` (or a final state), up to `ms`. */
function waitState(w: WaWorker, want: string[], ms: number, signal: AbortSignal, onEach?: (s: StateEvent) => void): Promise<string> {
  if (want.includes(w.state)) return Promise.resolve(w.state);
  return new Promise((resolve) => {
    const done = (s: string) => {
      clearTimeout(timer);
      off();
      signal.removeEventListener("abort", onAbort);
      resolve(s);
    };
    const onAbort = () => done("cancelled");
    const timer = setTimeout(() => done(w.state), ms);
    const off = w.onState((s) => {
      onEach?.(s);
      if (want.includes(s.state)) done(s.state);
    });
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

const linkState = (s: string): string => (s === "open" ? "linked" : s === "need_pairing" ? "unlinked" : s === "logged_out" ? "logged_out" : "connecting");

export const whatsappLinkTool = defineTool({
  name: "whatsapp_link",
  description: "Link this PC to the bot's WhatsApp number with a pairing code or a QR, check the link, or unlink. Owner button only.",
  category: "notify",
  input: z.object({ action: z.enum(["status", "link", "qr", "logout"]), phone: z.string().max(20).optional() }),
  risk: () => "safe",
  describe: (i) => `WhatsApp ${i.action}`,
  async execute(input, ctx: ToolContext) {
    const report = (u: Parameters<NonNullable<ToolContext["whatsappReport"]>>[0]) => ctx.whatsappReport?.(u).catch(() => {});
    try {
      const w = await worker();
      if (input.action === "logout") {
        const r = await w.call("logout", {}, 30_000);
        await report({ state: "logged_out", me: null });
        return { ok: r.ok, summary: r.ok ? "WhatsApp unlinked" : `unlink failed: ${r.error}`, output: r };
      }
      // give a saved session a moment to come up before deciding it needs pairing
      const settled = await waitState(w, ["open", "need_pairing", "logged_out"], 20_000, ctx.signal);
      if (input.action === "status" || settled === "open") {
        const me = w.me;
        await report({ state: linkState(settled), me });
        return { ok: true, summary: `WhatsApp: ${linkState(settled)}`, output: { state: linkState(settled) } };
      }
      if (input.action === "qr") {
        const q = await w.call("qr", {}, 45_000);
        if (!q.ok) throw new Error(q.error ?? "no QR from WhatsApp");
        if (q.already) {
          await report({ state: "linked" });
          return { ok: true, summary: "WhatsApp already linked", output: { state: "linked" } };
        }
        let last = String(q.qr ?? "");
        await report({ state: "pairing", qr: last });
        ctx.emit({ type: "agent.thinking", payload: { summary: "Scan the QR: WhatsApp → Linked devices → Link a device" } });
        // WhatsApp rotates the QR about every 20 s: pass each new one to the page
        const end = await waitState(w, ["open", "logged_out"], 180_000, ctx.signal, (s) => {
          if (s.qr && s.qr !== last) {
            last = s.qr;
            void report({ state: "pairing", qr: last });
          }
        });
        if (end === "open") await report({ state: "linked", me: w.me });
        if (end !== "open") {
          await report({ state: "unlinked", error: end === "cancelled" ? "cancelled" : "the QR was not scanned in time" });
          return { ok: false, summary: "WhatsApp not linked (QR not scanned in time)", output: { state: end } };
        }
        return { ok: true, summary: "WhatsApp linked", output: { state: "linked" } };
      }
      const phone = (input.phone ?? "").replace(/\D/g, "");
      if (!phone) throw new ToolDenied("the bot's phone number is needed to link");
      const r = await w.call("pair", { phone }, 45_000);
      if (!r.ok) throw new Error(r.error ?? "pairing failed");
      if (r.already) {
        await report({ state: "linked" });
        return { ok: true, summary: "WhatsApp already linked", output: { state: "linked" } };
      }
      const code = String(r.code ?? "");
      await report({ state: "pairing", code });
      ctx.emit({ type: "agent.thinking", payload: { summary: `Pairing code ${code}: WhatsApp → Linked devices → Link with phone number` } });
      // the owner types the code on the bot phone; wait up to 3 minutes
      const end = await waitState(w, ["open", "logged_out"], 180_000, ctx.signal);
      // awaited: the hub only takes reports while this job runs
      if (end === "open") await report({ state: "linked", me: w.me });
      if (end !== "open") {
        await report({ state: "unlinked", error: end === "cancelled" ? "cancelled" : "the code was not entered in time" });
        return { ok: false, summary: "WhatsApp not linked (code not entered in time)", output: { state: end } };
      }
      return { ok: true, summary: "WhatsApp linked", output: { state: "linked" } };
    } finally {
      idleLater();
    }
  },
});

export const whatsappSendTool = defineTool({
  name: "whatsapp_send",
  description: "Send this job's finished files to the owner's own WhatsApp number(s) from the bot. Owner button only.",
  category: "notify",
  input: WaSendInput,
  risk: () => "safe",
  describe: (i) => `Send ${i.messages.length} file(s) to ${i.to.length} WhatsApp number(s)`,
  async execute(input, ctx: ToolContext) {
    // the hub builds this from the owner's list; check again here (never a group, Status or broadcast)
    for (const jid of input.to) if (!isUserJid(jid)) throw new ToolDenied("only one-to-one user chats");
    const allowed = new Set(ctx.attachments.map((a) => a.id));
    for (const m of input.messages) if (!allowed.has(m.upload_id)) throw new ToolDenied(`file ${m.upload_id} is not attached to this job`);
    try {
      const dir = mediaDir(ctx);
      const files: string[] = [];
      for (const [i, m] of input.messages.entries()) {
        const ext = extname(m.name) || (m.content_type.startsWith("video/") ? ".mp4" : "");
        const dest = join(dir, `wa-${i + 1}${ext}`);
        await ctx.downloadAttachment(m.upload_id, dest);
        files.push(dest);
      }
      const w = await worker();
      const state = await waitState(w, ["open", "need_pairing", "logged_out"], 45_000, ctx.signal);
      if (state !== "open") {
        await ctx.whatsappReport?.({ state: linkState(state) }).catch(() => {});
        throw new Error(state === "need_pairing" || state === "logged_out" ? "WhatsApp is not linked: link it in Settings → WhatsApp" : `WhatsApp is not connected (${state})`);
      }
      const sent: { to: string; name: string; ok: boolean; error?: string }[] = [];
      let first = true;
      for (const [i, m] of input.messages.entries()) {
        for (const to of input.to) {
          if (ctx.signal.aborted) throw ctx.signal.reason;
          if (!first) await Bun.sleep(waGapMs());
          first = false;
          const r = await w.call("send", { to, kind: m.kind, path: files[i], caption: m.caption, mimetype: m.content_type, fileName: m.name }, 10 * 60_000);
          sent.push({ to, name: m.name, ok: r.ok, ...(r.ok ? {} : { error: r.error }) });
          ctx.emit({ type: "agent.thinking", payload: { summary: `WhatsApp ${sent.length}/${input.messages.length * input.to.length}: ${m.name} ${r.ok ? "✓" : `✗ ${r.error}`}` } });
        }
      }
      const failed = sent.filter((s) => !s.ok);
      if (failed.length === sent.length) throw new Error(`WhatsApp send failed: ${failed[0]?.error ?? "unknown"}`);
      return {
        ok: true,
        summary: failed.length ? `sent ${sent.length - failed.length} of ${sent.length} to WhatsApp` : `sent ${sent.length} to WhatsApp`,
        output: { sent: sent.length - failed.length, failed: failed.length, errors: failed.map((f) => `${f.name}: ${f.error}`) },
      };
    } finally {
      idleLater();
    }
  },
});
