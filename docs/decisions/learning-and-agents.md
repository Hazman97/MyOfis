# Learning, memory, skills, agents & run limits

## Decisions taken beyond the spec (Phase 5)
- Agent memory: replaced in Phase 4.5 by Hermes-style memory (see below).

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

## Decisions taken beyond the spec (owner's "proceed kesemuanya" list, 2026-10-17)
- **Skills → Browse** (`apps/hub/src/skillCatalog.ts`): catalogues `anthropics/skills` + `NousResearch/hermes-agent` (229 skills).
  - The list is built from the GitHub tree + raw SKILL.md, cached for 24 h in `FILES_DIR/skill-catalog.json`.
  - Licences come from LICENSE.txt or frontmatter; docx/pdf/pptx/xlsx/anatomy are flagged as limited.
  - Install copies the SKILL.md only, with warnings. `parseSkill` now reads YAML block scalars (`description: >`).
- **Kerani** (`packages/agents/src/kerani.ts`, schedule 08:00 daily, seeded off, job type `bookings_report` → sent to Telegram):
  - tool `read_bookings` → runner → `POST /api/runner/site-data` (only agents that have the tool) → `Publisher.siteData`;
  - a signed GET `?resource=bookings&from&to`; **for GET requests the signed message is `<ts>.<query string>`**;
  - the SmashPoint Worker returns bookings, weekly regulars projected onto the dates, opening hours and free slots (max 14 days).

## Decisions taken beyond the spec (Ketua, token health, files backup, 2026-10-18)
- **Ketua** (`packages/agents/src/ketua.ts`, owner chose "Agent Ketua" over a group chat): the owner asks one agent; it picks 2–4 colleagues and asks them in parallel with **`consult_team`** (`packages/tools/src/handoff.ts`: up to 6 questions, `Promise.all` over `ctx.consult`), then answers with one combined reply (Ringkasan / Pandangan pasukan / Risiko / Langkah seterusnya). It hands work over only after the owner agrees.
  - Consult jobs never get `consult_team` (one level).
  - The consults are children of Ketua's job, so the office already sends them to the meeting room (`busyFamilies`).
- **Morning briefing** (Ketua, job type `daily_briefing`, schedule 07:30 KL, seeded off; reported on Telegram like the other `REPORT_JOB_TYPES`).
  - `briefingFacts()` (`apps/hub/src/briefing.ts`) collects, per room: yesterday's runs by agent, failures, pending drafts/approvals/skill proposals, cost, room limits and enabled schedules.
  - `#startRun` adds the facts to the assignment's `job.input.facts` (the stored job stays clean). The runner's `jobText` appends any `input.facts` as "Facts from the hub (use only these)".
  - Built-in schedules added after an agent was seeded are offered once (switched off), tracked by the `seeded.schedule.<slug>.<type>` settings keys.
- **Skills per agent** (owner request, 2026-10-19).
  - **Config:** `AgentConfig.skills` = `"all"` (the default, includes new skills) or a list of names. `skillsFor()` (shared) filters `RunAssignment.skills`, so `skill_view` / `skills_list` only know the agent's own skills.
  - **Routes** (owner):
    - `GET /api/skills/assignments`;
    - `PUT /api/skills/:name/agents {agent_ids}`: exactly these agents. An agent on "all" that is left out gets a list without the skill; an agent with no skill tools counts as having none. Assigned agents get `skills_list` + `skill_view`.
    - `PUT /api/agents/:id/skills {skills}`.
  - **Saving:** an agent PATCH whose config lacks `skills` keeps the old value (the Agents form). Gemini 016 builds the UI on /skills.
