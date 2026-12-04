import { eq } from "drizzle-orm";
import {
  McpServerInput,
  type AgentConfig,
  type McpServerPublic,
  type McpServerRuntime,
  type McpServerStored,
} from "@agent-office/shared";
import { McpHttpClient } from "@agent-office/tools";
import type { Secrets } from "./crypto.ts";
import type { Db } from "./db/client.ts";
import { settings } from "./db/schema.ts";
import { HttpError, newId } from "./repo.ts";
import { restrictedWorkspace } from "./scope.ts";

const keyFor = (ws: string) => `mcp.servers.${ws}`;
const ALLOWLIST_KEY = "mcp.member_url_allowlist";

export class McpService {
  constructor(
    private readonly db: Db,
    private readonly secrets: Secrets,
  ) {}

  #read(ws: string): McpServerStored[] {
    const row = this.db.select().from(settings).where(eq(settings.key, keyFor(ws))).get();
    return Array.isArray(row?.value) ? (row.value as McpServerStored[]) : [];
  }

  #write(ws: string, list: McpServerStored[]): void {
    this.db
      .insert(settings)
      .values({ key: keyFor(ws), value: list })
      .onConflictDoUpdate({ target: settings.key, set: { value: list } })
      .run();
  }

  getMemberAllowlist(): string[] {
    const row = this.db.select().from(settings).where(eq(settings.key, ALLOWLIST_KEY)).get();
    return Array.isArray(row?.value) ? (row.value as string[]) : [];
  }

  setMemberAllowlist(urls: string[]): string[] {
    const clean = urls.map((u) => u.trim()).filter(Boolean).slice(0, 100);
    this.db
      .insert(settings)
      .values({ key: ALLOWLIST_KEY, value: clean })
      .onConflictDoUpdate({ target: settings.key, set: { value: clean } })
      .run();
    return clean;
  }

  #toPublic(s: McpServerStored): McpServerPublic {
    return {
      id: s.id,
      name: s.name,
      transport: s.transport,
      ...(s.url ? { url: s.url } : {}),
      ...(s.command ? { command: s.command } : {}),
      ...(s.args?.length ? { args: s.args } : {}),
      header_keys: s.header_keys ?? [],
      enabled: s.enabled,
    };
  }

  list(ws: string): McpServerPublic[] {
    return this.#read(ws).map((s) => this.#toPublic(s));
  }

  upsert(ws: string, raw: unknown): McpServerPublic {
    const input = McpServerInput.parse(raw);
    const isMemberRoom = restrictedWorkspace(this.db, ws);

    if (input.transport === "stdio") {
      if (isMemberRoom) {
        throw new HttpError(403, "stdio MCP servers are only allowed in the owner's private rooms");
      }
      if (!input.command) throw new HttpError(400, "stdio MCP server requires command");
    } else {
      if (!input.url) throw new HttpError(400, "http MCP server requires url");
      if (isMemberRoom) {
        const allowed = this.getMemberAllowlist();
        const ok = allowed.some((prefix) => input.url!.startsWith(prefix));
        if (!ok) {
          throw new HttpError(403, "this MCP URL is not on the owner's member allowlist");
        }
      }
    }

    const list = this.#read(ws);
    const id = input.id ?? newId("mcp").slice(0, 18);
    const existing = list.find((s) => s.id === id);

    let headersEnc = existing?.headers_enc ?? null;
    let headerKeys = existing?.header_keys ?? [];
    if (input.headers !== undefined) {
      const entries = Object.entries(input.headers).filter(([, v]) => v.trim().length > 0);
      headersEnc = entries.length ? this.secrets.encrypt(JSON.stringify(Object.fromEntries(entries))) : null;
      headerKeys = entries.map(([k]) => k);
    }

    const record: McpServerStored = {
      id,
      name: input.name,
      transport: input.transport,
      ...(input.url ? { url: input.url } : {}),
      ...(input.command ? { command: input.command } : {}),
      ...(input.args?.length ? { args: input.args } : {}),
      headers_enc: headersEnc,
      header_keys: headerKeys,
      enabled: input.enabled,
    };

    const next = existing ? list.map((s) => (s.id === id ? record : s)) : [...list, record];
    this.#write(ws, next);
    return this.#toPublic(record);
  }

  remove(ws: string, id: string): void {
    const list = this.#read(ws);
    if (!list.some((s) => s.id === id)) throw new HttpError(404, "MCP server not found");
    this.#write(
      ws,
      list.filter((s) => s.id !== id),
    );
  }

  #decryptHeaders(s: McpServerStored): Record<string, string> {
    if (!s.headers_enc) return {};
    try {
      return JSON.parse(this.secrets.decrypt(s.headers_enc)) as Record<string, string>;
    } catch {
      return {};
    }
  }

  async test(ws: string, id: string): Promise<{ ok: boolean; tools: { name: string; description?: string }[]; error?: string }> {
    const s = this.#read(ws).find((x) => x.id === id);
    if (!s) throw new HttpError(404, "MCP server not found");
    if (s.transport !== "http" || !s.url) {
      return { ok: true, tools: [], error: "stdio servers are tested on the runner PC during a run" };
    }
    try {
      const client = new McpHttpClient(s.url, this.#decryptHeaders(s));
      const tools = await client.listTools();
      return { ok: true, tools: tools.map((t) => ({ name: t.name, description: t.description })) };
    } catch (err) {
      return { ok: false, tools: [], error: (err as Error).message };
    }
  }

  /** Resolve enabled MCP servers + decrypted headers for `run.assign` (memory-only on runner). */
  forAgent(ws: string, config: AgentConfig): McpServerRuntime[] {
    const bindings = config.mcp ?? [];
    if (!bindings.length) return [];
    const stored = this.#read(ws);
    const out: McpServerRuntime[] = [];
    for (const b of bindings) {
      const s = stored.find((x) => x.id === b.server_id && x.enabled);
      if (!s) continue;
      out.push({
        id: s.id,
        name: s.name,
        transport: s.transport,
        ...(s.url ? { url: s.url } : {}),
        ...(s.command ? { command: s.command } : {}),
        ...(s.args?.length ? { args: s.args } : {}),
        headers: this.#decryptHeaders(s),
        tools: b.tools,
        safe_tools: b.safe_tools ?? [],
      });
    }
    return out;
  }
}
