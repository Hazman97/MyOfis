/**
 * Keep a long tool loop inside small context windows (canopy-ai = 32k tokens).
 *
 * Found 2026-12-05: Cikgu Tech made 6 web_search + 8 web_fetch calls; every result stayed in the prompt, so a later
 * step asked for 24.8k input + 8k output > 32k and the run failed. Before each step, once the tool results add up to
 * more than `startChars`, older large results are shortened to a short head. The newest `keepRecent` results are
 * always sent in full. A shortened result keeps its opening and its fact lines (keyLines) and is never shortened twice.
 */
import { keyLines } from "@agent-office/shared";

export const TRIM_START_CHARS = 36_000;
export const KEEP_RECENT_RESULTS = 3;
export const TRIM_MIN_PART_CHARS = 800;

interface PartLike {
  type: string;
  toolName?: string;
  output?: unknown;
}
interface MessageLike {
  role: string;
  content: unknown;
}

const partSize = (p: PartLike) => JSON.stringify(p.output ?? "").length;

function rawText(output: unknown): string {
  const o = output as { type?: string; value?: unknown } | null;
  return o && typeof o.value === "string" ? o.value : JSON.stringify(o?.value ?? output ?? "");
}

/** Returns shortened copies of the messages, or null when nothing needs to change. Never mutates the input. */
export function trimOldToolResults<M extends MessageLike>(
  messages: M[],
  opts: { startChars?: number; keepRecent?: number; minPartChars?: number } = {},
): M[] | null {
  const startChars = opts.startChars ?? TRIM_START_CHARS;
  const keepRecent = opts.keepRecent ?? KEEP_RECENT_RESULTS;
  const minPart = opts.minPartChars ?? TRIM_MIN_PART_CHARS;

  const where: { m: number; p: number; size: number }[] = [];
  messages.forEach((msg, m) => {
    if (msg.role !== "tool" || !Array.isArray(msg.content)) return;
    (msg.content as PartLike[]).forEach((part, p) => {
      if (part?.type === "tool-result" && !rawText(part.output).startsWith("[Older ")) where.push({ m, p, size: partSize(part) });
    });
  });
  const total = where.reduce((n, w) => n + w.size, 0);
  if (total <= startChars) return null;

  const older = where.slice(0, Math.max(0, where.length - keepRecent)).filter((w) => w.size > minPart);
  if (!older.length) return null;

  const out = messages.slice();
  for (const w of older) {
    const msg = out[w.m]!;
    const content = (msg.content as PartLike[]).slice();
    const part = content[w.p]!;
    content[w.p] = {
      ...part,
      output: {
        type: "text",
        value:
          `[Older ${part.toolName ?? "tool"} result shortened to save space (${w.size} chars). You already read it: ` +
          `work from these key lines and do not fetch it again. Key lines: ${keyLines(rawText(part.output))}]`,
      },
    };
    out[w.m] = { ...msg, content } as M;
  }
  return out;
}
