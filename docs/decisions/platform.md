# Platform, auth, rooms, ops, integrations & messaging

## Decisions taken beyond the spec (Phase 4)
- **Telegram** (`apps/hub/src/telegram.ts`): long polling (no public URL needed); token encrypted in `settings`; callback data `a:<approval>:<y|n>:<hmac12>`; only the owner's chat id is obeyed; `/id` answers anyone (setup). `TELEGRAM_API_BASE` points tests at a fake.

## Decisions taken beyond the spec (Phase 5)
- `AUTH_MODE=cf-access` (apps/hub/src/auth.ts) verifies `Cf-Access-Jwt-Assertion` or the `CF_Authorization` cookie with `jose`. It checks: RS256, issuer `https://<team>`, the AUD, and `email` == `OWNER_EMAIL`. JWKS come from `https://<team>/cdn-cgi/access/certs` (`CF_ACCESS_CERTS_URL` overrides it for tests). There is no token login in this mode, and logout returns `/cdn-cgi/access/logout`.
- Runners behind Access send `CF-Access-Client-Id/Secret` (env `CF_ACCESS_CLIENT_ID/SECRET`) on pairing, WS and uploads. Their own runner token is still required.

## Decisions taken beyond the spec (after Phase 5: owner's improvement list, 2026-10-17)
- **Nightly backup** (`apps/hub/src/backup.ts`): `VACUUM INTO` + copies of `projects/` and `skills/` into `data/backups/<YYYY-MM-DD>/`, checked every 10 min, runs once a day after `BACKUP_HOUR` (3, KL), keeps `BACKUP_KEEP` (14). Failure → Telegram. `GET/POST /api/backups`; card in Settings → Integrations. Workspaces are not backed up. `data/files` (uploads, renders, artifacts) is mirrored into `data/backups/files/` (new or changed files only, `*.part` skipped, never pruned; `mirror()`).
- **Cloudflare is live**: `https://myofis.bijokdev.com` goes through the existing dashboard-managed tunnel `cloudflaretunnel` (Windows service on this PC) → `http://127.0.0.1:8788`. Access app "MyOfis" allows the owner's email only.
  - The hub runs `AUTH_MODE=cf-access` (team `bbjokdev.cloudflareaccess.com`), so localhost cannot log in. The owner uses the domain everywhere.
  - A "no login on localhost" bypass was blocked by Claude Code's safety classifier; do not re-add it without the owner explicitly granting it.
  - The domain serves the **built** UI: run `bun run --cwd apps/web build` after UI changes.

## Decisions taken beyond the spec (owner's "proceed kesemuanya" list, 2026-10-17)
- **Telegram chat** (`apps/hub/src/telegram.ts`): any owner message or photo (albums are collected for 1.5 s) goes to the current agent as a chat job with `input.source = "telegram"`. The answer is sent back when the run ends.
  - Default agent: Publisher. Switch with `/agent <slug>`, `/agents`, `/project <slug>` and `/new`; state is kept in the `settings` key `telegram.chat`.
  - Photos: `getFile` + `/file/bot…`, the largest size, saved as uploads.
  - Every new draft arrives as a card with signed `d:<draft>:<y|n>:<hmac>` buttons. Approving runs `hub.afterApprove` (website post → publish, Facebook caption → Page).

