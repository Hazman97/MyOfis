# 076 report

## Changed files
- `scripts/verify.ts`: New sequential verification runner (`bun run typecheck`, `bun test`, `bun run --cwd apps/web build`) with live stdout/stderr streaming + capture, argv-only spawn (no shell), `bun test` summary parser (`unparsed` fallback, never guessed), KL timestamp, git SHA + changed file count (`git n/a` fallback), Markdown table + `<details>` failure tail formatter, and append-only `--task NNN` writer.
- `package.json`: Added `"verify": "bun scripts/verify.ts"`.
- `scripts/verify.test.ts`: Added 8 unit tests covering real `bun test` summary parsing (pass/skip/fail, ANSI colors, garbage → `unparsed`), CLI argument parsing, KL timestamp & 40-line tail, mixed pass/fail run (continues after failure, returns first non-zero exit code, `<details>` block), and append-only `--task` behavior across two runs.
- `tasks/gemini/SUPERVISOR.md`: Added rule requiring `bun run verify --task NNN` at the end of every task instead of typing totals by hand.

## What I did NOT do or could not check, and why
- Did not commit (per task instructions).
- No UI changes; no screenshots needed.

## Verify (auto, 2026-12-05 06:57 KL, git 155af28 + 50 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 37 s | ok |
| test | 0 | 471 s | 652 pass / 1 skip / 0 fail (Ran 653 tests across 118 files) |
| build | 0 | 6 s | ok |
