/**
 * Repair tool calls whose input fails the tool's zod schema.
 *
 * Found 2026-12-05 (Cikgu Tech on canopy-ai): save_script_draft was refused three times in a row. Each attempt took
 * ~2 minutes to write, and the AI SDK error echoed the whole 6k-char input before the actual reason, so the small
 * model never fixed it and the run stopped as "stuck". Now:
 * - text and lists that are only too long are cut to the schema's maximum (never URLs), and the call goes ahead;
 * - anything else is sent back as a short list of the wrong fields, without the echo.
 */
type Issue = { code: string; path: PropertyKey[]; message: string; origin?: string; maximum?: number | bigint };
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
    } else if (Array.isArray(cur) && cur.length > max) {
      (parent as Record<PropertyKey, unknown>)[key] = cur.slice(0, max);
      fixed++;
    }
  }
  return { value, fixed };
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
    let res = schema.safeParse(input);
    for (let round = 0; round < 3 && !res.success; round++) {
      const { value, fixed } = fitTooBig(input, res.error.issues);
      if (!fixed) break;
      input = value;
      res = schema.safeParse(input);
    }
    if (res.success) return { ...toolCall, input: JSON.stringify(input) };
    throw new Error(
      `${toolCall.toolName} input is not valid. Keep everything else the same, fix ONLY these fields and call ` +
        `${toolCall.toolName} again:\n${describeIssues(res.error.issues)}`,
    );
  };
}
