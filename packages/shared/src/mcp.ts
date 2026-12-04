import { z } from "zod";

/**
 * MCP server configs and agent bindings (Task 054).
 */

export const MCP_RESULT_MAX_BYTES = 20 * 1024; // 20 KB

export const McpServerTransport = z.enum(["http", "stdio"]);
export type McpServerTransport = z.infer<typeof McpServerTransport>;

export const McpServerInput = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,31}$/).optional(),
  name: z.string().trim().min(1).max(80),
  transport: McpServerTransport.default("http"),
  url: z.string().url().max(500).optional(),
  command: z.string().trim().min(1).max(200).optional(),
  args: z.array(z.string().max(300)).max(30).default([]),
  /** Plain headers on write; encrypted at rest as headers_enc on hub. */
  headers: z.record(z.string().min(1).max(80), z.string().max(2000)).optional(),
  enabled: z.boolean().default(true),
});
export type McpServerInput = z.infer<typeof McpServerInput>;

export interface McpServerStored {
  id: string;
  name: string;
  transport: McpServerTransport;
  url?: string;
  command?: string;
  args?: string[];
  headers_enc?: string | null;
  header_keys?: string[];
  enabled: boolean;
}

export interface McpServerPublic {
  id: string;
  name: string;
  transport: McpServerTransport;
  url?: string;
  command?: string;
  args?: string[];
  header_keys: string[];
  enabled: boolean;
}

export const McpServerRuntime = z.object({
  id: z.string(),
  name: z.string(),
  transport: McpServerTransport,
  url: z.string().optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  tools: z.union([z.literal("all"), z.array(z.string())]).default("all"),
  safe_tools: z.array(z.string()).default([]),
});
export type McpServerRuntime = z.infer<typeof McpServerRuntime>;

export const AgentMcpBinding = z.object({
  server_id: z.string().min(1).max(64),
  tools: z.union([z.literal("all"), z.array(z.string().max(100)).max(100)]).default("all"),
  /** Tool names explicitly marked read-only / safe by the owner (all others default to risk = "review"). */
  safe_tools: z.array(z.string().max(100)).max(100).default([]),
});
export type AgentMcpBinding = z.infer<typeof AgentMcpBinding>;

/** Sanitize and prefix an MCP tool name to `mcp__<server>__<tool>` (<= 64 chars, [a-zA-Z0-9_-]). Pure. */
export function sanitizeMcpToolName(serverId: string, toolName: string): string {
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "x";
  const s = clean(serverId).slice(0, 20);
  const t = clean(toolName).slice(0, 36);
  return `mcp__${s}__${t}`.slice(0, 64);
}

/** Cap MCP tool result text to maxBytes (UTF-8, default 20 KB). Pure. */
export function capMcpResult(text: string, maxBytes = MCP_RESULT_MAX_BYTES): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return { text, truncated: false };
  const suffix = "\n… (truncated at 20 KB)";
  const slice = buf.subarray(0, Math.max(0, maxBytes - Buffer.byteLength(suffix, "utf8"))).toString("utf8");
  return { text: `${slice}${suffix}`, truncated: true };
}
