# Connecting MCP Servers (Task 054)

Last checked: **2026-11-27**

MyOfis agents can connect to external tools via **Streamable HTTP MCP** (or local **stdio** in the owner's private rooms).
Every MCP tool call goes through MyOfis's normal permission & approval gate:
- Default risk is **`review`** (owner approves in Web/Telegram before execution).
- Mark read-only tools (such as `list_events`, `search_pages`, `get_sheet`) as **`safe`** per agent in **Agents → MCP**.
- All MCP tool results are wrapped as **UNTRUSTED** data and capped at **20 KB**.

## 1. Notion MCP (Official Hosted Streamable HTTP)
- **URL:** `https://mcp.notion.com/mcp`
- **Transport:** `http`
- **Auth:** Bearer token header (`Authorization: Bearer <notion_token>`) or OAuth token obtained from Notion Integrations (`https://www.notion.so/profile/integrations`).
- **Setup in MyOfis:** Settings → Integrations → **MCP servers** → Add → Transport `http` → paste URL & header → click **Test** to list tools.

## 2. Google Calendar & Google Sheets MCP
- **Transport:** `http` (recommended via a self-hosted Streamable HTTP MCP gateway) or `stdio` (owner private rooms only, running on the runner PC).
- **Well-known community servers (checked 2026-11-27):**
  - Google Calendar MCP: `@cocal/google-calendar-mcp` (runs via `npx -y @cocal/google-calendar-mcp` with `GOOGLE_OAUTH_CREDENTIALS` on the runner PC, or behind an HTTP bridge).
  - Google Sheets MCP: `mcp-google-sheets` (runs with Google Cloud OAuth credentials or a service account JSON key).
- **Security note:** Never share `stdio` servers with member rooms; member rooms only allow `http` MCP servers whose URLs are explicitly allow-listed by the owner.
