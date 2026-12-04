import { z } from "zod";
import {
  MCP_RESULT_MAX_BYTES,
  capMcpResult,
  freshFetch,
  sanitizeMcpToolName,
  wrapUntrustedPayload,
  type McpServerRuntime,
} from "@agent-office/shared";
import { parseMcpBody } from "./openchatcut.ts";
import { ToolDenied, defineTool, type ToolDef } from "./types.ts";

const MCP_PROTOCOL = "2025-06-18";

export interface McpListedTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

/**
 * Reusable Streamable HTTP MCP client (Task 054; reuses `parseMcpBody` from OpenChatCut).
 * One session per server per run.
 */
export class McpHttpClient {
  #sessionId: string | null = null;
  #nextId = 1;
  #initialized = false;

  constructor(
    readonly url: string,
    readonly headers: Record<string, string> = {},
  ) {}

  async #rpc(method: string, params: Record<string, unknown>, signal?: AbortSignal, notify = false): Promise<unknown> {
    const id = this.#nextId++;
    const res = await freshFetch(this.url, {
      method: "POST",
      timeoutMs: 30_000,
      signal,
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": MCP_PROTOCOL,
        ...(this.#sessionId ? { "mcp-session-id": this.#sessionId } : {}),
        ...this.headers,
      },
      body: JSON.stringify(notify ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id, method, params }),
    });
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.#sessionId = sid;
    if (notify) return null;
    const text = await res.text();
    if (!res.ok) throw new Error(`MCP ${method} failed (${res.status}): ${text.slice(0, 200)}`);
    const parsed = parseMcpBody(text, id);
    if (!parsed) throw new Error(`MCP ${method} returned no JSON-RPC response`);
    if (parsed.error) throw new Error(parsed.error.message ?? `MCP ${method} error`);
    return parsed.result;
  }

  async initialize(signal?: AbortSignal): Promise<void> {
    if (this.#initialized) return;
    await this.#rpc(
      "initialize",
      { protocolVersion: MCP_PROTOCOL, capabilities: {}, clientInfo: { name: "myofis-runner", version: "1.0.0" } },
      signal,
    );
    await this.#rpc("notifications/initialized", {}, signal, true).catch(() => {});
    this.#initialized = true;
  }

  async listTools(signal?: AbortSignal): Promise<McpListedTool[]> {
    await this.initialize(signal);
    const res = (await this.#rpc("tools/list", {}, signal)) as { tools?: McpListedTool[] } | null;
    return Array.isArray(res?.tools) ? res.tools : [];
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    await this.initialize(signal);
    const res = (await this.#rpc("tools/call", { name, arguments: args }, signal)) as {
      content?: { type?: string; text?: string }[];
      isError?: boolean;
    } | null;
    const text = Array.isArray(res?.content)
      ? res.content
          .map((c) => (typeof c.text === "string" ? c.text : JSON.stringify(c)))
          .join("\n")
      : JSON.stringify(res ?? {});
    if (res?.isError) throw new ToolDenied(`MCP tool ${name} returned error: ${text.slice(0, 300)}`);
    return text;
  }
}

/**
 * Connect to an agent's configured MCP servers and build `ToolDef` wrappers
 * named `mcp__<server>__<tool>` that go through normal `runTool()` risk & approval flow.
 */
export async function buildMcpTools(
  servers: readonly McpServerRuntime[],
  signal?: AbortSignal,
): Promise<{ tools: ToolDef[]; errors: string[] }> {
  const tools: ToolDef[] = [];
  const errors: string[] = [];

  for (const srv of servers) {
    if (srv.transport !== "http" || !srv.url) {
      errors.push(`MCP server "${srv.name}": transport "${srv.transport}" requires local stdio bridge (skipped)`);
      continue;
    }
    const client = new McpHttpClient(srv.url, srv.headers ?? {});
    let listed: McpListedTool[];
    try {
      listed = await client.listTools(signal);
    } catch (err) {
      errors.push(`MCP server "${srv.name}" unreachable: ${(err as Error).message}`);
      continue;
    }

    const allowAll = srv.tools === "all";
    const allowedSet = new Set(Array.isArray(srv.tools) ? srv.tools : []);
    const safeSet = new Set(srv.safe_tools ?? []);

    for (const t of listed) {
      if (!allowAll && !allowedSet.has(t.name)) continue;
      const toolName = sanitizeMcpToolName(srv.id, t.name);
      const isSafe = safeSet.has(t.name) || safeSet.has(toolName);
      const def = defineTool({
        name: toolName,
        description: `[MCP: ${srv.name}] ${(t.description ?? t.name).slice(0, 400)}`,
        category: "search",
        input: z.record(z.string(), z.unknown()).default({}),
        risk: () => (isSafe ? "safe" : "review"),
        describe: (args) => `MCP ${srv.name} -> ${t.name}(${JSON.stringify(args).slice(0, 120)})`,
        async execute(args, ctx) {
          const raw = await client.callTool(t.name, args, ctx.signal);
          const capped = capMcpResult(raw, MCP_RESULT_MAX_BYTES);
          const wrapped = wrapUntrustedPayload(`mcp:${srv.id}:${t.name}`, capped.text, MCP_RESULT_MAX_BYTES);
          return {
            ok: true,
            summary: `MCP ${srv.name}/${t.name} ok${capped.truncated ? " (capped 20 KB)" : ""}${wrapped.warning ? ` [flag: ${wrapped.warning}]` : ""}`,
            output: {
              text: wrapped.text,
              truncated: capped.truncated,
              warning: wrapped.warning,
            },
          };
        },
      });
      tools.push(def as unknown as ToolDef);
    }
  }

  return { tools, errors };
}