- **Run limits** (owner: "no endless loops", 2026-10-20). Every run is bounded five ways:
  1. **Steps:** `max_steps`.
  2. **Time:** `AgentConfig.max_run_minutes`, default 20. The hub enforces it in `enforceTimeLimits()` from `sweep()`, so it works for every runtime.
     - Time waiting for an approval or a consult does not count; the clock restarts after the last decision.
     - Direct jobs get at least 120 min, agents with video_edit / video_transcribe / openchatcut at least 60 min.
     - The hub keeps its own cancel reason (`#cancelReasons`), because the runner only says "cancelled by hub".
  3. **Tokens:** `max_run_tokens`, default 250k, capped by the daily budget (`runTokenLimit`).
  4. **Stuck:** 3 steps with no text and no working tool → fail.
     - **Invalid tool input repair (2026-12-05):** Cikgu Tech on canopy-ai had save_script_draft refused 3× (≈2 min per
       attempt), because the AI SDK error echoed the whole 6k-char input before the reason. `repairToolCall` now uses
       `apps/runner/src/runtimes/toolRepair.ts`: fields that are only too long (text, lists; never URLs) are cut to the
       schema maximum and the call goes ahead; any other problem goes back to the model as a short "field: problem" list.
       The owner-facing "Tool call failed" note drops the echo too.
  5. **Repeat:** the same tool call 3 times in a row → stop.
  - **Context trim (2026-12-05):** canopy-ai has a 32k context and the runner asks for 8,000 output tokens. Cikgu Tech failed after 14 web calls (24.8k input). `prepareStep` → `trimOldToolResults` (apps/runner/src/runtimes/contextTrim.ts) shortens older tool results over 800 chars once all results pass 36k chars; the newest 3 stay in full. Live check on canopy-ai: the largest step went from 17.5k to 9.4k tokens.
  - **Context budget (2026-12-05, same day):** the plain trim was not enough for Cikgu: prompt + 13 tool schemas ≈ 9k tokens, and the 3 newest 10k web_fetch results plus two 6k save_script_draft calls still overflowed. `contextBudget.ts` now:
    - reads the window from the provider's `/models` (vLLM `max_model_len`, OpenRouter/Groq `context_length`), cached; unknown → plain trim only;
    - caps the answer at a fifth of a small window (32k → 6,553);
    - fits each step in stages: plain trim → keep 1 newest result → shorten old tool-call inputs → shorten all results;
    - calibrates chars-per-token from the last step's real usage (only stricter).

    Live replay of the failed run on canopy-ai: 8 fetches + a refused save + a fixed save finished, peak input 21k tokens.
  - **No refetch loop (2026-12-05, later):** the next real Cikgu run (Selangor floods) fetched the same news pages 4–5 times and hit its 400k run limit with no draft. The shortened text had said "call the tool again". Two changes:
    - A shortened result keeps its opening plus the sentences with numbers (`keyLines` in packages/shared), says "do not fetch it again", and is never shortened twice.
    - `runTool` runs `web_fetch`/`web_search` once per exact input per run (`NO_REPEAT_TOOLS`); a repeat gets the key lines of the first answer.
  - **Agent smoke test (2026-12-05):** every enabled owner agent got its first-step request (prompt + all tool schemas + 8k output) sent straight to its provider; 19/19 pass. `studio-pro` and `echo-openrouter` were moved to canopy-ai because their rootsys/OpenRouter keys had expired (DB backup `data/backups/before-agent-provider-fix-20261205.db`).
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
- **Honest run outcomes (task 085):** Added nullable `runs.outcome` (`completed | step_limit | token_limit | time_limit | stuck | failed | cancelled`) via hand-written migration `0021_run_outcome.sql` while keeping `runs.status` unchanged for backward compatibility. Extended `RunnerToHub` `run.done` and event payloads (`run.finished`/`run.failed`) with optional `outcome`. `aiSdk.ts` emits the exact stop reason (`step_limit`, `token_limit`, `stuck`, `finishReason === "length" → token_limit`, or `completed`); hub `finishRun` maps time-limit cancellations to `time_limit` and persists `outcome`. `explainerRequests.ts` reads `run.outcome` directly for the `stopped` step instead of regex-matching error text, and `StatusBadge.vue` displays Malay outcome chips ("Siap", "Berhenti: had langkah / had token / had masa / tersangkut", "Gagal").
