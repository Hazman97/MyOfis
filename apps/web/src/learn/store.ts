import { defineStore } from "pinia";
import { computed, ref } from "vue";
import {
  addCards,
  dueCards,
  emptyLearnState,
  markDone,
  nextDueDate,
  parseLearnState,
  recordQuiz,
  reviewCard,
  touchStreak,
  type LearnState,
} from "@agent-office/shared";
import { api } from "../api/http.ts";

const LOCAL_STORAGE_KEY = "myofis:learn:state:v1";

/** Format today's local date as YYYY-MM-DD (never UTC shift). */
export function localToday(): string {
  const now = new Date();
  const y = String(now.getFullYear()).padStart(4, "0");
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function readLocalState(): LearnState | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    return parseLearnState(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeLocalState(state: LearnState): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota or private browsing errors
  }
}

function savedAtMs(s: LearnState | null): number {
  if (!s?.savedAt) return 0;
  const t = Date.parse(s.savedAt);
  return Number.isNaN(t) ? 0 : t;
}

export const useLearnStore = defineStore("learn", () => {
  const state = ref<LearnState>(emptyLearnState());
  const loaded = ref(false);
  const loading = ref(false);
  const saveStatus = ref<"idle" | "saving" | "saved" | "error">("idle");
  const saveError = ref<string | null>(null);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const today = computed(() => localToday());
  const dueToday = computed(() => dueCards(state.value, today.value));
  const nextDue = computed(() => nextDueDate(state.value, today.value));

  async function load(force = false): Promise<void> {
    if (loaded.value && !force) return;
    loading.value = true;
    const local = readLocalState();
    try {
      const res = await api.getLearnState();
      const server = parseLearnState(res.state);
      // Newer savedAt wins when both server and local copies exist
      if (local && savedAtMs(local) > savedAtMs(server)) {
        state.value = local;
        scheduleSave();
      } else {
        state.value = server;
        writeLocalState(server);
      }
      loaded.value = true;
    } catch {
      if (local) {
        state.value = local;
      }
      loaded.value = true;
    } finally {
      loading.value = false;
    }
  }

  function commitLocal(next: LearnState): void {
    const stamped: LearnState = { ...next, savedAt: new Date().toISOString() };
    state.value = stamped;
    writeLocalState(stamped);
    scheduleSave();
  }

  function scheduleSave(): void {
    if (saveTimer) clearTimeout(saveTimer);
    saveStatus.value = "saving";
    saveError.value = null;
    saveTimer = setTimeout(() => {
      void flushSave();
    }, 1000);
  }

  async function flushSave(): Promise<void> {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    saveStatus.value = "saving";
    saveError.value = null;
    try {
      const res = await api.putLearnState(state.value);
      const confirmed = parseLearnState(res.state);
      // Only adopt server copy if no newer local edit arrived in flight
      if (savedAtMs(confirmed) >= savedAtMs(state.value)) {
        state.value = confirmed;
        writeLocalState(confirmed);
      }
      saveStatus.value = "saved";
    } catch (err) {
      saveStatus.value = "error";
      saveError.value = err instanceof Error ? err.message : "Tak dapat simpan, cuba lagi";
    }
  }

  function completeLesson(lessonId: string, cardIds: readonly string[]): void {
    const d = localToday();
    let next = markDone(state.value, lessonId, d);
    next = addCards(next, cardIds, d);
    next = touchStreak(next, d);
    commitLocal(next);
  }

  function saveQuizResult(lessonId: string, score: number, total: number): void {
    let next = recordQuiz(state.value, lessonId, score, total);
    next = touchStreak(next, localToday());
    commitLocal(next);
  }

  function answerCard(cardId: string, remembered: boolean): void {
    const d = localToday();
    let next = reviewCard(state.value, cardId, remembered, d);
    next = touchStreak(next, d);
    commitLocal(next);
  }

  function setNote(lessonId: string, text: string): void {
    const clipped = text.slice(0, 20_000);
    const nextNotes = { ...state.value.notes };
    if (clipped.trim() === "") {
      delete nextNotes[lessonId];
    } else {
      nextNotes[lessonId] = clipped;
    }
    commitLocal({ ...state.value, notes: nextNotes });
  }

  function recordDrillBest(score: number): void {
    const safe = Math.max(0, Math.floor(score));
    if (safe <= state.value.drillBest) return;
    let next: LearnState = { ...state.value, drillBest: safe };
    next = touchStreak(next, localToday());
    commitLocal(next);
  }

  return {
    state,
    loaded,
    loading,
    saveStatus,
    saveError,
    today,
    dueToday,
    nextDue,
    load,
    flushSave,
    completeLesson,
    saveQuizResult,
    answerCard,
    setNote,
    recordDrillBest,
  };
});
