import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { TranscriptWord, VideoPreset } from "@agent-office/shared";

/**
 * Task 086: Pure builders for kinetic ASS captions (Part C), rotating ffmpeg xfade
 * transitions (Part E), and optional background music + SFX audio mixing (Part G).
 */

// ---------------------------------------------------------------- Part C: Kinetic Captions

export interface KineticCaptionGroup {
  words: TranscriptWord[];
  start: number;
  end: number;
}

const CURRENCY_PREFIX = /^(rm|usd|sgd|eur|gbp|myr|rp|\$|€|£)$/i;
const UNIT_SUFFIX = /^(%|ghz|mhz|khz|gbps|mbps|kbps|ms|s|x|nm|mm|cm|m|km|kg|g|gb|mb|tb|kb|mw|gw|kw|kwh|volt|juta|ribu|bilion|trilion|tahun|bulan|hari|jam|minit|saat|kali|orang|rumah|unit)$/i;

function isNumberToken(w: string): boolean {
  return /\d/.test(w);
}

function shouldGlueWords(prev: string, next: string): boolean {
  const p = prev.replace(/^[^\p{L}\p{N}%$€£]+|[^\p{L}\p{N}%$€£]+$/gu, "");
  const n = next.replace(/^[^\p{L}\p{N}%$€£]+|[^\p{L}\p{N}%$€£]+$/gu, "");
  if (!p || !n) return false;
  if (CURRENCY_PREFIX.test(p) && isNumberToken(n)) return true;
  if (isNumberToken(p) && UNIT_SUFFIX.test(n)) return true;
  return false;
}

/**
 * Group transcript words into 2–4 word chunks for kinetic captions.
 * Never splits a number from its currency prefix or unit suffix. Pure.
 */
export function groupKineticWords(
  words: readonly TranscriptWord[],
  opts: { maxWords?: number; maxDuration?: number } = {},
): KineticCaptionGroup[] {
  const maxWords = Math.max(2, Math.min(4, opts.maxWords ?? 4));
  const maxDur = opts.maxDuration ?? 2.4;
  const clean = words.filter((w) => w.w.trim().length > 0);
  if (!clean.length) return [];

  const groups: KineticCaptionGroup[] = [];
  let cur: TranscriptWord[] = [];

  for (let i = 0; i < clean.length; i++) {
    const w = clean[i]!;
    if (cur.length === 0) {
      cur.push(w);
      continue;
    }
    const prev = cur[cur.length - 1]!;
    const glued = shouldGlueWords(prev.w, w.w);
    const endsSentence = /[.!?]$/.test(prev.w);
    const curDur = w.e - cur[0]!.s;

    // Never split a glued pair (e.g. "46" + "Gbps" or "RM" + "4,000"), and never exceed maxWords (2..4).
    if (glued) {
      if (cur.length >= maxWords && cur.length >= 2) {
        const lastWord = cur.pop()!;
        groups.push({ words: cur, start: cur[0]!.s, end: cur[cur.length - 1]!.e });
        cur = [lastWord, w];
      } else {
        cur.push(w);
      }
      continue;
    }

    // If adding this word would exceed maxWords or sentence boundary, flush unless next word is glued to this one and we only have 1 word.
    const nextW = clean[i + 1];
    const wouldSplitNextPair = cur.length === maxWords - 1 && nextW && shouldGlueWords(w.w, nextW.w);

    if (cur.length >= maxWords || (endsSentence && cur.length >= 2) || (curDur > maxDur && cur.length >= 2) || wouldSplitNextPair) {
      groups.push({ words: cur, start: cur[0]!.s, end: cur[cur.length - 1]!.e });
      cur = [w];
    } else {
      cur.push(w);
    }
  }
  if (cur.length) {
    groups.push({ words: cur, start: cur[0]!.s, end: cur[cur.length - 1]!.e });
  }
  return groups;
}

