import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function normJid(j) {
  if (!j || typeof j !== "string") return "";
  return j.trim().replace(/:\d+@/, "@");
}

/**
 * Shared persistent WhatsApp rate limiter used directly by `worker.mjs` and tested in `apps/hub/test/`.
 * - `kutipan` (global + per-target): `maxPerHour` (default 20/hour)
 * - `self_send` (071 WhatsApp-to-me): separate `maxPerHour` bucket (default 20/hour)
 * - `react` (group emoji reactions): separate `maxReactsPerHour` bucket (default 30/hour, never blocks sends)
 */
export function createWaRateLimiter({ filePath, maxPerHour = 20, maxReactsPerHour = 30 }) {
  const load = () => {
    try {
      if (existsSync(filePath)) {
        const parsed = JSON.parse(readFileSync(filePath, "utf8"));
        if (parsed && typeof parsed === "object") {
          return {
            global: Array.isArray(parsed.global) ? parsed.global.filter((n) => typeof n === "number") : [],
            selfSend: Array.isArray(parsed.selfSend) ? parsed.selfSend.filter((n) => typeof n === "number") : [],
            reacts: Array.isArray(parsed.reacts) ? parsed.reacts.filter((n) => typeof n === "number") : [],
            byTarget: parsed.byTarget && typeof parsed.byTarget === "object" ? parsed.byTarget : {},
          };
        }
      }
    } catch {
      /* ignore corrupt file */
    }
    return { global: [], selfSend: [], reacts: [], byTarget: {} };
  };

  const state = load();

  const save = () => {
    try {
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(filePath, JSON.stringify(state), "utf8");
    } catch {
      /* best effort */
    }
  };

  const prune = (now) => {
    const cutoff = now - 3_600_000;
    state.global = state.global.filter((t) => t > cutoff);
    state.selfSend = state.selfSend.filter((t) => t > cutoff);
    state.reacts = state.reacts.filter((t) => t > cutoff);
    for (const k of Object.keys(state.byTarget)) {
      const kept = (state.byTarget[k] || []).filter((t) => t > cutoff);
      if (kept.length) state.byTarget[k] = kept;
      else delete state.byTarget[k];
    }
  };

  return {
    check(target, kind = "kutipan", now = Date.now()) {
      prune(now);
      if (kind === "self_send") {
        if (state.selfSend.length >= maxPerHour) {
          return { ok: false, error: `self-send rate limit reached (${maxPerHour}/hour)` };
        }
        return { ok: true };
      }
      if (kind === "react") {
        if (state.reacts.length >= maxReactsPerHour) {
          return { ok: false, error: `react rate limit reached (${maxReactsPerHour}/hour)` };
        }
        return { ok: true };
      }
      if (state.global.length >= maxPerHour) {
        return { ok: false, error: `rate limit reached (${maxPerHour}/hour)` };
      }
      const key = normJid(target) || "global";
      const targetHits = state.byTarget[key] || [];
      if (targetHits.length >= maxPerHour) {
        return { ok: false, error: `per-number rate limit reached (${maxPerHour}/hour)` };
      }
      return { ok: true };
    },
    record(target, kind = "kutipan", now = Date.now()) {
      prune(now);
      if (kind === "self_send") {
        state.selfSend.push(now);
        save();
        return;
      }
      if (kind === "react") {
        state.reacts.push(now);
        save();
        return;
      }
      state.global.push(now);
      const key = normJid(target) || "global";
      if (!state.byTarget[key]) state.byTarget[key] = [];
      state.byTarget[key].push(now);
      save();
    },
  };
}

/**
 * N12 + 057-review-3 #5: Tracks deliberate logout so a delayed Baileys `connection.update` close(loggedOut)
 * emitted during or after `sock.logout()` NEVER emits `deliberate: false` (and never triggers a false Telegram alert).
 */
export function createLogoutGuard({ onLoggedOut }) {
  let deliberateLogout = false;
  let emittedForCurrentLogout = false;

  return {
    /** Called on next `start` / `connect` to reset state for a fresh session. */
    onStart() {
      deliberateLogout = false;
      emittedForCurrentLogout = false;
    },
    /** Called right before `sock.logout()`. */
    beginDeliberateLogout() {
      deliberateLogout = true;
      emittedForCurrentLogout = false;
    },
    /** Called from the socket's `connection.update` close handler when `code === DisconnectReason.loggedOut`. */
    onCloseLoggedOut() {
      if (deliberateLogout) {
        if (!emittedForCurrentLogout) {
          emittedForCurrentLogout = true;
          onLoggedOut(true);
        }
        deliberateLogout = false;
        return true;
      }
      onLoggedOut(false);
      return false;
    },
    /** Called at the end of `case "logout"` after `sock.logout()` + `sock.end()`. */
    finishDeliberateLogout() {
      if (!emittedForCurrentLogout) {
        emittedForCurrentLogout = true;
        onLoggedOut(true);
      }
    },
  };
}

/**
 * Photobooth bot: who may be answered, and how often. A chat can only be answered within `windowMs` of its own
 * last message, so the bot can never write first. Memory only: chats are forgotten when the window passes.
 */
export function createReplyGate({ windowMs = 24 * 3_600_000, perChatPerHour = 12, inboundPerHour = 30, perHour = 400 }) {
  const chats = new Map(); // chat -> { last, in: number[], out: number[] }
  let sent = [];
  const recent = (list, now) => list.filter((t) => t > now - 3_600_000);
  return {
    /** The guest wrote. False when this chat is flooding and should be ignored. */
    inbound(chat, now) {
      for (const [k, c] of chats) if (now - c.last > windowMs) chats.delete(k);
      const c = chats.get(chat) ?? { last: 0, in: [], out: [] };
      c.last = now;
      c.in = recent(c.in, now);
      chats.set(chat, c);
      if (c.in.length >= inboundPerHour) return false;
      c.in.push(now);
      return true;
    },
    /** May we answer now? Counts the answer when allowed. */
    take(chat, now) {
      const c = chats.get(chat);
      if (!c || now - c.last > windowMs) return { ok: false, error: "refused: this chat has not written in the last 24 hours" };
      c.out = recent(c.out, now);
      sent = recent(sent, now);
      if (c.out.length >= perChatPerHour) return { ok: false, error: "rate limit: too many answers to this chat" };
      if (sent.length >= perHour) return { ok: false, error: "rate limit: too many answers this hour" };
      c.out.push(now);
      sent.push(now);
      return { ok: true };
    },
  };
}
