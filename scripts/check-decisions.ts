import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..");
const DECISIONS_DIR = join(REPO_ROOT, "docs", "decisions");
const CLAUDE_PATH = join(REPO_ROOT, "CLAUDE.md");

function isHeading(trimmed: string): boolean {
  return /^#{1,6}\s+/.test(trimmed);
}

function normalizedNonEmptyLines(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

function readHeadClaude(): string {
  const proc = Bun.spawnSync(["git", "show", "HEAD:CLAUDE.md"], {
    cwd: REPO_ROOT,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    const err = new TextDecoder().decode(proc.stderr).trim();
    throw new Error(`git show HEAD:CLAUDE.md failed (exit ${proc.exitCode}): ${err}`);
  }
  return new TextDecoder().decode(proc.stdout);
}

function main(): number {
  const oldText = readHeadClaude();
  const oldLines = normalizedNonEmptyLines(oldText);

  if (!existsSync(CLAUDE_PATH)) {
    console.error("Missing CLAUDE.md");
    return 1;
  }
  const newClaudeText = readFileSync(CLAUDE_PATH, "utf8");
  const newClaudeLines = new Set(normalizedNonEmptyLines(newClaudeText));

  if (!existsSync(DECISIONS_DIR)) {
    console.error("Missing docs/decisions/ directory");
    return 1;
  }
  const decisionFiles = readdirSync(DECISIONS_DIR)
    .filter((f) => f.endsWith(".md"))
    .sort();

  const allPresent = new Set<string>(newClaudeLines);
  const lineToDecisionFiles = new Map<string, string[]>();
  const fileSizes: { file: string; bytes: number }[] = [
    { file: "CLAUDE.md", bytes: Buffer.byteLength(newClaudeText, "utf8") },
  ];

  for (const file of decisionFiles) {
    const full = join(DECISIONS_DIR, file);
    const content = readFileSync(full, "utf8");
    fileSizes.push({ file: `docs/decisions/${file}`, bytes: Buffer.byteLength(content, "utf8") });

    const seenInThisFile = new Set<string>();
    for (const line of normalizedNonEmptyLines(content)) {
      allPresent.add(line);
      if (isHeading(line)) continue;
      if (seenInThisFile.has(line)) continue;
      seenInThisFile.add(line);
      const list = lineToDecisionFiles.get(line) ?? [];
      list.push(`docs/decisions/${file}`);
      lineToDecisionFiles.set(line, list);
    }
  }

  const missing: string[] = [];
  for (const line of oldLines) {
    if (!allPresent.has(line)) {
      missing.push(line);
    }
  }

  const duplicates: { line: string; files: string[] }[] = [];
  for (const [line, files] of lineToDecisionFiles.entries()) {
    if (files.length > 1) {
      duplicates.push({ line, files });
    }
  }

  console.log(`Checked ${oldLines.length} non-empty lines from HEAD:CLAUDE.md across CLAUDE.md + ${decisionFiles.length} decision files.`);
  console.log(`Missing: ${missing.length}`);
  console.log(`Duplicates: ${duplicates.length}`);
  for (const s of fileSizes) {
    console.log(`  ${s.file}: ${s.bytes} bytes (${(s.bytes / 1024).toFixed(1)} KB)`);
  }

  if (missing.length > 0) {
    console.error("\nMissing lines:");
    for (const l of missing) {
      console.error(`  - ${l.slice(0, 160)}`);
    }
  }
  if (duplicates.length > 0) {
    console.error("\nDuplicate non-heading lines across decision files:");
    for (const d of duplicates) {
      console.error(`  - [${d.files.join(", ")}] ${d.line.slice(0, 140)}`);
    }
  }

  return missing.length === 0 && duplicates.length === 0 ? 0 : 1;
}

process.exit(main());