/** Convert `#RRGGBB` hex color to ASS `&H00BBGGRR&` color string. Pure. */
export function hexToAssColor(hex: string, fallback = "&H0000E6FF&"): string {
  const m = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hex.trim());
  if (!m) return fallback;
  return `&H00${m[3]!.toUpperCase()}${m[2]!.toUpperCase()}${m[1]!.toUpperCase()}&`;
}

function formatAssTs(sec: number): string {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
}

/** Filler words that an `on_screen` phrase may contain but should never be lit up as key words in captions. */
export const CAPTION_STOPWORDS = new Set([
  "dan", "dengan", "dari", "daripada", "untuk", "yang", "pada", "kepada", "ini", "itu", "atau", "juga", "pun", "tak", "tidak",
  "ada", "akan", "sudah", "dah", "boleh", "bila", "jadi", "lagi", "dalam", "oleh", "bagi", "kita", "kamu", "anda", "mereka",
  "the", "and", "for", "with", "from", "that", "this", "are", "was", "has", "have", "not", "you", "your", "into", "per",
]);

/**
 * Turn caption events into Dialogue lines that never overlap: each event ends no later than the next one starts, and
 * events left with no time (on centisecond ASS timestamps) are dropped. Overlapping events make libass stack lines. Pure.
 */
export function sequentialDialogue(events: { s: number; e: number; text: string }[], style: string): string[] {
  const sorted = [...events].sort((a, b) => a.s - b.s);
  const lines: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const ev = sorted[i]!;
    const next = sorted[i + 1];
    const end = next ? Math.min(ev.e, next.s) : ev.e;
    const startTs = formatAssTs(ev.s);
    const endTs = formatAssTs(end);
    if (Math.round(end * 100) <= Math.round(ev.s * 100)) continue;
    lines.push(`Dialogue: 0,${startTs},${endTs},${style},,0,0,0,,${ev.text}`);
  }
  return lines;
}

export function escapeAssText(text: string): string {
  return text.replace(/[{}]/g, "").replace(/\\/g, "/").replace(/\r?\n/g, " ");
}

/**
 * Build kinetic ASS subtitles: 2–4 words at a time in the TikTok safe zone (>= 12% bottom margin),
 * active spoken word lit up in brand accent colour, and numbers / `on_screen` key words always highlighted. Pure.
 */
