/**
 * A short version of a long text that keeps what a writer needs: the opening plus the sentences that carry facts
 * (numbers, dates), up to `max` chars.
 *
 * Found 2026-12-05: when old web pages were cut to their opening only, Cikgu Tech fetched the same news pages 4–5
 * times to get the numbers back and used its whole 400k-token run without saving a draft.
 */
export function keyLines(text: string, max = 1200): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const head = flat.slice(0, Math.min(500, Math.floor(max / 3)));
  const facts: string[] = [];
  let used = head.length;
  for (const s of flat.slice(head.length).split(/(?<=[.!?])\s+/)) {
    if (!/\d/.test(s) || s.length < 25) continue;
    const line = s.length > 300 ? `${s.slice(0, 300)}…` : s;
    if (used + line.length + 3 > max) break;
    facts.push(line);
    used += line.length + 3;
  }
  return facts.length ? `${head} … ${facts.join(" | ")}` : head;
}
