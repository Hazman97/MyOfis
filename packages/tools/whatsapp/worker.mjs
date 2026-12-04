// WhatsApp worker (task 071, the first part of 057). Runs under NODE, like the browser worker.
// One linked device (the bot's own number, a spare SIM) through Baileys. It only SENDS media to user chats;
// every incoming message is ignored and never stored or forwarded.
//
// Protocol: one JSON object per line.
//   stdin  -> { id, cmd: "start" | "pair" | "qr" | "send" | "logout" | "stop", ... }
//   stdout <- { id, ok, ... } answers, and { event: "state", state, me?, qr? } updates (qr = a new login QR)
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
/** True once WhatsApp sent this socket its first QR: only then does it accept a pairing-code request. */
let socketReady = false;
/** The newest login QR (WhatsApp rotates it about every 20 s). */
let latestQr = null;
/** One pairing code per number for a while: asking again makes WhatsApp drop the code already on screen. */
let pairing = null; // { phone, code, at }
const PAIR_REUSE_MS = 150_000;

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
    // Must be a browser WhatsApp knows: a custom name ("MyOfis") is sent as OTHER_WEB_CLIENT and the phone
    // answers "Couldn't link device" to the pairing code. Shows as "Chrome (Windows)" in Linked devices.
    browser: Browsers.windows("Chrome"),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
    generateHighQualityLinkPreview: false,
    getMessage: async () => undefined,
  });
  sock = s;
  socketReady = false;
  latestQr = null;
  s.ev.on("creds.update", saveCreds);
  s.ev.on("connection.update", (u) => {
    if (sock !== s) return;
    if (u.qr && !auth.creds.registered) {
      socketReady = true;
      latestQr = u.qr;
      setState("need_pairing", { qr: u.qr });
    }
    if (u.connection === "open") {
      retry = 0;
      pairing = null;
      latestQr = null;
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
      if (pairing && pairing.phone === phone && Date.now() - pairing.at < PAIR_REUSE_MS) return { ok: true, code: pairing.code, reused: true };
      // The socket must be up (WhatsApp's first QR event) before it accepts a pairing request. `state` is
      // already "need_pairing" right after connect(), so wait on the QR itself (asking earlier = "Connection Closed").
      for (let i = 0; i < 80 && !socketReady; i++) await new Promise((r) => setTimeout(r, 250));
      if (!socketReady) return { ok: false, error: "WhatsApp did not answer in 20 s, try again" };
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const code = await sock.requestPairingCode(phone);
          pairing = { phone, code, at: Date.now() };
          return { ok: true, code };
        } catch (e) {
          lastErr = e;
          log(`pairing request failed: ${e?.message ?? e}`);
          // the socket reconnects on its own; wait for its next QR and try once more
          socketReady = false;
          for (let i = 0; i < 80 && !socketReady; i++) await new Promise((r) => setTimeout(r, 250));
        }
      }
      return { ok: false, error: lastErr?.message ?? "pairing failed" };
    }
    case "qr": {
      if (!sock) await connect();
      if (sock.authState.creds.registered) return { ok: true, already: true, state };
      for (let i = 0; i < 80 && !latestQr; i++) await new Promise((r) => setTimeout(r, 250));
      if (!latestQr) return { ok: false, error: "WhatsApp did not send a QR in 20 s, try again" };
      return { ok: true, qr: latestQr };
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
