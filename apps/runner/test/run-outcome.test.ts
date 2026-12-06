import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentConfig, type RunAssignment, type RunnerEventBody } from "@agent-office/shared";
import { aiSdkRuntime } from "../src/runtimes/aiSdk.ts";
import { RunError, type RunContext } from "../src/runtimes/types.ts";

describe("Task 085 Part A: aiSdkRuntime honest run outcomes", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function makeCtx(opts: {
    script: ({ text: string } | { tool: string; input: Record<string, unknown> })[];
    max_steps?: number;
    max_run_tokens?: number;
    budget_left_tokens?: number | null;
    tools?: string[];
  }): { ctx: RunContext; events: RunnerEventBody[] } {
    const workspace = mkdtempSync(join(tmpdir(), "myofis-085-outcome-"));
    dirs.push(workspace);
    const events: RunnerEventBody[] = [];
    const assignment: RunAssignment = {
      run_id: "run_test_085",
      job: {
        id: "job_test_085",
        type: "task",
        title: "Test outcome",
        input: { text: "Do the test", script: opts.script },
        project_id: null,
      },
      agent: {
        id: "agt_test",
        slug: "tester",
        name: "Tester",
        model: "mock-script",
        system_prompt: "You are a test agent.",
        tools: opts.tools ?? ["read_file"],
        config: AgentConfig.parse({
          max_steps: opts.max_steps ?? 5,
          max_run_tokens: opts.max_run_tokens ?? 100_000,
        }),
        permission_level: "safe",
      },
      provider: { slug: "mock", kind: "mock", base_url: null, api_key: null, models: [] },
      gitea: null,
      projects: [],
      handoff_targets: [],
      project_context: null,
      budget_left_tokens: opts.budget_left_tokens ?? null,
      memory: { memory: [], user: [] },
      memory_write_approval: false,
      skills: [],
      mcp_servers: [],
    };
    const ctx: RunContext = {
      assignment,
      workspace,
      signal: new AbortController().signal,
      emit: (e) => events.push(e),
      requestApproval: async () => true,
      handoff: () => {},
      uploadArtifact: async () => "",
      saveDraft: async () => ({ ok: true }),
      addFeatureNote: () => {},
      saveMemory: () => {},
      proposeSkill: () => {},
      searchSessions: async () => [],
      webSearch: async () => [],
      fetchUpload: async () => new Uint8Array(),
      downloadUpload: async () => {},
      uploadVideo: async () => ({ id: "up1", size: 1 }),
      projectData: async () => ({}),
      videoData: async () => ({}),
      clipAttach: async () => ({ id: "up1", name: "a.mp4", content_type: "video/mp4", number: 1 }),
      siteData: async () => ({}),
      webPost: async () => ({}),
      gmail: async () => ({}),
      consult: async () => ({ ok: true, answer: "ok" }),
      baselineDir: null,
      tts: async () => null,
    };
    return { ctx, events };
  }

  test("normal finish -> outcome: completed", async () => {
    const { ctx } = makeCtx({ script: [{ text: "Siap sepenuhnya." }], max_steps: 5 });
    const res = await aiSdkRuntime.execute(ctx);
    expect(res.outcome).toBe("completed");
  });

  test("tiny max_steps -> outcome: step_limit", async () => {
    const { ctx } = makeCtx({
      script: [
        { tool: "read_file", input: { path: "a.txt" } },
        { tool: "read_file", input: { path: "b.txt" } },
        { tool: "read_file", input: { path: "c.txt" } },
      ],
      max_steps: 2,
    });
    const res = await aiSdkRuntime.execute(ctx);
    expect(res.outcome).toBe("step_limit");
  });

  test("tiny max_run_tokens / budget_left_tokens -> outcome: token_limit", async () => {
    const { ctx } = makeCtx({
      script: [
        { tool: "read_file", input: { path: "a.txt" } },
        { text: "Still working..." },
      ],
      max_steps: 10,
      budget_left_tokens: 15, // scripted step uses 20+10 = 30 tokens > 15
    });
    const res = await aiSdkRuntime.execute(ctx);
    expect(res.outcome).toBe("token_limit");
  });

  test("repeating identical tool call 3 times -> throws RunError with outcome: stuck", async () => {
    const same = { tool: "read_file", input: { path: "same.txt" } };
    const { ctx } = makeCtx({
      script: [same, same, same, same],
      max_steps: 10,
    });
    let caught: unknown;
    try {
      await aiSdkRuntime.execute(ctx);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(RunError);
    expect((caught as RunError).tokens.outcome).toBe("stuck");
  });

  test("085-review M1: text in step 1 followed by 3 failing tool calls -> outcome: stuck (not completed)", async () => {
    const { ctx } = makeCtx({
      script: [
        { text: "Mula menyemak fail...", tool: "read_file", input: { path: "a.txt" } },
        { tool: "unknown_tool_1", input: {} },
        { tool: "unknown_tool_2", input: {} },
        { tool: "unknown_tool_3", input: {} },
      ],
      max_steps: 10,
    });
    const res = await aiSdkRuntime.execute(ctx);
    expect(res.outcome).toBe("stuck");
  });
});
