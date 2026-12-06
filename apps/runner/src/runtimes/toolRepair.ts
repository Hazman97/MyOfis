/**
 * Repair tool calls whose input fails the tool's zod schema.
 *
 * Found 2026-12-05 (Cikgu Tech on canopy-ai): save_script_draft was refused three times in a row. Each attempt took
 * ~2 minutes to write, and the AI SDK error echoed the whole 6k-char input before the actual reason, so the small
 * model never fixed it and the run stopped as "stuck". Now:
 * - text and lists that are only too long are cut to the schema's maximum (never URLs), and the call goes ahead;
 * - anything else is sent back as a short list of the wrong fields, without the echo.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Issue = { code: string; path: PropertyKey[]; message: string; origin?: string; maximum?: number | bigint; expected?: string };
type SafeParser = { safeParse: (v: unknown) => { success: true } | { success: false; error: { issues: Issue[] } } };

const isUrl = (s: string) => /^https?:\/\//i.test(s.trim());

/** Cut text to `max` characters, at a word break when one is near the end. */
export function cutText(s: string, max: number): string {
  if (s.length <= max) return s;
  let t = s.slice(0, max);
  const sp = t.lastIndexOf(" ");
  if (sp >= max * 0.6) t = t.slice(0, sp);
  return t.trimEnd();
}

/** Fix "too long" issues (text and lists) in a copy of `input`. Returns the copy and how many fields were cut. */
export function fitTooBig(input: unknown, issues: Issue[]): { value: unknown; fixed: number } {
  const value = structuredClone(input);
  let fixed = 0;
  for (const issue of issues) {
    if (issue.code !== "too_big" || issue.maximum === undefined || !issue.path.length) continue;
    const max = Number(issue.maximum);
    let parent: unknown = value;
    for (const key of issue.path.slice(0, -1)) {
      parent = parent && typeof parent === "object" ? (parent as Record<PropertyKey, unknown>)[key] : undefined;
    }
    if (!parent || typeof parent !== "object") continue;
    const key = issue.path.at(-1)!;
    const cur = (parent as Record<PropertyKey, unknown>)[key];
    if (typeof cur === "string" && cur.length > max && !isUrl(cur)) {
      (parent as Record<PropertyKey, unknown>)[key] = cutText(cur, max);
      fixed++;
    } else if (typeof cur === "string" && cur.length > max && isUrl(cur)) {
      // a URL is never cut mid-way; dropping its ?query and #fragment usually keeps the same page
      const short = cur.trim().replace(/[?#].*$/, "");
      if (short.length <= max && short !== cur) {
        (parent as Record<PropertyKey, unknown>)[key] = short;
        fixed++;
      }
    } else if (Array.isArray(cur) && cur.length > max) {
      (parent as Record<PropertyKey, unknown>)[key] = cur.slice(0, max);
      fixed++;
    }
  }
  return { value, fixed };
}

/**
 * Qwen on canopy-ai sometimes sends an object field as a JSON string (`"script": "{\"topic\": …}"`), seen 2026-12-06:
 * two attempts in a row, then the run stopped as "stuck". Parse such strings back when they hold the expected
 * object/array. Returns the copy and how many fields were fixed.
 */
/**
 * JSON.parse with the slips seen from small models when they write JSON inside a string: a ```json fence, text after
 * the closing bracket, raw newlines/tabs inside string values, trailing commas, and JSON encoded twice. Throws the
 * last JSON error when nothing works.
 */
function jsonAttempts(text: string): (() => string)[] {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const attempts: (() => string)[] = [
    () => t,
    () => escapeControlCharsInStrings(t),
    () => escapeControlCharsInStrings(t).replace(/,\s*([}\]])/g, "$1"),
    () => {
      const close = t.startsWith("[") ? "]" : "}";
      return escapeControlCharsInStrings(t.slice(0, t.lastIndexOf(close) + 1)).replace(/,\s*([}\]])/g, "$1");
    },
  ];
  const cleaned = attempts[3]!;
  attempts.push(() => balanceBrackets(cleaned()), () => balanceBrackets(cleaned(), "reopen-object"));
  return attempts;
}

