# Agent Office — working notes for AI agents

- The full product spec is in [SPEC.md](SPEC.md). Read it before starting any phase. Build one phase at a time; wait for the owner to confirm before moving on.
- Talk to the owner in casual Manglish. Code, comments and docs stay in English.
- Owner commits manually — do not `git commit` unless asked.
- **From 2026-10-23 Claude is the supervisor, Gemini does the work** (logic, tests, UI, docs). Claude writes `tasks/gemini/NNN-*.md`, the owner hands them to Gemini, Gemini writes `NNN-report.md`, and on "semak NNN" Claude reviews, re-runs the checks and commits. Process: `tasks/gemini/SUPERVISOR.md`.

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

## Decisions taken beyond the spec (Phase 3)
- **Office art is our own, drawn in code** (owner decision: no licence risk, swappable later). `apps/web/src/office/art/` → `bun run --cwd apps/web office:assets` writes `maps/` (Tiled `office.tmj`, `tiles.png`, character/prop atlases, `preview.png`). A test fails if `maps/` drifts from the code. The hub serves `maps/` at `/api/office/assets/:name` (`MAPS_DIR`), so art swaps need no rebuild.
- The office is driven only by reducer output: `AgentView` gained `thinking` and `moment` (handoff / delivered / failed / pr_opened, tagged with the event id). `apps/web/src/office/brain/` (pure, tested) turns state into characters; `office/scene/game.ts` (Phaser, lazy chunk) only draws. Keep logic out of the scene.
- Catch-up rule: every change replans; the first step must arrive within `CATCH_UP_MS` (2 s), and walking speeds up to make it. Older moments are dropped. `REACTIONS` in `brain/reactions.ts` lists what each event type shows; keep it in sync when adding events.
- Integer zoom only (pixel-perfect); the default rounds up when ≥ 60% of the next step fits, then you pan. 30 fps when the window is blurred (Phaser `fps.limit` + `_limitRate` toggled), paused when hidden (Phaser default).
- The design system lives in `apps/web/src/style.css` (tokens + `@theme inline`; light + dark). Screenshot check: `node apps/web/scripts/shots.mjs` (Node + Playwright; set `MSYS_NO_PATHCONV=1` when calling from Git Bash).

