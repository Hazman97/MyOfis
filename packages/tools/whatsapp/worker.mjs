// WhatsApp worker (task 071, the first part of 057). Runs under NODE, like the browser worker.
// One linked device (the bot's own number, a spare SIM) through Baileys. It only SENDS media to user chats;
// every incoming message is ignored and never stored or forwarded.
//
// Protocol: one JSON object per line.
//   stdin  -> { id, cmd: "start" | "pair" | "send" | "logout" | "stop", ... }
//   stdout <- { id, ok, ... } answers, and { event: "state", state, me? } updates
// Logs go to stderr (never message text, never full phone numbers).
import { mkdirSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";
import makeWASocket, { Browsers, DisconnectReason, useMultiFileAuthState } from "baileys";

const AUTH_DIR = process.env.WA_AUTH_DIR;
if (!AUTH_DIR) {
  process.stderr.write("WA_AUTH_DIR is required\n");
  process.exit(2);
}

/** Only one-to-one user chats. Never groups, broadcast lists, Status (status@broadcast), channels or LIDs. */
const USER_JID = /^\d{6,15}@s\.whatsapp\.net$/;

const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const log = (msg) => process.stderr.write(`[wa-worker] ${msg}\n`);
const mask = (jid) => String(jid ?? "").replace(/^(\d{4})\d+(\d{3})@.*/, "$1•••$2");

// Baileys wants a pino-like logger; keep it quiet (warn and up, no payloads)
const quiet = {
  level: "warn",
  child() {
    return quiet;
  },
  trace() {},
  debug() {},
  info() {},
  warn(obj, msg) {
    if (msg) log(`warn: ${msg}`);
  },
  error(obj, msg) {
    log(`error: ${msg ?? (obj instanceof Error ? obj.message : "")}`);
  },
  fatal(obj, msg) {
    log(`fatal: ${msg ?? ""}`);
  },
};

let sock = null;
let state = "closed";
let me = null;
let stopping = false;
let retry = 0;

function setState(next, extra = {}) {
  state = next;
  out({ event: "state", state, me: me ? mask(me) : null, ...extra });
}

async function connect() {
  mkdirSync(AUTH_DIR, { recursive: true });
  const { state: auth, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const s = makeWASocket({
    auth,
    logger: quiet,
    browser: Browsers.windows("MyOfis"),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
    generateHighQualityLinkPreview: false,
    getMessage: async () => undefined,
  });
  sock = s;
  s.ev.on("creds.update", saveCreds);
  s.ev.on("connection.update", (u) => {
    if (sock !== s) return;
    if (u.qr && !auth.creds.registered) setState("need_pairing");
    if (u.connection === "open") {
      retry = 0;
      me = auth.creds.me?.id?.replace(/:\d+@/, "@") ?? null;
      setState("open");
    }
    if (u.connection === "close") {
      const code = u.lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        me = null;
        rmSync(AUTH_DIR, { recursive: true, force: true });
        setState("logged_out");
        return;
      }
      if (stopping) return setState("closed");
      // 515 (restart required) right after pairing: reconnect at once with the saved creds
      const wait = code === DisconnectReason.restartRequired ? 0 : Math.min(30_000, 2_000 * 2 ** retry++);
      setState("connecting", { reason: code ?? null });
      setTimeout(() => connect().catch((e) => log(`reconnect failed: ${e.message}`)), wait);
    }
  });
  // incoming messages are not ours to read: drop them without looking
  s.ev.on("messages.upsert", () => {});
  setState(auth.creds.registered ? "connecting" : "need_pairing");
}

async function handle(req) {
  switch (req.cmd) {
    case "start":
      if (!sock) await connect();
      return { ok: true, state, me: me ? mask(me) : null };
    case "pair": {
      if (!sock) await connect();
      if (sock.authState.creds.registered) return { ok: true, already: true, state };
      const phone = String(req.phone ?? "").replace(/\D/g, "");
      if (!/^\d{8,15}$/.test(phone)) return { ok: false, error: "bad phone number" };
      // the socket must be up (the first QR event) before WhatsApp accepts a pairing request
      for (let i = 0; i < 40 && state !== "need_pairing"; i++) await new Promise((r) => setTimeout(r, 250));
      const code = await sock.requestPairingCode(phone);
      return { ok: true, code };
    }
    case "send": {
      if (!USER_JID.test(String(req.to))) return { ok: false, error: "refused: only one-to-one user chats" };
      if (state !== "open") return { ok: false, error: `not connected (${state})` };
      const content =
        req.kind === "video"
          ? { video: { url: req.path }, caption: req.caption ?? "", mimetype: req.mimetype || "video/mp4" }
          : { document: { url: req.path }, caption: req.caption ?? "", mimetype: req.mimetype || "application/octet-stream", fileName: req.fileName || "file" };
      const sent = await sock.sendMessage(req.to, content);
      log(`sent ${req.kind} to ${mask(req.to)}`);
      return { ok: true, message_id: sent?.key?.id ?? null };
    }
    case "logout":
      stopping = true;
      try {
        if (sock && state === "open") await sock.logout();
      } catch (e) {
        log(`logout: ${e.message}`);
      }
      sock?.end(undefined);
      sock = null;
      me = null;
      rmSync(AUTH_DIR, { recursive: true, force: true });
      setState("logged_out");
      stopping = false;
      return { ok: true };
    case "stop":
      stopping = true;
      sock?.end(undefined);
      setTimeout(() => process.exit(0), 200);
      return { ok: true };
    default:
      return { ok: false, error: `unknown command ${req.cmd}` };
  }
}

const rl = createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  try {
    out({ id: req.id, ...(await handle(req)) });
  } catch (e) {
    out({ id: req.id, ok: false, error: e?.message ?? String(e) });
  }
});
// the runner went away: close cleanly
rl.on("close", () => {
  stopping = true;
  sock?.end(undefined);
  setTimeout(() => process.exit(0), 200);
});
