# Task 078: split CLAUDE.md into decision files plus a short index

`CLAUDE.md` is now ~82 KB. Every AI session loads all of it, and new notes keep getting harder to find. Move the
"Decisions taken beyond the spec" sections into topic files under `docs/decisions/`, and keep `CLAUDE.md` short:
the working rules, then one index line per topic file.

This is a **move, not a rewrite**. The rules below make that checkable.

Scope: `CLAUDE.md`, new `docs/decisions/*.md`, new `scripts/check-decisions.ts`. Do not edit any other file.
Never commit.

## Rules
1. Keep at the top of `CLAUDE.md`, unchanged: the first bullet list (SPEC.md, Manglish, owner commits, supervisor
   mode), and the `## Commands` section.
2. Every other line of the current `CLAUDE.md` must appear **word for word** in exactly one `docs/decisions/*.md`
   file. Do not reword, shorten, merge or "fix" anything. Only headings may be added.
3. Group by topic, not by date. Suggested files (adjust if a group is tiny or huge, ≤ 25 KB each):
   - `core.md`: Phase 1–2 basics, providers, tools, runner, OpenCode, no Docker, freshFetch, Windows notes;
   - `office.md`: Phase 3, playing in the office, 3D office (+ 070);
   - `content-and-social.md`: briefs, Marketing, Publisher, Facebook/IG/Threads, Zernio, social accounts, scheduled
     posts, queue, evergreen, first comment, link-in-bio, previews (042–056 bullets);
   - `video.md`: Editor, Studio, whisper, motion, Video HD, public Video HD, watermark, shorts, OpenChatCut, TikTok
     agents, daily infographic videos (074);
   - `learning-and-agents.md`: Hermes memory, skills, Researcher, consult, Ketua, preferences, run limits, models;
   - `platform.md`: auth/cf-access, Cloudflare, members, rooms, backups, offsite backup, watchdog, services, storage,
     system page, triggers/MCP, Gmail, WhatsApp, Notulis, project assistant, `/aitext`;
   - `status.md`: the "Status and next steps" handoff section and everything under it (owner's environment,
     open questions, waiting for OK, owner's guide).
4. `CLAUDE.md` after the kept rules gets:
   ```
   ## Decisions beyond the spec
   Read the file for the area you touch before changing it. New decisions go into the matching file, not here.
   - [docs/decisions/core.md](docs/decisions/core.md): <one line: what is in it>
   - ...
   ```
5. Keep each moved section's original heading (for example `## Decisions taken beyond the spec (Phase 4)`) at the top
   of its block inside the topic file, so the date/phase context stays.

## Check script (`scripts/check-decisions.ts`)
- Input: the old CLAUDE.md, read from git: `git show HEAD:CLAUDE.md`.
- For every non-empty line of the old file, ignoring leading/trailing spaces: it must be found in the new
  `CLAUDE.md` or in one of the `docs/decisions/*.md` files. Print the missing lines and exit 1 if any are missing.
- Also fail when a line that is not a heading appears in two decision files (a duplicate move).
- Run with `bun scripts/check-decisions.ts`.

## Proof
Paste the check script's real output (0 missing, 0 duplicates), the byte size of the new `CLAUDE.md` (target
< 12 KB) and of each topic file into `078-report.md`. Then `bun run verify --task 078`. Do not commit.