/** Every distinct reading of `text` that parses as JSON, most literal first (empty when none does). */
export function looseJsonCandidates(text: string): unknown[] {
  const out: unknown[] = [];
  const seen = new Set<string>();
  for (const a of jsonAttempts(text)) {
    try {
      let v = JSON.parse(a()) as unknown;
      if (typeof v === "string" && /^\s*[[{]/.test(v)) v = JSON.parse(v);
      const key = JSON.stringify(v);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(v);
      }
    } catch {}
  }
  return out;
}

export function looseJsonParse(text: string): unknown {
  const c = looseJsonCandidates(text);
  if (c.length) return c[0];
  JSON.parse(text.trim()); // throws the plain JSON error
  return undefined;
}

/**
 * Close lists and objects the model left open (seen 2026-12-06, 02-scam: a 7.4k-char script with a missing `]`):
 * a `}` or a new `"key":` while a list is open closes that list first, a `]` while an object is open closes the
 * object first, and anything still open at the end is closed. Strings are left as they are.
 */
export function balanceBrackets(t: string, mode: "close-list" | "reopen-object" = "close-list"): string {
  const stack: string[] = [];
  let out = "";
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < t.length && t[j] !== '"') j += t[j] === "\\" ? 2 : 1;
      const str = t.slice(i, j + 1);
      // a key (`"x":`) inside a list means the list should have been closed before it
      if (stack.at(-1) === "[" && /^\s*:/.test(t.slice(j + 1))) {
        const comma = out.search(/,\s*$/);
        const stray = comma >= 0 ? out.slice(0, comma).search(/\}\s*$/) : -1;
        if (mode === "reopen-object" && stray >= 0) {
          // the object before the comma was closed one `}` too early: take that `}` back and keep the key in it
          out = out.slice(0, stray) + out.slice(stray + 1);
          stack.push("{");
        } else {
          if (comma >= 0) out = out.slice(0, comma) + "]" + out.slice(comma);
          else out += "]";
          stack.pop();
        }
      }
      out += str;
      i = j;
      continue;
    }
    if (c === "{" || c === "[") stack.push(c);
    else if (c === "}" || c === "]") {
      const want = c === "}" ? "{" : "[";
      if (!stack.includes(want)) continue; // a closer with nothing to close
      // a closer that would end the outermost value while more fields follow is one too many (seen 2026-12-06,
      // 08-harga-ram: `...}]}, "sources": [...]` closed the whole script before its sources)
      if (stack.length === 1 && /^\s*,/.test(t.slice(i + 1))) continue;
      while (stack.length && stack.at(-1) !== want) out += stack.pop() === "[" ? "]" : "}";
      stack.pop();
    }
    out += c;
  }
  while (stack.length) out += stack.pop() === "[" ? "]" : "}";
  return out;
}

