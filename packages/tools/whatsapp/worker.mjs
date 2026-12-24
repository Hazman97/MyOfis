// WhatsApp worker (task 071 + task 057 Kutipan). Runs under NODE, like the browser worker.
// One linked device (the bot's own number, a spare SIM) through Baileys 7.0.1 (MIT).
// - `send` stays strictly one-to-one user JIDs only (071 invariant).
// - Kutipan commands (`groups`, `set_allowlist`, `send_text`, `edit_text`, `react`, `pin`) operate ONLY on
//   allow-listed enabled groups and registered admin/member DMs, with rate limiting (<=20/hr, >=3s + jitter).
// - Incoming messages from non-allow-listed chats are dropped here and NEVER reach the hub or an AI.
// - Auth files are encrypted at rest with AES-256-GCM when WA_AUTH_KEY is set.
//
// Protocol: one JSON object per line.
//   stdin  -> { id, cmd: "start" | "pair" | "qr" | "send" | "groups" | "set_allowlist" | "send_text" | "edit_text" | "react" | "pin" | "logout" | "stop", ... }
//   stdout <- { id, ok, ... } answers, { event: "state", ... }, and { event: "message", ... } (allow-listed only)
// Logs go to stderr (never message text, never full phone numbers).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createLogoutGuard, createReplyGate, createWaRateLimiter, normJid } from "./workerLogic.mjs";
import makeWASocket, {
  Browsers,
  BufferJSON,
  DisconnectReason,
  downloadMediaMessage,
  initAuthCreds,
  proto,
} from "baileys";

const AUTH_DIR = process.env.WA_AUTH_DIR;
if (!AUTH_DIR) {
  process.stderr.write("WA_AUTH_DIR is required\n");
  process.exit(2);
}
const AUTH_KEY = process.env.WA_AUTH_KEY
  ? createHash("sha256").update(process.env.WA_AUTH_KEY).digest()
  : null;

/**
 * Photobooth mode (its own number, session folder and process; started by the hub, apps/hub/src/boothShare.ts).
 * Reads the text of one-to-one chats and answers them. `reply` refuses any chat that has not written in the last
 * 24 hours, so this number can never message a guest first; every Kutipan/071 command is refused.
 */
const BOOTH = process.env.WA_BOOTH === "1";
const BOOTH_CMDS = new Set(["start", "pair", "qr", "reply", "logout", "stop"]);
const replyGate = createReplyGate({});

/** Only one-to-one user chats. Never groups, broadcast lists, Status (status@broadcast), channels or LIDs. */
const USER_JID = /^\d{6,15}@s\.whatsapp\.net$/;
const GROUP_JID = /^[0-9-]+@g\.us$/;
const LID_JID = /^[^@\s]+@lid$/;
const MAX_MEDIA_BYTES = 10 * 1024 * 1024; // 10 MB receipt limit (Task 057 Part A)

let outSink = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const out = (obj) => outSink(obj);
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

// ---------------- Encrypted auth state (AES-256-GCM when WA_AUTH_KEY is set; backwards-compatible with plain JSON)

