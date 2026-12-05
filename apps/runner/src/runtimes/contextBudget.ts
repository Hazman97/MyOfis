/**
 * Keep every model step inside the model's real context window.
 *
 * Found 2026-12-05 (Cikgu Tech on canopy-ai, 32k): system prompt + 13 tool schemas already take ~9k tokens, 8000 tokens
 * are reserved for the answer, and the three newest web_fetch results (10k chars each) plus two 6k-char
 * save_script_draft calls pushed the prompt to 24.8k tokens → HTTP 400. The plain trim in contextTrim.ts was not
 * enough, so:
 * - the context size is read from the provider's `/models` list (vLLM `max_model_len`, OpenRouter/Groq
 *   `context_length`), cached per base URL + model;
 * - the answer budget is capped to a fifth of the window on small models;
 * - before each step the messages are shortened in stages until the estimate fits.
 * Unknown window → only the plain trim (as before).
 */
import { freshFetch } from "@agent-office/shared";
import { z } from "zod";
import { trimOldToolResults } from "./contextTrim.ts";

/** Conservative default for Malay/English text mixed with JSON. Calibrated per run from real usage. */
export const DEFAULT_CHARS_PER_TOKEN = 3;
/** Tokens kept free on top of the answer budget (chat template, tool-call wrappers, estimate error). */
export const SAFETY_TOKENS = 1500;
const OLD_INPUT_MAX_CHARS = 1500;

export function outputTokenCap(contextTokens: number | null, wanted = 8000): number {
  if (!contextTokens) return wanted;
  return Math.max(1024, Math.min(wanted, Math.floor(contextTokens / 5)));
}

interface ProviderLike {
  kind: string;
  base_url?: string | null;
  api_key?: string | null;
}

const cache = new Map<string, number | null>();

/** For tests. */
export function clearContextCache(): void {
  cache.clear();
}

function readWindow(entry: Record<string, unknown>): number | null {
  const top = entry.top_provider as { context_length?: unknown } | undefined;
  for (const v of [entry.max_model_len, entry.context_length, entry.context_window, top?.context_length]) {
    if (typeof v === "number" && Number.isFinite(v) && v > 0) return Math.floor(v);
  }
  return null;
}

/** The model's context window in tokens, or null when the provider does not say (or cannot be reached). */
export async function contextTokensFor(provider: ProviderLike, model: string, fetcher: typeof freshFetch = freshFetch): Promise<number | null> {
  if (provider.kind !== "openai_compatible" || !provider.base_url) return null;
  const base = provider.base_url.replace(/\/+$/, "");
  const key = `${base}|${model}`;
  if (cache.has(key)) return cache.get(key)!;
  try {
    const res = await fetcher(`${base}/models`, {
      headers: provider.api_key ? { authorization: `Bearer ${provider.api_key}` } : {},
      timeoutMs: 5000,
    });
    if (!res.ok) return null; // not cached: try again next run
    const body = (await res.json()) as { data?: Record<string, unknown>[] };
    const entry = (body.data ?? []).find((m) => m && m.id === model);
    const window = entry ? readWindow(entry) : null;
    cache.set(key, window);
    return window;
  } catch {
    return null;
  }
}

/** Rough size of the tool definitions sent with every step (descriptions + JSON schemas). */
export function toolsChars(tools: Record<string, { description?: string; inputSchema?: unknown }>): number {
  let n = 0;
  for (const [name, t] of Object.entries(tools)) {
    n += name.length + (t.description?.length ?? 0) + 40;
    const s = t.inputSchema as { _zod?: unknown; jsonSchema?: unknown } | undefined;
    try {
      if (s && "_zod" in s) n += JSON.stringify(z.toJSONSchema(s as z.ZodType)).length;
      else if (s?.jsonSchema) n += JSON.stringify(s.jsonSchema).length;
      else n += JSON.stringify(s ?? {}).length;
    } catch {
      n += 2000;
    }
  }
  return n;
}

/** Characters the messages take in the prompt. Image/file bytes count as a flat 3000 chars each. */
export function messagesChars(messages: unknown[]): number {
  return JSON.stringify(messages, (_k, v) => {
    if (v instanceof Uint8Array || v instanceof ArrayBuffer) return "x".repeat(3000);
    if (typeof v === "string" && v.startsWith("data:") && v.length > 3000) return "x".repeat(3000);
    return v;
  }).length;
}

interface PartLike {
  type: string;
  toolName?: string;
  input?: unknown;
}
interface MessageLike {
  role: string;
  content: unknown;
}

/** Replaces big tool-call inputs in all assistant messages except the newest one. */
export function shortenOldToolInputs<M extends MessageLike>(messages: M[], maxChars = OLD_INPUT_MAX_CHARS): M[] | null {
  let lastAssistant = -1;
  messages.forEach((m, i) => {
    if (m.role === "assistant") lastAssistant = i;
  });
  let changed = false;
  const out = messages.map((msg, i) => {
    if (msg.role !== "assistant" || i === lastAssistant || !Array.isArray(msg.content)) return msg;
    let touched = false;
    const content = (msg.content as PartLike[]).map((p) => {
      if (p?.type !== "tool-call") return p;
      const size = JSON.stringify(p.input ?? {}).length;
      if (size <= maxChars) return p;
      touched = true;
      return { ...p, input: { note: `Earlier ${p.toolName ?? "tool"} call input (${size} chars) removed to save space.` } };
    });
    if (!touched) return msg;
    changed = true;
    return { ...msg, content } as M;
  });
  return changed ? out : null;
}

/**
 * Shortens the messages until `fixedChars + messages` fits `maxInputChars`, in stages:
 * plain trim → keep only the newest tool result → shorten old tool-call inputs → shorten every tool result.
 * Returns null when nothing changed. Never mutates the input.
 */
export function fitToContext<M extends MessageLike>(messages: M[], opts: { fixedChars: number; maxInputChars: number | null }): M[] | null {
  let cur = trimOldToolResults(messages) ?? messages;
  const fits = () => opts.maxInputChars === null || opts.fixedChars + messagesChars(cur) <= opts.maxInputChars;
  const stages: ((m: M[]) => M[] | null)[] = [
    (m) => trimOldToolResults(m, { startChars: 0, keepRecent: 1 }),
    (m) => shortenOldToolInputs(m),
    (m) => trimOldToolResults(m, { startChars: 0, keepRecent: 0 }),
  ];
  for (const stage of stages) {
    if (fits()) break;
    cur = stage(cur) ?? cur;
  }
  return cur === messages ? null : cur;
}

/** Input budget in characters for one step, given the window, the answer budget and the chars-per-token rate. */
export function inputCharBudget(contextTokens: number | null, outputTokens: number, charsPerToken: number): number | null {
  if (!contextTokens) return null;
  return Math.max(4000, Math.floor((contextTokens - outputTokens - SAFETY_TOKENS) * charsPerToken));
}
