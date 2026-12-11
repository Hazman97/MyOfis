import { describe, expect, test } from "bun:test";
import {
  LEITNER_DAYS,
  MAX_NOTE_CHARS,
  addCards,
  addDays,
  dueCards,
  emptyLearnState,
  gradeQuiz,
  markDone,
  nextDueDate,
  nextLesson,
  parseLearnState,
  recordQuiz,
  reviewCard,
  touchStreak,
  trackProgress,
} from "../src/learn.ts";

describe("Belajar pure logic (Task 090)", () => {
  test("emptyLearnState & parseLearnState validate shape, clamp boxes, drop unknown keys, enforce note cap", () => {
    const empty = emptyLearnState();
    expect(parseLearnState(empty)).toEqual(empty);

    const parsed = parseLearnState({
      v: 1,
      done: { "L0-1-apa-itu-network": "2026-12-10" },
      quiz: { "L0-1-apa-itu-network": { best: 4, total: 4, extra: true } },
      cards: {
        c1: { box: 0, due: "2026-12-10" },
        c2: { box: 99, due: "2026-12-12" },
      },
      notes: { "L0-1-apa-itu-network": "Nota ringkas" },
      streak: { last: "2026-12-10", days: 3 },
      drillBest: 12,
      savedAt: "2026-12-10T09:00:00.000Z",
      unknownField: "should be dropped",
    });

    expect(parsed.cards.c1?.box).toBe(1);
    expect(parsed.cards.c2?.box).toBe(6);
    expect((parsed as unknown as Record<string, unknown>).unknownField).toBeUndefined();
    expect(parsed.savedAt).toBe("2026-12-10T09:00:00.000Z");

    // Rejects wrong version, bad shape, bad dates, oversized note
    expect(() => parseLearnState(null)).toThrow();
    expect(() => parseLearnState({ ...empty, v: 2 })).toThrow();
    expect(() => parseLearnState({ ...empty, done: { a: "not-a-date" } })).toThrow();
    expect(() => parseLearnState({ ...empty, notes: { a: "x".repeat(MAX_NOTE_CHARS + 1) } })).toThrow();
  });

  test("Leitner reviewCard, addCards, dueCards, nextDueDate", () => {
    expect(LEITNER_DAYS).toEqual([1, 2, 4, 8, 16, 32]);
    let s = emptyLearnState();
    s = addCards(s, ["c1", "c2"], "2026-12-10");
    expect(s.cards.c1).toEqual({ box: 1, due: "2026-12-10" });
    expect(s.cards.c2).toEqual({ box: 1, due: "2026-12-10" });

    // Remembered -> box 2 -> +2 days
    s = reviewCard(s, "c1", true, "2026-12-10");
    expect(s.cards.c1).toEqual({ box: 2, due: "2026-12-12" });

    // Adding again leaves existing c1 untouched, adds c3
    s = addCards(s, ["c1", "c3"], "2026-12-10");
    expect(s.cards.c1).toEqual({ box: 2, due: "2026-12-12" });
    expect(s.cards.c3).toEqual({ box: 1, due: "2026-12-10" });

    // Forgotten -> back to box 1 -> +1 day
    s = reviewCard(s, "c1", false, "2026-12-12");
    expect(s.cards.c1).toEqual({ box: 1, due: "2026-12-13" });

    // Max box capped at 6 -> +32 days
    for (let i = 0; i < 10; i++) {
      s = reviewCard(s, "c1", true, "2026-12-13");
    }
    expect(s.cards.c1).toEqual({ box: 6, due: addDays("2026-12-13", 32) });

    // dueCards sorted by due date
    const dueOn10 = dueCards(s, "2026-12-10");
    expect(dueOn10.map((c) => c.id)).toEqual(["c2", "c3"]);
    expect(nextDueDate(s, "2026-12-10")).toBe(addDays("2026-12-13", 32));
  });

  test("markDone, recordQuiz (keeps best), touchStreak, trackProgress, nextLesson", () => {
    const ids = ["L0-1", "L0-2", "L0-3"];
    let s = emptyLearnState();
    expect(trackProgress(ids, s)).toEqual({ done: 0, total: 3, pct: 0 });
    expect(nextLesson(ids, s)).toBe("L0-1");

    s = markDone(s, "L0-1", "2026-12-10");
    expect(trackProgress(ids, s)).toEqual({ done: 1, total: 3, pct: 33 });
    expect(nextLesson(ids, s)).toBe("L0-2");

    s = recordQuiz(s, "L0-1", 3, 4);
    s = recordQuiz(s, "L0-1", 2, 4); // lower score must not overwrite best
    expect(s.quiz["L0-1"]).toEqual({ best: 3, total: 4 });
    s = recordQuiz(s, "L0-1", 4, 4);
    expect(s.quiz["L0-1"]).toEqual({ best: 4, total: 4 });

    // Streak: first day -> 1, same day -> still 1, next day -> 2, gap -> back to 1
    s = touchStreak(s, "2026-12-10");
    expect(s.streak).toEqual({ last: "2026-12-10", days: 1 });
    s = touchStreak(s, "2026-12-10");
    expect(s.streak).toEqual({ last: "2026-12-10", days: 1 });
    s = touchStreak(s, "2026-12-11");
    expect(s.streak).toEqual({ last: "2026-12-11", days: 2 });
    s = touchStreak(s, "2026-12-14");
    expect(s.streak).toEqual({ last: "2026-12-14", days: 1 });
  });

  test("gradeQuiz handles single, multi, and text (including normalised IP/CIDR masks)", () => {
    expect(gradeQuiz({ kind: "single", answer: 2 }, 2)).toBe(true);
    expect(gradeQuiz({ kind: "single", answer: 2 }, 1)).toBe(false);

    expect(gradeQuiz({ kind: "multi", answers: [0, 2] }, [2, 0])).toBe(true);
    expect(gradeQuiz({ kind: "multi", answers: [0, 2] }, [0])).toBe(false);
    expect(gradeQuiz({ kind: "multi", answers: [0, 2] }, [0, 1, 2])).toBe(false);

    expect(gradeQuiz({ kind: "text", accept: ["A8", "0xA8"] }, " a8 ")).toBe(true);
    expect(gradeQuiz({ kind: "text", accept: ["/24"] }, "255.255.255.0")).toBe(true);
    expect(gradeQuiz({ kind: "text", accept: ["255.255.255.192"] }, "/26")).toBe(true);
    expect(gradeQuiz({ kind: "text", accept: ["192.168.1.128/26"] }, " 192.168.1.128/26 ")).toBe(true);
    expect(gradeQuiz({ kind: "text", accept: ["/24"] }, "/25")).toBe(false);
  });
});