const fixFileName = (file) => file.replace(/\//g, "__").replace(/:/g, "-");

function encryptJson(text) {
  if (!AUTH_KEY) return text;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", AUTH_KEY, iv);
  const enc = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({ v: 1, enc: Buffer.concat([iv, tag, enc]).toString("base64") });
}

function decryptJson(raw) {
  const trimmed = raw.trim();
  if (AUTH_KEY && trimmed.startsWith('{"v":1,"enc":')) {
    const { enc } = JSON.parse(trimmed);
    const buf = Buffer.from(enc, "base64");
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const data = buf.subarray(28);
    const decipher = createDecipheriv("aes-256-gcm", AUTH_KEY, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  }
  return trimmed;
}

async function useEncryptedMultiFileAuthState(folder) {
  mkdirSync(folder, { recursive: true });
  const writeData = (data, file) => {
    const p = join(folder, fixFileName(file));
    const json = JSON.stringify(data, BufferJSON.replacer);
    writeFileSync(p, encryptJson(json), "utf8");
  };
  const readData = (file) => {
    const p = join(folder, fixFileName(file));
    if (!existsSync(p)) return null;
    try {
      const raw = readFileSync(p, "utf8");
      return JSON.parse(decryptJson(raw), BufferJSON.reviver);
    } catch {
      return null;
    }
  };
  const removeData = (file) => {
    const p = join(folder, fixFileName(file));
    try {
      if (existsSync(p)) rmSync(p, { force: true });
    } catch {
      /* ignore */
    }
  };
  const creds = readData("creds.json") || initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data = {};
          for (const id of ids) {
            let value = readData(`${type}-${id}.json`);
            if (type === "app-state-sync-key" && value) {
              value = proto.Message.AppStateSyncKeyData.fromObject(value);
            }
            data[id] = value;
          }
          return data;
        },
        set: async (data) => {
          for (const category of Object.keys(data)) {
            for (const id of Object.keys(data[category])) {
              const value = data[category][id];
              const file = `${category}-${id}.json`;
              if (value) writeData(value, file);
              else removeData(file);
            }
          }
        },
      },
    },
    saveCreds: async () => writeData(creds, "creds.json"),
  };
}

// ---------------- Worker state & Kutipan allow-list + rate limiter

let sock = null;
let state = "closed";
let me = null;
let stopping = false;
let retry = 0;
let socketReady = false;
let latestQr = null;
let pairing = null;
const PAIR_REUSE_MS = 150_000;

const allowedGroups = new Set();
const allowedDms = new Set(); // normalized user JIDs (6012...@s.whatsapp.net) and LIDs (... @lid)
const RATE_LIMIT_FILE = join(AUTH_DIR, "rate-limit.json");
const RATE_LIMIT_PER_HOUR = Math.max(1, Number(process.env.WA_RATE_LIMIT_PER_HOUR || "20") || 20);
const REACT_LIMIT_PER_HOUR = Math.max(1, Number(process.env.WA_REACT_LIMIT_PER_HOUR || "30") || 30);
const MIN_GAP_MS = 3_000;
let lastSendAt = 0;

const rateLimiter = createWaRateLimiter({
  filePath: RATE_LIMIT_FILE,
  maxPerHour: RATE_LIMIT_PER_HOUR,
  maxReactsPerHour: REACT_LIMIT_PER_HOUR,
});

