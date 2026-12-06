import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { WebPost } from "@agent-office/shared";
import { agents, contentDrafts, events, jobs, projects, providers, runners, runs } from "../src/db/schema.ts";
import { importExplainerResearch, listExplainerRequests, retryExplainerRequest, startExplainerRequest, verifyResearchSources } from "../src/explainerRequests.ts";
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
      if (path === "/miti-press.pdf") {
        const pdfText = "MITI mengesahkan pelaburan pusat data bernilai RM20 bilion di Johor.";
        const escaped = pdfText.replace(/([()\\])/g, "\\$1");
        const stream = `BT /F1 12 Tf 50 700 Td (${escaped}) Tj ET`;
        const objs = [
          "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
          "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
          "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
          `4 0 obj << /Length ${Buffer.byteLength(stream)} >> stream\n${stream}\nendstream endobj\n`,
          "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
        ];
        let body = "%PDF-1.4\n";
        const offsets = [0];
        for (const o of objs) {
          offsets.push(Buffer.byteLength(body));
          body += o;
        }
        const xrefPos = Buffer.byteLength(body);
        body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
        for (let i = 1; i < offsets.length; i++) {
          body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
        }
        body += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
        return new Response(Buffer.from(body, "latin1"), {
          headers: { "content-type": "application/pdf" },
        });
      }
      if (path === "/bh-article") {
        const bhHtml = `<!doctype html><html><head>
          <meta property="og:description" content="YTL Power dan Nvidia membina infrastruktur AI 500 megawatt di Kulai." />
          <script>window.__NUXT__={"body":"&lt;p&gt;Projek pusat data AI 500 megawatt di Kulai dijangka siap menjelang 2027.&lt;\\/p&gt;"};</script>
        </head><body><div id="app">Memuatkan artikel...</div></body></html>`;
        return new Response(bhHtml, { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      if (path === "/binary.png") {
        return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), {
          headers: { "content-type": "image/png" },
        });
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

  test("R1 & R2 & R5: verifies official PDF via unpdf, BH-style script JSON + og:description, refuses binary PNG, and enforces RESEARCH_LENGTHS", async () => {
    const paste = JSON.stringify({
      topic: "Pelaburan Nvidia di Malaysia",
      fact_sheet: [
        {
          claim: "Pelaburan MITI RM20 bilion",
          value: "RM20 bilion",
          source_url: `${baseUrl}/miti-press.pdf`,
          title: "Siaran Media MITI",
          quote: "MITI mengesahkan pelaburan pusat data bernilai RM20 bilion di Johor",
        },
        {
          claim: "Infrastruktur AI 500 megawatt (BH script body)",
          value: "500 megawatt",
          source_url: `${baseUrl}/bh-article`,
          title: "Berita Harian",
          quote: "Projek pusat data AI 500 megawatt di Kulai dijangka siap menjelang 2027",
        },
        {
          claim: "BH og:description",
          value: "500 megawatt",
          source_url: `${baseUrl}/bh-article`,
          title: "Berita Harian",
          quote: "YTL Power dan Nvidia membina infrastruktur AI 500 megawatt di Kulai",
        },
        {
          claim: "BH quote tiada",
          value: "500 megawatt",
          source_url: `${baseUrl}/bh-article`,
          title: "Berita Harian",
          quote: "ayat ini langsung tiada dalam berita harian",
        },
        {
          claim: "Binary PNG refused",
          value: "100",
          source_url: `${baseUrl}/binary.png`,
          title: "PNG",
          quote: "PNG",
        },
      ],
    });

    // R5: length_s: 30 is refused on /import (only RESEARCH_LENGTHS 45/60/75/90 allowed)
    await expect(
      importExplainerResearch(env.hub.hub, "owner", { text: paste, length_s: 30 }, { allowPrivateForTest: true }),
    ).rejects.toThrow();

    const res = await importExplainerResearch(env.hub.hub, "owner", { text: paste, length_s: 75 }, { allowPrivateForTest: true });
    expect(res.status).toBe(201);
    if (res.status !== 201) return;
    expect(res.body.verified).toBe(3); // PDF + BH script body + BH og:description
    expect(res.body.failed).toHaveLength(2);
    expect(res.body.failed.find((f) => f.index === 3)?.reason).toBe("quote not found");
    expect(res.body.failed.find((f) => f.index === 4)?.reason).toBe("page not reachable");
  });

  test("R3 & R4: reject-with-comment carries verified research & groups on one card with round 2 (round 3 refusal -> failed); retry copies research & refuses other room", async () => {
    const db = env.hub.hub.db;
    const paste = JSON.stringify({
      topic: "R3 R4 Ujian Rantaian",
      fact_sheet: [
        {
          claim: "Hujan lebat 145 mm",
          value: "145 mm",
          source_url: `${baseUrl}/page-ok-1`,
          quote: "Jabatan Meteorologi merekodkan 145 mm hujan dalam tempoh 24 jam di Klang",
        },
        {
          claim: "Mangsa banjir 3,420",
          value: "3,420",
          source_url: `${baseUrl}/page-ok-2`,
          quote: "seramai 3,420 mangsa banjir dipindahkan di Selangor",
        },
        {
          claim: "Fakta gagal tidak boleh masuk semakan",
          value: "99999",
          source_url: `${baseUrl}/page-no-quote`,
          quote: "tiada langsung",
        },
      ],
    });

    const imp = await importExplainerResearch(env.hub.hub, "owner", { text: paste, length_s: 75 }, { allowPrivateForTest: true });
    expect(imp.status).toBe(201);
    if (imp.status !== 201) return;
    const rootJobId = imp.body.job_id;
    const now = new Date().toISOString();

    // Seed round 1 script draft produced by rootJobId
    db.update(jobs).set({ status: "done" }).where(eq(jobs.id, rootJobId)).run();
    db.insert(runs)
      .values({ id: "run_r3_1", job_id: rootJobId, agent_id: cikguId, runner_id: "rnr_081", status: "done", started_at: now, ended_at: now })
      .run();
    db.insert(contentDrafts)
      .values({
        id: "drf_r3_1",
        workspace_id: "owner",
        project_id: "prj_081",
        agent_id: cikguId,
        run_id: "run_r3_1",
        platform: "tiktok",
        kind: "video_script",
        title: "R3 R4 Ujian Rantaian",
        body: "Skrip pusingan 1",
        original_body: "Skrip pusingan 1",
        status: "draft",
        meta: WebPost.parse({ post_type: "social", explainer_job_id: rootJobId, script_round: 1 }),
        created_at: now,
      })
      .run();

    // Reject with feedback via existing Drafts API -> triggers reviseExplainerScript
    const rej1 = await env.api("/api/drafts/drf_r3_1/decide", {
      method: "POST",
      body: { decision: "reject", feedback: "Tukar hook supaya lebih pendek" },
    });
    expect(rej1.status).toBe(200);

    // Verify revision job carries research, verified-only brief, no-search rule, and explainer_root_job_id
    const allJobs = db.select().from(jobs).where(eq(jobs.type, "explainer_daily")).all();
    const revJob = allJobs.find((j) => j.input?.explainer_root_job_id === rootJobId && j.input?.script_round === 2);
    expect(revJob).toBeDefined();
    expect(revJob!.input.research).toBeDefined();
    const revText = String(revJob!.input.text ?? "");
    expect(revText).toContain("145 mm");
    expect(revText).toContain("3,420");
    expect(revText).not.toContain("99999");
    expect(revText).toContain("JANGAN panggil web_search");
    expect(revText).toContain("Tukar hook supaya lebih pendek");

    // GET /api/explainer/requests shows ONE card for rootJobId in `research` with round 2
    const list1 = listExplainerRequests(env.hub.hub, "owner");
    const matchingCards1 = list1.filter((c) => c.root_job_id === rootJobId);
    expect(matchingCards1).toHaveLength(1);
    expect(matchingCards1[0]!.step).toBe("research");
    expect(matchingCards1[0]!.round).toBe(2);
    expect(matchingCards1[0]!.revising).toBe(true);

    // Simulate round 3 draft rejected -> refused (no job 4), card becomes `failed` with refusal text
    const r3JobId = "job_r3_round3";
    const t3 = new Date(Date.now() + 5000).toISOString();
    db.insert(jobs)
      .values({
        id: r3JobId,
        workspace_id: "owner",
        agent_id: cikguId,
        project_id: "prj_081",
        type: "explainer_daily",
        title: "Semakan skrip (3/3): R3 R4 Ujian Rantaian",
        input: { text: "brief", explainer_root_job_id: rootJobId, script_round: 3 },
        trigger: "manual",
        status: "done",
        created_at: t3,
      })
      .run();
    db.insert(runs)
      .values({ id: "run_r3_3", job_id: r3JobId, agent_id: cikguId, runner_id: "rnr_081", status: "done", started_at: t3, ended_at: t3 })
      .run();
    db.insert(contentDrafts)
      .values({
        id: "drf_r3_3",
        workspace_id: "owner",
        project_id: "prj_081",
        agent_id: cikguId,
        run_id: "run_r3_3",
        platform: "tiktok",
        kind: "video_script",
        title: "R3 R4 Ujian Rantaian",
        body: "Skrip pusingan 3",
        original_body: "Skrip pusingan 3",
        status: "draft",
        meta: WebPost.parse({ post_type: "social", explainer_job_id: r3JobId, script_round: 3 }),
        created_at: t3,
      })
      .run();

    const rej3 = await env.api("/api/drafts/drf_r3_3/decide", {
      method: "POST",
      body: { decision: "reject", feedback: "Masih tak ok" },
    });
    expect(rej3.status).toBe(200);

    const list2 = listExplainerRequests(env.hub.hub, "owner");
    const matchingCards2 = list2.filter((c) => c.root_job_id === rootJobId);
    expect(matchingCards2).toHaveLength(1);
    expect(matchingCards2[0]!.step).toBe("failed");
    expect(matchingCards2[0]!.error).toContain("3 pusingan");

    // R4: Retry from another room -> 404
    expect(() => retryExplainerRequest(env.hub.hub, "mem_other_room", rootJobId)).toThrow();

    // R4: Retry via HTTP copies root job's research + verified-only brief + stays ONE card
    const retryResp = await env.api<{ job_id: string }>(`/api/explainer/requests/${rootJobId}/retry`, { method: "POST" });
    expect(retryResp.status).toBe(201);
    const retriedJob = db.select().from(jobs).where(eq(jobs.id, retryResp.body.job_id)).get()!;
    expect(retriedJob.input.explainer_root_job_id).toBe(rootJobId);
    expect(retriedJob.input.research).toBeDefined();
    expect(String(retriedJob.input.text)).toContain("145 mm");
    expect(String(retriedJob.input.text)).not.toContain("99999");

    const list3 = listExplainerRequests(env.hub.hub, "owner");
    expect(list3.filter((c) => c.root_job_id === rootJobId)).toHaveLength(1);
    // 081-review-2 L1: retry after round 3 carries highest script_round (3) so 3-round cap cannot be bypassed
    expect(retriedJob.input.script_round).toBe(3);
  });

  test("081-review-2 M2: reviseExplainerScript copies format and theme from root job into revision job and brief", async () => {
    const db = env.hub.hub.db;
    const paste = JSON.stringify({
      topic: "M2 Cerita Format & Tema",
      fact_sheet: [
        {
          claim: "Hujan lebat 145 mm",
          value: "145 mm",
          source_url: `${baseUrl}/page-ok-1`,
          quote: "Jabatan Meteorologi merekodkan 145 mm hujan dalam tempoh 24 jam di Klang",
        },
        {
          claim: "Mangsa banjir 3,420",
          value: "3,420",
          source_url: `${baseUrl}/page-ok-2`,
          quote: "seramai 3,420 mangsa banjir dipindahkan di Selangor",
        },
      ],
    });

    const imp = await importExplainerResearch(
      env.hub.hub,
      "owner",
      { text: paste, length_s: 60, format: "story", theme: "paper" },
      { allowPrivateForTest: true },
    );
    expect(imp.status).toBe(201);
    if (imp.status !== 201) return;
    const rootJobId = imp.body.job_id;
    const now = new Date().toISOString();

    db.update(jobs).set({ status: "done" }).where(eq(jobs.id, rootJobId)).run();
    db.insert(runs)
      .values({ id: "run_m2_1", job_id: rootJobId, agent_id: cikguId, runner_id: "rnr_081", status: "done", started_at: now, ended_at: now })
      .run();
    db.insert(contentDrafts)
      .values({
        id: "drf_m2_1",
        workspace_id: "owner",
        project_id: "prj_081",
        agent_id: cikguId,
        run_id: "run_m2_1",
        platform: "tiktok",
        kind: "video_script",
        title: "M2 Cerita Format & Tema",
        body: "Skrip cerita pusingan 1",
        original_body: "Skrip cerita pusingan 1",
        status: "draft",
        meta: WebPost.parse({ post_type: "social", explainer_job_id: rootJobId, script_round: 1 }),
        created_at: now,
      })
      .run();

    const rej = await env.api("/api/drafts/drf_m2_1/decide", {
      method: "POST",
      body: { decision: "reject", feedback: "Kekalkan gaya cerita" },
    });
    expect(rej.status).toBe(200);

    const revJob = db
      .select()
      .from(jobs)
      .where(eq(jobs.type, "explainer_daily"))
      .all()
      .find((j) => j.input?.explainer_root_job_id === rootJobId && j.input?.script_round === 2);
    expect(revJob).toBeDefined();
    expect(revJob!.input.format).toBe("story");
    expect(revJob!.input.theme).toBe("paper");
    expect(String(revJob!.input.text)).toContain("FORMAT: story");
    expect(String(revJob!.input.text)).toContain("TEMA VISUAL: paper");
  });
});
