import { dayKey, type OfficeState } from "@agent-office/shared";
import { hashString, outfitFor } from "../art/characters.ts";
import type { Facing, OfficeLayout, Place } from "../map/tmj.ts";
import { Pathfinder } from "./path.ts";
import {
  busyFamilies,
  intentStep,
  momentSteps,
  steadyIntent,
  whereKey,
  type AgentInfo,
  type BubbleKind,
  type Effect,
  type Intent,
  type Pose,
  type ScreenKind,
  type Step,
} from "./intent.ts";

/**
 * The office "director": turns reducer output into characters that walk,
 * sit and react. Pure and deterministic (own clock, advanced by update()), so
 * the Phaser scene only draws `characters()` and tests can drive it without a
 * browser.
 *
 * Catch-up rule (spec §10.5): every change starts a new plan whose first step
 * must arrive within CATCH_UP_MS. Older moments still queued are dropped,
 * and walking speeds up as needed.
 */
export const BASE_SPEED = 56; // px/s, about 3.5 tiles a second
export const CATCH_UP_MS = 2000;
const DEADLINE_MARGIN_MS = 300;
const FADE_MS = 350;
const RECONCILE_MS = 250;
const MEETING_DEBOUNCE_MS = 3000;
const CHAT_EVERY_MS = 7000;
const CHAT_FOR_MS = 2600;
// playing with the agents (owner request, 2026-10-19)
const POKE_COOLDOWN_MS = 300;
const POKE_WINDOW_MS = 6000;
const POKES_TO_ANGRY = 4;
const POKE_EMOTES: BubbleKind[] = ["exclaim", "heart", "note", "smile"];
/** Feet within this many px of another agent = dropped on them. */
const DROP_ON_AGENT_PX = 14;
/** "Near" your own character: about two and a half tiles (furniture often keeps you a tile away). */
const NEAR_PX = 40;
export const ME_ID = "me";

/** What a drop asks the app to do (opening pages is not the brain's job). */
export type DropAction = { open: "drafts" } | { open: "chat"; agent: string } | null;

export interface CharacterSnapshot {
  id: string;
  name: string;
  look: string;
  x: number;
  y: number;
  facing: Facing;
  moving: boolean;
  seated: boolean;
  pose: Pose;
  bubble: BubbleKind | null;
  carrying: boolean;
  effect: Effect;
  alpha: number;
  needsApproval: boolean;
  /** Being carried by the owner's pointer (drawn lifted, shadow on the floor). */
  held: boolean;
  /** Your own character (id "me"). */
  isMe: boolean;
  /** Temporary speech bubble text (≤ 80 chars, word-boundary clipped) when visible as a full bubble. */
  speechText?: string | null;
  /** True when the agent has a recent reply demoted to a small "💬" chip (tap to reveal for 6 s). */
  speechChip?: boolean;
  /** Horizontal sideways shift (in tile units, -1..1) for a 💬 chip so it never overlaps a visible bubble. */
  speechChipOffsetX?: number;
  /** True when the agent is actively working (used by 3D scene for always-on nameplates & green monitor glow). */
  working?: boolean;
  /** Whether the scene should draw this character's name label (decided by the brain). */
  showName?: boolean;
}

export interface CharacterViewContext {
  selected?: string | null;
  hover?: string | null;
  zoomSteps?: number;
}

export type ScreenGlow = "working" | "alert" | "off";

/** Pure helper: decide whether a character's name label should be shown. */
export function shouldShowName(
  c: { id: string; working?: boolean; needsApproval: boolean; isMe?: boolean },
  view: CharacterViewContext = {},
): boolean {
  const { selected = null, hover = null, zoomSteps = 0 } = view;
  return (
    c.id === selected ||
    c.id === hover ||
    !!c.working ||
    c.needsApproval ||
    zoomSteps >= 2 ||
    (!!c.isMe && !hover && !selected)
  );
}

export type TimeOfDayPeriod = "morning" | "day" | "evening" | "night";
export interface TimeOfDayTint {
  period: TimeOfDayPeriod;
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  bgLight: string;
  bgDark: string;
}

/** Pure KL (Asia/Kuala_Lumpur) time-of-day lighting tint (Task 070). */
export function klTimeOfDayTint(at: Date | number = Date.now()): TimeOfDayTint {
  const date = typeof at === "number" ? new Date(at) : at;
  const hourStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "2-digit",
    hour12: false,
  }).format(date);
  const hour = Number(hourStr) % 24;
  if (hour >= 6 && hour <= 10) {
    return {
      period: "morning",
      sunColor: "#ffe5c0",
      sunIntensity: 2.15,
      hemiSky: "#fff6e5",
      hemiGround: "#d8c7b0",
      hemiIntensity: 1.55,
      bgLight: "#f6eee0",
      bgDark: "#1b2420",
    };
  }
  if (hour >= 11 && hour <= 16) {
    return {
      period: "day",
      sunColor: "#fff5e6",
      sunIntensity: 2.25,
      hemiSky: "#fffaf2",
      hemiGround: "#d8c9b4",
      hemiIntensity: 1.6,
      bgLight: "#f3ede3",
      bgDark: "#1b2622",
    };
  }
  if (hour >= 17 && hour <= 19) {
    return {
      period: "evening",
      sunColor: "#ffd0a1",
      sunIntensity: 2.0,
      hemiSky: "#ffe8d1",
      hemiGround: "#cdb8a0",
      hemiIntensity: 1.45,
      bgLight: "#f1e5d6",
      bgDark: "#1f2226",
    };
  }
  return {
    period: "night",
    sunColor: "#c8dcff",
    sunIntensity: 1.75,
    hemiSky: "#d9e6fa",
    hemiGround: "#9aa8be",
    hemiIntensity: 1.35,
    bgLight: "#e7ecf3",
    bgDark: "#131922",
  };
}

