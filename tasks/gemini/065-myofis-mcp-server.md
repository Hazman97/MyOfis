# 065: MyOfis as an MCP server (Claude Code, Gemini, Hermes and other AIs use MyOfis)

Owner (2026-12-03): MyOfis should be the centre of all his AIs. Task 054 made MyOfis an MCP *client*. This task
makes it an MCP *server*, so outside AIs (Claude Code, Gemini CLI/Antigravity, Hermes Agent, Cursor…) can hand
work to MyOfis. Every action still goes through MyOfis's own guards and approvals.

Read first: `SUPERVISOR.md`, CLAUDE.md "Triggers + MCP servers (task 054)" (`packages/tools/src/mcp.ts`,
`parseMcpBody`), "Members and workspaces", "Rooms", `scope.ts`, `apps/hub/src/core.ts` (job creation,
`hub.ingestAttachments`), the Chat route `POST /api/chat`. Check the current MCP spec (modelcontextprotocol.io,
Streamable HTTP transport) and write its version and date in the report.

## Transport and auth
- `POST /mcp` (and `GET /mcp` for SSE if the spec version needs it): JSON-RPC 2.0 with `initialize`,
  `tools/list` and `tools/call`. No new npm package: write a small server using the same JSON-RPC parsing as 054.
- **Clients:** migration (next free number) adds the table `mcp_clients` with these columns:
  - `id`, `workspace_id`, `name`, `token_hash` (sha256), `token_hint`;
  - `tools` (JSON list; `"*"` = all read tools + the allowed act tools), `read_only` (bool);
  - `created_at`, `last_used_at`, `revoked_at`.
- **Tokens:** `Authorization: Bearer myofis_<random 32 bytes base64url>`. It is shown once on creation, and
  compared in constant time.
- **Access:** behind Cloudflare Access the client also sends `CF-Access-Client-Id/Secret` (a service token; the
  docs explain it). On localhost only the bearer token is needed. **No Bypass app for `/mcp`.**
- **Limits:** 60 calls/min per client. The body limit is 1 MB, except `upload_file` (25 MB).
- **Routes:** owner routes `GET/POST /api/mcp-clients`, `POST /api/mcp-clients/:id/revoke`. Members may create
  clients for their own rooms only.

## Tools (each calls the same service code as the owner routes, scoped to the client's room)
- **Read:**
  - `list_agents`, `list_projects`, `list_drafts {status?}`, `get_job {id}`, `list_videos`;
  - `search_docs {query, project?}` (docs_index), `search_history {query}` (`search_index`);
  - `system_health` (from 063 when present, otherwise skip it).
- **Act** (create work, never final actions):
  - `create_job {agent, prompt, project?, attachments?}` returns the job id.
  - `chat_agent {agent, message, thread_id?}` waits up to 120 s for the reply, else returns the job id so the
    caller can `get_job` later.
  - `upload_file {name, base64}` returns the upload id. A `{path}` variant is allowed only for owner clients
    flagged `local` and only under `MCP_LOCAL_ROOTS`.
  - `video_hd {upload_id, targets}`.
  - `create_draft {project, kind, platform, caption, media_upload_ids}` creates a **pending** draft.
- **Never exposed:**
  - approve or reject anything (drafts, approvals, proposals);
  - publish or queue posts;
  - change settings, providers, members or services;
  - run shell.
  Write a test that lists every tool name and fails if one of these appears.
- **Audit:** every call emits an event with `source: "mcp:<client name>"` (the office shows it like other work)
  and updates `last_used_at`.
- Errors come back as MCP tool errors with a short message, never a stack trace.

## Web
- Settings → **AI clients** (`McpClientsView.vue` or a card in Integrations):
  - a list with last used time;
  - Create (name, room, tools, read-only), which shows the token once with a copy button and ready-to-paste
    config for Claude Code (`claude mcp add --transport http myofis <url>/mcp --header "Authorization: Bearer …"`
    plus the CF headers), Gemini CLI `settings.json` and Hermes;
  - Revoke.

## Docs
`docs/mcp-server.md`: what each tool does, the safety rules, and the setup for each client.

## Tests
- Missing, wrong or revoked token.
- Room scoping (a client of room A cannot see room B).
- A read-only client cannot call act tools.
- The forbidden-tools test.
- `create_job` makes a job in the right workspace with the source set.
- `chat_agent` with a fake runner reply, and the timeout path.
- The rate limit.
- An `upload_file` path outside the roots is refused.
- An `initialize` / `tools/list` round trip that matches the spec shape.

## Proof
Raw new tests, typecheck, full `bun test`, the web build, a screenshot of the AI clients card, and a real round
trip from Claude Code CLI or the MCP Inspector against a preview hub with a temp DB (paste the output). Anything
not run is NOT RUN. Do not commit.
