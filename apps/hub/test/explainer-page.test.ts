import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { WebPost } from "@agent-office/shared";
import { agents, contentDrafts, events, jobs, projects, providers, runners, runs } from "../src/db/schema.ts";
import { importExplainerResearch, listExplainerRequests, startExplainerRequest, verifyResearchSources } from "../src/explainerRequests.ts";
import { createTestEnv, type TestEnv } from "./helpers.ts";

let env: TestEnv;
let fakeSite: ReturnType<typeof Bun.serve>;
let fetchCounts: Record<string, number> = {};
let baseUrl = "";
let cikguId = "";

beforeAll(async () => {
  env = await createTestEnv();
  const db = env.hub.hub.db;

  // Configure a mock provider so createJob passes provider checks
  if (!db.select().from(providers).where(eq(providers.slug, "mock-llm")).get()) {
    db.insert(providers)
      .values({
        id: "prv_mock_081",
        workspace_id: "owner",
        slug: "mock-llm",
        name: "Mock LLM",
        kind: "openai_compatible",
        base_url: "http://127.0.0.1:1",
        enabled: true,
        created_at: new Date().toISOString(),
      })
      .run();
  }
  // Insert a dummy runner row and project row for seeded runs & drafts
  db.insert(runners)
    .values({
      id: "rnr_081",
      name: "test-runner",
      token_hash: "hash_081",
      created_at: new Date().toISOString(),
    })
    .run();
  db.insert(projects)
    .values({
      id: "prj_081",
      workspace_id: "owner",
      name: "Test Project",
      slug: "test-project-081",
    })
    .run();

  // Ensure an enabled agent with save_script_draft exists (cikgu-tech is seeded by createTestEnv)
  const existing = db.select().from(agents).where(eq(agents.slug, "cikgu-tech")).get();
  if (!existing) throw new Error("seeded cikgu-tech agent missing");
  cikguId = existing.id;
  db.update(agents)
    .set({
      enabled: true,
      provider: "mock-llm",
      model: "test-model",
      tools: [...new Set([...existing.tools, "save_script_draft"])],
    })
    .where(eq(agents.id, existing.id))
    .run();

  fakeSite = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      const path = new URL(req.url).pathname;
      fetchCounts[path] = (fetchCounts[path] ?? 0) + 1;
      if (path === "/page-ok-1") {
        return new Response(
          "<html><body><article><p>Jabatan Meteorologi merekodkan 145 mm hujan dalam tempoh 24 jam di Klang semalam.</p>" +
            "<p>Sebanyak 12 pusat pemindahan sementara telah dibuka setakat pagi ini.</p></article></body></html>",
          { headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }
      if (path === "/page-ok-2") {
        return new Response(
          "<html><body><main><p>NADMA mengesahkan seramai 3,420 mangsa banjir dipindahkan di Selangor.</p></main></body></html>",
          { headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }
      if (path === "/page-no-quote") {
        return new Response("<html><body><p>Cuaca di Lembah Klang diramal mendung sepanjang minggu ini dengan 99 peratus kelembapan.</p></body></html>", {
          headers: { "content-type": "text/html" },
        });
      }
      if (path === "/page-no-number") {
        return new Response(
          "<html><body><p>Kerajaan negeri memperuntukkan dana tambahan bagi projek tebatan banjir segera.</p></body></html>",
          { headers: { "content-type": "text/html" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    },
  });
  baseUrl = `http://127.0.0.1:${fakeSite.port}`;
});

afterAll(async () => {
  fakeSite?.stop(true);
  await env.close();
});

describe("Task 081: Video Infografik hub endpoints", () => {
  test("import verifies facts against fake HTTP server, caches URLs, and includes only verified facts in brief", async () => {
    const db = env.hub.hub.db;
    fetchCounts = {};
    const payload = {
      topic: "Kenapa Selangor selalu banjir?",
      researched_at: "2026-12-05",
      fact_sheet: [
        {
          claim: "Hujan lebat di Klang",
          value: "145 mm",
          source_url: `${baseUrl}/page-ok-1`,
          title: "Laporan MetMalaysia",
          published_at: "2026-12-05",
          quote: "Jabatan Meteorologi merekodkan 145 mm hujan dalam tempoh 24 jam di Klang",
          source_type: "rasmi",
        },
        {
          claim: "Pusat pemindahan sementara dibuka",
          value: "12 PPS",
          source_url: `${baseUrl}/page-ok-1`, // same URL — should be cached!
          title: "Laporan MetMalaysia",
          published_at: "2026-12-05",
          quote: "Sebanyak 12 pusat pemindahan sementara telah dibuka",
          source_type: "rasmi",
        },
        {
          claim: "Jumlah mangsa banjir Selangor",
          value: "3,420 mangsa",
          source_url: `${baseUrl}/page-ok-2`,
          title: "Kenyataan NADMA",
          published_at: "2026-12-05",
          quote: "seramai 3,420 mangsa banjir dipindahkan di Selangor",
          source_type: "rasmi",
        },
        {
          claim: "Fakta tanpa petikan tepat",
          value: "99%",
          source_url: `${baseUrl}/page-no-quote`,
          title: "Berita Cuaca",
          published_at: "2026-12-05",
          quote: "Ayat ini langsung tiada dalam halaman web",
          source_type: "berita",
        },
        {
          claim: "Peruntukan tebatan banjir",
          value: "RM 500 juta",
          source_url: `${baseUrl}/page-no-number`,
          title: "Berita Negeri",
          published_at: "2026-12-05",
          quote: "Kerajaan negeri memperuntukkan dana tambahan bagi projek tebatan banjir segera",
          source_type: "berita",
        },
        {
          claim: "Halaman 404",
          value: "404",
          source_url: `${baseUrl}/missing-page`,
          title: "Tiada",
          published_at: "2026-12-05",
          quote: "apa-apa",
          source_type: "berita",
        },
      ],
      hook_ideas: ["145 mm hujan dalam sehari — patutlah Klang tenggelam!"],
      causes: [{ cause: "Hujan luar biasa + sistem saliran terhad", fact_refs: [0] }],
      tips_for_public: ["Semak amaran di publicinfobanjir.water.gov.my"],
    };

    const res = await importExplainerResearch(
      env.hub.hub,
      "owner",
      { text: "```json\n" + JSON.stringify(payload) + "\n```", length_s: 60 },
      { allowPrivateForTest: true },
    );

    expect(res.status).toBe(201);
    if (res.status !== 201) return;
    expect(res.body.verified).toBe(3);
    expect(res.body.failed).toHaveLength(3);
    expect(res.body.failed.find((f) => f.index === 3)?.reason).toBe("quote not found");
    expect(res.body.failed.find((f) => f.index === 4)?.reason).toBe("number not found");
    expect(res.body.failed.find((f) => f.index === 5)?.reason).toContain("page not reachable");

    // URL cache check: /page-ok-1 was referenced by 2 facts but fetched only once
    expect(fetchCounts["/page-ok-1"]).toBe(1);
    expect(fetchCounts["/page-ok-2"]).toBe(1);

    const job = db.select().from(jobs).where(eq(jobs.id, res.body.job_id)).get();
    expect(job).toBeDefined();
    expect(job!.type).toBe("explainer_daily");
    const brief = String(job!.input.text ?? "");
    // Verified facts appear in brief; unverified facts MUST NOT appear
    expect(brief).toContain("145 mm");
    expect(brief).toContain("3,420 mangsa");
    expect(brief).not.toContain("RM 500 juta");
    expect(brief).not.toContain("Fakta tanpa petikan tepat");
    expect(brief).not.toContain("Halaman 404");
  });

  test("private/LAN addresses are refused by default via HTTP POST /api/explainer/import (422, no job)", async () => {
    const db = env.hub.hub.db;
    const beforeCount = db.select().from(jobs).where(eq(jobs.type, "explainer_daily")).all().length;
    const paste = JSON.stringify({
      topic: "Ujian SSRF",
      fact_sheet: [
        {
          claim: "Localhost",
          value: "145 mm",
          source_url: `${baseUrl}/page-ok-1`,
          quote: "Jabatan Meteorologi merekodkan 145 mm hujan",
        },
        {
          claim: "LAN IP",
          value: "100",
          source_url: "http://192.168.1.1/status",
          quote: "status 100",
        },
      ],
    });

    const resp = await env.api<{ verified: number; failed: Array<{ reason: string }> }>("/api/explainer/import", {
      method: "POST",
      body: { text: paste, length_s: 60 },
    });
    expect(resp.status).toBe(422);
    expect(resp.body.verified).toBe(0);
    expect(resp.body.failed).toHaveLength(2);
    expect(resp.body.failed[0]!.reason).toContain("private address refused");
    expect(resp.body.failed[1]!.reason).toContain("private address refused");

    const afterCount = db.select().from(jobs).where(eq(jobs.type, "explainer_daily")).all().length;
    expect(afterCount).toBe(beforeCount);
  });

  test("fewer than 2 verified facts returns 422 and creates no job", async () => {
    const db = env.hub.hub.db;
    const beforeCount = db.select().from(jobs).where(eq(jobs.type, "explainer_daily")).all().length;
    const paste = JSON.stringify({
      topic: "Hanya satu fakta sah",
      fact_sheet: [
        {
          claim: "Satu sahaja sah",
          value: "145 mm",
          source_url: `${baseUrl}/page-ok-1`,
          quote: "Jabatan Meteorologi merekodkan 145 mm hujan",
        },
        {
          claim: "Tiada angka",
          value: "RM 500 juta",
          source_url: `${baseUrl}/page-no-number`,
          quote: "Kerajaan negeri memperuntukkan dana tambahan",
        },
      ],
    });

    const res = await importExplainerResearch(env.hub.hub, "owner", { text: paste, length_s: 60 }, { allowPrivateForTest: true });
    expect(res.status).toBe(422);
    expect(res.body.verified).toBe(1);
    const afterCount = db.select().from(jobs).where(eq(jobs.type, "explainer_daily")).all().length;
    expect(afterCount).toBe(beforeCount);
  });

  test("POST /api/explainer/start creates explainer_daily job with brief and validates topic vs trending", async () => {
    const db = env.hub.hub.db;

    // Neither topic nor trending -> 400
    const bad1 = await env.api("/api/explainer/start", {
      method: "POST",
      body: { length_s: 60 },
    });
    expect(bad1.status).toBe(400);

    // Both topic and trending -> 400
    const bad2 = await env.api("/api/explainer/start", {
      method: "POST",
      body: { topic: "Banjir Selangor", trending: true, length_s: 60 },
    });
    expect(bad2.status).toBe(400);

    // Valid topic -> 201
    const okTopic = await env.api<{ job_id: string }>("/api/explainer/start", {
      method: "POST",
      body: { topic: "Kenapa bil elektrik naik?", length_s: 90, style: "2d", notes: "Fokus tarif TNB" },
    });
    expect(okTopic.status).toBe(201);
    const job = db.select().from(jobs).where(eq(jobs.id, okTopic.body.job_id)).get();
    expect(job).toBeDefined();
    expect(job!.type).toBe("explainer_daily");
    expect(String(job!.input.text)).toContain("Kenapa bil elektrik naik?");
    expect(String(job!.input.text)).toContain("met.gov.my");
    expect(String(job!.input.text)).toContain("save_script_draft");
    expect(job!.input.thread_id).toBeUndefined();

    // Valid trending -> 201
    const okTrending = await env.api<{ job_id: string }>("/api/explainer/start", {
      method: "POST",
      body: { trending: true, length_s: 30, style: "2d" },
    });
    expect(okTrending.status).toBe(201);
    const tJob = db.select().from(jobs).where(eq(jobs.id, okTrending.body.job_id)).get();
    expect(String(tJob!.input.text)).toContain("7 hari");
  });

  test("room isolation: another room cannot see owner's explainer requests or start with owner's unshared agent", async () => {
    const ownerList = listExplainerRequests(env.hub.hub, "owner");
    expect(ownerList.length).toBeGreaterThan(0);

    // Another room cannot see owner's explainer requests
    const otherList = listExplainerRequests(env.hub.hub, "mem_room_other");
    expect(otherList).toHaveLength(0);

    // Another room cannot start using owner's unshared cikgu-tech agent (throws 409)
    expect(() => startExplainerRequest(env.hub.hub, "mem_room_other", { topic: "Cuba lintas bilik", length_s: 60 })).toThrow();
  });

  test("GET /api/explainer/requests derives every step accurately (research, script_review, rendering, video_review, done, failed, stopped)", async () => {
    const db = env.hub.hub.db;
    const now = new Date().toISOString();

    const makeJob = (id: string, title: string, status: "queued" | "running" | "done" | "failed" | "cancelled") => {
      db.insert(jobs)
        .values({
          id,
          workspace_id: "owner",
          agent_id: cikguId,
          project_id: null,
          type: "explainer_daily",
          title,
          input: { text: "brief", explainer_request: { mode: "auto", topic: title, length_s: 60, style: "2d" } },
          trigger: "manual",
          status,
          created_at: now,
        })
        .run();
    };

    const makeRun = (id: string, jobId: string, status: "running" | "done" | "failed" | "cancelled", error: string | null = null) => {
      db.insert(runs)
        .values({
          id,
          job_id: jobId,
          agent_id: cikguId,
          runner_id: "rnr_081",
          status,
          started_at: now,
          ended_at: status === "running" ? null : now,
        })
        .run();
      if (error && (status === "failed" || status === "cancelled")) {
        db.insert(events)
          .values({
            ts: now,
            type: status === "cancelled" ? "job.cancelled" : "run.failed",
            agent_id: cikguId,
            run_id: id,
            payload: status === "cancelled" ? { job_id: jobId, reason: error } : { job_id: jobId, error },
          })
          .run();
      }
    };

    // 1. research (queued)
    makeJob("job_081_research", "Topik Research", "queued");

    // 2. script_review (pending video_script draft)
    makeJob("job_081_script", "Topik Skrip Pending", "done");
    makeRun("run_081_script", "job_081_script", "done");
    db.insert(contentDrafts)
      .values({
        id: "drf_081_script",
        workspace_id: "owner",
        project_id: "prj_081",
        agent_id: cikguId,
        run_id: "run_081_script",
        platform: "tiktok",
        kind: "video_script",
        title: "Topik Skrip Pending",
        body: "Skrip body",
        original_body: "Skrip body",
        status: "draft",
        meta: WebPost.parse({ post_type: "social", explainer_job_id: "job_081_script" }),
        created_at: now,
      })
      .run();

    // 3. rendering (approved video_script + running explainer_video job)
    makeJob("job_081_render", "Topik Rendering", "done");
    makeRun("run_081_render_s", "job_081_render", "done");
    db.insert(jobs)
      .values({
        id: "job_081_evid",
        workspace_id: "owner",
        agent_id: cikguId,
        project_id: null,
        type: "explainer_video",
        title: "Render Topik Rendering",
        input: { script_draft_id: "drf_081_render_s" },
        trigger: "manual",
        status: "running",
        created_at: now,
      })
      .run();
    makeRun("run_081_evid", "job_081_evid", "running");
    db.insert(contentDrafts)
      .values({
        id: "drf_081_render_s",
        workspace_id: "owner",
        project_id: "prj_081",
        agent_id: cikguId,
        run_id: "run_081_render_s",
        platform: "tiktok",
        kind: "video_script",
        title: "Topik Rendering",
        body: "Skrip",
        original_body: "Skrip",
        status: "approved",
        meta: WebPost.parse({ post_type: "social", explainer_job_id: "job_081_render", render_job_id: "job_081_evid" }),
        created_at: now,
      })
      .run();

    // 4. video_review (pending video draft)
    makeJob("job_081_vidrev", "Topik Video Review", "done");
    makeRun("run_081_vidrev_s", "job_081_vidrev", "done");
    db.insert(contentDrafts)
      .values({
        id: "drf_081_vidrev_s",
        workspace_id: "owner",
        project_id: "prj_081",
        agent_id: cikguId,
        run_id: "run_081_vidrev_s",
        platform: "tiktok",
        kind: "video_script",
        title: "Topik Video Review",
        body: "Skrip",
        original_body: "Skrip",
        status: "approved",
        meta: WebPost.parse({ post_type: "social", explainer_job_id: "job_081_vidrev" }),
        created_at: now,
      })
      .run();
    db.insert(contentDrafts)
      .values({
        id: "drf_081_vidrev_v",
        workspace_id: "owner",
        project_id: "prj_081",
        agent_id: cikguId,
        run_id: "run_081_vidrev_s",
        platform: "tiktok",
        kind: "video",
        title: "Topik Video Review",
        body: "Kapsyen video",
        original_body: "Kapsyen video",
        status: "draft",
        meta: WebPost.parse({ post_type: "social", script_draft_id: "drf_081_vidrev_s", video_upload_id: "upl_test_1" }),
        created_at: now,
      })
      .run();

    // 5. done (approved video draft)
    makeJob("job_081_done", "Topik Siap", "done");
    makeRun("run_081_done_s", "job_081_done", "done");
    db.insert(contentDrafts)
      .values({
        id: "drf_081_done_s",
        workspace_id: "owner",
        project_id: "prj_081",
        agent_id: cikguId,
        run_id: "run_081_done_s",
        platform: "tiktok",
        kind: "video_script",
        title: "Topik Siap",
        body: "Skrip",
        original_body: "Skrip",
        status: "approved",
        meta: WebPost.parse({ post_type: "social", explainer_job_id: "job_081_done" }),
        created_at: now,
      })
      .run();
    db.insert(contentDrafts)
      .values({
        id: "drf_081_done_v",
        workspace_id: "owner",
        project_id: "prj_081",
        agent_id: cikguId,
        run_id: "run_081_done_s",
        platform: "tiktok",
        kind: "video",
        title: "Topik Siap",
        body: "Kapsyen siap",
        original_body: "Kapsyen siap",
        status: "approved",
        meta: WebPost.parse({ post_type: "social", script_draft_id: "drf_081_done_s", video_upload_id: "upl_test_2" }),
        created_at: now,
      })
      .run();

    // 6. failed (with run error)
    makeJob("job_081_failed", "Topik Gagal", "failed");
    makeRun("run_081_failed", "job_081_failed", "failed", "Provider timeout 504");

    // 7. stopped (token/time limit)
    makeJob("job_081_stopped", "Topik Dihentikan", "cancelled");
    makeRun("run_081_stopped", "job_081_stopped", "cancelled", "stopped: the run went over its time limit (20 min).");

    const resp = await env.api<{
      requests: Array<{
        job_id: string;
        step: string;
        error: string | null;
        script_draft_id: string | null;
        video_draft_id: string | null;
        run_id: string | null;
      }>;
    }>("/api/explainer/requests");
    expect(resp.status).toBe(200);

    const byId = new Map(resp.body.requests.map((r) => [r.job_id, r]));
    expect(byId.get("job_081_research")?.step).toBe("research");
    expect(byId.get("job_081_script")?.step).toBe("script_review");
    expect(byId.get("job_081_script")?.script_draft_id).toBe("drf_081_script");
    expect(byId.get("job_081_render")?.step).toBe("rendering");
    expect(byId.get("job_081_render")?.run_id).toBe("run_081_evid");
    expect(byId.get("job_081_vidrev")?.step).toBe("video_review");
    expect(byId.get("job_081_vidrev")?.video_draft_id).toBe("drf_081_vidrev_v");
    expect(byId.get("job_081_done")?.step).toBe("done");
    expect(byId.get("job_081_failed")?.step).toBe("failed");
    expect(byId.get("job_081_failed")?.error).toContain("Provider timeout 504");
    expect(byId.get("job_081_stopped")?.step).toBe("stopped");
    expect(byId.get("job_081_stopped")?.error).toContain("time limit");
  });

  test("verifyResearchSources direct unit check refuses loopback when allowPrivateForTest is false", async () => {
    const out = await verifyResearchSources({
      topic: "Test",
      fact_sheet: [
        { claim: "A", value: "1", source_url: `${baseUrl}/page-ok-1`, quote: "145 mm", verified: false },
      ],
      causes: [],
      timeline: [],
      specs: [],
      benchmarks: [],
      mechanisms: [],
      caveats: [],
      conflicts: [],
      opinions: [],
      hook_ideas: [],
      tips_for_public: [],
      gaps: [],
    });
    expect(out.verified).toBe(0);
    expect(out.failed[0]?.reason).toContain("private address refused");
  });
});