/** Clip speech bubble text to ≤ maxChars (default 80) on a word boundary with "…". Pure. */
export function clipSpeech80(raw: string, maxChars = 80): string {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(maxChars * 0.5) ? slice.slice(0, lastSpace) : slice;
  return `${cut.trimEnd()}…`;
}

/**
 * Resolve which speech bubbles show as full text vs. demoted "💬" chips (Task 070 / 072).
 * - At most `maxVisible` (3) full bubbles at once (newest `seq` wins).
 * - Two agents closer than `minDistPx` (~1.5 tiles = 24 px): the older becomes a chip.
 * - Each chip is also checked against visible bubbles' drawn positions (bubble height ≈ 1.2 tiles = 19.2 px
 *   above the feet); if it overlaps, shift the chip sideways by up to 1 tile (`chipOffsets`).
 */
export function resolveSpeechBubbles(
  entries: { id: string; x: number; y: number; text: string; seq: number }[],
  maxVisible = 3,
  minDistPx = 24,
): { visible: Map<string, string>; chips: Set<string>; chipOffsets: Map<string, number> } {
  const sorted = [...entries].sort((a, b) => b.seq - a.seq);
  const visible = new Map<string, string>();
  const placed: { x: number; y: number }[] = [];
  const chips = new Set<string>();
  const chipEntries: { id: string; x: number; y: number }[] = [];
  for (const e of sorted) {
    const collides = placed.some((p) => Math.hypot(p.x - e.x, p.y - e.y) < minDistPx);
    if (visible.size < maxVisible && !collides) {
      visible.set(e.id, e.text);
      placed.push({ x: e.x, y: e.y });
    } else {
      chips.add(e.id);
      chipEntries.push({ id: e.id, x: e.x, y: e.y });
    }
  }
  const BUBBLE_HEIGHT_PX = 1.2 * T; // ~19.2 px above feet
  const chipOffsets = new Map<string, number>();
  for (const c of chipEntries) {
    const cy = c.y - BUBBLE_HEIGHT_PX;
    const overlapsAt = (offsetTiles: number) => {
      const cx = c.x + offsetTiles * T;
      return placed.some((p) => {
        const py = p.y - BUBBLE_HEIGHT_PX;
        return Math.abs(cx - p.x) < minDistPx && Math.abs(cy - py) < minDistPx;
      });
    };
    if (overlapsAt(0)) {
      if (!overlapsAt(1)) chipOffsets.set(c.id, 1);
      else if (!overlapsAt(-1)) chipOffsets.set(c.id, -1);
      else {
        // Pick whichever side (±1 tile) increases distance from the nearest visible bubble
        const nearest = placed.reduce((best, p) => (Math.hypot(p.x - c.x, p.y - c.y) < Math.hypot(best.x - c.x, best.y - c.y) ? p : best), placed[0]!);
        chipOffsets.set(c.id, c.x >= nearest.x ? 1 : -1);
      }
    }
  }
  return { visible, chips, chipOffsets };
}

export type RackState = "on" | "off" | "error";
export type LampState = "ok" | "warn" | "bad";

interface Char {
  id: string;
  name: string;
  look: string;
  x: number;
  y: number;
  facing: Facing;
  path: { x: number; y: number }[];
  speed: number;
  step: Step | null;
  queue: Step[];
  arrived: boolean;
  holdLeft: number;
  place: Place | null;
  claimed: string | null;
  alpha: number;
  phase: "in" | "leaving" | "gone";
  intent: Intent;
  where: string;
  momentId: number;
  /** When the current plan started, and when its first step arrived (catch-up check). */
  planAt: number;
  planStep: number;
  firstArrivedAt: number | null;
  held: boolean;
  pokes: number[];
}

const T = 16;
const tileOf = (x: number, y: number) => ({ x: Math.floor(x / T), y: Math.floor((y - 1) / T) });

export class OfficeWorld {
  readonly layout: OfficeLayout;
  #path: Pathfinder;
  #places = new Map<string, Place>();
  #byZone = new Map<string, Place[]>();
  #chars = new Map<string, Char>();
  #claims = new Map<string, string>(); // place id -> char id
  #t = 0;
  #lastReconcile = -Infinity;
  #state: OfficeState | null = null;
  #placed = false;
  #agents: AgentInfo[] = [];
  #looks: readonly string[] | undefined;
  #desks = new Map<string, string>(); // agent id -> desk place id
  #familySince = new Map<string, number>();
  #trayBase = -1;
  #trayDrops = 0;
  #notes = 0;
  #racks: RackState[] = [];
  #lamp: LampState = "warn";
  /** Speech bubbles active over agents (text + 6 s bubble expiry + 60 s chip expiry + monotonic recency seq). */
  #speechBubbles = new Map<string, { text: string; expiresAt: number; chipExpiresAt: number; demoted: boolean; seq: number }>();
  #speechSeq = 0;
  #lastIdleSlot = -1;
  /** Wall-clock ms when this world was created (only runs ending after createdAtMs - 5 s may speak). */
  readonly #createdAtMs: number;
  /** IDs of done runs already processed for speech bubbles, so old runs don't pop up bubbles. */
  #seenChatRuns = new Set<string>();
  /** Your own character, walking where you tap (not an agent: reconcile never touches it). */
  #me: Char | null = null;

