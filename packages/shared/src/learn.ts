import { ipToInt, intToIp, maskToPrefix, prefixToMask } from "./subnet.ts";

/**
 * Pure learning engine logic for the "Belajar" page (Task 090).
 * Leitner spaced repetition, progress, streak, quiz grading, and state validation.
 * All date functions accept explicit `YYYY-MM-DD` strings and never read the system clock.
 */

export const LEITNER_DAYS = [1, 2, 4, 8, 16, 32] as const;
export const MAX_NOTE_CHARS = 20_000;
export const MAX_LEARN_STATE_BYTES = 512 * 1024;

export type LeitnerBox = 1 | 2 | 3 | 4 | 5 | 6;

export interface LearnQuizBest {
  best: number;
  total: number;
}

export interface LearnCardProgress {
  box: LeitnerBox;
  due: string;
}

export interface LearnStreak {
  last: string | null;
  days: number;
}

export interface LearnState {
  v: 1;
  done: Record<string, string>;
  quiz: Record<string, LearnQuizBest>;
  cards: Record<string, LearnCardProgress>;
  notes: Record<string, string>;
  streak: LearnStreak;
  drillBest: number;
  savedAt?: string;
}

export type LearnQuizQuestion =
  | {
      kind: "single";
      answer: number;
    }
  | {
      kind: "multi";
      answers: readonly number[];
    }
  | {
      kind: "text";
      accept: readonly string[];
    };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_ID_RE = /^[\w.:-]{1,120}$/;

function assertIsoDate(d: string, label = "date"): void {
  if (typeof d !== "string" || !ISO_DATE_RE.test(d)) {
    throw new Error(`Invalid ${label} (expected YYYY-MM-DD): ${String(d)}`);
  }
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, day));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== day) {
    throw new Error(`Invalid calendar ${label}: ${d}`);
  }
}

