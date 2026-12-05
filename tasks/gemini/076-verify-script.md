# Task 076: `bun run verify` writes the real check results into the report

Reports sometimes give totals that were not from the final run (or "all green" after a partial run). Claude always
re-runs everything, but the report should hold the raw numbers from one command so the two can be compared.

Scope: new `scripts/verify.ts`, `package.json` (one script line), new `scripts/verify.test.ts` (or under
`apps/hub/test/` if the root has no test path; check `bunfig.toml`), `tasks/gemini/SUPERVISOR.md` (one rule).
No new packages. Never commit.

## Behaviour
`bun run verify [--task NNN] [--only typecheck,test,build]`
1. Runs, one after another, with the output streamed to the terminal **and** captured:
   - `bun run typecheck`
   - `bun test`
   - `bun run --cwd apps/web build`
2. For each: exit code, duration, and the last 40 lines of output. For `bun test`, also parse the summary lines
   (` N pass`, ` N skip`, ` N fail`, `Ran N tests across M files`) into numbers. A summary that cannot be parsed is
   reported as `unparsed`, never guessed.
3. Prints a Markdown block:
   ```
   ## Verify (auto, 2026-12-05 14:03 KL, git abc1234 + 23 changed files)
   | check | exit | time | result |
   | typecheck | 0 | 41 s | ok |
   | test | 0 | 212 s | 612 pass / 1 skip / 0 fail (Ran 613 tests across 140 files) |
   | build | 0 | 38 s | ok |
   ```
   followed by a `<details>` block with the tails of any failed check.
4. With `--task NNN`: appends that block to `tasks/gemini/NNN-report.md` (creates the file if missing). It never
   edits anything else in the report.
5. Exit code = the first non-zero exit code, else 0. It keeps going after a failure so every check is reported.

Rules: spawn with argv (no shell string), inherit the env (tests need it) but print no env values. The `git` line
uses `git rev-parse --short HEAD` and `git status --porcelain | wc -l`; when git fails, write `git n/a`.

## SUPERVISOR.md
Add under the proof rules: "Finish every task with `bun run verify --task NNN`. Do not type totals by hand."

## Tests
Make the runner injectable (`runCheck(cmd) → {code, ms, output}`) and test the pure parts:
- summary parsing on real `bun test` output (copy a real tail), plus output with fails, plus garbage → `unparsed`;
- the Markdown table for a mixed pass/fail run;
- exit code = the first failure;
- `--task` appends and never rewrites (run it twice on a temp file → two blocks, old text untouched).

## Proof
Run `bun run verify --task 076` itself and leave its block in `076-report.md`. Do not commit.