  constructor(layout: OfficeLayout, looks?: readonly string[], nowFn: () => number = () => Date.now()) {
    this.layout = layout;
    this.#looks = looks;
    this.#createdAtMs = nowFn();
    this.#path = new Pathfinder(layout);
    for (const p of layout.places) {
      this.#places.set(p.id, p);
      if (!this.#byZone.has(p.zone)) this.#byZone.set(p.zone, []);
      this.#byZone.get(p.zone)!.push(p);
    }
  }

  get time(): number {
    return this.#t;
  }

  /**
   * Feed the latest reducer state and agent list. The first call that has
   * agents places everyone instantly and does not replay old moments.
   */
  sync(state: OfficeState, agents: AgentInfo[]): void {
    const first = !this.#placed;
    this.#state = state;
    this.#agents = agents;
    this.#reconcile(first);
    if (agents.length) this.#placed = true;
  }

  update(dtMs: number): void {
    this.#t += dtMs;
    for (const [id, s] of this.#speechBubbles) {
      const limit = s.demoted ? s.chipExpiresAt : s.expiresAt;
      if (this.#t >= limit) this.#speechBubbles.delete(id);
    }
    const idleSlot = Math.floor(this.#t / 25_000);
    const idleDue = idleSlot !== this.#lastIdleSlot;
    if (this.#state && (idleDue || this.#t - this.#lastReconcile >= RECONCILE_MS)) {
      this.#lastIdleSlot = idleSlot;
      this.#reconcile(false);
    }
    for (const ch of this.#chars.values()) this.#tick(ch, dtMs);
    if (this.#me) this.#tick(this.#me, dtMs);
    for (const [id, ch] of this.#chars) if (ch.phase === "gone") this.#chars.delete(id);
  }

  /** Show a temporary speech bubble over an agent for durationMs (default 6000 ms; demoted 💬 chips last 60 s). */
  saySpeech(agentId: string, text: string, durationMs = 6000): void {
    const clean = clipSpeech80(text, 80);
    if (!clean) return;
    this.#speechBubbles.set(agentId, {
      text: clean,
      expiresAt: this.#t + durationMs,
      chipExpiresAt: this.#t + Math.max(60_000, durationMs),
      demoted: false,
      seq: ++this.#speechSeq,
    });
  }

  /** Promote a demoted "💬" chip to a visible speech bubble for 6 s (when tapped). */
  revealSpeech(agentId: string, durationMs = 6000): boolean {
    const cur = this.#speechBubbles.get(agentId);
    if (!cur) return false;
    cur.seq = ++this.#speechSeq;
    cur.demoted = false;
    cur.expiresAt = this.#t + durationMs;
    cur.chipExpiresAt = Math.max(cur.chipExpiresAt, this.#t + 60_000);
    return true;
  }

  /** Bounding box (in tile units) of all present characters + occupied desks, for 3D camera framing. */
  focusBounds(): { minX: number; maxX: number; minY: number; maxY: number } {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const include = (tx: number, ty: number) => {
      minX = Math.min(minX, tx);
      maxX = Math.max(maxX, tx);
      minY = Math.min(minY, ty);
      maxY = Math.max(maxY, ty);
    };
    for (const ch of this.#chars.values()) {
      if (ch.phase !== "in") continue;
      include(ch.x / T, ch.y / T);
    }
    if (this.#me) include(this.#me.x / T, this.#me.y / T);
    for (const deskId of this.#desks.values()) {
      const p = this.#places.get(deskId);
      if (p) include(p.tx + 0.5, p.ty - 1);
    }
    if (!Number.isFinite(minX)) {
      const dz = this.layout.zones.desks;
      if (dz) return { minX: dz.x / T, maxX: (dz.x + dz.w) / T, minY: dz.y / T, maxY: (dz.y + dz.h) / T };
      return { minX: 0, maxX: this.layout.width, minY: 0, maxY: this.layout.height };
    }
    return {
      minX: Math.max(0, minX - 2),
      maxX: Math.min(this.layout.width, maxX + 2),
      minY: Math.max(0, minY - 2),
      maxY: Math.min(this.layout.height, maxY + 2),
    };
  }

  characters(view: CharacterViewContext = {}): CharacterSnapshot[] {
    const chatting = this.#chatters();
    const near = this.nearMe();
    const all = [...this.#chars.values(), ...(this.#me ? [this.#me] : [])];
    const speechEntries: { id: string; x: number; y: number; text: string; seq: number }[] = [];
    for (const ch of all) {
      const s = this.#speechBubbles.get(ch.id);
      if (s && ch.alpha > 0.1) speechEntries.push({ id: ch.id, x: ch.x, y: ch.y, text: s.text, seq: s.seq });
    }
    const resolvedSpeech = resolveSpeechBubbles(speechEntries, 3, 24);
    for (const id of resolvedSpeech.chips) {
      const s = this.#speechBubbles.get(id);
      if (s) s.demoted = true;
    }
    return all.map((ch) => {
      const step = ch.step;
      const at = ch.arrived && step;
      const seated = !!(at && ch.place && ch.place.kind !== "spot");
      let pose: Pose = at ? step.pose : "stand";
      if (seated && pose === "stand") pose = "sit";
      if (!seated && pose !== "hand") pose = "stand";
      // the agent next to you turns to look at you
      const facing = near === ch.id && this.#me && !seated && ch.arrived ? faceTowards(ch, this.#me) : ch.facing;
      const visibleText = resolvedSpeech.visible.get(ch.id) ?? null;
      const isChip = resolvedSpeech.chips.has(ch.id);
      const isWorking = ch.id !== ME_ID && this.#state?.agents[ch.id]?.activity === "working";
      const needsApproval = ch.id !== ME_ID && ch.intent.bubble === "alert";
      const isMe = ch.id === ME_ID;
      return {
        id: ch.id,
        name: ch.name,
        look: ch.look,
        x: ch.x,
        y: ch.y,
        facing,
        moving: !ch.arrived && !ch.held,
        seated: seated && !ch.held,
        pose: ch.held ? "stand" : pose,
        bubble: ch.held ? "exclaim" : at ? (chatting.has(ch.id) && !step.bubble ? "chat" : step.bubble) : null,
        carrying: !!step?.carrying && !ch.arrived,
        effect: at && !ch.held ? step.effect : null,
        alpha: ch.alpha,
        needsApproval,
        held: ch.held,
        isMe,
        speechText: visibleText,
        speechChip: isChip,
        speechChipOffsetX: resolvedSpeech.chipOffsets.get(ch.id) ?? 0,
        working: isWorking,
        showName: shouldShowName({ id: ch.id, working: isWorking, needsApproval, isMe }, view),
      };
    });
  }

  /** Desk number (1-based, from "desk-N") -> what its monitor shows. */
  screens(): Map<number, ScreenKind> {
    const out = new Map<number, ScreenKind>();
    for (const [agentId, placeId] of this.#desks) {
      const ch = this.#chars.get(agentId);
      const n = Number(placeId.replace(/^desk-/, ""));
      if (Number.isFinite(n)) out.set(n, ch && ch.phase === "in" ? ch.intent.screen : "off");
    }
    return out;
  }

  /** Desk number (1-based) -> monitor glow state for 3D scene ("working" | "alert" | "off"). */
  screenGlows(): Map<number, ScreenGlow> {
    const out = new Map<number, ScreenGlow>();
    for (const [desk, kind] of this.screens()) {
      if (kind === "alert") out.set(desk, "alert");
      else if (kind === "code" || kind === "browser") out.set(desk, "working");
      else out.set(desk, "off");
    }
    return out;
  }

  racks(): RackState[] {
    return this.#racks;
  }

  lamp(): LampState {
    return this.#lamp;
  }

  trayCount(): number {
    return Math.min(3, Math.max(0, this.#trayBase) + this.#trayDrops);
  }

  notesPinned(): number {
    return this.#notes;
  }

  deskOf(agentId: string): string | null {
    return this.#desks.get(agentId) ?? null;
  }

  /** For tests and the debug overlay. */
  debug(agentId: string) {
    const ch = this.#chars.get(agentId);
    if (!ch) return null;
    return {
      stepKind: ch.step?.kind ?? null,
      arrived: ch.arrived,
      place: ch.place?.id ?? null,
      x: ch.x,
      y: ch.y,
      queued: ch.queue.length,
      phase: ch.phase,
      planAt: ch.planAt,
      firstArrivedAt: ch.firstArrivedAt,
    };
  }

  // ------------------------------------------------------------------ playing with the agents

  /**
   * Tap an agent: it hops with an emote, then goes back to what it was doing. Poke it too often
   * and it gets angry. A real event still wins (it re-plans, catch-up rule). False = ignored.
   */
  poke(id: string): boolean {
    const ch = this.#chars.get(id);
    if (!ch || ch.phase !== "in" || ch.held || ch.intent.bubble === "alert") return false;
    if (ch.pokes.length && this.#t - ch.pokes[ch.pokes.length - 1]! < POKE_COOLDOWN_MS) return false;
    ch.pokes = [...ch.pokes.filter((at) => this.#t - at < POKE_WINDOW_MS), this.#t];
    const angry = ch.pokes.length >= POKES_TO_ANGRY;
    const bubble = angry ? "angry" : POKE_EMOTES[(ch.pokes.length - 1) % POKE_EMOTES.length]!;
    this.#act(ch, [{ kind: "moment", target: { here: true }, pose: "stand", bubble, carrying: false, effect: "jump", hold: angry ? 2000 : 1200 }]);
    return true;
  }

  /** Pick an agent up (it stops where it is and dangles from the pointer). */
  grab(id: string): boolean {
    const ch = this.#chars.get(id);
    if (!ch || ch.phase !== "in") return false;
    ch.held = true;
    ch.path = [];
    ch.arrived = true;
    return true;
  }

  holdAt(id: string, x: number, y: number): void {
    const ch = this.#chars.get(id);
    if (!ch?.held) return;
    ch.x = Math.max(0, Math.min(this.layout.width * T, x));
    ch.y = Math.max(T, Math.min(this.layout.height * T, y));
  }

  /**
   * Put a held agent down. Where it lands decides what it does for a few seconds before walking
   * back to its work: pantry = coffee, meeting room = meeting, library = reading, on another agent
   * = the two chat. The whiteboard and your desk also ask the app to open Drafts / Chat.
   */
  drop(id: string, x: number, y: number): DropAction {
    const ch = this.#chars.get(id);
    if (!ch?.held) return null;
    ch.held = false;
    const free = this.#path.nearestFree(Math.floor(x / T), Math.floor((y - 1) / T));
    if (free) {
      ch.x = free.x * T + T / 2;
      ch.y = (free.y + 1) * T;
    }
    const step = (target: Step["target"], bubble: BubbleKind, hold: number, pose: Pose = "stand"): Step => ({ kind: "moment", target, pose, bubble, carrying: false, effect: null, hold });
    const other = [...this.#chars.values()].find((o) => o !== ch && o.phase === "in" && !o.held && Math.hypot(o.x - x, o.y - y) <= DROP_ON_AGENT_PX);
    if (other) {
      const spot = this.#path.nearestFree(Math.floor(other.x / T) + 1, Math.floor((other.y - 1) / T));
      const tile = spot ? { tx: spot.x, ty: spot.y, facing: (spot.x * T + T / 2 >= other.x ? "left" : "right") as Facing } : null;
      this.#act(ch, [step(tile ? { tile } : { here: true }, "chat", 5000)]);
      if (other.intent.bubble !== "alert") this.#act(other, [step({ here: true }, "chat", 5000)]);
      return null;
    }
    switch (zoneAt(this.layout, x, y)) {
      case "pantry":
        this.#act(ch, [step(this.#places.has("pantry-coffee") ? { place: "pantry-coffee" } : { zone: "pantry" }, "coffee", 8000)]);
        return null;
      case "meeting_room":
        this.#act(ch, [step({ zone: "meeting_room" }, "chat", 8000, "sit")]);
        return null;
      case "library":
        this.#act(ch, [step({ zone: "library" }, "book", 5000)]);
        return null;
      case "whiteboard":
        this.#act(ch, [step({ zone: "whiteboard" }, "exclaim", 2500)]);
        return { open: "drafts" };
      case "owner_desk":
        this.#act(ch, [step({ here: true }, "chat", 2500)]);
        return { open: "chat", agent: id };
      default:
        this.#act(ch, [step({ here: true }, "exclaim", 4000)]);
        return null;
    }
  }

  /** Show (or hide, with null) your own character, named after you. It starts next to the owner's desk. */
  setMe(name: string | null): void {
    if (!name) {
      this.#me = null;
      return;
    }
    if (this.#me) {
      this.#me.name = name;
      return;
    }
    const desk = this.#byZone.get("owner_desk")?.[0] ?? this.#byZone.get("entrance")?.[0];
    const spot = desk ? this.#path.nearestFree(desk.tx, desk.ty + 1) : null;
    const x = spot ? spot.x * T + T / 2 : (desk?.x ?? 0);
    const y = spot ? (spot.y + 1) * T : (desk?.y ?? 0);
    const intent: Intent = { present: true, target: { here: true }, pose: "stand", bubble: null, screen: "off" };
    this.#me = {
      id: ME_ID,
      name,
      look: "boss",
      x,
      y,
      facing: "down",
      path: [],
      speed: BASE_SPEED * 1.3,
      step: intentStep(intent),
      queue: [],
      arrived: true,
      holdLeft: 0,
      place: null,
      claimed: null,
      alpha: 1,
      phase: "in",
      intent,
      where: "",
      momentId: 0,
      planAt: this.#t,
      planStep: 0,
      firstArrivedAt: this.#t,
      held: false,
      pokes: [],
    };
  }

  /** Walk your character to a point (the nearest walkable tile). */
  meWalkTo(x: number, y: number): void {
    const me = this.#me;
    if (!me) return;
    const free = this.#path.nearestFree(Math.floor(x / T), Math.floor((y - 1) / T));
    if (!free) return;
    me.queue = [];
    me.step = { kind: "steady", target: { tile: { tx: free.x, ty: free.y, facing: me.facing } }, pose: "stand", bubble: null, carrying: false, effect: null, hold: 0 };
    const place = this.#resolve(me, me.step);
    me.place = null; // you never sit down
    me.path = place ? this.#route(me, place) : [];
    me.speed = BASE_SPEED * 1.3;
    me.arrived = !me.path.length;
  }

  /** One tile in a direction (arrow keys / WASD). */
  meStep(dir: Facing): void {
    const me = this.#me;
    if (!me || !me.arrived) return;
    const t = tileOf(me.x, me.y);
    const [dx, dy] = dir === "up" ? [0, -1] : dir === "down" ? [0, 1] : dir === "left" ? [-1, 0] : [1, 0];
    me.facing = dir;
    if (!this.#path.isFree(t.x + dx, t.y + dy)) return;
    this.meWalkTo((t.x + dx) * T + T / 2, (t.y + dy + 1) * T);
  }

  /** The agent standing next to your character (to chat with), or null. */
  nearMe(): string | null {
    const me = this.#me;
    if (!me || !me.arrived) return null;
    let best: { id: string; d: number } | null = null;
    for (const ch of this.#chars.values()) {
      if (ch.phase !== "in" || ch.held || ch.alpha < 1) continue;
      const d = Math.hypot(ch.x - me.x, ch.y - me.y);
      if (d <= NEAR_PX && (!best || d < best.d)) best = { id: ch.id, d };
    }
    return best?.id ?? null;
  }

  /** Do `steps` now, then go back to the steady intent (a later real event re-plans as usual). */
  #act(ch: Char, steps: Step[]): void {
    this.#plan(ch, [...steps, intentStep(ch.intent)]);
  }

  // ------------------------------------------------------------------ planning

  #reconcile(first: boolean): void {
    const state = this.#state!;
    this.#lastReconcile = this.#t;
    this.#desks = assignDesks(this.#agents, this.layout);
    const slugToId = new Map(this.#agents.map((a) => [a.slug, a.id]));

    // runners -> racks and the server-room lamp
    const runners = Object.values(state.runners).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    this.#racks = runners.map((r) => (r.online ? "on" : "error"));
    this.#lamp = runners.length === 0 ? "warn" : runners.some((r) => !r.online) ? "bad" : "ok";
    const anyOnline = runners.some((r) => r.online);

    if (this.#trayBase < 0) {
      const today = dayKey(new Date().toISOString());
      this.#trayBase = Object.values(state.runs).filter((r) => r.status === "done" && r.ended_at && dayKey(r.ended_at) === today).length;
    }

    // track completed chat runs and trigger speech bubbles ONLY for runs ending after world creation (-5 s grace; Task 070 #1)
    for (const r of Object.values(state.runs)) {
      if (r.status !== "done" || this.#seenChatRuns.has(r.id)) continue;
      this.#seenChatRuns.add(r.id);
      if (first) continue;
      const endedMs = r.ended_at ? Date.parse(r.ended_at) : Number.NaN;
      if (!Number.isFinite(endedMs) || endedMs < this.#createdAtMs - 5_000) continue;
      const job = state.jobs[r.job_id];
      if (job && job.type === "chat" && r.output?.trim()) {
        this.saySpeech(r.agent_id, r.output, 6000);
      }
    }
    if (this.#seenChatRuns.size > 200) {
      for (const id of this.#seenChatRuns) {
        if (this.#seenChatRuns.size <= 200) break;
        this.#seenChatRuns.delete(id);
      }
    }

    // a handoff chain with both ends busy for a while -> meeting room
    const families = busyFamilies(state);
    for (const root of [...this.#familySince.keys()]) if (!families.has(root)) this.#familySince.delete(root);
    const inMeeting = new Set<string>();
    for (const [root, ids] of families) {
      if (!this.#familySince.has(root)) this.#familySince.set(root, this.#t);
      if (first || this.#t - this.#familySince.get(root)! >= MEETING_DEBOUNCE_MS) for (const id of ids) inMeeting.add(id);
    }

    const queued = new Set(Object.values(state.jobs).filter((j) => j.status === "queued").map((j) => j.agent_id));
    // Task 070 #4: distribute idle agents so at most 3 are in pantry and at most 3 in library; the rest sit at their home desk
    const idleIds = this.#agents
      .filter((a) => {
        if (!a.enabled) return false;
        const v = state.agents[a.id];
        if (v?.activity === "away" || v?.activity === "working" || v?.activity === "waiting_approval") return false;
        if (queued.has(a.id) && !state.paused) return false;
        return true;
      })
      .map((a) => a.id)
      .sort((a, b) => a.localeCompare(b));
    const idleRotate = idleIds.length > 6 ? Math.floor(this.#t / 25_000) % idleIds.length : 0;
    const rotatedIdle = idleRotate ? [...idleIds.slice(idleRotate), ...idleIds.slice(0, idleRotate)] : idleIds;
    const idleZoneOf = new Map<string, "pantry" | "library" | "desk">();
    rotatedIdle.forEach((id, idx) => {
      if (idx < 3) idleZoneOf.set(id, "pantry");
      else if (idx < 6) idleZoneOf.set(id, "library");
      else idleZoneOf.set(id, "desk");
    });

    const seen = new Set<string>();
    for (const agent of this.#agents) {
      seen.add(agent.id);
      const view = state.agents[agent.id];
      const runnerOnline = !!agent.external || (agent.runner_id ? !!state.runners[agent.runner_id]?.online : anyOnline);
      const rawIntent = steadyIntent(agent, view, {
        desk: this.#desks.get(agent.id) ?? null,
        runnerOnline,
        inMeeting: inMeeting.has(agent.id),
        hasQueuedJob: queued.has(agent.id),
        paused: state.paused,
      });
      const idleSpot = idleZoneOf.get(agent.id);
      const deskId = this.#desks.get(agent.id);
      const intent: Intent =
        idleSpot === "desk"
          ? deskId
            ? { ...rawIntent, target: { place: deskId }, pose: "sit" }
            : { ...rawIntent, target: { zone: "meeting_room" }, pose: "sit" }
          : idleSpot === "library"
            ? { ...rawIntent, target: { zone: "library" }, pose: "stand" }
            : rawIntent;
      const look = outfitFor(agent, this.#looks);
      let ch = this.#chars.get(agent.id);
      if (!ch || ch.phase === "gone") {
        if (intent.present) this.#spawn(agent, look, intent, first, view?.moment?.event_id ?? 0);
        continue;
      }
      ch.name = agent.name;
      ch.look = look;
      const moment = view?.moment;
      const where = whereKey(intent);
      if (ch.held) {
        // in the owner's hand: remember what changed, act on it when dropped
        ch.intent = intent;
        ch.where = where;
        if (moment) ch.momentId = Math.max(ch.momentId, moment.event_id);
        continue;
      }
      if (moment && moment.event_id > ch.momentId) {
        ch.momentId = moment.event_id;
        const steps = first ? [] : momentSteps(moment, (slug) => this.#desks.get(slugToId.get(slug) ?? "") ?? null);
        if (steps.length || where !== ch.where) this.#plan(ch, [...steps, intentStep(intent)]);
      } else if (where !== ch.where) {
        this.#plan(ch, [intentStep(intent)]);
      } else {
        // same place, new look (bubble, pose): change it where they stand
        const last = ch.queue.length ? ch.queue[ch.queue.length - 1]! : ch.step;
        if (last && last.kind !== "moment") {
          last.pose = intent.pose;
          last.bubble = intent.bubble;
        }
      }
      ch.intent = intent;
      ch.where = where;
      if (ch.phase === "leaving" && intent.present) ch.phase = "in";
    }
    // agents deleted from the config walk out
    for (const ch of this.#chars.values()) {
      if (seen.has(ch.id) || ch.step?.kind === "leave") continue;
      ch.intent = { ...ch.intent, present: false, screen: "off", bubble: null };
      this.#plan(ch, [intentStep(ch.intent)]);
    }
  }

  #spawn(agent: AgentInfo, look: string, intent: Intent, instant: boolean, momentId: number): Char {
    const door = this.#byZone.get("entrance")?.[0];
    const ch: Char = {
      id: agent.id,
      name: agent.name,
      look,
      x: door?.x ?? 0,
      y: door?.y ?? 0,
      facing: "up",
      path: [],
      speed: BASE_SPEED,
      step: null,
      queue: [],
      arrived: true,
      holdLeft: 0,
      place: null,
      claimed: null,
      alpha: instant ? 1 : 0,
      phase: "in",
      intent,
      where: whereKey(intent),
      momentId,
      planAt: this.#t,
      planStep: 0,
      firstArrivedAt: this.#t,
      held: false,
      pokes: [],
    };
    this.#chars.set(agent.id, ch);
    if (instant) {
      ch.step = intentStep(intent);
      const place = this.#resolve(ch, ch.step);
      if (place) {
        ch.x = place.x;
        ch.y = place.y;
        ch.facing = place.facing;
        ch.place = place;
      }
      ch.arrived = true;
    } else {
      this.#plan(ch, [intentStep(intent)]);
    }
    return ch;
  }

  /** Replace whatever the character was doing with `steps`; the first must land within the catch-up window. */
  #plan(ch: Char, steps: Step[]): void {
    ch.queue = steps;
    ch.planAt = this.#t;
    ch.planStep = 0;
    ch.firstArrivedAt = null;
    this.#next(ch, this.#t + CATCH_UP_MS - DEADLINE_MARGIN_MS);
  }

  #next(ch: Char, deadline: number | null): void {
    const step = ch.queue.shift() ?? null;
    if (!step) return;
    ch.step = step;
    ch.planStep++;
    ch.holdLeft = step.hold;
    const place = "here" in step.target ? ch.place : this.#resolve(ch, step);
    ch.place = place;
    ch.path = place ? this.#route(ch, place) : [];
    const dist = pathLength(ch.x, ch.y, ch.path);
    const secondsLeft = deadline === null ? Infinity : Math.max(0.25, (deadline - this.#t) / 1000);
    ch.speed = Math.max(BASE_SPEED, dist / secondsLeft);
    ch.arrived = false;
    if (dist === 0) this.#arrive(ch);
  }

  #resolve(ch: Char, step: Step): Place | null {
    const t = step.target;
    let place: Place | null = null;
    if ("place" in t) place = this.#places.get(t.place) ?? null;
    else if ("zone" in t) place = this.#pick(ch, t.zone);
    else if ("visit" in t) place = this.#visitSpot(t.visit);
    else if ("tile" in t) place = { id: `tile-${t.tile.tx}-${t.tile.ty}`, kind: "spot", zone: "", facing: t.tile.facing, chair: "none", x: t.tile.tx * T + T / 2, y: (t.tile.ty + 1) * T, tx: t.tile.tx, ty: t.tile.ty };
    // leaving frees the old spot; a short visit keeps it (they come back)
    if (step.kind === "leave") this.#release(ch);
    else if (place && !("visit" in t) && !("tile" in t)) this.#claim(ch, place);
    return place;
  }

  #pick(ch: Char, zone: string): Place | null {
    const options = this.#byZone.get(zone);
    if (!options?.length) return null;
    // keep the current spot when already in that zone
    if (ch.place && ch.place.zone === zone && this.#claims.get(ch.place.id) === ch.id) return ch.place;
    const ranked = [...options].sort((a, b) => hashString(ch.id + a.id) - hashString(ch.id + b.id));
    return ranked.find((p) => !this.#claims.has(p.id) || this.#claims.get(p.id) === ch.id) ?? ranked[0]!;
  }

  #claim(ch: Char, place: Place): void {
    if (ch.claimed && ch.claimed !== place.id && this.#claims.get(ch.claimed) === ch.id) this.#claims.delete(ch.claimed);
    this.#claims.set(place.id, ch.id);
    ch.claimed = place.id;
  }

  #release(ch: Char): void {
    if (ch.claimed && this.#claims.get(ch.claimed) === ch.id) this.#claims.delete(ch.claimed);
    ch.claimed = null;
  }

  /** A standing spot beside a desk, for visitors (handoffs). */
  #visitSpot(deskId: string): Place | null {
    const desk = this.#places.get(deskId);
    if (!desk) return null;
    const options: [number, number, Facing][] = [
      [desk.tx - 1, desk.ty, "right"],
      [desk.tx + 2, desk.ty, "left"],
      [desk.tx, desk.ty + 1, "up"],
    ];
    const free = options.find(([x, y]) => this.#path.isFree(x, y));
    if (!free) return null;
    const [tx, ty, facing] = free;
    return { id: `visit-${deskId}`, kind: "spot", zone: "desks", facing, chair: "none", x: tx * T + T / 2, y: (ty + 1) * T, tx, ty };
  }

  #route(ch: Char, place: Place): { x: number; y: number }[] {
    const from = tileOf(ch.x, ch.y);
    const tiles = this.#path.find(from.x, from.y, place.tx, place.ty);
    if (!tiles) {
      // unreachable (map edited mid-walk?): appear there rather than get stuck
      ch.x = place.x;
      ch.y = place.y;
      return [];
    }
    const pts = tiles.slice(1).map((p) => ({ x: p.x * T + T / 2, y: (p.y + 1) * T }));
    pts.pop();
    pts.push({ x: place.x, y: place.y });
    return pts;
  }

  // ------------------------------------------------------------------ motion

  #tick(ch: Char, dt: number): void {
    if (ch.phase === "in" && ch.alpha < 1) ch.alpha = Math.min(1, ch.alpha + dt / FADE_MS);
    if (ch.phase === "leaving") {
      ch.alpha = Math.max(0, ch.alpha - dt / FADE_MS);
      if (ch.alpha === 0) {
        ch.phase = "gone";
        this.#release(ch);
      }
      return;
    }
    if (!ch.step || ch.held) return;
    if (!ch.arrived) {
      let budget = (ch.speed * dt) / 1000;
      while (budget > 0 && ch.path.length) {
        const wp = ch.path[0]!;
        const dx = wp.x - ch.x;
        const dy = wp.y - ch.y;
        const d = Math.hypot(dx, dy);
        if (d > 0.01) ch.facing = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
        if (d <= budget) {
          ch.x = wp.x;
          ch.y = wp.y;
          ch.path.shift();
          budget -= d;
        } else {
          ch.x += (dx / d) * budget;
          ch.y += (dy / d) * budget;
          budget = 0;
        }
      }
      if (!ch.path.length) this.#arrive(ch);
      return;
    }
    if (ch.step.hold > 0) {
      ch.holdLeft -= dt;
      if (ch.holdLeft <= 0) this.#next(ch, null);
    }
  }

  #arrive(ch: Char): void {
    ch.arrived = true;
    if (ch.planStep === 1 && ch.firstArrivedAt === null) ch.firstArrivedAt = this.#t;
    if (ch.place) ch.facing = ch.place.facing;
    const step = ch.step!;
    if (step.onArrive === "drop_tray") this.#trayDrops++;
    if (step.onArrive === "pin_note") this.#notes = Math.min(6, this.#notes + 1);
    if (step.kind === "leave") ch.phase = "leaving";
    else if (step.hold === 0 && ch.queue.length) this.#next(ch, null);
  }

  /** Idle agents standing around in the pantry chat now and then. */
  #chatters(): Set<string> {
    const out = new Set<string>();
    if (this.#t % CHAT_EVERY_MS > CHAT_FOR_MS) return out;
    const idle = [...this.#chars.values()].filter((c) => c.arrived && c.phase === "in" && c.step?.kind === "steady" && c.place?.zone === "pantry");
    if (idle.length < 2) return out;
    // a different pair each round
    const round = Math.floor(this.#t / CHAT_EVERY_MS);
    const sorted = idle.sort((a, b) => a.id.localeCompare(b.id));
    const i = round % sorted.length;
    out.add(sorted[i]!.id);
    out.add(sorted[(i + 1) % sorted.length]!.id);
    return out;
  }
}

function pathLength(x: number, y: number, path: { x: number; y: number }[]): number {
  let d = 0;
  for (const p of path) {
    d += Math.hypot(p.x - x, p.y - y);
    x = p.x;
    y = p.y;
  }
  return d;
}

/**
 * Desk per agent, stable by agent id order: agents with desk_x/desk_y set get the nearest free
 * desk to that tile, everyone else gets the next free desk in stable id order.
 */
export function assignDesks(agents: AgentInfo[], layout: OfficeLayout): Map<string, string> {
  const desks = layout.places.filter((p) => p.kind === "desk");
  const free = new Set(desks.map((d) => d.id));
  const out = new Map<string, string>();
  const pinned = agents.filter((x) => x.desk_x || x.desk_y).sort((a, b) => a.id.localeCompare(b.id));
  for (const a of pinned) {
    const best = desks.filter((d) => free.has(d.id)).sort((p, q) => Math.hypot(p.tx - a.desk_x, p.ty - a.desk_y) - Math.hypot(q.tx - a.desk_x, q.ty - a.desk_y))[0];
    if (best) {
      out.set(a.id, best.id);
      free.delete(best.id);
    }
  }
  const rest = agents.filter((x) => !out.has(x.id)).sort((a, b) => a.id.localeCompare(b.id));
  for (const a of rest) {
    const d = desks.find((x) => free.has(x.id));
    if (!d) continue;
    out.set(a.id, d.id);
    free.delete(d.id);
  }
  return out;
}

/** Which named zone a point is in, or null. Zones can nest (the whiteboard is in the meeting room): the smallest wins. */
export function zoneAt(layout: OfficeLayout, x: number, y: number): string | null {
  let best: { name: string; area: number } | null = null;
  for (const [name, z] of Object.entries(layout.zones)) {
    if (x < z.x || x > z.x + z.w || y < z.y || y > z.y + z.h) continue;
    if (!best || z.w * z.h < best.area) best = { name, area: z.w * z.h };
  }
  return best?.name ?? null;
}

function faceTowards(from: { x: number; y: number }, to: { x: number; y: number }): Facing {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
}