/** Escape raw newlines, tabs and other control characters that sit inside JSON string literals. */
function escapeControlCharsInStrings(t: string): string {
  let out = "";
  let inStr = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (inStr) {
      if (c === "\\") {
        out += c + (t[i + 1] ?? "");
        i++;
        continue;
      }
      if (c === '"') inStr = false;
      else if (c < " ") {
        out += c === "\n" ? "\\n" : c === "\r" ? "\\r" : c === "\t" ? "\\t" : `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;
        continue;
      }
    } else if (c === '"') inStr = true;
    out += c;
  }
  return out;
}

/** Why a stringified object could not be read back, for the model and the runner log; null when it is not one. */
export function stringifiedJsonProblem(input: unknown, issues: Issue[]): string | null {
  for (const issue of issues) {
    if (issue.code !== "invalid_type" || (issue.expected !== "object" && issue.expected !== "array")) continue;
    let cur: unknown = input;
    for (const key of issue.path) cur = cur && typeof cur === "object" ? (cur as Record<PropertyKey, unknown>)[key] : undefined;
    if (typeof cur !== "string") continue;
    const field = issue.path.length ? issue.path.map(String).join(".") : "(input)";
    let why = "it does not start with { or [";
    if (/^\s*(```|[[{])/.test(cur)) {
      try {
        looseJsonParse(cur);
        why = `it is JSON but not ${issue.expected === "array" ? "a list" : "an object"}`;
      } catch (e) {
        why = `the JSON inside is broken (${(e as Error).message}); it is ${cur.length} characters long and ends with ${JSON.stringify(cur.slice(-60))}`;
      }
    }
    return `- ${field}: was sent as a text string, not as ${issue.expected === "array" ? "a list" : "an object"}, and ${why}. Send ${field} as a real JSON ${issue.expected}, not inside quotes.`;
  }
  return null;
}

export function parseStringifiedJson(input: unknown, issues: Issue[]): { value: unknown; fixed: number } {
  let value = structuredClone(input);
  let fixed = 0;
  for (const issue of issues) {
    if (issue.code !== "invalid_type" || (issue.expected !== "object" && issue.expected !== "array")) continue;
    const parse = (s: unknown): unknown => {
      if (typeof s !== "string") return undefined;
      if (!/^\s*(```|[[{])/.test(s)) return undefined;
      try {
        const v = looseJsonParse(s);
        if (issue.expected === "array" ? Array.isArray(v) : v !== null && typeof v === "object" && !Array.isArray(v)) return v;
      } catch {}
      return undefined;
    };
    if (!issue.path.length) {
      const v = parse(value);
      if (v !== undefined) {
        value = v;
        fixed++;
      }
      continue;
    }
    let parent: unknown = value;
    for (const key of issue.path.slice(0, -1)) {
      parent = parent && typeof parent === "object" ? (parent as Record<PropertyKey, unknown>)[key] : undefined;
    }
    if (!parent || typeof parent !== "object") continue;
    const key = issue.path.at(-1)!;
    const v = parse((parent as Record<PropertyKey, unknown>)[key]);
    if (v !== undefined) {
      (parent as Record<PropertyKey, unknown>)[key] = v;
      fixed++;
    }
  }
  return { value, fixed };
}

/**
 * Fix enum/discriminator values that miss an allowed option only by letter case or a plural "s" (seen 2026-12-06,
 * 08-harga-ram: beat kind "mark" for "marks"). The allowed options come from the issue. Returns the copy and the count.
 */
export function fitNearOption(input: unknown, issues: Issue[]): { value: unknown; fixed: number } {
  const value = structuredClone(input);
  let fixed = 0;
  for (const issue of issues) {
    if (!issue.path.length) continue;
    const options = (issue as { values?: unknown[]; options?: unknown[] }).values ?? (issue as { options?: unknown[] }).options ??
      [...issue.message.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const allowed = options.filter((o): o is string => typeof o === "string");
    if (!allowed.length) continue;
    let parent: unknown = value;
    for (const key of issue.path.slice(0, -1)) parent = parent && typeof parent === "object" ? (parent as Record<PropertyKey, unknown>)[key] : undefined;
    if (!parent || typeof parent !== "object") continue;
    const key = issue.path.at(-1)!;
    const cur = (parent as Record<PropertyKey, unknown>)[key];
    if (typeof cur !== "string") continue;
    const c = cur.trim().toLowerCase();
    const hit = allowed.find((o) => {
      const l = o.toLowerCase();
      return l === c || l === `${c}s` || `${l}s` === c;
    });
    if (hit && hit !== cur) {
      (parent as Record<PropertyKey, unknown>)[key] = hit;
      fixed++;
    }
  }
  return { value, fixed };
}

/** `base` with `patch` laid over it: objects merge key by key, lists and plain values are replaced. Pure. */
export function mergePatch(base: unknown, patch: unknown): unknown {
  const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  if (!isObj(base) || !isObj(patch)) return patch === undefined ? base : patch;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) out[k] = mergePatch(base[k], v);
  return out;
}

function pathValue(input: unknown, path: PropertyKey[]): unknown {
  let cur = input;
  for (const key of path) cur = cur && typeof cur === "object" ? (cur as Record<PropertyKey, unknown>)[key] : undefined;
  return cur;
}

/** Short "field: problem" lines for the model. */
export function describeIssues(issues: Issue[], max = 8): string {
  const lines = issues.slice(0, max).map((i) => `- ${i.path.length ? i.path.map(String).join(".") : "(input)"}: ${i.message}`);
  if (issues.length > max) lines.push(`- …and ${issues.length - max} more`);
  return lines.join("\n");
}

/** The AI SDK's "Type validation failed: Value: {whole input}.\nError message: …" without the echoed input. */
export function stripValueEcho(message: string): string {
  return message.replace(/Value: [^\n]*\.\nError message: /, "");
}

/**
 * repairToolCall for invalid input: cut over-long fields and retry the call, else throw a short list of the wrong
 * fields (the model sees it as the tool error). Returns null when it cannot help (unknown tool, broken JSON).
 */
export function repairInvalidInput(tools: Record<string, { inputSchema?: unknown }>) {
  // the last refused input per tool in this run: small models often resend only the fields named in the error
  // (seen 2026-12-06, 08-harga-ram: a call with only script.sources, then "script/caption missing" three times)
  const lastRefused = new Map<string, unknown>();
  return async <T extends { toolName: string; input: string }>({ toolCall, error }: { toolCall: T; error: { name?: string } }): Promise<T | null> => {
    if (error?.name !== "AI_InvalidToolInputError") return null;
    const schema = tools[toolCall.toolName]?.inputSchema as SafeParser | undefined;
    if (!schema || typeof schema.safeParse !== "function") return null;
    let input: unknown;
    try {
      input = toolCall.input ? JSON.parse(toolCall.input) : {};
    } catch {
      return null;
    }
    const fix = (start: unknown) => {
      let cur = start;
      let r = schema.safeParse(cur);
      for (let round = 0; round < 4 && !r.success; round++) {
        const parsed = parseStringifiedJson(cur, r.error.issues);
        const near = fitNearOption(parsed.value, r.error.issues);
        const cut = fitTooBig(near.value, r.error.issues);
        if (!parsed.fixed && !near.fixed && !cut.fixed) break;
        cur = cut.value;
        r = schema.safeParse(cur);
      }
      return { cur, r };
    };
    const first = fix(input);
    if (first.r.success) {
      lastRefused.delete(toolCall.toolName);
      return { ...toolCall, input: JSON.stringify(first.cur) };
    }
    const prev = lastRefused.get(toolCall.toolName);
    const missesFields = first.r.error.issues.some((i) => i.code === "invalid_type" && pathValue(input, i.path) === undefined);
    if (prev !== undefined && missesFields) {
      const merged = fix(mergePatch(prev, input));
      if (merged.r.success) {
        lastRefused.delete(toolCall.toolName);
        return { ...toolCall, input: JSON.stringify(merged.cur) };
      }
    }
    // A broken JSON string can be read more than one way (a missing `]` or a `}` too many look alike at the point
    // where parsing fails): try every reading and keep the first the schema accepts.
    const initial = schema.safeParse(input);
    for (const issue of initial.success ? [] : initial.error.issues) {
      if (issue.code !== "invalid_type" || (issue.expected !== "object" && issue.expected !== "array") || !issue.path.length) continue;
      const raw = pathValue(input, issue.path);
      if (typeof raw !== "string") continue;
      for (const cand of looseJsonCandidates(raw)) {
        if (issue.expected === "array" ? !Array.isArray(cand) : !cand || typeof cand !== "object" || Array.isArray(cand)) continue;
        const copy = structuredClone(input) as Record<PropertyKey, unknown>;
        let parent: Record<PropertyKey, unknown> = copy;
        for (const key of issue.path.slice(0, -1)) parent = parent[key] as Record<PropertyKey, unknown>;
        parent[issue.path.at(-1)!] = cand;
        const tried = fix(copy);
        if (tried.r.success) return { ...toolCall, input: JSON.stringify(tried.cur) };
      }
    }
    input = first.cur;
    const res = first.r;
    lastRefused.set(toolCall.toolName, prev !== undefined && missesFields ? mergePatch(prev, input) : input);
    const stringified = stringifiedJsonProblem(input, res.error.issues);
    if (stringified) {
      console.warn(`[toolRepair] ${toolCall.toolName}: ${stringified.slice(2, 600)}`);
      // keep the latest unreadable input for diagnosis (agent-written text only, never keys)
      if (process.env.NODE_ENV !== "test") try {
        mkdirSync(join(tmpdir(), "myofis-toolrepair"), { recursive: true });
        writeFileSync(join(tmpdir(), "myofis-toolrepair", `${toolCall.toolName}-last.json`), toolCall.input);
      } catch {}
    }
    throw new Error(
      `${toolCall.toolName} input is not valid. Call ${toolCall.toolName} again with the WHOLE input (every field, ` +
        `not only the ones below), changing only these fields:\n${stringified ? `${stringified}\n` : ""}` +
        describeIssues(stringified ? res.error.issues.filter((i) => !(i.code === "invalid_type" && typeof pathValue(input, i.path) === "string")) : res.error.issues),
    );
  };
}
