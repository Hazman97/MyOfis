/**
 * Lesson format and track types for the "Belajar" feature (Task 090).
 */

export type FigureComponentName =
  | "BinaryConverter"
  | "DeviceRoles"
  | "LinkQuality"
  | "EncapsulationStack"
  | "MacLearning"
  | "SubnetVisualiser"
  | "SubnetDrill"
  | "ArpExchange"
  | "TcpHandshake"
  | "TracerouteTtl";

export interface QuizOption {
  label: string;
  explain: string;
}

export type QuizQuestion =
  | {
      id: string;
      kind: "single";
      prompt: string;
      options: QuizOption[];
      answer: number;
    }
  | {
      id: string;
      kind: "multi";
      prompt: string;
      options: QuizOption[];
      answers: number[];
    }
  | {
      id: string;
      kind: "text";
      prompt: string;
      placeholder?: string;
      accept: string[];
      explain: string;
    };

export type Block =
  | { type: "hook"; text: string }
  | { type: "analogy"; title: string; text: string }
  | { type: "text"; heading?: string; md: string }
  | { type: "figure"; component: FigureComponentName; props?: Record<string, unknown>; caption: string }
  | { type: "table"; title?: string; head: string[]; rows: string[][] }
  | { type: "compare"; left: string; right: string; rows: { topic: string; left: string; right: string }[] }
  | { type: "realworld"; text: string }
  | { type: "lab"; title: string; steps: { do: string; expect: string }[] }
  | { type: "mistake"; items: string[] }
  | { type: "quiz"; questions: QuizQuestion[] }
  | { type: "interview"; lines: { en: string; ms: string }[] };

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  hint?: string;
}

export interface LessonSource {
  label: string;
  url: string;
}

export interface Lesson {
  id: string;
  level: number;
  title: string;
  minutes: number;
  summary: string;
  blocks: Block[];
  cards: Flashcard[];
  sources: LessonSource[];
}

export interface LearnLevelMeta {
  id: number;
  title: string;
  subtitle: string;
  icon: string;
}

export interface LearnTrack {
  id: string;
  title: string;
  levels: LearnLevelMeta[];
  lessons: Lesson[];
}