export function kineticCaptionsAss(
  words: readonly TranscriptWord[],
  preset: VideoPreset,
  opts: {
    accentHex?: string;
    keywords?: readonly string[];
    maxWords?: number;
  } = {},
): string {
  const { width: W, height: H } = preset;
  const fontSize = Math.round(Math.min(W, H) * 0.082);
  const marginX = Math.round(W * 0.08);
  const marginV = Math.round(H * 0.16); // >= 12% TikTok safe bottom margin
  const outline = Math.max(4, Math.round(fontSize / 12));
  const accentAss = hexToAssColor(opts.accentHex ?? "#FFE600");

  const kwSet = new Set(
    (opts.keywords ?? [])
      .flatMap((k) => k.toLowerCase().split(/[^\p{L}\p{N}]+/u))
      .filter((t) => t.length >= 3 && !CAPTION_STOPWORDS.has(t)),
  );

  const groups = groupKineticWords(words, { maxWords: opts.maxWords ?? 4 });
  const events: { s: number; e: number; text: string }[] = [];

  for (const g of groups) {
    for (let activeIdx = 0; activeIdx < g.words.length; activeIdx++) {
      const activeWord = g.words[activeIdx]!;
      const evStart = activeWord.s;
      const evEnd = Math.max(evStart + 0.05, activeIdx < g.words.length - 1 ? g.words[activeIdx + 1]!.s : activeWord.e);

      const lineText = g.words
        .map((w, idx) => {
          const clean = escapeAssText(w.w.trim());
          const norm = clean.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
          const isActive = idx === activeIdx;
          const isKeyword = isNumberToken(clean) || (norm.length >= 3 && kwSet.has(norm));
          if (isActive) {
            return `{\\c${accentAss}\\fscx108\\fscy108}${clean}{\\r}`;
          }
          if (isKeyword) {
            return `{\\c${accentAss}}${clean}{\\r}`;
          }
          return clean;
        })
        .join(" ");

      events.push({ s: evStart, e: evEnd, text: `{\\an2}${lineText}` });
    }
  }

  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    "WrapStyle: 0",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Kinetic,Arial,${fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H78000000,-1,0,0,0,100,100,0,0,1,${outline},2,2,${marginX},${marginX},${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...sequentialDialogue(events, "Kinetic"),
    "",
  ].join("\n");
}

/**
 * Task 087 (Part C2): `reveal` caption style — whole 2–4 word line shown faded,
 * each word turns solid as it is spoken, and numbers / `on_screen` key words are
 * rendered in the accent colour and underlined. Uses serif & dark ink in `paper` theme. Pure.
 */
export function revealCaptionsAss(
  words: readonly TranscriptWord[],
  preset: VideoPreset,
  opts: {
    accentHex?: string;
    keywords?: readonly string[];
    maxWords?: number;
    theme?: "glow" | "paper" | "clean";
  } = {},
): string {
  const { width: W, height: H } = preset;
  const isPaper = opts.theme === "paper";
  const fontName = isPaper ? "DM Serif Display" : "Arial";
  const fontSize = Math.round(Math.min(W, H) * 0.076);
  const marginX = Math.round(W * 0.08);
  const marginV = Math.round(H * 0.16);
  const outline = isPaper ? 2 : Math.max(4, Math.round(fontSize / 12));
  const primaryCol = isPaper ? "&H001B1818" : "&H00FFFFFF";
  const outlineCol = isPaper ? "&H00D7EAF2" : "&H00000000";
  const backCol = isPaper ? "&H00000000" : "&H78000000";
  const accentAss = hexToAssColor(opts.accentHex ?? (isPaper ? "#B91C1C" : "#FFE600"));

  const kwSet = new Set(
    (opts.keywords ?? [])
      .flatMap((k) => k.toLowerCase().split(/[^\p{L}\p{N}]+/u))
      .filter((t) => t.length >= 3 && !CAPTION_STOPWORDS.has(t)),
  );

  const groups = groupKineticWords(words, { maxWords: opts.maxWords ?? 4 });
  const events: { s: number; e: number; text: string }[] = [];

  for (const g of groups) {
    for (let activeIdx = 0; activeIdx < g.words.length; activeIdx++) {
      const activeWord = g.words[activeIdx]!;
      const evStart = activeWord.s;
      const evEnd = Math.max(evStart + 0.05, activeIdx < g.words.length - 1 ? g.words[activeIdx + 1]!.s : activeWord.e);

      const lineText = g.words
        .map((w, idx) => {
          const clean = escapeAssText(w.w.trim());
          const norm = clean.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
          const revealed = idx <= activeIdx;
          const isKeyword = isNumberToken(clean) || (norm.length >= 3 && kwSet.has(norm));
          if (!revealed) {
            return `{\\alpha&H99&}${clean}{\\r}`;
          }
          if (isKeyword) {
            return `{\\alpha&H00&\\c${accentAss}\\u1}${clean}{\\u0\\r}`;
          }
          return `{\\alpha&H00&}${clean}{\\r}`;
        })
        .join(" ");

      events.push({ s: evStart, e: evEnd, text: `{\\an2}${lineText}` });
    }
  }

  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    "WrapStyle: 0",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Reveal,${fontName},${fontSize},${primaryCol},${primaryCol},${outlineCol},${backCol},-1,0,0,0,100,100,0,0,1,${outline},0,2,${marginX},${marginX},${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...sequentialDialogue(events, "Reveal"),
    "",
  ].join("\n");
}

// ---------------------------------------------------------------- Part E: Rotating xfade Transitions

export const XFADE_ROTATION = ["slideleft", "smoothup", "zoomin"] as const;
export type XfadeName = (typeof XFADE_ROTATION)[number] | "fade";

export interface XfadeTransitionStep {
  index: number;
  transition: XfadeName;
  duration: number;
  offset: number;
}

export interface XfadePlan {
  steps: XfadeTransitionStep[];
  videoFilter: string;
  audioFilter: string;
  videoOut: string;
  audioOut: string;
  totalDuration: number;
}

/**
 * Pure builder for ffmpeg `xfade` + `acrossfade` between N scene clips.
 * Rotates `slideleft`, `smoothup`, `zoomin`, and always uses `fade` for the last transition.
 * When `opts.sectionBreaks` is supplied (story format), boundaries inside a section use a short
 * slide (`0.12s`) while new-section boundaries use the full transition duration (`d`).
 */
export function buildXfadeTransitions(
  durations: readonly number[],
  transitionSec = 0.3,
  opts: { sectionBreaks?: readonly boolean[] } = {},
): XfadePlan {
  if (durations.length === 0) {
    return { steps: [], videoFilter: "", audioFilter: "", videoOut: "[0:v]", audioOut: "[0:a]", totalDuration: 0 };
  }
  if (durations.length === 1) {
    return {
      steps: [],
      videoFilter: "[0:v]setpts=PTS-STARTPTS[vout]",
      audioFilter: "[0:a]asetpts=PTS-STARTPTS[aout]",
      videoOut: "[vout]",
      audioOut: "[aout]",
      totalDuration: Math.round(durations[0]! * 100) / 100,
    };
  }

  const d = Math.max(0.05, Math.min(1.0, transitionSec));
  const sectionBreaks = opts.sectionBreaks;
  const steps: XfadeTransitionStep[] = [];
  const vFilters: string[] = [];
  const aFilters: string[] = [];

  for (let i = 0; i < durations.length; i++) {
    vFilters.push(`[${i}:v]setpts=PTS-STARTPTS,fps=30,format=yuv420p[vs${i}]`);
    aFilters.push(`[${i}:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[as${i}]`);
  }

  let curV = "[vs0]";
  let curA = "[as0]";
  let cumDur = durations[0]!;
  const transCount = durations.length - 1;

  for (let i = 0; i < transCount; i++) {
    const isLast = i === transCount - 1;
    const isSectionBreak = sectionBreaks ? Boolean(sectionBreaks[i]) : true;
    const stepDur = sectionBreaks && !isSectionBreak && !isLast ? Math.min(0.12, d) : d;
    const transition: XfadeName = isLast
      ? "fade"
      : sectionBreaks && !isSectionBreak
        ? "slideleft"
        : XFADE_ROTATION[i % XFADE_ROTATION.length]!;
    const offset = Math.max(0.05, Math.round((cumDur - stepDur) * 1000) / 1000);
    const nextV = isLast ? "[vout]" : `[vx${i + 1}]`;
    const nextA = isLast ? "[aout]" : `[ax${i + 1}]`;

    steps.push({ index: i, transition, duration: stepDur, offset });
    vFilters.push(`${curV}[vs${i + 1}]xfade=transition=${transition}:duration=${stepDur}:offset=${offset}${nextV}`);
    aFilters.push(`${curA}[as${i + 1}]acrossfade=d=${stepDur}:c1=tri:c2=tri${nextA}`);

    curV = nextV;
    curA = nextA;
    cumDur = offset + durations[i + 1]!;
  }

  return {
    steps,
    videoFilter: vFilters.join(";"),
    audioFilter: aFilters.join(";"),
    videoOut: "[vout]",
    audioOut: "[aout]",
    totalDuration: Math.round(cumDur * 100) / 100,
  };
}

// ---------------------------------------------------------------- Part G: Audio Folder & Filter Graph

export interface ExplainerAudioAssets {
  musicPath: string | null;
  whooshPath: string | null;
  popPath: string | null;
}

const AUDIO_EXT = /\.(mp3|m4a|wav|aac|ogg|flac)$/i;

/** Default owner-filled audio root: `%LOCALAPPDATA%\MyOfis\audio` on Windows. */
export function defaultExplainerAudioDir(): string {
  if (process.env.LOCALAPPDATA) return join(process.env.LOCALAPPDATA, "MyOfis", "audio");
  return join(process.env.HOME || ".", ".local", "share", "MyOfis", "audio");
}

/** Discover optional background music and SFX (`whoosh*`, `pop*`) from the owner's audio folder. */
export function discoverExplainerAudio(baseDir = defaultExplainerAudioDir()): ExplainerAudioAssets {
  const musicDir = join(baseDir, "music");
  const sfxDir = join(baseDir, "sfx");

  let musicPath: string | null = null;
  if (existsSync(musicDir)) {
    const f = readdirSync(musicDir).sort().find((n) => AUDIO_EXT.test(n));
    if (f) musicPath = join(musicDir, f);
  }

  let whooshPath: string | null = null;
  let popPath: string | null = null;
  if (existsSync(sfxDir)) {
    const files = readdirSync(sfxDir).sort().filter((n) => AUDIO_EXT.test(n));
    const w = files.find((n) => /^whoosh/i.test(n));
    const p = files.find((n) => /^pop/i.test(n));
    if (w) whooshPath = join(sfxDir, w);
    if (p) popPath = join(sfxDir, p);
  }

  return { musicPath, whooshPath, popPath };
}

export interface SfxCue {
  inputIdx: number;
  atSec: number;
  kind: "whoosh" | "pop";
}

/**
 * Pure ffmpeg audio filter graph builder for optional background music (ducked under voice,
 * faded in/out) + timed `whoosh` / `pop` sound effects.
 * Returns `null` when neither music nor SFX are present (render audio untouched).
 */
export function buildExplainerAudioFilter(opts: {
  voiceLabel: string;
  totalDuration: number;
  musicInputIdx: number | null;
  musicVolumeDb?: number;
  sfxCues?: readonly SfxCue[];
}): { filter: string; outLabel: string } | null {
  const sfx = opts.sfxCues ?? [];
  if (opts.musicInputIdx === null && sfx.length === 0) return null;

  const parts: string[] = [];
  const mixInputs: string[] = [];
  const fadeOutStart = Math.max(0, Math.round((opts.totalDuration - 1.0) * 100) / 100);
  const musicVolDb = Math.max(-40, Math.min(-6, opts.musicVolumeDb ?? -20));

  if (opts.musicInputIdx !== null) {
    // Split voice into direct mix + sidechain key so music ducks cleanly (-8 dB under speech)
    parts.push(`${opts.voiceLabel}asplit=2[vmain][vsc]`);
    parts.push(
      `[${opts.musicInputIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `volume=${musicVolDb}dB,afade=t=in:st=0:d=0.6,afade=t=out:st=${fadeOutStart}:d=1.0[mus_base]`,
    );
    parts.push(`[mus_base][vsc]sidechaincompress=threshold=0.03:ratio=4:attack=25:release=250:makeup=1[mus_duck]`);
    mixInputs.push("[vmain]", "[mus_duck]");
  } else {
    mixInputs.push(opts.voiceLabel);
  }

  for (let i = 0; i < sfx.length; i++) {
    const cue = sfx[i]!;
    const delayMs = Math.max(0, Math.round(cue.atSec * 1000));
    const vol = cue.kind === "whoosh" ? "-10dB" : "-8dB";
    const lbl = `[sfx${i}]`;
    parts.push(
      `[${cue.inputIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `volume=${vol},adelay=${delayMs}|${delayMs}${lbl}`,
    );
    mixInputs.push(lbl);
  }

  parts.push(`${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0[a_final]`);
  return { filter: parts.join(";"), outLabel: "[a_final]" };
}
