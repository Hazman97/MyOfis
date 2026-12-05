# Core, providers, tools, runner & build

## Decisions taken beyond the spec (Phase 1)
- Repo root is this folder (not `agent-office/`). Packages are `@agent-office/*`.
- Extra tables: `providers` (owner can add custom LLM providers; presets listed first, "Custom (OpenAI-compatible)" last) and `pairing_codes`.
- Provider API keys are encrypted at rest with `SECRETS_KEY` (AES-256-GCM), never sent to the browser, sent to paired runners inside `run.assign` and held in memory only.
- `events.id` is an autoincrement integer (monotonic, used by `since=`). Other IDs are ULIDs.
- The reducer in `packages/shared/src/reducer.ts` is pure and shared by hub and web. Never derive UI state from anything but events.
- A `mock` provider exists so the whole loop runs without API keys (also used by tests).

## Decisions taken beyond the spec (Phase 2)
- Owner chose **Vercel AI SDK + our own tools** for all agents (overrides spec §2 "Claude Agent SDK for tool-heavy agents"). Tools live in `packages/tools`; every call goes through `runTool()` (validate → risk → approval → execute → events).
- `agents.config` (migration 0001): per-agent `shell_allowlist`, `read_paths`, `http_allowlist`, `max_steps`.
- Shell commands run without a shell (argv) with a scrubbed env — the runner auto-loads `.env`, so child processes must never inherit it.
- **No Docker, anywhere.** Owner does not want Docker: no docker-compose, no container sandbox. This drops spec §7.8 / Phase 5 "optional Docker sandbox". Safety relies on workspace isolation + path/secret guards + shell allowlist + approvals. Any future isolation must be non-Docker (e.g. a low-privilege OS user for the runner) and asked about first.
- **Playwright does not work under Bun on Windows** (launch hangs; connectOverCDP times out). Browser checks run in a small **Node** worker (`packages/tools/browser/worker.mjs`) spawned by the runner. Runner machines need Node ≥ 22.
- **OpenCode (opencode.ai) is the planned brain of the Coder agent** (owner decision). Runner starts `opencode serve` per run in the workspace; OpenCode permissions are generated from the agent's settings; its "ask" permissions become Agent Office approvals; git push + PR are done by our own code after OpenCode finishes, never by the LLM. Installed via `npm install -g opencode-ai`. Probe script: `apps/hub/scripts/opencode-probe.ts`.
- OpenRouter is configured as a provider (key encrypted in the hub). Free `:free` models are often HTTP 429 (shared upstream pool); `nvidia/nemotron-3-super-120b-a12b:free` worked on 2026-10-16.
- **Use `freshFetch` (packages/shared/src/net.ts) for any call that can come after a long gap**: runner→hub, runner→OpenCode, LLM calls, Gitea. Bun's fetch can reuse a keep-alive socket the server already closed and then wait forever (found in the acceptance test; owner approvals take minutes).
- On Windows, stop child processes with `killTree` (taskkill /T) and wait for exit before deleting their folders (EBUSY otherwise). npm's `opencode` is a launcher; `resolveOpenCode()` finds the real `opencode.exe`.
- The mock provider stays in code for tests only; in the owner's DB it is disabled and agents use real providers (canopy-ai, OpenRouter).
- Gitea is faked in tests until the owner sets one up. Projects get a minimal CRUD in Phase 2 (briefs stay Phase 4).

