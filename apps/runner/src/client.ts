import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { arch, platform } from "node:os";
import { join } from "node:path";
import {
  HEARTBEAT_INTERVAL_MS,
  HubToRunner,
  freshFetch,
  PROTOCOL_VERSION,
  parseMessage,
  type RunAssignment,
  type RunnerRunMessage,
  type RunnerToHub,
  UPLOAD_PART_BYTES,
  type RenderInfo,
  DIRECT_JOBS,
} from "@agent-office/shared";
import { aiSdkRuntime } from "./runtimes/aiSdk.ts";
import { mockRuntime } from "./runtimes/mock.ts";
import { directRuntime } from "./runtimes/direct.ts";
import {
  TOOL_REGISTRY,
  comfyInstalled,
  currentWaWorker,
  ensureWaWorker,
  listPhotoSubfolders,
  onWaWorkerStart,
  openPhotoFolderOnHost,
  rememberWaAllowlist,
  hyperframesBinary,
  openchatcutToken,
  setWaKeepAlive,
  stopComfy,
  whatsappAvailable,
  whisperBinary,
  type ApprovalRequest,
  type ConsultAnswer,
  type WaWorker,
} from "@agent-office/tools";
import { RunError, type AgentRuntime } from "./runtimes/types.ts";
import { resolveOpenCode } from "./opencode/binary.ts";
import { opencodeRuntime } from "./opencode/runtime.ts";
import { describeError } from "./runtimes/errors.ts";
import { createWorkspace } from "./workspace.ts";

export const RUNNER_VERSION = "0.2.0";

/** Mock echo models skip the LLM entirely; everything else (incl. `mock-script`) runs the AI SDK tool loop. */
export const pickRuntime = (a: RunAssignment): AgentRuntime => {
  // the Video Studio's "Render again": run video_edit with the owner's plan, no LLM
  if (DIRECT_JOBS[a.job.type]) return directRuntime;
  // feature notes are a short text job: never spin up OpenCode for them
  if (a.agent.config.runtime === "opencode" && a.job.type !== "feature_note") return opencodeRuntime;
  return a.provider.kind === "mock" && a.agent.model !== "mock-script" ? mockRuntime : aiSdkRuntime;
};

type Unsequenced<T> = T extends unknown ? Omit<T, "seq" | "run_id"> : never;

interface ActiveRun {
  abort: AbortController;
  seq: number;
  /** Sent but not yet acked by the hub; re-sent after reconnect. */
  outbox: Map<number, RunnerRunMessage>;
  ackWaiters: Map<number, (result: { ok: boolean; error?: string }) => void>;
  done: boolean;
}

export interface RunnerClientOptions {
  hubUrl: string;
  token: string;
  name: string;
  workspacesDir: string;
  /** Runner-private data folder (screenshot baselines). Never inside a workspace. */
  dataDir?: string;
  maxConcurrentRuns?: number;
  /** Sent with every request to the hub (e.g. Cloudflare Access service token headers). */
  extraHeaders?: Record<string, string>;
  /** Override runtime selection (tests). */
  pickRuntime?: (a: RunAssignment) => AgentRuntime;
  /** Called when another runner with the same token replaced this one (the process may exit). */
  onReplaced?: () => void;
  /** Override the programs this runner reports (tests). */
  programs?: string[];
  /** Override the tools this runner reports (tests: an out-of-date runner). */
  tools?: string[];
  log?: (msg: string) => void;
}

/**
 * Dials OUT to the hub (no inbound ports), keeps the connection alive, and
 * executes assigned runs. Every run message carries a per-run sequence number
 * and stays in an outbox until the hub acks it, so a dropped connection never
 * loses events.
 */
export class RunnerClient {
  readonly #opts: RunnerClientOptions;
  readonly #runs = new Map<string, ActiveRun>();
  /** approval_id -> waiting tool call. */
  readonly #approvals = new Map<string, { runId: string; resolve: (ok: boolean) => void }>();
  readonly #consults = new Map<string, { runId: string; resolve: (a: ConsultAnswer) => void }>();
  #ws: WebSocket | null = null;
  #ready = false;
  #stopped = false;
  #backoff = 1000;
  #heartbeat: ReturnType<typeof setInterval> | null = null;
  #reconnect: ReturnType<typeof setTimeout> | null = null;
  readonly #log: (msg: string) => void;
  /** Resolves each time the hub sends `welcome`. */
  #onWelcome: (() => void) | null = null;
  #waWorkerRef: WaWorker | null = null;
  #waUnsubMsg: (() => void) | null = null;
  #waUnsubState: (() => void) | null = null;
  #waUnsubStart: (() => void) | null = null;