## Decisions taken beyond the spec (Phase 4)
- **Briefs live in `projects/<slug>/brief.yaml`** (`PROJECTS_DIR`), Zod-validated (`ProjectBrief` in packages/shared/src/marketing.ts). Extra fields beyond spec §9: `call_to_action`, `facts`, `style_notes`. A hand-edited invalid file returns 409; agents just see "no brief".
- **Marketing's knowledge comes only from `RunAssignment.project_context`** (briefs, feature log, decided drafts), sent only to agents with `read_brief`/`save_draft`… tools. `save_draft` refuses failed self-checks, phrases quoted in `do_not`, and 12-word copies of `good_examples`. Drafts reach the hub via the sequenced `run.draft` message; the hub caps 30 drafts per run.
- A `style_guide` draft, once approved, becomes the brief's `style_notes` (owner's request: analyse a writing style, then write like it). Approving with a changed body records `edited` and keeps `original_body`.
- **Merged PRs are found by polling Gitea** (`ReleaseWatcher`, every 5 min) because the hub is local-only. The first look at a project only records existing merges. A `feature_note` job runs with a fixed prompt (`FEATURE_NOTE_PROMPT`) and only `gitea_ci_status` + `add_feature_note`, never OpenCode. `feature.released` queues a Tester `feature_screenshot` job (its screenshot lands on the log entry) and a Marketing `announcement` job.
- **Chat** (owner request) = jobs of type `chat` with `input.thread_id` and `input.history` (last 10 exchanges); no new tables. The reply is the run's output from the reducer state. Built-in **English Coach** agent (owner request) for speaking practice; browser speech-to-text and read-aloud are in apps/web/src/speech.ts.
- **Telegram** (`apps/hub/src/telegram.ts`): long polling (no public URL needed); token encrypted in `settings`; callback data `a:<approval>:<y|n>:<hmac12>`; only the owner's chat id is obeyed; `/id` answers anyone (setup). `TELEGRAM_API_BASE` points tests at a fake.
- **Budgets**: `daily_token_budget` 0 = no limit. Over budget → `budget.exceeded` once per day, jobs stay queued, the runtime stops early (`budget_left_tokens`), and the sweep emits `agent.idle` after midnight KL or when the budget is raised.
- Newly seeded agents take the provider + model most existing agents use (the owner's choice) before the old ranking.

## Decisions taken beyond the spec (Phase 5)
- `AUTH_MODE=cf-access` (apps/hub/src/auth.ts) verifies `Cf-Access-Jwt-Assertion` or the `CF_Authorization` cookie with `jose`. It checks: RS256, issuer `https://<team>`, the AUD, and `email` == `OWNER_EMAIL`. JWKS come from `https://<team>/cdn-cgi/access/certs` (`CF_ACCESS_CERTS_URL` overrides it for tests). There is no token login in this mode, and logout returns `/cdn-cgi/access/logout`.
- Runners behind Access send `CF-Access-Client-Id/Secret` (env `CF_ACCESS_CLIENT_ID/SECRET`) on pairing, WS and uploads. Their own runner token is still required.
- Replay (`apps/web/src/office/replay.ts`, pure and tested; `views/ReplayView.vue`) rebuilds state from every event before the window and caps gaps at 4 s. It uses its own OfficeWorld, never the live store.
- Agent memory: replaced in Phase 4.5 by Hermes-style memory (see below).
- **One-line runner install** (owner request, Phase 5 extra):
  - `apps/hub/src/installer.ts` serves `GET /install.sh` and `GET /install.ps1` (templates in `apps/hub/src/installer/`, with the hub URL taken from the request's Host / X-Forwarded-Proto) plus `/install/runner.js` (Bun.build of the runner, cached for 60 s) and `/install/worker.mjs`.
  - Every one of these needs a **live, unused pairing code**; the code is only consumed by the pairing itself.
  - The script installs to `~/.agent-office-runner` (`app/runner.js`, `browser/worker.mjs`, `.env`, `data/`), runs `runner.js --pair-only` (a no-op when already paired, so re-running updates), then registers start-at-login with no admin rights: a Startup-folder `.vbs` on Windows, a systemd `--user` unit on Linux, launchd on Mac. `AGENT_OFFICE_NO_SERVICE=1` skips that step (used by the e2e check).
  - The runner reports `capabilities.programs` (git, node, ffmpeg, blender…, found via `Bun.which`), shown on the Runners page. Jobs are not routed by programs yet.
  - Reaching the hub from the LAN needs `HUB_HOST=0.0.0.0` + `PUBLIC_BASE_URL`; the page warns when the URL is loopback.
- **Hermes Agent** (Nous Research) joins as an OpenAI-compatible provider (preset "Hermes Agent", model `hermes-agent`, `hermes gateway` on :8642). It runs its own tools on its own PC, outside our approvals. Guide: docs/hermes-agent.md.
- Skipped on purpose: the Docker sandbox (owner: no Docker) and Langfuse (optional).

## Decisions taken beyond the spec (Phase 4.5: Hermes-style learning)
Owner asked to follow Nous Research's **Hermes Agent** closely. Logic in `packages/shared/src/memory.ts` + `skills.ts`, tools in `packages/tools/src/memory.ts`, hub side in `apps/hub/src/learning.ts`.
- **Memory = two bounded stores in `settings`**: `memory.agent.<id>` (own notes, 2200 chars) and `memory.user` (owner profile shared by all agents, 1375 chars). `memory` tool: add / patch{old_text} / remove{old_text} or several `operations` at once (all-or-nothing); when full it returns the current entries so the model consolidates in one call. Every write is scanned (injection phrases, invisible unicode, secrets). The legacy `remember` tool and the `agent_memory` table were removed (migration 0005; spec §table list deviates on purpose).
- **Frozen snapshot**: `RunAssignment.memory` is rendered once at run start (`memoryNote` in the runner) with usage %; writes during the run do not change the prompt.
- **`memory.write_approval`** (Skills page switch): memory ops become `proposals` rows the owner approves.
- **Skills** = `skills/<name>/SKILL.md` (`SKILLS_DIR`, agentskills.io / Hermes frontmatter). Agents only *propose* (`skill_manage` → sequenced `run.skill` → `proposals` + `skill.proposed`); the owner approves on `/skills` (diff + warnings for download/delete commands). Owner can import any SKILL.md (`POST /api/skills`). The prompt carries only the index (progressive disclosure); `skill_view` loads one.
- **`session_search`**: FTS5 table `search_index` (custom migration 0004) filled when a run ends (`indexRun`, backfilled at boot). Query words are quoted and OR-ed, never raw FTS syntax. Runner calls `POST /api/runner/search`.
- **Background review** (`wantsReview`): after 5+ tool calls or every 5th chat message, a short `generateText` pass with only the learning tools asks "anything worth saving?". Off per agent with `config.self_review = false`. Tokens count toward the budget.
- Web: `views/SkillsView.vue` (`/skills`), `components/office/MemoryStores.vue` in the agent panel, pure `diff.ts`.

## Decisions taken beyond the spec (after Phase 5: owner's improvement list, 2026-10-17)
- **Nightly backup** (`apps/hub/src/backup.ts`): `VACUUM INTO` + copies of `projects/` and `skills/` into `data/backups/<YYYY-MM-DD>/`, checked every 10 min, runs once a day after `BACKUP_HOUR` (3, KL), keeps `BACKUP_KEEP` (14). Failure → Telegram. `GET/POST /api/backups`; card in Settings → Integrations. Workspaces are not backed up. `data/files` (uploads, renders, artifacts) is mirrored into `data/backups/files/` (new or changed files only, `*.part` skipped, never pruned; `mirror()`).
- **Skill usage** is computed, not stored: `Learning.skillsWithUsage()` reads `agent.tool_call` events for `skill_view` plus run status / rejected drafts of those runs. `stale` after 60 days unused, or ≥3 runs with ≥50% bad.
- **Researcher** (`packages/agents/src/researcher.ts`) with `web_search` + `web_fetch` (`packages/tools/src/research.ts`).
  - `web_fetch` follows redirects by hand and refuses private/loopback addresses (DNS-resolved) unless the exact host is on the agent's `http_allowlist`. It converts HTML to text itself (no library), wraps the output as UNTRUSTED and flags injection with `memoryContentProblem`.
  - `web_search` goes runner → `POST /api/runner/web-search` → hub tries providers in order (owner choice: no monthly limits first): **DuckDuckGo lite HTML** (no key, unofficial, 20/min cap, ads = `y.js` links dropped, CAPTCHA page → next) → **SearXNG** (owner-hosted URL, `format=json`; guide docs/searxng.md, no Docker) → Tavily/Brave key. `settings.integrations.web_search` = `{provider (first), searxng_url, key_provider, key_enc}`; old `{provider: brave|tavily}` rows are read as `key_provider`. Keys never leave the hub. `WEB_SEARCH_API_BASE` points tests at fakes. When every provider fails the tool tells the agent to use web_fetch. Owner rejected r.jina.ai (it sends every URL to a third party).
- **consult_agent** (ask and wait):
  - The runner sends sequenced `run.consult`, and the hub creates a `consult` job (`input.parent_run_id`, `consult_id`) for the target. When that run ends, `#afterRun` sends `consult.answer` (the run's output) to the asking run.
  - One level only: consult jobs get no `consult_agent` / `handoff`. A run waiting on a consult does not count toward runner capacity, otherwise a one-slot runner deadlocks.
  - When the asking run ends, its open consult jobs are cancelled. The runner gives up after `timeout_minutes` (default 10).
  - An answer lost to a disconnect just times out.
- **Owner preferences per agent** (`AgentConfig.preferences`: language / tone / length / emoji / format / notes). `preferencesPrompt()` (shared, tested) is appended last to the prompt in the AI SDK runtime, the review pass and OpenCode. It is set in the office agent panel (`components/office/AgentPrefs.vue`). `AgentsView` keeps it when saving.
- **Cloudflare is live**: `https://myofis.bijokdev.com` goes through the existing dashboard-managed tunnel `cloudflaretunnel` (Windows service on this PC) → `http://127.0.0.1:8788`. Access app "MyOfis" allows the owner's email only.
  - The hub runs `AUTH_MODE=cf-access` (team `bbjokdev.cloudflareaccess.com`), so localhost cannot log in. The owner uses the domain everywhere.
  - A "no login on localhost" bypass was blocked by Claude Code's safety classifier; do not re-add it without the owner explicitly granting it.
  - The domain serves the **built** UI: run `bun run --cwd apps/web build` after UI changes.
- **Screenshots now need a preview hub**: start a throwaway hub with `AUTH_MODE=local`, the same `LOCAL_AUTH_TOKEN` (read from `.env`, never printed), temp `DATABASE_PATH` / dirs, `WEB_DIST_DIR=apps/web/dist`, port 8811. Then `node apps/web/scripts/shots.mjs --base http://127.0.0.1:8811 …`.

## Decisions taken beyond the spec (Publisher: website posts, 2026-10-17)
Owner request: chat with one agent, send photos + points, get a post for the project's own website. Owner choices: **approve first**, **an endpoint inside each site's backend** (not hub-held Firebase keys), **agent sees the photos** (canopy-ai/Gemma reads images; verified 2026-10-17).
- This deviates on purpose from spec §8 "Marketing never publishes": a `web_post` draft is published **only when the owner approves it** (`POST /api/drafts/:id/decide` → `Publisher.publish`). A failed publish keeps the draft `approved` with `publish_error`; `POST /api/drafts/:id/publish` retries. Status becomes `published` with `published_url`.
- **Contract:** `GET/POST <url>`, HMAC-SHA256 `v1=` over `"<ts>.<body>"`, 5-minute window. See `docs/website-publishing.md`. The secret is per project, in `projects.publish` (migration 0006, encrypted). "Test" stores the site's `{site_name, post_types}`; only then does `project_context.projects[].publish` tell agents the site accepts posts.
- **Photos:** `POST /api/uploads` (raw image body, ≤10 MB, `uploads` table + `FILES_DIR/uploads/`). Chat jobs carry `input.attachments` (≤4). The runner fetches them with `GET /api/runner/uploads/:id?run_id=` (only photos attached to that running job) and sends them as image parts. If the model fails before any output, it retries once without the photos.
- **Tool `draft_web_post`** (in `CONTENT_TOOLS`): checks the site's post types, the self-check, the brief's do_not list, and `cover_photo` (the index of the attached photos). It sends `run.draft` with `kind: web_post`, `platform: website` and `meta: WebPost`.
- Built-in agent **Publisher** (`packages/agents/src/publisher.ts`). UI: the 📷 button and thumbnails in Chat, web posts in DraftCard (cover, chips, link, Publish again), and Projects → Brief → **Website** tab (`components/PublishSettings.vue`).
- **SmashPoint side** (other repo): `worker/src/agentOffice.ts`.
  - It verifies the signature, uploads the cover to storage.bijokdev.com, and writes Firestore via a service account (`FIREBASE_SERVICE_ACCOUNT` secret, jose RS256 → OAuth token) as `posts/ao-<draft>`, which makes retries idempotent.
  - Needs `AGENT_OFFICE_SECRET` and `SITE_URL`; the owner must run `wrangler secret put` + `deploy`.
  - Signature compatibility was tested against a local `wrangler dev`.

## Decisions taken beyond the spec (owner's "proceed kesemuanya" list, 2026-10-17)
- **Telegram chat** (`apps/hub/src/telegram.ts`): any owner message or photo (albums are collected for 1.5 s) goes to the current agent as a chat job with `input.source = "telegram"`. The answer is sent back when the run ends.
  - Default agent: Publisher. Switch with `/agent <slug>`, `/agents`, `/project <slug>` and `/new`; state is kept in the `settings` key `telegram.chat`.
  - Photos: `getFile` + `/file/bot…`, the largest size, saved as uploads.
  - Every new draft arrives as a card with signed `d:<draft>:<y|n>:<hmac>` buttons. Approving runs `hub.afterApprove` (website post → publish, Facebook caption → Page).
- **Edit before approve:** `DraftDecision.approve` takes `title` and `meta: WebPostEdit` (no defaults, so unsent fields are never wiped). Changing any of them makes the status `edited`. DraftCard edits the title, summary, type, date, time, place, tags and cover.
- **Skills → Browse** (`apps/hub/src/skillCatalog.ts`): catalogues `anthropics/skills` + `NousResearch/hermes-agent` (229 skills).
  - The list is built from the GitHub tree + raw SKILL.md, cached for 24 h in `FILES_DIR/skill-catalog.json`.
  - Licences come from LICENSE.txt or frontmatter; docx/pdf/pptx/xlsx/anatomy are flagged as limited.
  - Install copies the SKILL.md only, with warnings. `parseSkill` now reads YAML block scalars (`description: >`).
- **Kerani** (`packages/agents/src/kerani.ts`, schedule 08:00 daily, seeded off, job type `bookings_report` → sent to Telegram):
  - tool `read_bookings` → runner → `POST /api/runner/site-data` (only agents that have the tool) → `Publisher.siteData`;
  - a signed GET `?resource=bookings&from&to`; **for GET requests the signed message is `<ts>.<query string>`**;
  - the SmashPoint Worker returns bookings, weekly regulars projected onto the dates, opening hours and free slots (max 14 days).
- **Change live posts:** `Publisher.updatePublished` / `takeDown` send POST `action: update | delete` (the Worker PATCHes or DELETEs `posts/ao-<draft>`). Owner routes: `/drafts/:id/update-published`, `/drafts/:id/take-down`.
  - Agent tools `update_web_post` and `take_down_web_post` are risk **review**, so the owner approves them. They use `project_context.projects[].published_posts`.
  - A taken-down draft goes back to `approved` and can be published again.
- **Facebook Page** (`apps/hub/src/social.ts`): a Page id + Page token (encrypted) per project, in `settings` `social.facebook.<project>`.
  - Approving a `platform: facebook` caption posts to `/{page}/photos` (when `save_draft` got `cover_photo`) or to `/{page}/feed`.
  - `FACEBOOK_GRAPH_BASE` points tests at a fake. Instagram is not done (it needs a public image URL). Guide: docs/facebook-page.md.
- **Instagram + Threads** (Phase A of "all social media", 2026-10-17):
  - `Social` stores `social.instagram.<project>` (IG user id found via the Page token: `GET /{page}?fields=instagram_business_account`) and `social.threads.<project>` (its own token, checked with `/me`).
  - IG and Threads only take photos by public URL. `Publisher.uploadMedia` sends the photo to the website endpoint (`action: upload_media`); the SmashPoint Worker stores it on storage.bijokdev.com and returns the URL.
  - Posting is create container → poll `status_code` / `status` until FINISHED → publish → read the permalink.
  - `hub.afterApprove` / `POST /drafts/:id/publish` call `social.post()` for any connected platform. `project_context.projects[].social` tells agents where approved captions go.
  - `THREADS_GRAPH_BASE` is for tests. Threads tokens expire after about 60 days (no auto-refresh yet).
  - Next phases (owner chose): B = YouTube/Shorts via Google API + video uploads; C = TikTok via a browser agent (logged-in Chrome, stops before Post until approval).
- **Editor / local video pipeline** (owner, 2026-10-17: "buat dulu tanpa login"; later the owner wants TikTok **API** posting instead of the browser agent). Guide: docs/video-editor.md.
  - Videos are uploads too (`uploads.run_id`, migration 0007). They arrive in parts (`PUT /api/uploads/parts/:key?name&total&offset`, ≤ `UPLOAD_PART_BYTES` 32 MB) because Cloudflare refuses bodies over 100 MB. `UploadParts` (apps/hub/src/uploads.ts) handles them: a retried part is ignored, a gap answers 409. The limit is 2 GB.
  - `fileResponse` serves uploads with Range (video seeking) and `?download=1`.
  - Runner side: `downloadUpload` streams to a file; `uploadVideo` sends parts to `PUT /api/runner/uploads/parts/:key` (only agents with `video_edit`). The hub keeps a draft's `meta.video_upload_id` only if this run rendered that video or it is attached to the job.
  - Tools in `packages/tools/src/video.ts`:
    - `video_probe` (ffprobe + scene changes);
    - `video_edit` (EditPlan → `buildEditArgs`, pure and tested; ASS captions via `captionsAss`; tries h264_nvenc first and falls back to libx264; progress shown as `agent.thinking`).
    - Presets are in `packages/shared/src/video.ts`. ffmpeg runs without a shell, with a scrubbed env, and cwd = `<workspace>/media`.
  - `save_draft(video)` takes a render or an attached video. `cover_photo` must be an image. Kind `video` was added. Attachment numbers are shared by photos and videos (`filesNote` lists them in the prompt); only images go to the model (max 4).
  - A chat reply without files carries the thread's last files (`input.attachments_carried`). This also fixes Publisher losing the photo after asking a question.
  - Telegram: `video`/`document` up to 20 MB (bot download limit). Video drafts are sent with `sendVideo` (≤ 50 MB) before the card.
  - Editor cannot see frames (tool results with images would become huge text on OpenAI-compatible providers). Future: vision frames once the owner has a strong local model; music/voice-over; TikTok Content Posting API (needs a TikTok developer app + OAuth; unaudited apps post private-only) and YouTube Data API.

## Decisions taken beyond the spec (Ketua, token health, files backup, 2026-10-18)
- **Ketua** (`packages/agents/src/ketua.ts`, owner chose "Agent Ketua" over a group chat): the owner asks one agent; it picks 2–4 colleagues and asks them in parallel with **`consult_team`** (`packages/tools/src/handoff.ts`: up to 6 questions, `Promise.all` over `ctx.consult`), then answers with one combined reply (Ringkasan / Pandangan pasukan / Risiko / Langkah seterusnya). It hands work over only after the owner agrees.
  - Consult jobs never get `consult_team` (one level).
  - The consults are children of Ketua's job, so the office already sends them to the meeting room (`busyFamilies`).
- **Token health** (`Social.checkTokens`, server timer every 6 h, first run 1 min after boot, `tokenCheckMs` for tests):
  - Threads tokens are renewed weekly via `GET <threads root>/refresh_access_token?grant_type=th_refresh_token`; `expires_at` is stored and shown in SocialSettings.
  - Facebook Page tokens are checked with `GET /{page}?fields=name`.
  - Each problem goes to Telegram once a day.
- **Backups mirror `data/files`** into `BACKUP_DIR/files/` (see the Nightly backup note above).
- The runner sends photos to the model as `file` parts (the AI SDK deprecated `image` parts).
- **System page** (`/system`, Stage 1 of the 2026-10-19 plan).
  - `GET /api/system` (`apps/hub/src/systemInfo.ts`) returns: versions (from the package.json files), the DB schema read with Drizzle `getTableConfig` (plus the FTS `search_index`), counts, and connected integrations (booleans only).
  - `views/SystemView.vue` draws the architecture, ERD and flow with **mermaid** (`components/MermaidDiagram.vue`: lazy chunk, `securityLevel: "strict"`, follows light/dark, scrolls sideways on phones).
  - Next: Stage 2 Video Studio (plus the OpenCut button and watcher), then Stage 3 members and shared agents. Plan file: `~/.claude/plans/pasted-content-id-923a-agent-mellow-parrot.md`.
  - Gemini 009 polishes the page.
- **Video Studio** (`/studio/:uploadId`, Stage 2 of the 2026-10-19 plan).
  - **Stored plans.** `uploads.render` (migration 0008) stores `RenderInfo {plan, attachments}`:
    - `video_edit` passes it to `ctx.uploadVideo`;
    - the runner POSTs it to `/api/runner/uploads/:id/render` (only for its own run's upload).
    - Older renders rebuild the plan from the run's `video_edit` tool_call; the owner's own clips start from a whole-video plan.
    - `EditPlan`, `Clip`, `Caption` and `RenderInfo` now live in `packages/shared/src/video.ts`.
  - **Render again** = job type `video_render` (`apps/hub/src/studio.ts`):
    - it runs as the agent that made the video, else Editor;
    - in `core.ts` it skips the provider, key and budget checks, gets only `["video_edit"]`, and prefers runners whose `programs` include ffmpeg;
    - the runner runs `runtimes/direct.ts` (no LLM, 0 tokens);
    - when done, `Studio.afterRender` → `Content.setDraftVideo` swaps the pending draft's video and emits the new **`draft.updated`** event (the reducer sets `pending_drafts[id].updated_at`; DraftsView reloads).
  - **OpenCut** (owner's choice; it has no API yet):
    - "Edit fully in OpenCut" downloads the video and opens opencut.app (`apps/web/src/opencut.ts`);
    - "Use my own edit" uploads the export → `PATCH /api/drafts/:id/video`;
    - `OpencutWatch` (`apps/hub/src/opencutWatch.ts`, `OPENCUT_API_BASE`) checks GitHub releases and the README's Editor API/MCP/headless lines once a day and sends changes to Telegram (`GET /api/opencut`). It never changes code.
  - Gemini 010 polishes the studio UI.
- **Members and workspaces** (Stage 3, 2026-10-19). Migration 0009.
  - **Tables:** `workspaces`, `users` (email, role, workspace_id, disabled), `agent_shares` (agent, workspace, daily_token_budget).
  - **`workspace_id`** (default `owner`) is on agents, providers, projects, jobs, schedules, uploads, proposals, content_drafts and events. Events with `null` are seen by everyone (runner.*, system.paused).
  - **Slugs** are unique per workspace. The FTS `search_index` was rebuilt with a `workspace_id` column.
  - **Auth** (`auth.ts`): `identify()` returns an `Identity`.
    - cf-access: the owner by `OWNER_EMAIL`, else an enabled member in `users`.
    - local mode: always the owner.
    - `requireUser` sets `c.get("me")`; `ownerOnly` guards runners, integrations, pause, backups, skills catalog/import/proposals, system, members and opencut.
  - **`scope.ts`**:
    - `own*()` / `usableAgent()` answer 404 across workspaces;
    - `visibleAgents()` = own agents + shared ones (`shared: true`);
    - `MEMBER_TOOLS` = no files/shell/git/browser/health/skill_manage, because members' agents run on the owner's PC; no OpenCode, no pinned runner.
  - **Events:** each event gets a workspace (from the run → job, payload ids, or agent; `workspaceOf` in `events.ts`). `EventStore.stateFor(ws)` keeps a per-workspace office. The web WebSocket, `/api/state` and `/api/events` are filtered. Telegram handles only the owner's workspace.
  - **Runs** (`#startRun`):
    - the provider and key come from the **agent's** workspace (a shared agent uses the owner's AI);
    - projects, context, memory (`memory.user.<ws>`, `memory.agent.<id>.<ws>`), colleagues and search come from the **job's** workspace;
    - member jobs never get skill_manage or write approval.
  - **Budgets:** a shared agent is checked against the member's daily limit (`#shareLeft`).
  - **Members:** `Members` (`members.ts`) handles invite, disable, shares and usage; owner routes are `/api/members*`. Web: `/members`, `me.ts` hides owner-only menus, shared agents are read-only.
  - The owner must also add each member's email to the Cloudflare Access policy.
  - Test: `apps/hub/test/members.test.ts` (cf-access JWTs, IDOR checks).
- **Rooms** (owner request, same day; migration 0010). A workspace *is* a room. `workspaces.kind`:
  - `hq`: id `owner`, everything from before;
  - `room`: made by the owner for a sub-business, shareable through `room_members`;
  - `personal`: a member's own room.

  Rules:
  - **Current room** = the `ao_room` cookie, checked in `enterRoom()` (`auth.ts`). The owner (admin) may enter every room, a member only their personal room and the rooms they belong to. It is a cookie so `<img>`, `<video>` and the WebSocket follow it; the web sets it in `me.ts enterRoom()` and reloads. `Identity.home_workspace_id` is the default room.
  - **AI:** agents in a `room` use the **owner's** providers (`aiWorkspace()`) within `workspaces.daily_token_budget` (`roomBudgetLeft`, checked at dispatch and folded into `budget_left_tokens`). Providers cannot be added inside such a room. Personal rooms use the member's own keys.
  - **Tools:** agents in personal rooms or in rooms with members get only `MEMBER_TOOLS` (`restrictedWorkspace()`); the owner's private rooms keep every tool. Members in a room may use and edit its agents and projects.
  - **API:** `Rooms` (`rooms.ts`) handles `GET /api/rooms` (rooms you may enter), and owner-only `POST/PATCH /api/rooms`, `PUT /api/rooms/:id/members`, `POST /api/agents/:id/move` (schedules go with the agent) and `POST /api/projects/:id/move` (brief folder and drafts go with it). Moving an agent does not carry its HQ memory notes.
  - **Web:** `RoomSwitcher` (sidebar and phone bar), `/rooms` (`RoomsView`) and `MoveToRoom` on agent and project cards. Gemini 011 polishes them.
- **Morning briefing** (Ketua, job type `daily_briefing`, schedule 07:30 KL, seeded off; reported on Telegram like the other `REPORT_JOB_TYPES`).
  - `briefingFacts()` (`apps/hub/src/briefing.ts`) collects, per room: yesterday's runs by agent, failures, pending drafts/approvals/skill proposals, cost, room limits and enabled schedules.
  - `#startRun` adds the facts to the assignment's `job.input.facts` (the stored job stays clean). The runner's `jobText` appends any `input.facts` as "Facts from the hub (use only these)".
  - Built-in schedules added after an agent was seeded are offered once (switched off), tracked by the `seeded.schedule.<slug>.<type>` settings keys.
- **Playing in the office** (owner request, 2026-10-19). The logic is in the brain (`world.ts`), the scene only forwards input and draws.
  - **Brain API:**
    - `poke(id)`: a jump + emote; 4 pokes in 6 s = `angry`; 300 ms cooldown; ignored while the agent needs approval.
    - `grab` / `holdAt` / `drop`: a held character is skipped by reconcile and tick. `drop` acts on `zoneAt()` (the smallest zone wins, since the whiteboard is inside the meeting room): pantry coffee, meeting room, library, another agent = both chat. It returns a `DropAction` (`{open:"drafts"}` for the whiteboard, `{open:"chat",agent}` for the owner's desk).
    - `setMe` / `meWalkTo` / `meStep` / `nearMe()`: your own character, id `me`, look `boss`, never touched by reconcile. The nearest agent within 40 px turns to face it.
  - **Rules:** every play action goes through `#act` = `#plan([...steps, intentStep(intent)])`, so a real event still re-plans (catch-up rule). The new `Target` kind `{tile}` is not claimed.
  - **Snapshot fields:** `held`, `isMe`, `effect: "jump"`. New bubbles: `heart`, `angry`, `note`, `smile`, `exclaim` (art in `props.ts`, the `boss` outfit in `characters.ts`; regenerate `maps/`).
  - **Reducer:** a `praised` moment on `draft.decided` (not rejected) → heart hop.
  - **Scene input** (`game.ts`, only with `interactive: true`; Replay leaves it off):
    - on an agent: a 6 px move = carry, 500 ms = menu, a right-click = menu, a tap = select + poke;
    - on the floor: a 4 px move = pan, a tap = walk;
    - arrow keys / WASD (not while typing).
  - **Vue:** the menu is emitted in viewport coordinates → `AgentRadialMenu.vue` (fixed; the backdrop must `@contextmenu.prevent` or the opening right-click closes it). Dashboard handles drop actions and the "Chat with X" chip.
  - Gemini 013 styles them.
- **Project Assistant** (owner request, 2026-10-19: leading the MARDI goat-shed gate project; files come in WhatsApp; the company's ProjectFlow has no API).
  - **Storage:** migration 0011 adds `project_docs`, `project_log` and the FTS table `docs_index` (one row per PDF page, or per ~3,500-character chunk of DOCX/TXT/MD).
  - **Reading:** `apps/hub/src/docs.ts` extracts text with `unpdf` + `mammoth` (pinned) on the owner's PC. PDFs without a text layer or damaged PDFs give a clear 400.
  - **Uploads:** `saveUpload` takes documents up to 25 MB (`DOC_TYPES` in `packages/shared/src/docs.ts`). Chat (`POST /api/chat`) and Telegram (document messages, ≤ 20 MB) call `hub.ingestAttachments` before the job, so attachments carry `doc_id` + `pages`, and the runner's `filesNote` tells the model to `doc_read`.
  - **Tools** (`packages/tools/src/docs.ts`): `docs_search`, `doc_read`, `doc_summary`, `project_log_add`, `project_log_list`, `project_log_update`, via `ctx.projectData` → `POST /api/runner/project-data`. Each action needs its tool, and data is scoped to the job's room.
  - **Owner routes:** `/api/docs` (list, add, search, `/:id/text`) and `/api/log` (list, add, `PATCH`).
  - **Agent:** `project-assistant` (`packages/agents/src/projectAssistant.ts`). Its weekly status is job type `project_status` (Monday 08:30, seeded off) with `docs.statusFacts()` injected as `input.facts`; it is reported on Telegram.
  - **Reminders:** a hub timer from 08:00 KL sends `docs.dueSoon("owner", 2)` to Telegram once a day (`settings.reminders.sent`).
  - **Web:** Projects → Docs (`ProjectDocs.vue`) and Log (`ProjectLog.vue`); chat shows documents as chips. Gemini 014 polishes them.
- **Job routing by programs** (2026-10-19): `requiredPrograms()` (`packages/shared/src/programs.ts`) maps tools to programs (video_* → ffmpeg, git_* → git, browser_check → node, runtime opencode → opencode). `#pickRunner` keeps to runners that reported all of them (waiting for a busy one); if no online runner has them, any runner. A pinned runner always wins. The runner now also reports `opencode`.
- **Scheduled posts** (2026-10-19, migration 0012 `content_drafts.publish_at`): approve with `publish_at` (≥ 1 min, ≤ 60 days, only for drafts `hub.canPublish`) → `afterApprove` skips it; a 1-minute timer runs `hub.publishDue()` (clears the time first, so a failure is not retried) and tells the owner on Telegram. `POST /api/drafts/:id/schedule {publish_at|null}` moves or cancels; Publish now clears it. DraftCard: "Schedule…".
- **Editor hears speech** (owner chose option 1 of the 2026-10-19 research: whisper + a skill; Gemini 015 builds the UI in parallel).
  - **whisper.cpp** b5130 / v1.9.4 CUDA 12.4 in `C:\whisper` (model `ggml-large-v3-turbo-q5_0.bin`), found by `whisperBinary()` / `whisperModel()` or `WHISPER_CPP` / `WHISPER_MODEL`; reported as program `whisper`.
  - **Word times:** `-ml 1 -sow -ojf` gives word times, but they touch each other, and `-dtw` gave nothing in this mode. So `video_transcribe` also runs ffmpeg `silencedetect` (`Transcript.silences`).
  - **Pure logic** in `packages/shared/src/transcript.ts`: `packTranscript`, `tightCuts` (fillers always cut; at most 80 clips, `EditPlan.clips` max 80), `subtitleCues` (follows cuts and speed).
  - **Storage:** migration 0013 adds `uploads.transcript` and the table `edit_suggestions`.
  - **Runner route** `POST /api/runner/video-data`: transcript_get / transcript_put / suggestions, only for files of the running job, gated by tool.
  - **Tools:**
    - `video_transcribe` (cached per upload);
    - `suggest_edits` (2–4 options with full plans → the chat thread `suggestions` and `VideoInfo.suggestions`);
    - `video_edit` `subtitles` → "Pop" ASS style.
  - **Direct jobs:** `DIRECT_JOBS` (shared) = `video_render` → video_edit, `video_transcribe` → video_transcribe. No LLM; the Studio's Transcribe = `POST /api/videos/:id/transcribe`; `GET /api/videos` lists the room's videos.
  - **Built-in upgrades:** `BuiltinAgent.upgrade` adds new tools once (`seeded.tool.<slug>.<tool>`) and replaces a prompt only if it equals an older built-in one. `BUILTIN_SKILLS` are written once (`seeded.skill.<name>`): `short-video-editing`.
  - `spawn()` keeps the full stderr in `log`. Scene changes used the 4000-char tail before, a bug fixed here.
- **Skills per agent** (owner request, 2026-10-19).
  - **Config:** `AgentConfig.skills` = `"all"` (the default, includes new skills) or a list of names. `skillsFor()` (shared) filters `RunAssignment.skills`, so `skill_view` / `skills_list` only know the agent's own skills.
  - **Routes** (owner):
    - `GET /api/skills/assignments`;
    - `PUT /api/skills/:name/agents {agent_ids}`: exactly these agents. An agent on "all" that is left out gets a list without the skill; an agent with no skill tools counts as having none. Assigned agents get `skills_list` + `skill_view`.
    - `PUT /api/agents/:id/skills {skills}`.
  - **Saving:** an agent PATCH whose config lacks `skills` keeps the old value (the Agents form). Gemini 016 builds the UI on /skills.
- **TikTok agent** (owner request, 2026-10-19; plan in `~/.claude/plans/pasted-content-id-923a-agent-mellow-parrot.md`).
  - **Clip folder:** `AgentConfig.clip_folder` (absolute path on the runner PC, owner only). Tool `clip_library` (`packages/tools/src/clips.ts`): list / pick / use, with an index file `.myofis-clips.json` in the folder.
  - **Clip descriptions:** three ffmpeg thumbnails → `ToolContext.describeImages` (runner `runtimes/vision.ts`, the run's own provider; tokens added to the run; mock → "").
  - **Picked clips are attached to the running job:**
    - `PUT /api/runner/uploads/parts/:key?attach=1` (owner clip, `run_id` null) or `POST /api/runner/clips/attach` (already uploaded);
    - the hub appends them to `job.input.attachments`;
    - the runner pushes them into `ctx.attachments`, so they are "video N".
  - **Music:** `EditPlan.music {track, volume_db}` from `<clip_folder>/music`, looped + trimmed + faded and `amix`ed under the clip sound in `buildEditArgs`.
  - **save_draft:** `video: "last"` = the newest render.
  - **Bypass approval:** `AgentConfig.auto_publish` + `auto_publish_daily_max` (owner only).
    - `#draft` → `#autoPublish`: decide approve with feedback `AUTO_PUBLISHED`, then `afterApprove`; counts use a rolling 24 h.
    - `hub.onAutoPublish` → Telegram "📤". Over the limit, the draft stays pending as usual.
  - **Zernio** (`Social`, `social.tiktok.<project>` = key_enc + account):
    - posting: `GET /accounts?platform=tiktok`, presign → PUT → `POST /posts publishNow` with `tiktokSettings` (privacy from creator-info; consent flags true);
    - **207 = failed**;
    - the link comes later via `resolveTikTokLinks()` (pending in `settings` `tiktok.pending.<draft>`, run by the 1-minute timer, for up to 30 min);
    - `checkTokens` warns when the account needs reconnecting;
    - `ZERNIO_API_BASE` is for tests.
  - **Agent and schedule:** agent `tiktok` (seeded **disabled**, skills `tiktok-captions-bm` + `short-video-editing`), schedule `tiktok_post` 20:00 (off). Built-in skill `tiktok-captions-bm`. Guide: docs/tiktok-agent.md. Gemini 017 builds the TikTok card + the Agents block.
- **Motion in renders** (owner: "less static, still automatic").
  - **Ken Burns zoom:** `Clip.zoom` in/out = 12 % zoom with `scale=…:eval=frame,crop`.
  - **Transitions:** `EditPlan.transition {type, seconds}` = xfade (fade/dissolve/slideleft/zoomin) + acrossfade. Each cut overlaps, so use `finishedSeconds` / `transitionSeconds` (shared); `subtitleCues` accounts for the overlap.
  - **Caption animation:** `Caption.animation` = fade/pop as ASS tags (`ad`, `	` scale).
  - Tested with a real render. Prompt upgrades: Editor V2 and TikTok V1 are replaced when unedited. Gemini 018 adds the studio controls.
- **OpenChatCut** (owner wanted to watch the AI edit live; installed v0.2.17 on this PC, 2026-10-20).
  - **Connection:** MCP is Streamable HTTP at `http://localhost:5199/api/external-mcp/mcp`. It needs `Authorization: Bearer <token>`: the app writes `~/.openchatcut/mcp-token`, or set `OPENCHATCUT_MCP_TOKEN`. Without it the server answers 403 "invalid request origin". It has 44 tools; render/export and manual approval need the editor page open.
  - **Bridge:** `packages/tools/src/openchatcut.ts` (runner side; the token never leaves the PC). Tools:
    - `openchatcut {tool, arguments}`: any MCP tool, or "tools/list"; deletes are refused;
    - `openchatcut_import {video, editSessionId}`: a job file's local path → `import_asset`.
    One MCP session per run (WeakMap on the ToolContext). Program `openchatcut` is detected by the token file.
  - **Agent** `studio-pro` ("Studio Pro", `packages/agents/src/openchatcutEditor.ts`): edits in the app; the owner exports there and uses "Use my own edit" to bring it back. MP4 export is not available over MCP.
- **Run limits** (owner: "no endless loops", 2026-10-20). Every run is bounded five ways:
  1. **Steps:** `max_steps`.
  2. **Time:** `AgentConfig.max_run_minutes`, default 20. The hub enforces it in `enforceTimeLimits()` from `sweep()`, so it works for every runtime.
     - Time waiting for an approval or a consult does not count; the clock restarts after the last decision.
     - Direct jobs get at least 120 min, agents with video_edit / video_transcribe / openchatcut at least 60 min.
     - The hub keeps its own cancel reason (`#cancelReasons`), because the runner only says "cancelled by hub".
  3. **Tokens:** `max_run_tokens`, default 250k, capped by the daily budget (`runTokenLimit`).
  4. **Stuck:** 3 steps with no text and no working tool → fail.
  5. **Repeat:** the same tool call 3 times in a row → stop.
  - **Imports:** OpenChatCut only imports files under `AGENT_IMPORT_ROOTS` (read from the environment / `.env.local` when the app starts). `openchatcut_import` copies the video into `OPENCHATCUT_MEDIA_DIR` (default `~/Videos/MyOfis-OpenChatCut`, named `<size>-<name>`) and imports that path; the owner's PC has the user env var `AGENT_IMPORT_ROOTS` set to that folder.
  - **Editor window + sessions (2026-10-20 fix):** an editor page in a normal browser tab is throttled when hidden, misses OpenChatCut's heartbeat (30 s, dropped after 45 s), and reconnects as a new editor instance, so bindings and edit sessions go stale (it looked like "two tabs"). The bridge now keeps one MCP session per agent across runs, and `target_project` calls `ensureEditor()`: when no editor of the project is connected, it opens its own Edge/Chrome `--app` window (own profile in `%LOCALAPPDATA%\MyOfis\openchatcut-editor`, background throttling off; stays connected when minimised). A stale/"no editor" answer is re-bound and retried once (`editorDropped`). `OPENCHATCUT_EDITOR_WINDOW=0` turns the window off, `OPENCHATCUT_BROWSER` picks the browser. There is no deep link into the desktop app (its second instance only focuses the window). Studio Pro prompt V4 never asks the owner about links or tabs.
  - **Restart-safe sessions:** OpenChatCut frees a transport's edit sessions only on DELETE or after 60 idle minutes (`MCP_SESSION_IDLE_LIMIT_MS`), so the MCP session id and last target are saved per agent in `%LOCALAPPDATA%/MyOfis/openchatcut-sessions.json` (`OPENCHATCUT_SESSION_FILE`) and reused after a runner restart. A 404 (app restarted) opens a new session, re-targets and retries once.
  - **Visibility:** failed tool calls show in the run log ("Tool call failed: …"); unknown OpenChatCut tool names are repaired into the bridge.
  - **UI:** Chat has a **Stop** button on a pending reply and shows why a run was stopped. AgentsView has the limit fields.
- **Switching models** (owner, 2026-10-20).
  - **Hub routes** (`apps/hub/src/modelCheck.ts`):
    - `POST /api/providers/:id/models {save}` lists the provider's `/models` (OpenAI-compatible, OpenAI, Anthropic, Google);
    - `POST /api/providers/:id/test {model}` sends one request with a `get_time` tool and reports `{ok, tool_calls, ms, reply, error}`.
    - Keys stay on the hub; local base URLs are reached from this PC.
  - **Web:** `components/ModelPicker.vue` (provider, model list, Load models, Test model) is in the Agents form and in the Chat header ("model" chip, owner only).
  - **9Router preset:** `http://localhost:20128/v1`, no key needed locally. It runs on this PC (`9router --tray`); providers are connected in its dashboard.
  - **Free models that work** (checked 2026-10-20): **Kilo Code via 9Router** `kc/<id>` with Kilo's free ids (public list `https://api.kilo.ai/api/gateway/models`, priced 0).
    - These call tools in 2–4 s: `kc/kilo-auto/free`, `kc/minimax/minimax-m3.1-flash:free`, `kc/nvidia/nemotron-3-ultra-550b-a55b:free`, `kc/nvidia/nemotron-3.5-super-vl:free`, `kc/poolside/laguna-s-2.1:free`.
    - The 8 `kc/…` ids that 9Router itself lists are paid (402).
  - **Model "auto"** (owner choice, the default when a provider has a list).
    - `modelCandidates()` (shared `models.ts`) tries up to 5 of the provider's models, best first by `modelRank()` (Claude Opus/Sonnet, GPT-5, Gemini Pro … tiny models last).
    - The runner moves to the next model when one fails **before any text or tool result** (429/402/unavailable/stuck); retries are off while a fallback exists. A run that already used a tool is not restarted, so work is never repeated.
    - `ProviderRuntimeConfig.models` carries the list, and scans save it ranked. Vision and the review pass use the model that worked (`activeModels`).
    - ModelPicker is a real dropdown: Auto, the ranked list, then "Other…".
  - **Scan:** `POST /api/providers/:id/scan` tests each model (streaming, 8 at a time). For gateways with more than 3 upstream groups it first probes one model per `owned_by` group and skips "No active credentials". It adds Kilo free ids when `kc` is connected, keeps only models that call tools in `provider.models`, and caps at 120 models.
    - `POST /api/providers/check {kind, base_url, api_key|provider_id}` tests reachability before saving, so outside endpoints work too.
    - ProvidersView: picking a keyless local preset checks it at once; saving a new provider with no models scans it; every provider row has "Scan models".
    - The model test streams, because Cline via 9Router answers nothing without streaming. 2026-10-20 scan of this PC: 19 of 52 work, including `cl/anthropic/claude-opus-4.7`, `cl/anthropic/claude-sonnet-4.6` and `cl/openai/gpt-5.4`.
  - **9Router answers non-streaming calls with JSON + `data: [DONE]`**, sometimes typed `text/event-stream`. `tolerantFetchImpl` + `cleanJsonText` (shared `net.ts`) clean it for the runner's OpenAI-compatible providers; the hub's model check reads text.
  - **Free models that do not work** (checked 2026-10-20): OpenCode's free tier ("only from within OpenCode") is refused through 9Router, and its other free models are unavailable or deprecated. Kiro and others need a login in the 9Router dashboard first.
- **Video HD (TikTok HD + WhatsApp HD + WhatsApp Status) + two TikTok agents + Storage** (owner, 2026-10-20; unified 2026-11-18).
  - **Video HD** (`hdPlan()` in shared `video.ts`, pure, tested): one tool (`video_hd {video, target, mode}`), one job type (`video_hd`), one page (`/video-hd`, Work menu). Targets: **TikTok HD** (1080×1920, 30/60 fps, ≤30 Mbit/s, ≤280 MB), **WhatsApp HD** (keep orientation & aspect ratio with long edge ≤1280, 30 fps, ≤2.5 Mbit/s, AAC 128k, soft 64 MB warning), **WhatsApp Status** (720×1280 9:16 crop/blur, 30 fps, ≤2.5 Mbit/s, warning >60 s). Keeps `video_tiktok_hd`, `tiktokHdPlan()`, `tiktok_hd` job, and `/api/videos/:id/tiktok-hd` + `/api/tiktok-hd` + `/tiktok-hd` redirect working for compatibility.
  - Direct jobs `video_hd` / `tiktok_hd` (no AI, 0 tokens): `POST /api/videos/:id/hd {targets, mode}`, `GET /api/video-hd` (`Studio.videoHd/videoHdList`). Web page **/video-hd**: multi-select target chips + mode → grouped results with warnings, Download, WhatsApp Document tip, or "Caption & post with TikTok Poster". Editor has both `video_hd` and `video_tiktok_hd` (upgrade).
  - Fixed: `loudnorm` on an edit with no real sound made NaN and the AAC encoder failed (silent phone videos).
  - **TikTok Poster** (`packages/agents/src/tiktokPoster.ts`, slug `tiktok-poster`): finished video → `video_tiktok_hd` → BM caption (skill tiktok-captions-bm) → `save_draft` (approve first; approving posts via Zernio).
  - **Misi 1K** = the `tiktok` agent, prompt V3: grow to 1,000 followers (TikTok Shop affiliate, yellow basket) with rotating content pillars; one memory entry tracks followers + last pillars. Seeded name is "Misi 1K"; an older DB copy keeps its name until changed.
  - **Settings → Storage** (`apps/hub/src/diskUsage.ts`, owner only): `GET /api/storage[?wait=1]` lists the office's places (DB, files, backups, briefs, skills, logs, run workspaces, OpenChatCut media, editor profile, whisper, agents' clip folders) with sizes (walked in the background, cached 60 s, 200k-entry cap); `POST /api/storage/open {key}` opens a listed place in the file manager of the hub PC (never a path from the request). Web: `views/StorageView.vue`.
  - **Background mode:** `scripts/background.ps1` runs the hub + runner hidden (logs in `data/logs`), autostart via a Startup `.vbs`. PM2 on this PC is stuck (6 orphan daemons, `pm2` gets EPERM); killing them was blocked, so the owner should clear them himself if he wants PM2 back.
  - Not done yet: Gemini task for the TikTok HD + Storage pages' polish; the owner has not tried them yet. Owner DB: `tiktok` renamed to "Misi 1K" (backup data/backups/before-misi1k-rename-20261020.db). Studio Pro montage paused (owner tired of it); its draft is safe.
- **3D office** (owner, 2026-10-20: "like Taskuary, proper and cantik"; choices: Three.js 3D, Office + Dashboard, cute low-poly people). `three@0.170.0`, lazy chunk `office/scene3d/`.
  - Same brain: `office3d.ts` implements the same `OfficeGame` interface as the Phaser scene and only draws `OfficeWorld` snapshots (events, catch-up, pokes, carrying, your character unchanged). `OfficeCanvas.vue` has a **3D / Pixel** switch (`localStorage office.view`, default 3D).
  - `plan.ts` (pure, tested `apps/web/test/office3d-plan.test.ts`): walls from the map's "walls" layer (rows 0–1 and column 0 tall, the rest low = cut-away diorama); furniture = connected blocked non-wall cells split into rectangles (`rectangles()`, so nothing covers a walkable cell), kind by zone, front = the side with a place next to it; chairs from places. 1 tile = 1 unit, map y → z; camera orthographic from the south-east.
  - Art is our own, built from shapes in code (no downloaded models): `furniture.ts` (contract at the top; Gemini 021 styles it), `palette.ts`, `character.ts` (outfits from `art/characters.ts`; walk/sit/type/hand/jump/held poses).
  - Labels and bubbles are CSS2DObjects (toggle `.visible`, CSS2DRenderer rewrites `display`), styled by `.office3d-label` / `.office3d-bubble` in style.css.
  - Gotcha: the first rAF timestamp can be older than `performance.now()`; a negative `dt` made the brain's clock negative and crashed `#chatters` (clamped to ≥ 0).
  - Work feed: `workFeed()` / `feedCounts()` (`apps/web/src/workFeed.ts`, pure, tested) and `fmtAgo`; Gemini 021 builds `WorkFeed.vue` beside the office.
  - Check: `apps/web/scripts/office-shot.mjs <base> <out.png> [3d|pixel] [zoom]` against a preview hub.
- **Social accounts (many TikTok accounts through Zernio)** (owner, 2026-10-20: "banyak account senang, agent cron pergi ke account tu").
  - `Social` keeps Zernio connections per room in settings `zernio.connections.<workspace>`: `{id, label, key_enc, key_hint, accounts[{id, platform, username, label, enabled, needs_reconnection}], checked_at}`. Routes: `GET /api/social-accounts` (connections + flat `tiktok` targets), `POST /social-accounts/zernio {label, api_key}` (lists accounts at once), `POST /:id/refresh` (keeps labels/switches), `PATCH /:id {label, accounts:{id:{label, enabled}}}`, `DELETE /:id`. Web: Settings → **Social accounts** (`views/SocialAccountsView.vue`).
  - Target of a TikTok draft = `meta.social_account` (WebPost field). The hub sets it in `#draft`: the job's `input.tiktok_account` (schedules write it), else `AgentConfig.tiktok_account`. `PATCH /api/drafts/:id/account` changes it (DraftCard "Posts to"). Posting (`#tiktokTarget`): the draft's account; none → the only enabled account; a switched-off/removed account is never swapped for another; else the older per-project `social.tiktok.<project>` setting. `canPublish` uses `social.canPostTikTok`.
  - Pending link resolving stores `conn_id` to use the right key; `checkTokens` checks every connection's enabled accounts. Test: "Social accounts" in `apps/hub/test/tiktok.test.ts` (two fake keys).
- **Notulis: meeting recordings** (owner, 2026-10-23: "bagi je file terus dia buat"). Guide: docs/notulis.md.
  - **Recordings are uploads:** `AUDIO_TYPES` / `MEDIA_TYPES` / `mediaTypeFromName` (shared `video.ts`). They are sent in parts like videos (2 GB); the hub works the type out from the name when the browser sends none. Telegram takes `audio` and `voice` (≤ 20 MB). Chat shows an audio player.
  - **Tool `meeting_transcribe`** (`packages/tools/src/meeting.ts`):
    - ffmpeg clean filter → whisper `-oj` with Silero VAD (`whisperVadModel()`: `C:\whisper\models\ggml-silero-*.bin` or `WHISPER_VAD_MODEL`) and `-mc 0 -sns -et 2.2`;
    - `cleanSegments` (shared `meeting.ts`, pure and tested) drops invented outros, repeats and loops;
    - `formatTranscript` adds a time every ~60 s; parts of 40k characters (`part` argument).
    - The transcript is saved as a project doc titled `Transkrip - <name> - <upload id>`; a later call finds it (`find_doc`) instead of running whisper again.
    - `soundInfo` probes recordings (video_probe's `probe` needs a picture).
  - **Docs:** project-data actions `save_text` (needs `doc_save` or `meeting_transcribe`) and `find_doc` (`meeting_transcribe`); tool **`doc_save`** saves Markdown notes as a project doc. `cleanUploadName` (publisher) is shared by uploads and title lookups.
  - **Agent** `notulis` (`packages/agents/src/notulis.ts`): transcribe → docs_search/doc_read the project's documents → notes with a "Perubahan berbanding dokumen" table and **(sahkan)** marks → doc_save → project_log_add. `max_run_tokens` 900k (the transcript rides along every step). Runs ≥ 60 min (`VIDEO_RUN_TOOLS`); routed to runners with `whisper`.
  - **Without MyOfis:** `scripts/transkrip.ps1` (installed at `C:\whisper\transkrip.ps1`) + Explorer **Send to → Transkrip (Whisper)** writes `.txt` + `.srt` beside the file. Windows PowerShell 5.1 turns native stderr into errors, so the script uses `ErrorActionPreference = "Continue"` and checks exit codes.
  - Editor's `video_transcribe` still runs without VAD: with VAD, word times moved up to ~1.2 s in a test. Check before switching it.
- **`GET /aitext`** (no login, owner request 2026-10-19) serves `SYSTEM.md` (`SYSTEM_DOC_PATH`) as plain text so the owner can give another AI one link. It holds the same content as the public repo, with no secrets. On the domain it needs a Cloudflare Access **Bypass** application for path `aitext` only (the owner sets it in the dashboard); the rest stays behind Access. Keep SYSTEM.md free of secrets and private data.
- **Public Video HD (`/video-hd/public`, task 038):** self-contained no-login HTML page + `/api/public/hd/*` routes registered before `app.route("/api", api)`. Uses `PUBLIC_HD_DIR` (`incoming/`, `out/`, `public-hd.db`), runs `ffmpeg` directly at priority 19 via shared `hdPlan()` + `buildHdArgs()`, enforces per-IP/daily/queue/storage limits + optional Turnstile, sweeps after 24 h, and writes zero rows to owner tables (`jobs`, `uploads`, `events`). Result files are served `inline` (Range) so the page's "▶ Tengok" player streams them; `?download=1` = attachment. Cloudflare: a **separate** Access Bypass app for the two paths, never a Bypass policy on the main MyOfis app. See `docs/public-video-hd.md`.
- **Video HD all platforms (task 039):** extended `HdTarget` (`vertical`, `story`, `feed_4x5`, `square`, plus legacy `tiktok`, `whatsapp`, `whatsapp_status`) and added `SocialPlacement` / `PLACEMENT_TARGET` / `hdOutputsFor()` / `storyParts()` in `packages/shared/src/video.ts`. Shared formats produce one file labeled with `covers`; Story clips > 60 s auto-split into ≤ 60 s parts (`story_1..N`) using silence cut points within 5 s of the limit. Wired across `video_hd` tool (`placements`), `/video-hd`, `/video-hd/public` (`max_files`, default 4), and Editor/TikTok Poster prompt upgrades.
- **Brand Kit, offline templates & Grid Planner (task 040):** `BrandKit` on `ProjectBrief` (`brief.yaml`, Projects → Brand tab with WCAG AA contrast warning, 7 bundled OFL font families in `assets/fonts/`, 40 inline Lucide ISC icons in `DESIGN_ICONS`), 9 pure escaped offline HTML templates in `packages/shared/src/design.ts`, `design_render` tool (`packages/tools/src/design.ts`) using `worker.mjs` `{html_path, width, height, out}` mode (`deviceScaleFactor: 1`), PNG parts upload gated to `design_render`, `meta.images` run-scoped on `save_draft` with swipeable strip in `DraftCard.vue`, and `/planner` (`GridPlannerView.vue`, Highlight PNG downloads, drag-swap `POST /api/drafts/swap-schedule`).
- **Local AI Images (ComfyUI + Z-Image Turbo) & Design Studio (task 041):** on-demand `ComfyManager` (`packages/tools/src/comfy.ts`, idle stop after 5 min via `POST /free` + `killTree`, `nvidia-smi` game guard waiting when foreign VRAM > 2500 MB or util > 60%), runner-wide FIFO `withGpuLock` shared with Whisper and NVENC, `image_generate` tool (owner-only, not in `MEMBER_TOOLS`), `settings.image_gen` pause/daily-cap card in Settings → Integrations, and `/design` (`DesignStudioView.vue`, sandboxed live preview, AI photo generation, 0-token PNG render & save-to-draft). See `docs/ai-images.md`.
- **Pengurus Sosial & Multi-Platform Zernio Posting (task 042):** generic `postViaZernio`, `socialTargets(ws, platform)`, `canPost(draft)`, `resolvePendingLinks`, and per-project account selection (`GET/PUT /api/projects/:id/social-accounts`) across TikTok, Instagram (feed/carousel/Reels/Story), Facebook (feed/Reels/Story), Threads, and YouTube Shorts with legacy Meta fallback for single photo/text; pure `placementCheck`, `groupDraftSets`, and `buildZernioPostBody` (`packages/shared/src/social.ts`); post-set cards (`meta.set_id`, `POST /api/drafts/sets/:setId/decide|schedule`, Telegram `Lulus semua` / `Tolak`); built-in `pengurus-sosial` agent (`packages/agents/src/socialManager.ts`), `social-captions-multi` skill, and disabled Sunday 20:00 `content_week` schedule. See `docs/social-manager.md`.
- **Zernio OAuth Link & Quick Post (task 047):** per-room Zernio `profile_id` (`MyOfis – <room>`), HMAC-signed single-use OAuth linking (`POST /api/social-accounts/:id/link`, `GET /api/social-accounts/link/callback` refusing loopback `PUBLIC_BASE_URL`), 3-step onboarding + Reconnect UI in `SocialAccountsView.vue`, single-page Quick Post (`/post`, `POST /api/quick-post`, `POST /api/quick-post/caption` `caption_only` job without `save_draft`, `Studio.afterHd`, ffprobe check for original files), and Telegram `/post` shortcut with signed `q:` confirmation buttons. See `docs/tiktok-agent.md`, `docs/social-manager.md`, and `docs/manual.html#quick-post`.
- **Posting Queue & Bulk Upload (task 048):** per-account posting slots (`queue.<ws>.<account_id>`, `nextSlots` in `packages/shared/src/queue.ts`, `GET/PUT /api/queues/:accountId`, atomic `POST /api/drafts/:id/queue`, `POST /api/queues/:accountId/compact`), Telegram `Queue` button, bulk upload (`POST /api/quick-post/bulk`, max 2 HD jobs, 30-day SHA-256 duplicate guard, `bulk:<batch>` set_id), and Grid Planner ghost slots.
- **Link-in-Bio & Short Links (task 049):** migration `0014_bio_links.sql` (`bio_pages`, `bio_links`, `short_links`, `link_clicks`), public `/l/:slug`, `/l/:slug/img/:n`, and `/l/s/:id` (strict CSP, HTML escaping, `https:/tel:/mailto:` allowlist, daily salted visitor hash, 60/min per-IP rate limit), `bio_links_list` agent tool, caption URL shortening, Projects → Bio tab with drag-sort, sandboxed preview, QR PNG download, and click stats (`GET /api/links/stats`). See `docs/link-in-bio.md`.
- **Evergreen Reposts (task 050):** pure `pickEvergreen`, `captionsTooSimilar`, and `repostVsOriginalSummary` (`packages/shared/src/evergreen.ts`), per-account `evergreen.<ws>.<account_id>` settings (`GET/PUT /api/evergreen/:accountId`, `GET /api/evergreen/:accountId/summary`), Sunday 21:30 KL cron (`EvergreenService.runWeekly`), caption-copy retry-once-then-skip guard, Telegram `Repost:` set cards, Settings → Social accounts `Repost auto` editor, and DraftCard `Repost` chip.
- **First Comment & Saved Hashtag Sets (task 051):** `ProjectBrief.hashtag_sets` & `first_comment_template`, pure `applyHashtags`, `renderFirstCommentTemplate`, `supportsFirstComment`, and `platformSpecificData.firstComment` in `buildZernioPostBody` (IG/FB/YouTube/Threads only, omitted on TikTok & Stories; status recorded in `meta.first_comment_status`), `save_draft` `first_comment` support, Brief Hashtag editor, and `#` hashtag menu on `DraftCard` & `QuickPostView`.

## Status and next steps (handoff, 2026-10-17)
Read this first when picking the project up in a new session.
**PENDING (read first, updated 2026-10-17 end of session)**
- 2026-10-18: Ketua + consult_team, token health (Threads auto-renew, Facebook check → Telegram), files mirrored in backups, Manual page in the app. 240 tests green, web built. Owner: restart hub + runner (seeds Editor and Ketua, adds /api/manual), then try Chat → Ketua.
- Latest: Editor (local video edit + TikTok FHD export) built, 236 tests green, web built. Owner: restart hub + runner (migration 0007 adds `uploads.run_id`; Editor is seeded on boot), then test in Chat → Editor. Next: TikTok Content Posting API + YouTube Data API (owner must create the developer apps; ask first). Gemini 008 reviewed, committed and pushed. KIV: add Editor + Instagram/Threads sections to docs/manual.html.
- Code: everything built and green: 214 tests, typecheck and web build OK. The domain serves the latest build.
- Owner to do:
  - (done 2026-10-17: `consult_agent` added to Marketing + Researcher in the owner DB; Researcher prompt updated to read named sites with web_fetch and fall back when search is off; DB backup in data/backups/before-researcher-patch-*.db)
  - Add a Brave or Tavily key in Settings → Integrations → Web search.
  - Test with `docs/cuba-sistem.md` through https://myofis.bijokdev.com.
  - Sign off Phases 4, 5 and 4.5.
  - Rotate the canopy-ai key.
  - Commit.
  - Say "padam backup": Claude then deletes the old `.env` copy at `%TEMP%\env.backup`.
- Gemini queue:
  - 003 and 004 reviewed and passed (scripts untouched, wiring intact). Owner: `git rm -r --cached shots-004` (now in .gitignore);

  - next: hand over 005 (3 files), then 006 (whole-app UX polish; office pan/recenter and chat stick-to-bottom logic already fixed by Claude).
- Publisher (website posts) built and **live** 2026-10-17: smashpoint-api Worker deployed (https://smashpoint-api.hazman5001.workers.dev, endpoint /agent-office/publish), secrets AGENT_OFFICE_SECRET + FIREBASE_SERVICE_ACCOUNT set (token + Firestore read verified), SmashPoint project created in the hub and connected (Test passed). Owner should delete the downloaded service-account JSON from Documents. First real publish = owner's own test.
- Done 2026-10-17 (owner: "proceed kesemuanya"): Telegram chat + draft buttons, full edit before approve, Skills Browse, Kerani (bookings), update/take down live posts, Facebook Page posting. 227 tests. Owner: restart hub + runner; connect the Facebook Page (docs/facebook-page.md); turn on Kerani's 08:00 schedule if wanted. Instagram auto-post is still open.
- Not started:
  - "Kerani" camera-rental agent: ask the owner where bookings are stored (Google Calendar / Sheet / own site DB / WhatsApp only).
  - 3D (OpenSCAD/Blender).
  - Routing jobs by runner `programs`.
  - `git worktree` workspaces (low value).


**Phases**
- Phases 1–3: done and signed off by the owner.
- Phase 4: built and waiting for the owner's sign-off. 175 tests pass (incl. `apps/hub/test/acceptance-phase4.test.ts`); typecheck and build are green.
- Phase 5: built (cf-access, tunnel docs, remote runners, replay, agent memory) and waiting for the owner's sign-off. The real-world check in docs/cloudflare-tunnel.md §5 needs the owner's domain.
- Phase 4.5 (Hermes-style learning) and the improvement list (backup, Researcher, consult_agent, preferences, one-line runner install, Cloudflare live): built, 214 tests green. Gemini: 003 to review ("semak 003"), then 004, then 005.
- UI helper: the owner relays UI tasks to Gemini (Antigravity) from `tasks/gemini/NNN-*.md`; Claude reviews the diff, tests and screenshots. Task 001 passed review; task 002 passed; 003 (work pages) is with Gemini; 004 (Skills + Memory look) is ready to hand over.

**Owner's environment**
- Hub on :8788, web dev on :5180. Never kill workerd or the canopynet dev servers.
- All agents use the `canopy-ai` provider (owner's own server), including Marketing and English Coach.
- Telegram bot **@MyOfis_monmon_bot** is connected (token encrypted in `settings`; a test message was delivered).
- Gitea is not set up yet; it is faked in tests.
- The owner restyled `apps/web/src/style.css`, `views/DashboardView.vue` and `components/office/OfficeCanvas.vue` themselves (a "Linear/Vercel" look). Keep their edits; change only logic in those files.

**Done 2026-10-17 (after the handoff note): chat stays in the job pipeline but is hidden from the Board**
- New `apps/web/src/jobs.ts`: pure `isChatJob(j)` (`type === "chat"`) and `boardJobs(jobs)` (drops chat).
- `DashboardView.vue`: the kanban (`byColumn`) and `stats` use `boardJobs(office.jobsNewestFirst)`. Add a small "+ N chat messages" line (chat jobs created today) under the Done today tile, linking to `/chat`.
- `apps/hub/src/telegram.ts`, `run.failed` case: skip the ❌ notice when the job's type is `chat` (the owner sees it in the chat). Approvals, drafts, reports and budget notices stay.
- Tests:
  - `apps/web/test/jobs.test.ts`;
  - in `apps/hub/test/telegram.test.ts`, a failing chat job sends no ❌ message.
- Then add one line about this to the README "Chat" section.

**Open questions for the owner** (skills, memory, Researcher and consult are done; 3D and the camera-rental "Kerani" agent are still open: ask where bookings are stored)
- Is "Hermes" (set up on another PC) Nous Research's *Hermes Agent* or just a *Hermes model*?
  - Hermes model: add it as a provider.
  - Hermes Agent: a runner-side runtime like OpenCode, and/or import its SKILL.md skills.
- What next? The recommended order is Phase 4.5 first, then Phase 5:
  - **Phase 4.5:**
    - a Researcher agent with web search/fetch;
    - SKILL.md skills that the owner approves;
    - agents asking each other and waiting for the answer;
    - 3D models via OpenSCAD/Blender scripts;
    - the Hermes import.
  - **Phase 5:** Cloudflare Tunnel + Access, a second runner, replay mode.

**Waiting for the owner's OK**
- Two LEARNINGS.md proposals (write them only after the owner agrees):
  1. Inline shell edit scripts (`bun -e '…'`, heredocs) break on quotes; use the Edit/Write tools.
  2. Zod fields with defaults differ between `z.input` and `z.output`; use the output type for validated data passed around (e.g. `FeatureNoteData`).
- The owner should rotate the canopy-ai API key (it was pasted in chat once).

**Owner's guide**
- `docs/manual.html` is the main manual: the hub serves it at `/api/manual` (`MANUAL_PATH`) and the app shows it at **/manual** (menu System → Manual, phone: More → Manual). `docs/panduan-agent-office.html` is the older short guide.
- Update it when features change.

## Commands
- `bun install` — install
- `bun run dev` — hub + web (Vite on :5180 proxies to hub on :8787)
- `bun run dev:runner` — runner daemon
- `bun test` — all tests
- `bun run typecheck` — strict TS across workspaces
- `bun run db:generate` — regenerate Drizzle migration after editing `apps/hub/src/db/schema.ts`

- **Brand watermark + intro/outro on videos (task 052):** `BrandKit.video` (`watermark { enabled, position, size_pct, opacity, margin_pct }`, `intro { enabled, seconds }`, `outro { enabled, seconds, text? }`), new `video_card` template in `packages/shared/src/design.ts`, `watermarkOverlaySpec()` + `hdPlan(..., brand)` in `packages/shared/src/video.ts`, and `buildHdArgs(..., brand)` in `packages/tools/src/video.ts` (overlay chain with TikTok ≥ 12% bottom safe zone on 9:16, intro/outro concat with silent audio, Story split outro only on last part, missing logo skips gracefully with warning). Applied via `video_hd(brand: true)`, Quick Post / Bulk "Letak logo" switch (default on when enabled in Brand Kit), and Video HD page checkbox; never on Public Video HD (`/video-hd/public`). Live 9:16 browser preview in Projects → Brand → Video card (`BriefPanel.vue`).

- **Long video → many shorts + auto reframe (task 053):** `packages/shared/src/highlights.ts` (`candidateWindows`, `snapModelHighlights`, `pickHighlights`), `packages/shared/src/reframe.ts` (`cropPath`, `buildCropXExpr`), `Clip.reframe` piecewise-linear ffmpeg `crop` in `buildEditArgs`, `uploads.highlights` JSON column (migration `0015_uploads_highlights.sql`), Node worker `{mode:"faces"}` (YuNet MIT ONNX with SHA-256 check; graceful fallback to centre crop when runtime/model missing; `assets/models/LICENSES`), `find_highlights` + `make_shorts` tools (`packages/tools/src/highlights.ts`), and Video Studio "Jadikan shorts" panel (`POST /api/videos/:id/highlights`, `POST /api/videos/:id/shorts`).

- **Triggers + MCP servers (task 054):** `triggers` table (migration `0016_triggers.sql`), public `POST /hooks/:id` registered before `/api` (own Bypass path `hooks`; HMAC `X-MyOfis-Signature: v1=<hex>` 5-min window or hashed URL token, 256 KB limit, per-trigger hourly/daily rate limit, UNTRUSTED payload wrapper with `memoryContentProblem`), RSS/Atom 15-min poller (`parseRssFeed`, private address check, first poll records only, max 5 new items/poll), `TriggerService` (`apps/hub/src/triggers.ts`), `McpService` (`apps/hub/src/mcp.ts`, `settings` `mcp.servers.<ws>`, encrypted `headers_enc`, `stdio` owner-private-only, member HTTP allowlist), runner `buildMcpTools` (`packages/tools/src/mcp.ts`, `mcp__<server>__<tool>` via `runTool()` with default `review` risk, `safe_tools` override, 20 KB cap), UI (`McpServersCard.vue`, `AgentTriggersPanel.vue`), and `docs/mcp.md`.

- **Gmail agent / Setiausaha (task 055):** `GmailService` (`apps/hub/src/gmail.ts`, owner rooms only, PKCE + HMAC-signed OAuth state, encrypted `google.<ws>` credentials, automatic 401 refresh via `freshFetch`, `GOOGLE_API_BASE` for tests, 5-min `users.history.list` poller firing `email` triggers), runner tools `email_read` / `email_search` / `email_label` (strictly `MyOfis/*`) / `email_draft_reply` (strictly original sender, creates Gmail draft + MyOfis `kind: "email"` draft, NO direct send tool), approve → `drafts.send`, reject → `drafts.delete`, built-in `setiausaha` agent (seeded disabled) + daily 08:00 `email_digest` schedule (off), `GoogleSettingsCard.vue`, and `docs/gmail-agent.md`.

- **Post preview + caption signature + LinkedIn / X / Bluesky / Pinterest (task 056):** Verified on `docs.zernio.com` (2026-11-27): `linkedin` (3,000 chars, optional `organizationUrn`), `twitter` (280 chars, ≤ 4 images, ≤ 140 s video), `bluesky` (300 graphemes via `Intl.Segmenter`, ≤ 4 images, ≤ 60 s video), `pinterest` (800 chars, title ≤ 100, requires media + `boardId` + `link`). New accounts on these 4 platforms start `enabled: false` until mapped. Pure `withSignature()` (dedupe + trims body while keeping signature + grapheme-safe for Bluesky/X) applied at post time in `apps/hub/src/social.ts`. Pure `previewModel()` (`apps/web/src/preview.ts`) + `<PostPreview />` phone-frame mock with neutral icons and TikTok/Reels safe-area overlay. Note: each connected Zernio account counts toward Zernio billing.

- **WhatsApp to me (task 071, built by Claude 2026-12-04; the first part of 057).** Guide: docs/whatsapp-to-me.md.
  - **Worker:** `packages/tools/whatsapp/worker.mjs` (Node, `baileys@7.0.1` MIT, pinned in packages/tools). One linked device per runner PC (the bot's spare SIM), login keys in `%LOCALAPPDATA%/MyOfis/whatsapp/bot` (`WA_AUTH_DIR`). It only sends; incoming messages are dropped unread. It refuses anything but `<digits>@s.whatsapp.net` (never `status@broadcast`, groups, broadcast lists, channels, LIDs). Linking: **QR** (default button; WhatsApp's ~280-char QR drawn in the page by `uqr`, MIT, rotates ~20 s, reported via `qr` in `/api/runner/whatsapp`, shown for 60 s) or **pairing code** (Link with phone number). The socket's browser must be a name WhatsApp knows (`Browsers.windows("Chrome")`): a custom name is sent as OTHER_WEB_CLIENT and the phone answers "Couldn't link device". The worker waits for WhatsApp's first QR before asking for a code and reuses a code for 150 s; a new link request cancels older ones, and `wa.status.link_job_id` keeps a replaced request from overwriting the status. A failed link run clears "connecting" and shows the reason (`afterLink`).
  - **Runner:** `packages/tools/src/whatsapp.ts` starts the worker on first use and stops it 10 min after the last use (RAM). Program `whatsapp` = Node + the worker's Baileys installed (a repo checkout; the one-file installer runner has none). Tools `whatsapp_link` / `whatsapp_send` are **button-only** (`BUTTON_ONLY_TOOLS`): the AI runtime skips them and `/api/tools` hides them.
  - **Hub:** `WhatsAppService` (`apps/hub/src/whatsapp.ts`): direct jobs `wa_link` / `wa_send` (0 tokens), run by an enabled **unpinned** agent of the room (the session lives on one PC). `settings` `wa.self` (≤ 3 owner numbers, auto-send targets), `wa.status` (pairing code valid 3 min), `wa.sent_log` (20/hour, 100/day, checked before the job is made). Pure logic in shared `whatsapp.ts` (`normalizeMsisdn`, `isUserJid`, `planWaMessages`, `waRateCheck`).
  - **Routes** (all `ownerOnly`): `GET /api/whatsapp`, `PUT /api/whatsapp/settings`, `POST /api/whatsapp/link|check|unlink|send`, `GET /api/whatsapp/jobs/:id`; runner `POST /api/runner/whatsapp` (only from a running wa_* job on that runner).
  - `Studio.afterHd` → `autoAfterHd` (once per run, chosen targets only). A failed `wa_send` → files to Telegram (`TelegramBot.sendFile`, ≤ 50 MB).
  - **Web:** Settings → Integrations → `WhatsAppCard.vue`; Video HD results get "📲 Hantar ke WhatsApp saya".
  - **057 builds on this worker** (groups, receipts, collection lists): extend the worker protocol there, keep the user-JID guard for `send` and add a separate, allow-listed group command.

- **Daily infographic videos, two-step approval (task 074, reviewed 2026-12-05).** Guide: docs/edge-tts.md (Edge TTS, GPL-3.0 server used over local HTTP only, owner sets it up).
  - Cikgu Tech (slug `cikgu-tech`, display "Cikgu Info", prompt V2) runs job `explainer_daily` (19:00 KL, seeded off, `input.tiktok_account`). It gets no render tools and ends with `save_script_draft` → draft kind **`video_script`** (`meta.script`, `fact_sheet`, `caption`, `pillar`, `script_round`). `save_script_draft` forces `pasted: false` and runs `validateExplainerFacts(script, {extraText: caption})` (numbers ↔ fact sheet, trend = 2 domains ≤ 7 days, money/health/blocked-topic wording, caption ends with `Sumber:`).
  - `video_script` drafts can never be posted: `canPublish`/`canPost` are false and `social.post` refuses them. Approve → one direct job `explainer_video` (`explainer_render` → `video_hd` vertical, brand) → a `video` draft with `bulk_when: "queue"`; approving that queues it. Reject with feedback (web or a Telegram reply to the script card, map persisted in `settings` `telegram.script_cards`) → a revision run, max 3 rounds. Retry render only for approved scripts with no active job.
  - **`meta.bulk_when`** (`queue` | `daily`) is the one approve-time posting intent, shared with 073's bulk AI-caption sets: single, set and Telegram approval queue it (or use the planned `proposed_publish_at`) instead of posting now.
- **Watchdog + Health page (task 063):** `apps/watchdog` (own PM2 app) checks the hub/runner every minute; 2 failed runner checks = down; 🔴 Telegram names only the failing app. Self-heal for the broken Bun transpiler cache (symptom "Export named … not found" in a PM2 error log modified < 5 min ago): empties only `~/.bun/install/cache/@t@` (no env override; `isSafeProductionCacheDir`), at most once an hour (`#lastHealAt` set before acting), then restarts and reports. `GET /api/system/health` (owner) + `/health` page + sidebar dot; the social item reads settings `health.social_tokens` (written after `checkTokens`) and Zernio connections. Docs: docs/watchdog.md.
- **Services page (task 064):** `/services` lists PM2 apps (`Services`, apps/hub/src/services.ts); only names in the owner's allow-list can be started/stopped/restarted; `stop myofis-hub` is refused, restarting it is detached. Every pm2 call goes through `runPm2` (packages/shared/src/pm2.ts): argv, an env allow-list (no `SECRETS_KEY`/.env keys reach a PM2 daemon), 10 s / 30 s timeouts with `taskkill /T`, 504 "PM2 not responding". Telegram: `/services`, `/svcstart|/svcstop|/svcrestart <name>` (`/start` stays the chat-id reply), signed `sv:` buttons; a self-restart is refused unless the update offset is confirmed first, or Telegram would replay it after boot. Event `service.action`.
- **Offsite encrypted backup (task 068):** `OffsiteBackup` (apps/hub/src/offsiteBackup.ts) uploads the nightly snapshot + `data/files` (incremental) to S3-compatible storage, encrypted with AES-256-GCM chunks (packages/shared/src/offsiteCrypto.ts: scrypt per file, chunk index + last flag in AAD). Keys/passphrase encrypted with `SECRETS_KEY`, never returned. Incremental keys `myofis/files/<path>.<fp8>.<sha8>.enc` (fp = passphrase fingerprint) are never pruned, so every kept date stays restorable, also after a passphrase change. Timeouts scale with size (`transferTimeoutMs`). Restore: `bun apps/hub/scripts/offsite-restore.ts` (empty folder only, warns and continues on bad files). Card in Settings → Integrations. Docs: docs/offsite-backup.md.
- **Node-only shared code** lives in `packages/shared/src/node/` and is imported by subpath (`@agent-office/shared/node/pm2`, `…/node/offsiteCrypto`); `index.ts` never re-exports it, because the web bundles shared.
- **3D office bigger and livelier (task 070):** 21 home desks (by agent id), max 3 bubbles + 💬 chips (60 s), burst fix with an injected clock (Replay passes its window start), fullscreen wraps the overlays too, focus box stored once, brain returns `showName` + `screenGlows()`, KL time-of-day light, work feed newest first with `needs_you` pinned.