## Decisions taken beyond the spec (Phase 4)
- **Merged PRs are found by polling Gitea** (`ReleaseWatcher`, every 5 min) because the hub is local-only. The first look at a project only records existing merges. A `feature_note` job runs with a fixed prompt (`FEATURE_NOTE_PROMPT`) and only `gitea_ci_status` + `add_feature_note`, never OpenCode. `feature.released` queues a Tester `feature_screenshot` job (its screenshot lands on the log entry) and a Marketing `announcement` job.
- **Chat** (owner request) = jobs of type `chat` with `input.thread_id` and `input.history` (last 10 exchanges); no new tables. The reply is the run's output from the reducer state. Built-in **English Coach** agent (owner request) for speaking practice; browser speech-to-text and read-aloud are in apps/web/src/speech.ts.
- **Budgets**: `daily_token_budget` 0 = no limit. Over budget → `budget.exceeded` once per day, jobs stay queued, the runtime stops early (`budget_left_tokens`), and the sweep emits `agent.idle` after midnight KL or when the budget is raised.
- Newly seeded agents take the provider + model most existing agents use (the owner's choice) before the old ranking.

## Decisions taken beyond the spec (Phase 5)
- **One-line runner install** (owner request, Phase 5 extra):
  - `apps/hub/src/installer.ts` serves `GET /install.sh` and `GET /install.ps1` (templates in `apps/hub/src/installer/`, with the hub URL taken from the request's Host / X-Forwarded-Proto) plus `/install/runner.js` (Bun.build of the runner, cached for 60 s) and `/install/worker.mjs`.
  - Every one of these needs a **live, unused pairing code**; the code is only consumed by the pairing itself.
  - The script installs to `~/.agent-office-runner` (`app/runner.js`, `browser/worker.mjs`, `.env`, `data/`), runs `runner.js --pair-only` (a no-op when already paired, so re-running updates), then registers start-at-login with no admin rights: a Startup-folder `.vbs` on Windows, a systemd `--user` unit on Linux, launchd on Mac. `AGENT_OFFICE_NO_SERVICE=1` skips that step (used by the e2e check).
  - The runner reports `capabilities.programs` (git, node, ffmpeg, blender…, found via `Bun.which`), shown on the Runners page. Jobs are not routed by programs yet.
  - Reaching the hub from the LAN needs `HUB_HOST=0.0.0.0` + `PUBLIC_BASE_URL`; the page warns when the URL is loopback.
- **Hermes Agent** (Nous Research) joins as an OpenAI-compatible provider (preset "Hermes Agent", model `hermes-agent`, `hermes gateway` on :8642). It runs its own tools on its own PC, outside our approvals. Guide: docs/hermes-agent.md.
- Skipped on purpose: the Docker sandbox (owner: no Docker) and Langfuse (optional).

## Decisions taken beyond the spec (after Phase 5: owner's improvement list, 2026-10-17)
- **Screenshots now need a preview hub**: start a throwaway hub with `AUTH_MODE=local`, the same `LOCAL_AUTH_TOKEN` (read from `.env`, never printed), temp `DATABASE_PATH` / dirs, `WEB_DIST_DIR=apps/web/dist`, port 8811. Then `node apps/web/scripts/shots.mjs --base http://127.0.0.1:8811 …`.

## Decisions taken beyond the spec (Ketua, token health, files backup, 2026-10-18)
- The runner sends photos to the model as `file` parts (the AI SDK deprecated `image` parts).
- **Job routing by programs** (2026-10-19): `requiredPrograms()` (`packages/shared/src/programs.ts`) maps tools to programs (video_* → ffmpeg, git_* → git, browser_check → node, runtime opencode → opencode). `#pickRunner` keeps to runners that reported all of them (waiting for a busy one); if no online runner has them, any runner. A pinned runner always wins. The runner now also reports `opencode`.

## Decisions taken beyond the spec (later tasks)
- **Node-only shared code** lives in `packages/shared/src/node/` and is imported by subpath (`@agent-office/shared/node/pm2`, `…/node/offsiteCrypto`); `index.ts` never re-exports it, because the web bundles shared.
- **Migrations are hand-written** (2026-12-05): drizzle snapshots stop at 0013, so `bun run db:generate` regenerates every table since then and would break the live DB. Write `drizzle/NNNN_name.sql` by hand (use `IF NOT EXISTS` when a table may already exist), add the `_journal.json` entry with a `when` above the last one, and test it on a copy of the live DB and on a fresh DB. Never create tables in `db/client.ts`.