  constructor(opts: RunnerClientOptions) {
    this.#opts = opts;
    this.#log = opts.log ?? ((m) => console.log(`[runner] ${m}`));
  }

  get activeRunIds(): string[] {
    return [...this.#runs.keys()];
  }

  start(): Promise<void> {
    this.#stopped = false;
    // a worker started by anything (071 send, a revive after a crash) gets the Kutipan message bridge
    this.#waUnsubStart ??= onWaWorkerStart((w) => this.#attachWaBridge(w));
    const welcomed = new Promise<void>((resolve) => (this.#onWelcome = resolve));
    this.#connect();
    return welcomed;
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    if (this.#reconnect) clearTimeout(this.#reconnect);
    if (this.#heartbeat) clearInterval(this.#heartbeat);
    for (const r of this.#runs.values()) r.abort.abort(new Error("runner stopping"));
    this.#ws?.close(1000, "runner stopping");
    this.#ws = null;
    this.#waUnsubMsg?.();
    this.#waUnsubState?.();
    this.#waUnsubMsg = null;
    this.#waUnsubState = null;
    this.#waWorkerRef = null;
    this.#waUnsubStart?.();
    this.#waUnsubStart = null;
    setWaKeepAlive(false);
    await stopComfy();
  }

  /** Drop the socket without stopping (tests: simulate a network blip). */
  dropConnection(): void {
    this.#ws?.close(4999, "simulated drop");
  }

  #connect(): void {
    const url = new URL("/ws/runner", this.#opts.hubUrl);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    // Bun's WebSocket accepts headers; the token never goes in the URL.
    const ws = new WebSocket(url.toString(), { headers: { ...this.#opts.extraHeaders, Authorization: `Bearer ${this.#opts.token}` } } as never);
    this.#ws = ws;

    ws.onopen = () => {
      this.#backoff = 1000;
      this.#sendRaw({
        type: "hello",
        protocol: PROTOCOL_VERSION,
        name: this.#opts.name,
        version: RUNNER_VERSION,
        capabilities: {
          os: platform(),
          arch: arch(),
          runtimes: [mockRuntime.id, aiSdkRuntime.id, directRuntime.id, ...(resolveOpenCode() ? [opencodeRuntime.id] : [])],
          max_concurrent_runs: this.#opts.maxConcurrentRuns ?? 1,
          programs: this.#opts.programs ?? detectPrograms(),
          tools: this.#opts.tools ?? Object.keys(TOOL_REGISTRY),
        },
        active_runs: this.activeRunIds,
      });
    };
    ws.onmessage = (ev) => this.#handle(String(ev.data));
    ws.onclose = (ev) => {
      // an old socket closing after we already reconnected: nothing to do
      if (this.#ws !== ws) return;
      this.#ws = null;
      this.#ready = false;
      if (this.#heartbeat) clearInterval(this.#heartbeat);
      this.#heartbeat = null;
      if (this.#stopped) return;
      if (ev.code === 4003) {
        this.#log("hub revoked this runner's token; pair again with a new PAIRING_CODE");
        this.#stopped = true;
        return;
      }
      // another runner process with the same token took over (e.g. `bun run dev` plus `bun run dev:runner`):
      // step aside instead of kicking each other off forever
      if (ev.code === 4000) {
        this.#log("another runner with this token is connected now, so this one stops. Run only one runner per token (bun run dev already starts one).");
        this.stop();
        this.#opts.onReplaced?.();
        return;
      }
      this.#log(`disconnected (${ev.code} ${ev.reason || ""}), retrying in ${this.#backoff / 1000}s`);
      this.#reconnect = setTimeout(() => this.#connect(), this.#backoff);
      this.#backoff = Math.min(this.#backoff * 2, 30_000);
    };
    ws.onerror = () => {
      /* onclose follows and handles retry */
    };
  }

  #handle(raw: string): void {
    const msg = parseMessage(HubToRunner, raw);
    if (!msg) return this.#log("dropped invalid message from hub");
    switch (msg.type) {
      case "welcome": {
        this.#ready = true;
        this.#log(`connected to hub as ${msg.runner_id}`);
        this.#heartbeat = setInterval(
          () => this.#sendRaw({ type: "heartbeat", active_runs: this.activeRunIds }),
          msg.heartbeat_interval_ms || HEARTBEAT_INTERVAL_MS,
        );
        // Re-send anything the hub has not acked yet, in order.
        for (const run of this.#runs.values()) {
          for (const m of [...run.outbox.values()].sort((a, b) => a.seq - b.seq)) this.#sendRaw(m);
        }
        // A decision may have been sent while we were offline.
        if (this.#approvals.size) this.#sendRaw({ type: "approval.poll", approval_ids: [...this.#approvals.keys()] });
        // 057-review-4 H1: Hub restart clears in-memory #waRunnerStates while runner+worker stay alive.
        // Report the live worker's current state on every reconnect so /incoming is accepted immediately.
        const activeWa = this.#waWorkerRef ?? currentWaWorker();
        if (activeWa) {
          this.#attachWaBridge(activeWa);
          if (activeWa.state === "open") {
            void this.#postWaHub("/api/runner/kutipan/state", { state: "open" }, 15_000);
          } else if (activeWa.state === "logged_out") {
            void this.#postWaHub("/api/runner/kutipan/state", { state: "logged_out", deliberate: false }, 15_000);
          }
        }
        this.#onWelcome?.();
        this.#onWelcome = null;
        return;
      }
      case "run.assign":
        void this.#execute(msg.assignment);
        return;
      case "run.cancel": {
        const run = this.#runs.get(msg.run_id);
        if (run && !run.done) {
          this.#log(`cancelling ${msg.run_id}`);
          run.abort.abort(new Error("cancelled by hub"));
        }
        return;
      }
      case "ack": {
        const run = this.#runs.get(msg.run_id);
        if (!run) return;
        for (const seq of run.outbox.keys()) if (seq <= msg.seq) run.outbox.delete(seq);
        for (const [seq, resolve] of run.ackWaiters) {
          if (seq <= msg.seq) {
            run.ackWaiters.delete(seq);
            const err = seq === msg.seq ? msg.error : undefined;
            resolve(err ? { ok: false, error: err } : { ok: true });
          }
        }
        if (run.done && run.outbox.size === 0) this.#runs.delete(msg.run_id);
        return;
      }
      case "consult.answer": {
        const waiting = this.#consults.get(msg.consult_id);
        if (!waiting || waiting.runId !== msg.run_id) return;
        this.#consults.delete(msg.consult_id);
        waiting.resolve({ ok: msg.ok, answer: msg.answer, ...(msg.error ? { error: msg.error } : {}) });
        return;
      }
      case "approval.decision": {
        const waiting = this.#approvals.get(msg.approval_id);
        if (!waiting || waiting.runId !== msg.run_id) return;
        this.#approvals.delete(msg.approval_id);
        this.#log(`approval ${msg.approval_id}: ${msg.decision}`);
        waiting.resolve(msg.decision === "approved");
        return;
      }
      case "kutipan.cmd":
        void this.#handleKutipanCmd(msg.req_id, msg.cmd, msg.args);
        return;
      case "photo.cmd":
        void this.#handlePhotoCmd(msg.req_id, msg.cmd, msg.args);
        return;
      case "error":
        this.#log(`hub error: ${msg.message}`);
        return;
    }
  }

  async #postWaHub(path: string, payload: unknown, timeoutMs: number): Promise<void> {
    const base = this.#opts.hubUrl.replace(/\/$/, "");
    const headers = {
      "content-type": "application/json",
      authorization: `Bearer ${this.#opts.token}`,
      ...this.#opts.extraHeaders,
    };
    const delays = [500, 1500, 3000];
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        const res = await freshFetch(`${base}${path}`, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
          timeoutMs,
        });
        if (res.ok) return;
        this.#log(`kutipan forward ${path} returned HTTP ${res.status}`);
        // Do not retry 4xx client errors
        if (res.status >= 400 && res.status < 500) return;
      } catch (e) {
        this.#log(`kutipan forward ${path} failed (attempt ${attempt + 1}): ${(e as Error).message}`);
      }
      const wait = delays[attempt];
      if (wait !== undefined && !this.#stopped) await Bun.sleep(wait);
    }
  }

  #attachWaBridge(w: WaWorker): void {
    if (this.#waWorkerRef === w) return;
    this.#waUnsubMsg?.();
    this.#waUnsubState?.();
    this.#waWorkerRef = w;
    this.#waUnsubMsg = w.onMessage
      ? w.onMessage((ev) => {
          void this.#postWaHub("/api/runner/kutipan/incoming", ev, 95_000);
        })
      : null;
    let alertedLogout = false;
    this.#waUnsubState = w.onState((ev) => {
      if (ev.state === "logged_out") {
        if (!ev.deliberate && !alertedLogout) {
          alertedLogout = true;
          void this.#postWaHub("/api/runner/kutipan/state", { state: "logged_out", deliberate: false }, 15_000);
        } else if (ev.deliberate) {
          void this.#postWaHub("/api/runner/kutipan/state", { state: "logged_out", deliberate: true }, 15_000);
        }
      } else if (ev.state === "open") {
        alertedLogout = false;
        void this.#postWaHub("/api/runner/kutipan/state", { state: "open" }, 15_000);
      }
    });
    // 057-review-3 #1: If worker is already open when attached (e.g. after reconnect), report open immediately
    if (w.state === "open") {
      void this.#postWaHub("/api/runner/kutipan/state", { state: "open" }, 15_000);
    }
  }

  async #handleKutipanCmd(
    reqId: string,
    cmd: "set_allowlist" | "groups" | "send_text" | "edit_text" | "react" | "pin" | "keep_alive",
    args: Record<string, unknown>,
  ): Promise<void> {
    try {
      if (cmd === "keep_alive") {
        const enabled = Boolean(args.enabled);
        setWaKeepAlive(enabled);
        if (enabled) {
          const w = await ensureWaWorker();
          this.#attachWaBridge(w);
        }
        this.#sendRaw({ type: "kutipan.res", req_id: reqId, ok: true, data: { enabled } });
        return;
      }
      // the allow-list is remembered and replayed into any worker that starts; it never starts one by itself
      // (a hub sync on every reconnect used to start the bot session even with no collection enabled)
      if (cmd === "set_allowlist") {
        rememberWaAllowlist(args);
        const running = currentWaWorker();
        const ans: { ok: boolean; error?: string } = running ? await running.call(cmd, args, 25_000) : { ok: true };
        this.#sendRaw({ type: "kutipan.res", req_id: reqId, ok: ans.ok, data: ans, ...(ans.error ? { error: ans.error } : {}) });
        return;
      }
      const w = await ensureWaWorker();
      this.#attachWaBridge(w);
      const ans = await w.call(cmd, args, 25_000);
      this.#sendRaw({
        type: "kutipan.res",
        req_id: reqId,
        ok: ans.ok,
        data: ans,
        ...(ans.error ? { error: ans.error } : {}),
      });
    } catch (e) {
      this.#sendRaw({
        type: "kutipan.res",
        req_id: reqId,
        ok: false,
        error: (e as Error).message,
      });
    }
  }

  async #handlePhotoCmd(
    reqId: string,
    cmd: "list_folders" | "open_folder",
    args: Record<string, unknown>,
  ): Promise<void> {
    try {
      const photoFolder = typeof args.photo_folder === "string" ? args.photo_folder : "";
      if (cmd === "list_folders") {
        const res = listPhotoSubfolders(photoFolder);
        this.#sendRaw({ type: "photo.res", req_id: reqId, ok: true, data: res });
        return;
      }
      const targetPath = typeof args.folder === "string" ? args.folder : "";
      const res = openPhotoFolderOnHost(photoFolder, targetPath);
      if (res.ok) {
        this.#sendRaw({ type: "photo.res", req_id: reqId, ok: true, data: { opened: res.opened } });
      } else {
        this.#sendRaw({ type: "photo.res", req_id: reqId, ok: false, status: res.status, error: res.error });
      }
    } catch (e) {
      this.#sendRaw({
        type: "photo.res",
        req_id: reqId,
        ok: false,
        status: 400,
        error: (e as Error).message,
      });
    }
  }

  #sendRaw(msg: RunnerToHub): void {
    if (this.#ws?.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify(msg));
  }

  #sendRun(runId: string, body: Unsequenced<RunnerRunMessage>): number | null {
    const run = this.#runs.get(runId);
    if (!run) return null;
    const msg = { ...body, run_id: runId, seq: run.seq++ } as RunnerRunMessage;
    run.outbox.set(msg.seq, msg);
    if (this.#ready) this.#sendRaw(msg);
    return msg.seq;
  }

  #sendRunAck(runId: string, body: Unsequenced<RunnerRunMessage>): Promise<{ ok: boolean; error?: string }> {
    const run = this.#runs.get(runId);
    if (!run) return Promise.resolve({ ok: false, error: "run not active" });
    return new Promise((resolve) => {
      const seq = this.#sendRun(runId, body);
      if (seq === null) return resolve({ ok: false, error: "run not active" });
      const timer = setTimeout(() => {
        run.ackWaiters.delete(seq);
        resolve({ ok: false, error: "hub ack timeout" });
      }, 15_000);
      run.ackWaiters.set(seq, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
    });
  }

  async #upload(runId: string, name: string, data: Uint8Array, contentType: string): Promise<string> {
    const url = new URL(`/api/runner/artifacts/${encodeURIComponent(runId)}/${encodeURIComponent(name)}`, this.#opts.hubUrl);
    const res = await freshFetch(url, {
      method: "POST",
      timeoutMs: 60_000,
      headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}`, "content-type": contentType },
      body: data,
    });
    if (!res.ok) throw new Error(`artifact upload failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    return ((await res.json()) as { path: string }).path;
  }

  async #search(runId: string, query: string, allAgents: boolean) {
    const res = await freshFetch(new URL("/api/runner/search", this.#opts.hubUrl), {
      method: "POST",
      timeoutMs: 20_000,
      headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}`, "content-type": "application/json" },
      body: JSON.stringify({ run_id: runId, query, all_agents: allAgents }),
    });
    if (!res.ok) throw new Error(`search failed (${res.status})`);
    return ((await res.json()) as { results: Awaited<ReturnType<import("@agent-office/tools").ToolContext["searchSessions"]>> }).results;
  }

  async #siteData(runId: string, projectId: string, resource: string, params: Record<string, string>): Promise<unknown> {
    const res = await freshFetch(new URL("/api/runner/site-data", this.#opts.hubUrl), {
      method: "POST",
      timeoutMs: 45_000,
      headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}`, "content-type": "application/json" },
      body: JSON.stringify({ run_id: runId, project_id: projectId, resource, params }),
    });
    const body = (await res.json().catch(() => ({}))) as { data?: unknown; error?: string };
    if (!res.ok) throw new Error(body.error ?? `site data failed (${res.status})`);
    return body.data;
  }

  async #webPost(runId: string, action: string, draftId: string, edits: Record<string, unknown>): Promise<unknown> {
    const res = await freshFetch(new URL("/api/runner/web-post", this.#opts.hubUrl), {
      method: "POST",
      timeoutMs: 90_000,
      headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}`, "content-type": "application/json" },
      body: JSON.stringify({ run_id: runId, action, draft_id: draftId, edits }),
    });
    const body = (await res.json().catch(() => ({}))) as { draft?: unknown; error?: string };
    if (!res.ok) throw new Error(body.error ?? `website change failed (${res.status})`);
    return body.draft;
  }

  async #gmail(runId: string, action: string, params: Record<string, unknown>): Promise<unknown> {
    const res = await freshFetch(new URL("/api/runner/gmail", this.#opts.hubUrl), {
      method: "POST",
      timeoutMs: 30_000,
      headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}`, "content-type": "application/json" },
      body: JSON.stringify({ run_id: runId, action, params }),
    });
    const body = (await res.json().catch(() => ({}))) as { data?: unknown; error?: string };
    if (!res.ok) throw new Error(body.error ?? `gmail tool failed (${res.status})`);
    return body.data;
  }

  /** Task 071: the WhatsApp link's state (and a pairing code) for the owner's Settings page. */
  async #whatsappReport(runId: string, update: { state: string; me?: string | null; code?: string | null; qr?: string | null; error?: string | null }): Promise<void> {
    const res = await freshFetch(new URL("/api/runner/whatsapp", this.#opts.hubUrl), {
      method: "POST",
      timeoutMs: 15_000,
      headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}`, "content-type": "application/json" },
      body: JSON.stringify({ run_id: runId, ...update }),
    });
    if (!res.ok) throw new Error(`whatsapp report failed (${res.status})`);
  }

  async #fetchUpload(runId: string, id: string): Promise<Uint8Array> {
    const url = new URL(`/api/runner/uploads/${encodeURIComponent(id)}`, this.#opts.hubUrl);
    url.searchParams.set("run_id", runId);
    const res = await freshFetch(url, { timeoutMs: 60_000, headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}` } });
    if (!res.ok) throw new Error(`photo download failed (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  }

  /** Stream an attached file (a video) to disk. */
  /**
   * Save a file the owner sent (videos can be GBs) to the run's folder. Streams to disk; a download
   * that stops sending data for STALL_MS is aborted and tried once more, so a dropped connection
   * never leaves the run waiting forever (it happened with a 200 MB video).
   */
  async #downloadUpload(runId: string, id: string, dest: string): Promise<void> {
    const url = new URL(`/api/runner/uploads/${encodeURIComponent(id)}`, this.#opts.hubUrl);
    url.searchParams.set("run_id", runId);
    let last: Error | null = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await downloadTo(url, dest, { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}` });
        return;
      } catch (err) {
        last = err as Error;
        this.#log(`download of ${id} failed (attempt ${attempt}): ${last.message}`);
      }
    }
    throw new Error(`video download failed: ${last?.message ?? "unknown error"}`);
  }

  /** Send a finished video or rendered image to the hub in parts (Cloudflare refuses bodies over 100 MB). */
  async #uploadVideo(runId: string, path: string, name: string, render?: RenderInfo, contentType = "video/mp4"): Promise<{ id: string; size: number }> {
    const body = await this.#putParts(runId, path, name, contentType, {});
    // how it was made, for the studio; a failure here only loses the "edit again" data
    if (render) await this.#saveRender(runId, body.upload.id, render).catch((err) => this.#log(`render info not saved: ${(err as Error).message}`));
    return { id: body.upload.id, size: body.upload.size };
  }

  /** Send a file to the hub in parts (Cloudflare refuses bodies over 100 MB). */
  async #putParts(runId: string, path: string, name: string, type: string, extra: Record<string, string>) {
    const file = Bun.file(path);
    const total = file.size;
    const key = randomUUID().replace(/-/g, "");
    let offset = 0;
    for (;;) {
      const part = new Uint8Array(await file.slice(offset, offset + UPLOAD_PART_BYTES).arrayBuffer());
      const url = new URL(`/api/runner/uploads/parts/${key}`, this.#opts.hubUrl);
      for (const [k, v] of Object.entries({ run_id: runId, name, total: String(total), offset: String(offset), ...extra })) url.searchParams.set(k, v);
      const res = await freshFetch(url, {
        method: "PUT",
        timeoutMs: 10 * 60_000,
        headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}`, "content-type": type },
        body: part,
      });
      const body = (await res.json().catch(() => ({}))) as {
        received?: number;
        upload?: { id: string; size: number };
        attachment?: { id: string; name: string; content_type: string; number: number };
        error?: string;
      };
      if (!res.ok) throw new Error(`video upload failed (${res.status}): ${body.error ?? ""}`);
      if (body.upload) return body as typeof body & { upload: { id: string; size: number } };
      offset = body.received ?? offset + part.length;
    }
  }

  /** A clip from the agent's clip folder: attach the copy the hub already has, else upload it once. */
  async #clipAttach(runId: string, path: string, name: string, type: string, uploadId?: string | null) {
    if (uploadId) {
      const res = await freshFetch(new URL("/api/runner/clips/attach", this.#opts.hubUrl), {
        method: "POST",
        timeoutMs: 30_000,
        headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}`, "content-type": "application/json" },
        body: JSON.stringify({ run_id: runId, upload_id: uploadId }),
      });
      const body = (await res.json().catch(() => ({}))) as { attachment?: { id: string; name: string; content_type: string; number: number }; error?: string };
      if (res.ok && body.attachment) return body.attachment;
      if (res.status !== 404) throw new Error(`clip attach failed (${res.status}): ${body.error ?? ""}`);
      // the hub no longer has it (deleted, other room): upload again
    }
    const body = await this.#putParts(runId, path, name, type, { attach: "1" });
    if (!body.attachment) throw new Error("the hub did not attach the clip");
    return body.attachment;
  }

  async #saveRender(runId: string, uploadId: string, render: RenderInfo): Promise<void> {
    const url = new URL(`/api/runner/uploads/${encodeURIComponent(uploadId)}/render`, this.#opts.hubUrl);
    url.searchParams.set("run_id", runId);
    const res = await freshFetch(url, {
      method: "POST",
      timeoutMs: 30_000,
      headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}`, "content-type": "application/json" },
      body: JSON.stringify(render),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  }

  async #projectData(runId: string, action: string, params: Record<string, unknown>): Promise<unknown> {
    const res = await freshFetch(new URL("/api/runner/project-data", this.#opts.hubUrl), {
      method: "POST",
      timeoutMs: 30_000,
      headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}`, "content-type": "application/json" },
      body: JSON.stringify({ run_id: runId, action, params }),
    });
    const body = (await res.json().catch(() => ({}))) as { data?: unknown; error?: string };
    if (!res.ok) throw new Error(body.error ?? `project data failed (${res.status})`);
    return body.data;
  }

  async #videoData(runId: string, action: string, params: Record<string, unknown>): Promise<unknown> {
    const res = await freshFetch(new URL("/api/runner/video-data", this.#opts.hubUrl), {
      method: "POST",
      timeoutMs: 60_000,
      headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}`, "content-type": "application/json" },
      body: JSON.stringify({ run_id: runId, action, params }),
    });
    const body = (await res.json().catch(() => ({}))) as { data?: unknown; error?: string };
    if (!res.ok) throw new Error(body.error ?? `video data failed (${res.status})`);
    return body.data;
  }

  async #webSearch(runId: string, query: string, count: number) {
    const res = await freshFetch(new URL("/api/runner/web-search", this.#opts.hubUrl), {
      method: "POST",
      timeoutMs: 30_000,
      headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}`, "content-type": "application/json" },
      body: JSON.stringify({ run_id: runId, query, count }),
    });
    const body = (await res.json().catch(() => ({}))) as { results?: import("@agent-office/tools").WebSearchResult[]; error?: string };
    if (!res.ok) throw new Error(body.error ?? `web search failed (${res.status})`);
    return body.results ?? [];
  }

  async #tts(runId: string, workspace: string, text: string, voice?: string): Promise<string | null> {
    const res = await freshFetch(new URL("/api/runner/tts", this.#opts.hubUrl), {
      method: "POST",
      timeoutMs: 60_000,
      headers: { ...this.#opts.extraHeaders, authorization: `Bearer ${this.#opts.token}`, "content-type": "application/json" },
      body: JSON.stringify({ run_id: runId, text, voice }),
    });
    if (res.status === 404 || res.status === 204) return null;
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? `TTS failed (${res.status})`);
    }
    const buf = await res.arrayBuffer();
    const media = join(workspace, "media");
    mkdirSync(media, { recursive: true });
    const dest = join(media, `tts-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.mp3`);
    writeFileSync(dest, Buffer.from(buf));
    return dest;
  }

  /** Ask another agent through the hub and wait for its answer (or the timeout / cancel). */
  #consult(runId: string, toAgent: string, question: string, timeoutMs: number, signal: AbortSignal): Promise<ConsultAnswer> {
    const consultId = randomUUID();
    return new Promise((resolve) => {
      const done = (a: ConsultAnswer) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        this.#consults.delete(consultId);
        resolve(a);
      };
      const onAbort = () => done({ ok: false, answer: "", error: "the run was cancelled" });
      const timer = setTimeout(() => done({ ok: false, answer: "", error: `no answer within ${Math.round(timeoutMs / 60_000)} minutes` }), timeoutMs);
      signal.addEventListener("abort", onAbort, { once: true });
      this.#consults.set(consultId, { runId, resolve: done });
      this.#sendRun(runId, { type: "run.consult", consult_id: consultId, to_agent: toAgent, question });
    });
  }

  #requestApproval(runId: string, req: ApprovalRequest, signal: AbortSignal): Promise<boolean> {
    const approvalId = randomUUID();
    return new Promise<boolean>((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      const onAbort = () => {
        this.#approvals.delete(approvalId);
        reject(signal.reason);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.#approvals.set(approvalId, {
        runId,
        resolve: (ok) => {
          signal.removeEventListener("abort", onAbort);
          resolve(ok);
        },
      });
      this.#log(`run ${runId} waiting for approval: ${req.action}`);
      this.#sendRun(runId, { type: "run.approval_request", approval_id: approvalId, ...req });
    });
  }

  async #execute(a: RunAssignment): Promise<void> {
    if (this.#runs.has(a.run_id)) return; // duplicate assignment
    const run: ActiveRun = { abort: new AbortController(), seq: 0, outbox: new Map(), ackWaiters: new Map(), done: false };
    this.#runs.set(a.run_id, run);
    this.#sendRun(a.run_id, { type: "run.accepted" });
    this.#log(`run ${a.run_id} started (${a.agent.slug} / ${a.provider.slug}:${a.agent.model})`);

    let tokens: import("./runtimes/types.ts").RunResult = { tokens_in: 0, tokens_out: 0 };
    try {
      const workspace = await createWorkspace(this.#opts.workspacesDir, a);
      const runtime = this.#opts.pickRuntime?.(a) ?? pickRuntime(a);
      tokens = await runtime.execute({
        assignment: a,
        workspace,
        signal: run.abort.signal,
        emit: (event) => this.#sendRun(a.run_id, { type: "run.event", event }),
        requestApproval: (req) => this.#requestApproval(a.run_id, req, run.abort.signal),
        handoff: (req) => this.#sendRun(a.run_id, { type: "run.handoff", ...req }),
        uploadArtifact: (name, data, type) => this.#upload(a.run_id, name, data, type),
        saveDraft: (d) => this.#sendRunAck(a.run_id, { type: "run.draft", ...d }),
        addFeatureNote: (f) => this.#sendRun(a.run_id, { type: "run.feature_note", ...f }),
        saveMemory: (target, ops) => this.#sendRun(a.run_id, { type: "run.memory", target, ops }),
        proposeSkill: (p) => this.#sendRun(a.run_id, { type: "run.skill", ...p }),
        searchSessions: (query, allAgents) => this.#search(a.run_id, query, allAgents),
        webSearch: (query, count) => this.#webSearch(a.run_id, query, count),
        tts: (text: string, voice?: string) => this.#tts(a.run_id, workspace, text, voice),
        fetchUpload: (id) => this.#fetchUpload(a.run_id, id),
        downloadUpload: (id, dest) => this.#downloadUpload(a.run_id, id, dest),
        uploadVideo: (path, name, render, contentType) => this.#uploadVideo(a.run_id, path, name, render, contentType),
        projectData: (action, params) => this.#projectData(a.run_id, action, params),
        videoData: (action, params) => this.#videoData(a.run_id, action, params),
        clipAttach: (path, name, type, uploadId) => this.#clipAttach(a.run_id, path, name, type, uploadId),
        siteData: (projectId, resource, params) => this.#siteData(a.run_id, projectId, resource, params),
        webPost: (action, draftId, edits) => this.#webPost(a.run_id, action, draftId, edits),
        gmail: (action, params) => this.#gmail(a.run_id, action, params),
        whatsappReport: (u) => this.#whatsappReport(a.run_id, u),
        consult: (toAgent, question, timeoutMs) => this.#consult(a.run_id, toAgent, question, timeoutMs, run.abort.signal),
        baselineDir: this.#opts.dataDir ? join(this.#opts.dataDir, "baselines", a.agent.slug) : null,
      });
      if (run.abort.signal.aborted) throw run.abort.signal.reason;
      this.#sendRun(a.run_id, {
        type: "run.done",
        status: "done",
        outcome: tokens.outcome ?? "completed",
        tokens_in: tokens.tokens_in,
        tokens_out: tokens.tokens_out,
      });
      this.#log(`run ${a.run_id} done (${tokens.outcome ?? "completed"})`);
    } catch (err) {
      const cancelled = run.abort.signal.aborted;
      if (err instanceof RunError) tokens = err.tokens;
      const error = cancelled ? (err instanceof Error ? err.message : String(err)) : describeError(err);
      const outcome = cancelled ? "cancelled" : (err instanceof RunError && err.tokens.outcome ? err.tokens.outcome : "failed");
      this.#sendRun(a.run_id, {
        type: "run.done",
        status: cancelled ? "cancelled" : "failed",
        outcome,
        error,
        tokens_in: tokens.tokens_in,
        tokens_out: tokens.tokens_out,
      });
      this.#log(`run ${a.run_id} ${cancelled ? "cancelled" : `failed: ${error}`}`);
    } finally {
      run.done = true;
      for (const [, resolve] of run.ackWaiters) resolve({ ok: false, error: "run ended" });
      run.ackWaiters.clear();
      if (run.outbox.size === 0) this.#runs.delete(a.run_id);
    }
  }
}

