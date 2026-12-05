# Agent Office — working notes for AI agents

- The full product spec is in [SPEC.md](SPEC.md). Read it before starting any phase. Build one phase at a time; wait for the owner to confirm before moving on.
- Talk to the owner in casual Manglish. Code, comments and docs stay in English.
- Owner commits manually — do not `git commit` unless asked.
- **From 2026-10-23 Claude is the supervisor, Gemini does the work** (logic, tests, UI, docs). Claude writes `tasks/gemini/NNN-*.md`, the owner hands them to Gemini, Gemini writes `NNN-report.md`, and on "semak NNN" Claude reviews, re-runs the checks and commits. Process: `tasks/gemini/SUPERVISOR.md`.

## Rules that always apply (details in docs/decisions/)
- **No Docker, anywhere** (owner decision). Any isolation must be non-Docker and asked about first.
- Never print or commit secrets; provider/integration keys stay encrypted on the hub (`SECRETS_KEY`).
- Do not stop processes you did not start without asking. Never kill workerd. The owner's PM2 daemon runs
  **elevated**: a `pm2` call from a non-elevated shell spawns an orphan daemon; ask the owner (or use an admin
  PowerShell with his OK).
- The hub runs `AUTH_MODE=cf-access`: there is no localhost login. Do not add a "no login on localhost" bypass.
  Public pages (`/aitext`, `/video-hd/public`, `/l/…`, `/hooks/…`) never expose owner data; each Bypass path gets its
  own Cloudflare Access app.
- Use `freshFetch` (packages/shared/src/net.ts) for calls after long gaps; stop child processes with `killTree` on
  Windows; spawn with argv (no shell) and a scrubbed env.
- No real posting / WhatsApp / Gmail / payments in tests; use the fake API bases. Gemini never commits; use temp DBs.
- The domain serves the **built** UI: run `bun run --cwd apps/web build` after UI changes.

## Commands
- `bun install` — install
- `bun run dev` — hub + web (Vite on :5180 proxies to hub on :8787)
- `bun run dev:runner` — runner daemon
- `bun test` — all tests
- `bun run typecheck` — strict TS across workspaces
- `bun run db:generate` — regenerate Drizzle migration after editing `apps/hub/src/db/schema.ts`

## Decisions beyond the spec
Read the file for the area you touch before changing it. New decisions go into the matching file, not here.
- [docs/decisions/core.md](docs/decisions/core.md): Phase 1–2 basics, providers, tools, runner, OpenCode, no Docker, `freshFetch`, Windows notes, one-line runner install, program routing, and Node-only shared code.
- [docs/decisions/office.md](docs/decisions/office.md): Phase 3 pixel office, Replay, playing in the office, and 3D office (including task 070).
- [docs/decisions/content-and-social.md](docs/decisions/content-and-social.md): Briefs, Marketing, Publisher, Facebook/IG/Threads, Zernio, social accounts, Brand Kit, Design Studio, scheduled posts, queue, link-in-bio, evergreen, first comment, and post previews (040–056).
- [docs/decisions/video.md](docs/decisions/video.md): Editor, Video Studio, whisper speech, motion, OpenChatCut, TikTok agents, Video HD & Public Video HD, watermarks/intro-outro, shorts/reframe, and daily infographic videos (038–074).
- [docs/decisions/learning-and-agents.md](docs/decisions/learning-and-agents.md): Hermes-style memory, skills & browse, Researcher, `consult_agent`, Ketua, Kerani, morning briefing, owner preferences, run limits, and model switching.
- [docs/decisions/platform.md](docs/decisions/platform.md): Auth & Cloudflare Access, Telegram, members & rooms, nightly & offsite backups, watchdog/health, PM2 services, system page, triggers/MCP, Gmail, WhatsApp, Notulis, Project Assistant, and `/aitext`.
- [docs/decisions/status.md](docs/decisions/status.md): Handoff status, owner environment, open questions, waiting for OK, and owner guide pointers.