## Decisions taken beyond the spec (Ketua, token health, files backup, 2026-10-18)
- **Backups mirror `data/files`** into `BACKUP_DIR/files/` (see the Nightly backup note above).
- **System page** (`/system`, Stage 1 of the 2026-10-19 plan).
  - `GET /api/system` (`apps/hub/src/systemInfo.ts`) returns: versions (from the package.json files), the DB schema read with Drizzle `getTableConfig` (plus the FTS `search_index`), counts, and connected integrations (booleans only).
  - `views/SystemView.vue` draws the architecture, ERD and flow with **mermaid** (`components/MermaidDiagram.vue`: lazy chunk, `securityLevel: "strict"`, follows light/dark, scrolls sideways on phones).
  - Next: Stage 2 Video Studio (plus the OpenCut button and watcher), then Stage 3 members and shared agents. Plan file: `~/.claude/plans/pasted-content-id-923a-agent-mellow-parrot.md`.
  - Gemini 009 polishes the page.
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
- **Project Assistant** (owner request, 2026-10-19: leading the MARDI goat-shed gate project; files come in WhatsApp; the company's ProjectFlow has no API).
  - **Storage:** migration 0011 adds `project_docs`, `project_log` and the FTS table `docs_index` (one row per PDF page, or per ~3,500-character chunk of DOCX/TXT/MD).
  - **Reading:** `apps/hub/src/docs.ts` extracts text with `unpdf` + `mammoth` (pinned) on the owner's PC. PDFs without a text layer or damaged PDFs give a clear 400.
  - **Uploads:** `saveUpload` takes documents up to 25 MB (`DOC_TYPES` in `packages/shared/src/docs.ts`). Chat (`POST /api/chat`) and Telegram (document messages, ≤ 20 MB) call `hub.ingestAttachments` before the job, so attachments carry `doc_id` + `pages`, and the runner's `filesNote` tells the model to `doc_read`.
  - **Tools** (`packages/tools/src/docs.ts`): `docs_search`, `doc_read`, `doc_summary`, `project_log_add`, `project_log_list`, `project_log_update`, via `ctx.projectData` → `POST /api/runner/project-data`. Each action needs its tool, and data is scoped to the job's room.
  - **Owner routes:** `/api/docs` (list, add, search, `/:id/text`) and `/api/log` (list, add, `PATCH`).
  - **Agent:** `project-assistant` (`packages/agents/src/projectAssistant.ts`). Its weekly status is job type `project_status` (Monday 08:30, seeded off) with `docs.statusFacts()` injected as `input.facts`; it is reported on Telegram.
  - **Reminders:** a hub timer from 08:00 KL sends `docs.dueSoon("owner", 2)` to Telegram once a day (`settings.reminders.sent`).
  - **Web:** Projects → Docs (`ProjectDocs.vue`) and Log (`ProjectLog.vue`); chat shows documents as chips. Gemini 014 polishes them.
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

## Decisions taken beyond the spec (later tasks)
- **Triggers + MCP servers (task 054):** `triggers` table (migration `0016_triggers.sql`), public `POST /hooks/:id` registered before `/api` (own Bypass path `hooks`; HMAC `X-MyOfis-Signature: v1=<hex>` 5-min window or hashed URL token, 256 KB limit, per-trigger hourly/daily rate limit, UNTRUSTED payload wrapper with `memoryContentProblem`), RSS/Atom 15-min poller (`parseRssFeed`, private address check, first poll records only, max 5 new items/poll), `TriggerService` (`apps/hub/src/triggers.ts`), `McpService` (`apps/hub/src/mcp.ts`, `settings` `mcp.servers.<ws>`, encrypted `headers_enc`, `stdio` owner-private-only, member HTTP allowlist), runner `buildMcpTools` (`packages/tools/src/mcp.ts`, `mcp__<server>__<tool>` via `runTool()` with default `review` risk, `safe_tools` override, 20 KB cap), UI (`McpServersCard.vue`, `AgentTriggersPanel.vue`), and `docs/mcp.md`.
- **Gmail agent / Setiausaha (task 055):** `GmailService` (`apps/hub/src/gmail.ts`, owner rooms only, PKCE + HMAC-signed OAuth state, encrypted `google.<ws>` credentials, automatic 401 refresh via `freshFetch`, `GOOGLE_API_BASE` for tests, 5-min `users.history.list` poller firing `email` triggers), runner tools `email_read` / `email_search` / `email_label` (strictly `MyOfis/*`) / `email_draft_reply` (strictly original sender, creates Gmail draft + MyOfis `kind: "email"` draft, NO direct send tool), approve → `drafts.send`, reject → `drafts.delete`, built-in `setiausaha` agent (seeded disabled) + daily 08:00 `email_digest` schedule (off), `GoogleSettingsCard.vue`, and `docs/gmail-agent.md`.
- **WhatsApp to me (task 071, built by Claude 2026-12-04; the first part of 057).** Guide: docs/whatsapp-to-me.md.
  - **Worker:** `packages/tools/whatsapp/worker.mjs` (Node, `baileys@7.0.1` MIT, pinned in packages/tools). One linked device per runner PC (the bot's spare SIM), login keys in `%LOCALAPPDATA%/MyOfis/whatsapp/bot` (`WA_AUTH_DIR`). It only sends; incoming messages are dropped unread. It refuses anything but `<digits>@s.whatsapp.net` (never `status@broadcast`, groups, broadcast lists, channels, LIDs). Linking: **QR** (default button; WhatsApp's ~280-char QR drawn in the page by `uqr`, MIT, rotates ~20 s, reported via `qr` in `/api/runner/whatsapp`, shown for 60 s) or **pairing code** (Link with phone number). The socket's browser must be a name WhatsApp knows (`Browsers.windows("Chrome")`): a custom name is sent as OTHER_WEB_CLIENT and the phone answers "Couldn't link device". The worker waits for WhatsApp's first QR before asking for a code and reuses a code for 150 s; a new link request cancels older ones, and `wa.status.link_job_id` keeps a replaced request from overwriting the status. A failed link run clears "connecting" and shows the reason (`afterLink`).
  - **Runner:** `packages/tools/src/whatsapp.ts` starts the worker on first use and stops it 10 min after the last use (RAM). Program `whatsapp` = Node + the worker's Baileys installed (a repo checkout; the one-file installer runner has none). Tools `whatsapp_link` / `whatsapp_send` are **button-only** (`BUTTON_ONLY_TOOLS`): the AI runtime skips them and `/api/tools` hides them.
  - **Hub:** `WhatsAppService` (`apps/hub/src/whatsapp.ts`): direct jobs `wa_link` / `wa_send` (0 tokens), run by an enabled **unpinned** agent of the room (the session lives on one PC). `settings` `wa.self` (≤ 3 owner numbers, auto-send targets), `wa.status` (pairing code valid 3 min), `wa.sent_log` (20/hour, 100/day, checked before the job is made). Pure logic in shared `whatsapp.ts` (`normalizeMsisdn`, `isUserJid`, `planWaMessages`, `waRateCheck`).
  - **Routes** (all `ownerOnly`): `GET /api/whatsapp`, `PUT /api/whatsapp/settings`, `POST /api/whatsapp/link|check|unlink|send`, `GET /api/whatsapp/jobs/:id`; runner `POST /api/runner/whatsapp` (only from a running wa_* job on that runner).
  - `Studio.afterHd` → `autoAfterHd` (once per run, chosen targets only). A failed `wa_send` → files to Telegram (`TelegramBot.sendFile`, ≤ 50 MB).
  - **Web:** Settings → Integrations → `WhatsAppCard.vue`; Video HD results get "📲 Hantar ke WhatsApp saya".
  - **057 builds on this worker** (groups, receipts, collection lists): extend the worker protocol there, keep the user-JID guard for `send` and add a separate, allow-listed group command.
- **Watchdog + Health page (task 063):** `apps/watchdog` (own PM2 app) checks the hub/runner every minute; 2 failed runner checks = down; 🔴 Telegram names only the failing app. Self-heal for the broken Bun transpiler cache (symptom "Export named … not found" in a PM2 error log modified < 5 min ago): empties only `~/.bun/install/cache/@t@` (no env override; `isSafeProductionCacheDir`), at most once an hour (`#lastHealAt` set before acting), then restarts and reports. `GET /api/system/health` (owner) + `/health` page + sidebar dot; the social item reads settings `health.social_tokens` (written after `checkTokens`) and Zernio connections. Docs: docs/watchdog.md.
- **Services page (task 064):** `/services` lists PM2 apps (`Services`, apps/hub/src/services.ts); only names in the owner's allow-list can be started/stopped/restarted; `stop myofis-hub` is refused, restarting it is detached. Every pm2 call goes through `runPm2` (packages/shared/src/pm2.ts): argv, an env allow-list (no `SECRETS_KEY`/.env keys reach a PM2 daemon), 10 s / 30 s timeouts with `taskkill /T`, 504 "PM2 not responding". Telegram: `/services`, `/svcstart|/svcstop|/svcrestart <name>` (`/start` stays the chat-id reply), signed `sv:` buttons; a self-restart is refused unless the update offset is confirmed first, or Telegram would replay it after boot. Event `service.action`.
- **PM2 on the owner's PC (fixed by Claude, 2026-12-05):**
  - PM2 is started by the elevated task `PM2-Startup` (`C:\Users\Hazman\pm2-startup.ps1`, apps from `C:\Users\Hazman\ecosystem.config.js`, which now also holds `myofis-watchdog` and `edge-tts`; CanopyNet was removed on the owner's request). The script rotates `pm2.log`/`startup.log` and installs `pm2-logrotate` (10M, retain 7, compress) with Bun hidden from PATH, because PM2 uses `bun install`, which ignores `--cwd`.
  - `runPm2` resolves the binary with `Bun.which` first (`resolvePm2Bin`): Bun.spawn only reads an upper-case `PATH` key, so under PowerShell/PM2 (`Path`) a bare `pm2` failed with `ENOENT uv_spawn 'pm2'` and the watchdog and Services page saw no apps.
  - Watchdog memory (075) reads commit numbers from `Win32_PerfFormattedData_PerfOS_Memory`; `Win32_OperatingSystem.FreeVirtualMemorySize` reads 0 MB on this PC (pagefile on H:).
- **Offsite encrypted backup (task 068):** `OffsiteBackup` (apps/hub/src/offsiteBackup.ts) uploads the nightly snapshot + `data/files` (incremental) to S3-compatible storage, encrypted with AES-256-GCM chunks (packages/shared/src/offsiteCrypto.ts: scrypt per file, chunk index + last flag in AAD). Keys/passphrase encrypted with `SECRETS_KEY`, never returned. Incremental keys `myofis/files/<path>.<fp8>.<sha8>.enc` (fp = passphrase fingerprint) are never pruned, so every kept date stays restorable, also after a passphrase change. Timeouts scale with size (`transferTimeoutMs`). Restore: `bun apps/hub/scripts/offsite-restore.ts` (empty folder only, warns and continues on bad files). Card in Settings → Integrations. Docs: docs/offsite-backup.md.
- **Kutipan payment accounts + QR & LID-safe unknown-sender replies (task 083):** `CollectionOptions.pay_accounts` (max 3 accounts with optional `qr_upload_id`, no DB migration) + `options.send_qr` (default true). `formatPayeeLine` renders `🏦 {bank} {account_no} ({holder})` + `📷 QR: lihat gambar di bawah`; `effectivePayeeNames` merges holders + last 4 digits into receipt recipient matching. `POST /api/kutipan/collections/:id/qr` saves ≤ 2 MB PNG/JPG/WebP (room-scoped, protected from 90-day `purgeOldReceipts`); new group status lists send each QR after the list (edits do not, budget-aware) and DM reminders carry the first QR. Unknown-sender DM/Telegram never exposes raw `@lid` and adds `3 <n>` to link a sender's LID to an existing active member and mark paid; `KutipanView.vue` adds "Akaun bayaran" above "Tetapan bot", live preview, and inline member edit.