/** Programs agents may want on this machine; reported once per connection. */
const PROGRAMS = ["git", "node", "npx", "python", "ffmpeg", "whisper", "hyperframes", "openchatcut", "opencode", "openscad", "blender", "pandoc", "soffice", "gh", "comfyui", "whatsapp"];
// whisper.cpp is found by its own path (WHISPER_CPP) or C:\whisper, rarely on PATH
export const detectPrograms = (): string[] => PROGRAMS.filter((p) => (p === "whisper" ? !!whisperBinary() : p === "hyperframes" ? !!hyperframesBinary() : p === "openchatcut" ? !!openchatcutToken() : p === "comfyui" ? comfyInstalled() : p === "whatsapp" ? whatsappAvailable() : Bun.which(p)));

/** A download that sends no data for this long is treated as dead. */
export const STALL_MS = 60_000;

/** Stream a URL to a file; abort when no data arrives for STALL_MS. Writes `<dest>.part`, then renames. */
export async function downloadTo(url: URL | string, dest: string, headers: Record<string, string>, stallMs = STALL_MS): Promise<number> {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ctl.abort(new Error(`no data for ${Math.round(stallMs / 1000)} s`)), stallMs);
  };
  arm();
  const part = `${dest}.part`;
  const out = Bun.file(part).writer();
  let bytes = 0;
  try {
    const res = await freshFetch(url, { signal: ctl.signal, headers });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    for (;;) {
      arm();
      const { done, value } = await reader.read();
      if (done) break;
      out.write(value);
      bytes += value.byteLength;
    }
    await out.end();
    const expected = Number(res.headers.get("content-length") ?? 0);
    if (expected && bytes !== expected) throw new Error(`got ${bytes} of ${expected} bytes`);
    renameSync(part, dest);
    return bytes;
  } catch (err) {
    await Promise.resolve(out.end()).catch(() => {});
    rmSync(part, { force: true });
    throw ctl.signal.aborted && ctl.signal.reason instanceof Error ? ctl.signal.reason : err;
  } finally {
    clearTimeout(timer);
  }
}
