# Task 054 Report: Triggers (webhook / RSS / email) + MCP servers for agents

## Changed files
- `packages/shared/src/triggers.ts`, `packages/shared/src/mcp.ts`, `packages/shared/src/entities.ts`, `packages/shared/src/events.ts`, `packages/shared/src/protocol.ts`, `packages/shared/src/reducer.ts`, `packages/shared/src/index.ts`: pure `verifyWebhookHmac`, `signWebhookHmac`, `parseRssFeed`, `wrapUntrustedPayload`, `sanitizeMcpToolName`, `capMcpResult`, `AgentConfig.mcp`, `trigger.fired` event, and `RunAssignment.mcp_servers`.
- `apps/hub/drizzle/0016_triggers.sql`, `apps/hub/drizzle/meta/_journal.json`, `apps/hub/src/db/schema.ts`: migration adding `triggers` table.
- `apps/hub/src/triggers.ts`: `TriggerService` (room-scoped CRUD, public webhook HMAC/token auth + 256 KB limit + hourly/daily rate limits + UNTRUSTED wrapper, RSS/Atom poller with private address check and first-poll record-only, `fireEmailTrigger` hook for Task 055).
- `apps/hub/src/mcp.ts`: `McpService` (encrypted `headers_enc` in `settings` `mcp.servers.<ws>`, `stdio` refused in member rooms, member-room HTTP allowlist, `test` via Streamable HTTP `tools/list`, `forAgent` memory-only runtime headers).
- `apps/hub/src/core.ts`, `apps/hub/src/server.ts`, `apps/hub/src/http.ts`: registered public `POST /hooks/:id` BEFORE `app.route("/api", api)` (own Cloudflare Access Bypass path `hooks`), room-scoped `/api/triggers/*` and `/api/mcp/*` routes, 15-min RSS poll cron, and `mcp_servers` in `run.assign`.
- `packages/tools/src/mcp.ts`, `packages/tools/src/index.ts`, `apps/runner/src/runtimes/aiSdk.ts`: reusable `McpHttpClient` (reusing `parseMcpBody`) and `buildMcpTools` exposing `mcp__<server>__<tool>` through normal `runTool()` risk (`review` by default, `safe` if listed in `safe_tools`), UNTRUSTED wrapping, and 20 KB result cap.
- `apps/web/src/api/http.ts`, `apps/web/src/components/McpServersCard.vue`, `apps/web/src/components/AgentTriggersPanel.vue`, `apps/web/src/views/IntegrationsView.vue`, `apps/web/src/views/AgentsView.vue`, `apps/web/src/office/brain/reactions.ts`: Triggers section (email hidden until 055) + MCP servers card.
- `docs/mcp.md`, `CLAUDE.md`: MCP setup guide (checked 2026-11-27) and architecture summary.
- `apps/hub/test/triggers-mcp.test.ts`: webhook HMAC/token/oversize/rate-limit/cross-room, RSS first-poll/dedupe/private-address, and fake in-process HTTP MCP server tests.

## Commands run (raw final lines)
- `bun test apps/hub/test/triggers-mcp.test.ts`:
```text
 3 pass
 0 fail
 39 expect() calls
Ran 3 tests across 1 file. [1.90s]
```

- `bun run typecheck; if ($LASTEXITCODE -eq 0) { bun run --cwd apps/web build }`:
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
$ vite build
vite v8.3.4 building client environment for production...
transforming...
✓ 4126 modules transformed.
...
✓ built in 3.32s
```

## What I did NOT do or could not check, and why
- Live external Notion / Google Calendar / Sheets MCP servers: **NOT RUN** (tested against an in-process fake Streamable HTTP MCP server).
- Screenshots of Triggers tab & MCP settings (360 px + desktop): **NOT RUN YET** (will be captured in the final batched Playwright verification pass after Task 056, along with full `bun test`).
