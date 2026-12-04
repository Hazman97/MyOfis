import { z } from "zod";
import { ToolDenied, defineTool, type ToolContext } from "./types.ts";

const needGmail = (ctx: ToolContext) => {
  if (!ctx.gmail) throw new ToolDenied("Gmail bridge is not available in this run");
  return ctx.gmail;
};

/**
 * Gmail tools for Setiausaha (Task 055).
 * Routed through hub `POST /api/runner/gmail` (room-scoped, owner rooms only).
 * There is intentionally NO tool that sends email directly; replies only create drafts.
 */

export const emailReadTool = defineTool({
  name: "email_read",
  description: "Read a Gmail message by id (returns headers, attachments list, and UNTRUSTED body <= 20 KB with injection flags).",
  category: "read_docs",
  input: z.object({ id: z.string().min(1).max(128) }),
  risk: () => "safe",
  describe: (i) => `read email ${i.id}`,
  async execute(i, ctx: ToolContext) {
    const data = await needGmail(ctx)("read", { id: i.id });
    return { ok: true, summary: `read email ${i.id}`, output: data };
  },
});

export const emailSearchTool = defineTool({
  name: "email_search",
  description: "Search Gmail messages using Gmail search query syntax (max <= 20).",
  category: "search",
  input: z.object({
    query: z.string().min(1).max(300),
    max: z.number().int().min(1).max(20).default(10),
  }),
  risk: () => "safe",
  describe: (i) => `search email "${i.query}"`,
  async execute(i, ctx: ToolContext) {
    const data = await needGmail(ctx)("search", { query: i.query, max: i.max });
    return { ok: true, summary: `searched email "${i.query}"`, output: data };
  },
});

export const emailLabelTool = defineTool({
  name: "email_label",
  description:
    "Add or remove MyOfis/* labels on a Gmail message (created on demand: MyOfis/Penting, MyOfis/Pelanggan, MyOfis/Invois, MyOfis/Promosi, MyOfis/Spam-ish, MyOfis/Perlu balas). Labels outside MyOfis/ are refused.",
  category: "write",
  input: z.object({
    id: z.string().min(1).max(128),
    add: z.array(z.string().min(1).max(80)).max(10).default([]),
    remove: z.array(z.string().min(1).max(80)).max(10).default([]),
  }),
  risk: () => "safe",
  describe: (i) => `label email ${i.id} (+${i.add.join(",")} -${i.remove.join(",")})`,
  async execute(i, ctx: ToolContext) {
    const data = await needGmail(ctx)("label", { id: i.id, add: i.add, remove: i.remove });
    return { ok: true, summary: `labelled email ${i.id}`, output: data };
  },
});

export const emailDraftReplyTool = defineTool({
  name: "email_draft_reply",
  description:
    "Create a Gmail reply draft AND a MyOfis approval draft for an email thread. Nothing is sent until the owner approves. Cannot add recipients beyond the original sender.",
  category: "write",
  input: z.object({
    id: z.string().min(1).max(128),
    body: z.string().trim().min(1).max(10_000),
    tone: z.string().max(80).optional(),
  }),
  risk: () => "safe",
  describe: (i) => `draft email reply for ${i.id}`,
  async execute(i, ctx: ToolContext) {
    const data = await needGmail(ctx)("draft_reply", { id: i.id, body: i.body, tone: i.tone });
    return { ok: true, summary: `drafted reply for ${i.id} (waiting owner approval)`, output: data };
  },
});

export const GMAIL_TOOLS = [emailReadTool, emailSearchTool, emailLabelTool, emailDraftReplyTool];