/** Add `days` (positive or negative) to a `YYYY-MM-DD` date string without reading the local clock. */
export function addDays(isoDate: string, days: number): string {
  assertIsoDate(isoDate);
  const [y, m, d] = isoDate.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = String(dt.getUTCFullYear()).padStart(4, "0");
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function emptyLearnState(): LearnState {
  return {
    v: 1,
    done: {},
    quiz: {},
    cards: {},
    notes: {},
    streak: { last: null, days: 0 },
    drillBest: 0,
  };
}

function isPlainObject(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

function clampBox(n: unknown): LeitnerBox {
  if (typeof n !== "number" || !Number.isFinite(n)) {
    throw new Error(`Invalid card box: ${String(n)}`);
  }
  const clamped = Math.max(1, Math.min(6, Math.round(n)));
  return clamped as LeitnerBox;
}

/**
 * Validate and normalise an untrusted LearnState payload.
 * - Throws on wrong shape or notes exceeding 20,000 characters
 * - Clamps Leitner boxes to 1..6
 * - Drops unknown keys
 * - Accepts optional `savedAt` ISO timestamp
 */
export function parseLearnState(x: unknown): LearnState {
  if (!isPlainObject(x)) {
    throw new Error("LearnState must be a JSON object");
  }
  if (x.v !== 1) {
    throw new Error(`Unsupported LearnState version: ${String(x.v)}`);
  }

  // done: Record<lessonId, YYYY-MM-DD>
  if (!isPlainObject(x.done)) {
    throw new Error("LearnState.done must be an object");
  }
  const done: Record<string, string> = {};
  for (const [k, v] of Object.entries(x.done)) {
    if (!SAFE_ID_RE.test(k)) throw new Error(`Invalid lesson id in done: ${k}`);
    if (typeof v !== "string") throw new Error(`Invalid date for done.${k}`);
    assertIsoDate(v, `done.${k}`);
    done[k] = v;
  }

  // quiz: Record<lessonId, { best, total }>
  if (!isPlainObject(x.quiz)) {
    throw new Error("LearnState.quiz must be an object");
  }
  const quiz: Record<string, LearnQuizBest> = {};
  for (const [k, v] of Object.entries(x.quiz)) {
    if (!SAFE_ID_RE.test(k)) throw new Error(`Invalid lesson id in quiz: ${k}`);
    if (!isPlainObject(v)) throw new Error(`Invalid entry for quiz.${k}`);
    if (typeof v.best !== "number" || !Number.isFinite(v.best) || v.best < 0) {
      throw new Error(`Invalid quiz.${k}.best`);
    }
    if (typeof v.total !== "number" || !Number.isFinite(v.total) || v.total < 0) {
      throw new Error(`Invalid quiz.${k}.total`);
    }
    const total = Math.floor(v.total);
    const best = Math.min(total, Math.floor(v.best));
    quiz[k] = { best, total };
  }

  // cards: Record<cardId, { box: 1..6, due: YYYY-MM-DD }>
  if (!isPlainObject(x.cards)) {
    throw new Error("LearnState.cards must be an object");
  }
  const cards: Record<string, LearnCardProgress> = {};
  for (const [k, v] of Object.entries(x.cards)) {
    if (!SAFE_ID_RE.test(k)) throw new Error(`Invalid card id in cards: ${k}`);
    if (!isPlainObject(v)) throw new Error(`Invalid entry for cards.${k}`);
    const box = clampBox(v.box);
    if (typeof v.due !== "string") throw new Error(`Invalid due date for cards.${k}`);
    assertIsoDate(v.due, `cards.${k}.due`);
    cards[k] = { box, due: v.due };
  }

  // notes: Record<lessonId, string (<= 20,000 chars)>
  if (!isPlainObject(x.notes)) {
    throw new Error("LearnState.notes must be an object");
  }
  const notes: Record<string, string> = {};
  for (const [k, v] of Object.entries(x.notes)) {
    if (!SAFE_ID_RE.test(k)) throw new Error(`Invalid lesson id in notes: ${k}`);
    if (typeof v !== "string") throw new Error(`Invalid note text for notes.${k}`);
    if (v.length > MAX_NOTE_CHARS) {
      throw new Error(`Note for ${k} exceeds maximum length of ${MAX_NOTE_CHARS} characters`);
    }
    notes[k] = v;
  }

  // streak: { last: YYYY-MM-DD | null, days: number }
  if (!isPlainObject(x.streak)) {
    throw new Error("LearnState.streak must be an object");
  }
  let streakLast: string | null = null;
  if (x.streak.last !== null && x.streak.last !== undefined) {
    if (typeof x.streak.last !== "string") throw new Error("Invalid streak.last");
    assertIsoDate(x.streak.last, "streak.last");
    streakLast = x.streak.last;
  }
  if (typeof x.streak.days !== "number" || !Number.isFinite(x.streak.days) || x.streak.days < 0) {
    throw new Error("Invalid streak.days");
  }

  // drillBest: number
  if (typeof x.drillBest !== "number" || !Number.isFinite(x.drillBest) || x.drillBest < 0) {
    throw new Error("Invalid drillBest");
  }

  const result: LearnState = {
    v: 1,
    done,
    quiz,
    cards,
    notes,
    streak: { last: streakLast, days: Math.floor(x.streak.days) },
    drillBest: Math.floor(x.drillBest),
  };

  if (x.savedAt !== undefined) {
    if (typeof x.savedAt !== "string" || x.savedAt.length > 64 || Number.isNaN(Date.parse(x.savedAt))) {
      throw new Error("Invalid savedAt timestamp");
    }
    result.savedAt = x.savedAt;
  }

  return result;
}

/** Update a flashcard after review using Leitner intervals [1, 2, 4, 8, 16, 32] days. Pure. */
export function reviewCard(state: LearnState, cardId: string, remembered: boolean, today: string): LearnState {
  assertIsoDate(today, "today");
  const prevBox = state.cards[cardId]?.box ?? 1;
  const newBox = (remembered ? Math.min(6, prevBox + 1) : 1) as LeitnerBox;
  const due = addDays(today, LEITNER_DAYS[newBox - 1]!);
  return {
    ...state,
    cards: {
      ...state.cards,
      [cardId]: { box: newBox, due },
    },
  };
}

/** Add new flashcards to box 1 due `today`; existing cards are left untouched. Pure. */
export function addCards(state: LearnState, ids: readonly string[], today: string): LearnState {
  assertIsoDate(today, "today");
  let changed = false;
  const nextCards = { ...state.cards };
  for (const id of ids) {
    if (!nextCards[id]) {
      nextCards[id] = { box: 1, due: today };
      changed = true;
    }
  }
  return changed ? { ...state, cards: nextCards } : state;
}

/** Return cards due on or before `today`, sorted by due date ascending (then id). Pure. */
export function dueCards(state: LearnState, today: string): { id: string; box: LeitnerBox; due: string }[] {
  assertIsoDate(today, "today");
  return Object.entries(state.cards)
    .filter(([, c]) => c.due <= today)
    .map(([id, c]) => ({ id, box: c.box, due: c.due }))
    .sort((a, b) => (a.due !== b.due ? a.due.localeCompare(b.due) : a.id.localeCompare(b.id)));
}

/** Return the earliest future due date across all cards (or null if none). Pure. */
export function nextDueDate(state: LearnState, today: string): string | null {
  assertIsoDate(today, "today");
  let earliest: string | null = null;
  for (const c of Object.values(state.cards)) {
    if (c.due > today && (earliest === null || c.due < earliest)) {
      earliest = c.due;
    }
  }
  return earliest;
}

/** Mark a lesson done on `today`. Pure. */
export function markDone(state: LearnState, lessonId: string, today: string): LearnState {
  assertIsoDate(today, "today");
  return {
    ...state,
    done: {
      ...state.done,
      [lessonId]: today,
    },
  };
}

/** Record a quiz attempt, keeping the best score for the lesson. Pure. */
export function recordQuiz(state: LearnState, lessonId: string, score: number, total: number): LearnState {
  const safeTotal = Math.max(0, Math.floor(total));
  const safeScore = Math.max(0, Math.min(safeTotal, Math.floor(score)));
  const prev = state.quiz[lessonId];
  const best = prev ? Math.max(prev.best, safeScore) : safeScore;
  return {
    ...state,
    quiz: {
      ...state.quiz,
      [lessonId]: { best, total: safeTotal },
    },
  };
}

/** Update the daily study streak for `today` (same day = no change, next day = +1, gap = 1). Pure. */
export function touchStreak(state: LearnState, today: string): LearnState {
  assertIsoDate(today, "today");
  const { last, days } = state.streak;
  if (last === today) return state;
  if (last && last > today) return state;
  const yesterday = addDays(today, -1);
  const nextDays = last === yesterday ? days + 1 : 1;
  return {
    ...state,
    streak: { last: today, days: nextDays },
  };
}

/** Compute completion progress for an ordered list of lesson ids. Pure. */
export function trackProgress(lessonIds: readonly string[], state: LearnState): { done: number; total: number; pct: number } {
  const total = lessonIds.length;
  if (total === 0) return { done: 0, total: 0, pct: 0 };
  let done = 0;
  for (const id of lessonIds) {
    if (state.done[id]) done++;
  }
  return { done, total, pct: Math.round((done / total) * 100) };
}

/** Return the first lesson id in `lessonIds` not yet marked done, or null if all are done. Pure. */
export function nextLesson(lessonIds: readonly string[], state: LearnState): string | null {
  for (const id of lessonIds) {
    if (!state.done[id]) return id;
  }
  return null;
}

/** Normalise a free-text quiz answer, including IPv4 addresses and CIDR/subnet masks (e.g. "/24" <-> "255.255.255.0"). */
function normalizeTextToken(raw: string): string {
  const s = raw.trim().replace(/\s+/g, " ");
  if (!s) return "";

  // CIDR prefix like "/24"
  const cidrMatch = /^\/(\d{1,2})$/.exec(s);
  if (cidrMatch) {
    const p = Number(cidrMatch[1]);
    if (p >= 0 && p <= 32) return `mask:/${p}`;
  }

  // IPv4 address with CIDR like "192.168.1.0/24"
  const ipCidrMatch = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(s);
  if (ipCidrMatch) {
    try {
      const normIp = intToIp(ipToInt(ipCidrMatch[1]!));
      const p = Number(ipCidrMatch[2]);
      if (p >= 0 && p <= 32) return `${normIp}/${p}`;
    } catch {
      /* fall through to plain lowercase */
    }
  }

  // Plain IPv4 or subnet mask
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(s)) {
    try {
      const p = maskToPrefix(s);
      // Only treat as mask if it looks like a real subnet mask (first octet >= 128 or 0.0.0.0)
      if (s === "0.0.0.0" || prefixToMask(p) === intToIp(ipToInt(s))) {
        return `mask:/${p}`;
      }
    } catch {
      // Not a contiguous mask — normalise as plain IPv4
      try {
        return intToIp(ipToInt(s));
      } catch {
        /* fall through */
      }
    }
  }

  return s.toLowerCase();
}

/** Grade a quiz answer for `single`, `multi`, or `text` questions. Pure. */
export function gradeQuiz(question: LearnQuizQuestion, answer: number | readonly number[] | string): boolean {
  if (question.kind === "single") {
    return typeof answer === "number" && answer === question.answer;
  }
  if (question.kind === "multi") {
    if (!Array.isArray(answer)) return false;
    const expected = new Set(question.answers);
    const actual = new Set(answer);
    if (expected.size !== actual.size) return false;
    for (const v of expected) {
      if (!actual.has(v)) return false;
    }
    return true;
  }
  if (typeof answer !== "string") return false;
  const normAns = normalizeTextToken(answer);
  if (!normAns) return false;
  return question.accept.some((acc) => {
    const normAcc = normalizeTextToken(acc);
    if (normAcc === normAns) return true;
    // Also compare plain lowercased form in case an IP like "128.0.0.0" was accepted literally
    return acc.trim().toLowerCase() === answer.trim().toLowerCase();
  });
}