function clearAuthKeepRateLimit() {
  if (!existsSync(AUTH_DIR)) return;
  for (const name of readdirSync(AUTH_DIR)) {
    if (name === "rate-limit.json") continue;
    try {
      rmSync(join(AUTH_DIR, name), { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

function setState(next, extra = {}) {
  state = next;
  // the booth's own number goes to the hub in full: the tablet needs it for the guest's chat link
  const number = BOOTH && me ? { number: me.replace(/@.*/, "") } : {};
  out({ event: "state", state, me: me ? mask(me) : null, ...number, ...extra });
}

const logoutGuard = createLogoutGuard({
  onLoggedOut(deliberate) {
    me = null;
    clearAuthKeepRateLimit();
    setState("logged_out", { deliberate });
  },
});

function checkRateLimit(target, kind = "kutipan") {
  return rateLimiter.check(target, kind, Date.now());
}

function recordRateHit(target, kind = "kutipan", now = Date.now()) {
  rateLimiter.record(target, kind, now);
}

async function waitSendGap(target) {
  const jitter = Math.floor(Math.random() * 1_500);
  const wait = Math.max(0, lastSendAt + MIN_GAP_MS + jitter - Date.now());
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastSendAt = Date.now();
  recordRateHit(target, "kutipan", lastSendAt);
}

/** The phone JID (6012…@s.whatsapp.net) for a LID, or "" when WhatsApp has not shared it. */
async function phoneForLid(lid, groupJid) {
  try {
    const pn = normJid(await sock?.signalRepository?.lidMapping?.getPNForLID?.(lid));
    if (USER_JID.test(pn)) return pn;
  } catch (e) {
    log(`lid mapping lookup failed: ${e?.message ?? e}`);
  }
  if (!groupJid || !sock) return "";
  try {
    const meta = await sock.groupMetadata(groupJid);
    for (const p of meta?.participants || []) {
      const id = normJid(p.id);
      const pLid = normJid(p.lid) || (LID_JID.test(id) ? id : "");
      if (pLid !== lid) continue;
      const pn = normJid(p.phoneNumber) || (USER_JID.test(id) ? id : "");
      return USER_JID.test(pn) ? pn : "";
    }
  } catch (e) {
    log(`group metadata lookup failed: ${e?.message ?? e}`);
  }
  return "";
}

async function handleIncoming(m) {
  if (!m || !m.key || m.key.fromMe) return;
  const remote = normJid(m.key.remoteJid);
  if (!remote || remote === "status@broadcast" || remote.endsWith("@newsletter")) return;

  if (BOOTH) {
    if (!USER_JID.test(remote) && !LID_JID.test(remote)) return;
    const c = m.message?.ephemeralMessage?.message ?? m.message ?? {};
    const text = String(c.conversation || c.extendedTextMessage?.text || "").slice(0, 500);
    // reactions, receipts and photos are not requests; a flood from one chat is dropped here
    if (text.trim() && replyGate.inbound(remote, Date.now())) out({ event: "booth_message", chat: remote, text });
    return;
  }

  const isGroup = GROUP_JID.test(remote);
  let senderJid = "";
  let senderAlt = "";
  if (isGroup) {
    if (!allowedGroups.has(remote)) return; // Drop non-enabled group immediately
    senderJid = normJid(m.key.participant);
    senderAlt = normJid(m.key.participantAlt);
  } else {
    senderJid = remote;
    senderAlt = normJid(m.key.remoteJidAlt);
    // A member added by phone writes from a LID chat: look up the phone before the allow-list check
    if (!senderAlt && LID_JID.test(senderJid) && !allowedDms.has(senderJid)) senderAlt = await phoneForLid(senderJid, null);
    if (!allowedDms.has(senderJid) && (!senderAlt || !allowedDms.has(senderAlt))) {
      return; // Drop DMs from anyone not registered as admin/member
    }
  }

  const senderLid = LID_JID.test(senderJid) ? senderJid : LID_JID.test(senderAlt) ? senderAlt : null;
  let senderPn = USER_JID.test(senderJid) ? senderJid : USER_JID.test(senderAlt) ? senderAlt : "";
  // Groups in LID mode often send only the sender's LID (no participantAlt). Without the phone number the
  // hub cannot match a member the owner added by phone (2026-12-05: the owner's own receipt came in as
  // "…@lid (nama WA: Hazman)"). Ask Baileys' LID→phone store, then the group's participant list.
  if (!senderPn && senderLid) senderPn = await phoneForLid(senderLid, isGroup ? remote : null);
  const senderPhone = senderPn ? senderPn.slice(0, -"@s.whatsapp.net".length) : null;

  const content = m.message || {};
  const text =
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.documentMessage?.caption ||
    "";

  const quotedId = content.extendedTextMessage?.contextInfo?.stanzaId || null;

  let media = null;
  const img = content.imageMessage;
  const doc = content.documentMessage;
  const isPdf = doc && String(doc.mimetype || "").toLowerCase() === "application/pdf";
  const isImg = Boolean(img);
  if ((isImg || isPdf) && sock) {
    const fileLen = Number(img?.fileLength ?? doc?.fileLength ?? 0);
    if (!fileLen || fileLen <= MAX_MEDIA_BYTES) {
      try {
        const buf = await downloadMediaMessage(m, "buffer", {}, { logger: quiet, reuploadRequest: sock.updateMediaMessage });
        if (buf && buf.length <= MAX_MEDIA_BYTES) {
          media = {
            content_type: isImg ? String(img.mimetype || "image/jpeg") : "application/pdf",
            name: isPdf ? String(doc.fileName || "receipt.pdf") : "receipt.jpg",
            base64: Buffer.from(buf).toString("base64"),
            size: buf.length,
          };
        }
      } catch (e) {
        log(`media download failed: ${e?.message ?? e}`);
      }
    }
  }

  out({
    event: "message",
    chat_jid: remote,
    is_group: isGroup,
    message_id: m.key.id || "",
    message_key: m.key,
    sender_phone: senderPhone,
    sender_lid: senderLid,
    push_name: typeof m.pushName === "string" ? m.pushName.slice(0, 80) : null,
    text: String(text || "").slice(0, 4000),
    quoted_id: quotedId,
    media,
    ts: Number(m.messageTimestamp || Math.floor(Date.now() / 1000)) * 1000,
  });
}

async function connect() {
  logoutGuard.onStart();
  mkdirSync(AUTH_DIR, { recursive: true });
  const { state: auth, saveCreds } = await useEncryptedMultiFileAuthState(AUTH_DIR);
  const s = makeWASocket({
    auth,
    logger: quiet,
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
        logoutGuard.onCloseLoggedOut();
        return;
      }
      if (stopping) return setState("closed");
      const wait = code === DisconnectReason.restartRequired ? 0 : Math.min(30_000, 2_000 * 2 ** retry++);
      setState("connecting", { reason: code ?? null });
      setTimeout(() => connect().catch((e) => log(`reconnect failed: ${e.message}`)), wait);
    }
  });
  s.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    for (const m of messages || []) {
      await handleIncoming(m).catch((e) => log(`incoming err: ${e?.message ?? e}`));
    }
  });
  setState(auth.creds.registered ? "connecting" : "need_pairing");
}

async function handle(req) {
  if (BOOTH ? !BOOTH_CMDS.has(req.cmd) : req.cmd === "reply") {
    return { ok: false, error: `refused: ${req.cmd} in this mode` };
  }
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
      // Task 071 invariant: `send` stays strictly one-to-one user JIDs only.
      const to = normJid(req.to);
      if (!USER_JID.test(to)) return { ok: false, error: "refused: only one-to-one user chats" };
      if (state !== "open") return { ok: false, error: `not connected (${state})` };
      const rl = checkRateLimit(to, "self_send");
      if (!rl.ok) return rl;
      recordRateHit(to, "self_send");
      const content =
        req.kind === "video"
          ? { video: { url: req.path }, caption: req.caption ?? "", mimetype: req.mimetype || "video/mp4" }
          : { document: { url: req.path }, caption: req.caption ?? "", mimetype: req.mimetype || "application/octet-stream", fileName: req.fileName || "file" };
      const sent = await sock.sendMessage(to, content);
      log(`sent ${req.kind} to ${mask(to)}`);
      return { ok: true, message_id: sent?.key?.id ?? null };
    }
    case "reply": {
      const to = normJid(req.to);
      if (!USER_JID.test(to) && !LID_JID.test(to)) return { ok: false, error: "refused: only one-to-one user chats" };
      if (state !== "open" || !sock) return { ok: false, error: `not connected (${state})` };
      const ok = replyGate.take(to, Date.now());
      if (!ok.ok) return ok;
      const wait = Math.max(0, lastSendAt + 1_500 + Math.floor(Math.random() * 1_500) - Date.now());
      if (wait) await new Promise((r) => setTimeout(r, wait));
      lastSendAt = Date.now();
      const text = String(req.text ?? "");
      await sock.sendMessage(to, req.image_path ? { image: { url: req.image_path }, caption: text, mimetype: "image/jpeg" } : { text });
      return { ok: true };
    }
    case "set_allowlist": {
      allowedGroups.clear();
      allowedDms.clear();
      for (const g of req.groups || []) {
        const j = normJid(g);
        if (GROUP_JID.test(j)) allowedGroups.add(j);
      }
      for (const d of req.dms || []) {
        const j = normJid(d);
        if (USER_JID.test(j) || LID_JID.test(j)) allowedDms.add(j);
      }
      return { ok: true, groups: allowedGroups.size, dms: allowedDms.size };
    }
    case "groups": {
      if (state !== "open" || !sock) return { ok: false, error: `not connected (${state})` };
      const map = await sock.groupFetchAllParticipating();
      const list = Object.values(map || {}).map((g) => ({
        jid: g.id,
        subject: g.subject || g.id,
        participants: (g.participants || []).map((p) => {
          const id = normJid(p.id);
          const lid = normJid(p.lid) || (LID_JID.test(id) ? id : null);
          const pnJid = normJid(p.phoneNumber) || (USER_JID.test(id) ? id : null);
          const phone = pnJid && USER_JID.test(pnJid) ? pnJid.slice(0, -"@s.whatsapp.net".length) : null;
          return {
            id,
            lid,
            phone,
            notify: p.notify || p.name || null,
          };
        }),
      }));
      return { ok: true, groups: list };
    }
    case "send_text": {
      const to = normJid(req.to);
      const isAllowedGroup = GROUP_JID.test(to) && allowedGroups.has(to);
      const isAllowedDm = (USER_JID.test(to) || LID_JID.test(to)) && allowedDms.has(to);
      if (!isAllowedGroup && !isAllowedDm) return { ok: false, error: "refused: recipient not in Kutipan allow-list" };
      if (state !== "open" || !sock) return { ok: false, error: `not connected (${state})` };
      const rl = checkRateLimit(to);
      if (!rl.ok) return rl;
      await waitSendGap(to);
      const content = req.image_path
        ? { image: { url: req.image_path }, caption: String(req.text ?? "") }
        : { text: String(req.text ?? "") };
      const sent = await sock.sendMessage(to, content);
      log(`kutipan send_text to ${isAllowedGroup ? "group" : mask(to)}`);
      return { ok: true, message_id: sent?.key?.id ?? null, key: sent?.key ?? null };
    }
    case "edit_text": {
      const to = normJid(req.to);
      if (!GROUP_JID.test(to) || !allowedGroups.has(to)) return { ok: false, error: "refused: group not in allow-list" };
      if (state !== "open" || !sock) return { ok: false, error: `not connected (${state})` };
      const rl = checkRateLimit(to);
      if (!rl.ok) return rl;
      await waitSendGap(to);
      const key = req.key || { remoteJid: to, id: req.message_id, fromMe: true };
      const sent = await sock.sendMessage(to, { text: String(req.text ?? ""), edit: key });
      return { ok: true, message_id: sent?.key?.id ?? req.message_id ?? null };
    }
    case "react": {
      const to = normJid(req.to);
      if (!GROUP_JID.test(to) || !allowedGroups.has(to)) return { ok: false, error: "refused: group not in allow-list" };
      if (state !== "open" || !sock) return { ok: false, error: `not connected (${state})` };
      const rl = checkRateLimit(to, "react");
      if (!rl.ok) return rl;
      recordRateHit(to, "react");
      await sock.sendMessage(to, { react: { text: String(req.emoji ?? ""), key: req.key } });
      return { ok: true };
    }
    case "pin": {
      const to = normJid(req.to);
      if (!GROUP_JID.test(to) || !allowedGroups.has(to)) return { ok: false, error: "refused: group not in allow-list" };
      if (state !== "open" || !sock) return { ok: false, error: `not connected (${state})` };
      const rl = checkRateLimit(to);
      if (!rl.ok) return rl;
      recordRateHit(to);
      try {
        const key = req.key || { remoteJid: to, id: req.message_id, fromMe: true };
        await sock.sendMessage(to, { pin: key, type: 1, time: 2592000 });
        return { ok: true, pinned: true };
      } catch (e) {
        log(`pin skipped: ${e?.message ?? e}`);
        return { ok: true, pinned: false };
      }
    }
    case "logout":
      stopping = true;
      logoutGuard.beginDeliberateLogout();
      try {
        if (sock && state === "open") await sock.logout();
      } catch (e) {
        log(`logout: ${e.message}`);
      }
      sock?.ev?.removeAllListeners?.("connection.update");
      sock?.end(undefined);
      sock = null;
      logoutGuard.finishDeliberateLogout();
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

/** Test-only seam to exercise `handle("logout")` wiring with an injected fake socket. */
export function __testBindWorker(opts) {
  if ("sock" in opts) sock = opts.sock;
  if ("state" in opts) state = opts.state;
  if ("me" in opts) me = opts.me;
  if ("outSink" in opts && typeof opts.outSink === "function") outSink = opts.outSink;
}
export { handle, logoutGuard };

if (process.env.WA_WORKER_NO_MAIN !== "1") {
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
}
