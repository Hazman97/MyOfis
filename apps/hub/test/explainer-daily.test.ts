import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { CIKGU_TECH_PROMPT_V1, CIKGU_TECH_PROMPT_V2 } from "@agent-office/agents";
import { TOOL_REGISTRY, explainerRenderTool, type ToolContext } from "@agent-office/tools";
import { agents, contentDrafts, jobs, runners, runs, schedules, uploads } from "../src/db/schema.ts";
import { seed } from "../src/seed.ts";
import { TelegramBot } from "../src/telegram.ts";
import { createTestEnv, waitFor, type TestEnv } from "./helpers.ts";

const KEY_074 = "zk_074_explainer_key_123456";
const fz = { posts: [] as Record<string, unknown>[] };
let fakeZernio: ReturnType<typeof Bun.serve>;
let env: TestEnv;
const tempDirs: string[] = [];

const SAMPLE_SCRIPT = {
  topic: "Kenapa WiFi 7 Laju 46 Gbps?",
  pillar: "tech" as const,
  language: "ms" as const,
  hook: "Ramai tak tahu WiFi 7 boleh cecah 46 Gbps!",
  scenes: [
    {
      id: "s1",
      narration: "WiFi 7 guna saluran 320 MHz yang dua kali ganda lebih lebar berbanding WiFi 6 sebelum ini.",
      on_screen: "320 MHz · 2x lebar",
      visual: { template: "big_stat" as const, number: "320 MHz", label: "Lebar Saluran WiFi 7" },
    },
    {
      id: "s2",
      narration: "Kelajuan maksimum teori WiFi 7 mencecah 46 Gbps berbanding 9.6 Gbps pada WiFi 6.",
      on_screen: "46 Gbps vs 9.6 Gbps",
      visual: {
        template: "bar_chart" as const,
        title: "Kelajuan WiFi",
        unit: "Gbps",
        bars: [
          { label: "WiFi 6", value: 9.6, value_text: "9.6 Gbps", highlight: false },
          { label: "WiFi 7", value: 46, value_text: "46 Gbps", highlight: true },
        ],
      },
    },
    {
      id: "s3",
      narration: "Multi-Link Operation gabungkan jalur 5 GHz dan 6 GHz serentak supaya sambungan lebih stabil di rumah.",
      on_screen: "5 GHz + 6 GHz Serentak",
      visual: { template: "big_stat" as const, number: "6 GHz", label: "Jalur Tambahan WiFi 7" },
    },
  ],
  outro: "Router rumah korang dah guna WiFi 6 atau masih WiFi 5? Komen di bawah!",
  sources: ["Wi-Fi Alliance", "IEEE"],
  fact_sheet: [
    { claim: "Saluran 320 MHz (2x)", value: "320 MHz, 2x, 6", source_url: "https://www.wi-fi.org/wifi7", title: "Wi-Fi Certified 7", published_at: "2026-12-01", verified: true },
    { claim: "Kelajuan 46 Gbps vs 9.6 Gbps", value: "46 Gbps, 9.6 Gbps, 7", source_url: "https://ieee802.org/11/802-11be", title: "IEEE 802.11be Spec", published_at: "2026-12-02", verified: true },
    { claim: "Jalur 5 GHz dan 6 GHz", value: "5 GHz, 6 GHz", source_url: "https://www.wi-fi.org/wifi7", title: "Wi-Fi Certified 7", published_at: "2026-12-01", verified: true },
  ],
  pasted: false,
};

beforeAll(() => {
  fakeZernio = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname.startsWith("/upload/")) {
        await req.arrayBuffer();
        return new Response(null, { status: 200 });
      }
      if (req.headers.get("authorization") !== `Bearer ${KEY_074}`) {
        return Response.json({ error: "Invalid API key" }, { status: 401 });
      }
      if (url.pathname === "/api/v1/profiles") {
        return Response.json({ profiles: [{ _id: "prof_074", name: "MyOfis – HQ", isDefault: true }] });
      }
      if (url.pathname === "/api/v1/accounts") {
        return Response.json({
          accounts: [
            { _id: "acc_tt_info", platform: "tiktok", username: "cikgu.info", displayName: "Cikgu Info", followersCount: 500, needsReconnection: false, isActive: true },
          ],
        });
      }
      if (url.pathname === "/api/v1/media/presign" && req.method === "POST") {
        const b = (await req.json()) as { filename: string };
        return Response.json({ uploadUrl: `http://127.0.0.1:${fakeZernio.port}/upload/${b.filename}`, publicUrl: `http://127.0.0.1:${fakeZernio.port}/public/${b.filename}`, key: b.filename, expiresIn: 3600 });
      }
      if (url.pathname.endsWith("/tiktok/creator-info")) {
        return Response.json({ privacyLevels: [{ value: "PUBLIC_TO_EVERYONE" }] });
      }
      if (url.pathname === "/api/v1/posts" && req.method === "POST") {
        fz.posts.push((await req.json()) as Record<string, unknown>);
        return Response.json({ post: { _id: `post_${fz.posts.length}`, status: "published", platforms: [{ platform: "tiktok", status: "published", platformPostUrl: "https://www.tiktok.com/@cikgu.info/video/1" }] } }, { status: 201 });
      }
      return Response.json({ error: "not found" }, { status: 404 });
    },
  });
});

afterAll(() => {
  fakeZernio.stop(true);
});

afterEach(async () => {
  await env?.close();
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("Task 074: Two-step daily infographic videos (script -> approve -> render -> approve -> queue)", () => {
  test("1. Prompt upgrade replaces unedited V1 only, never overwrites owner-edited prompt; schedule seeded off with tiktok_account", async () => {
    env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1` });
    const db = env.hub.hub.db;

    const cikgu = db.select().from(agents).where(eq(agents.slug, "cikgu-tech")).get()!;
    expect(cikgu).toBeTruthy();
    expect(cikgu.name).toBe("Cikgu Info");
    expect(cikgu.system_prompt).toBe(CIKGU_TECH_PROMPT_V2);
    expect(cikgu.tools).toContain("save_script_draft");
    expect(cikgu.tools).toContain("video_hd");
    expect(cikgu.tools).toContain("session_search");

    const scheds = db.select().from(schedules).where(eq(schedules.agent_id, cikgu.id)).all();
    const daily = scheds.find((s) => (s.job_template as { type?: string }).type === "explainer_daily");
    expect(daily).toBeTruthy();
    expect(daily!.enabled).toBe(false);
    expect(daily!.cron).toBe("0 19 * * *");
    expect((daily!.job_template as { input?: { tiktok_account?: string } }).input?.tiktok_account).toBe("");

    // Reset prompt to exact V1 -> seed() upgrades it to V2
    db.update(agents).set({ system_prompt: CIKGU_TECH_PROMPT_V1 }).where(eq(agents.id, cikgu.id)).run();
    seed(db, env.hub.hub.config, env.hub.hub.secrets);
    expect(db.select().from(agents).where(eq(agents.id, cikgu.id)).get()!.system_prompt).toBe(CIKGU_TECH_PROMPT_V2);

    // Owner-edited prompt -> seed() does NOT overwrite it
    const customPrompt = "Custom prompt by owner for Cikgu Info.";
    db.update(agents).set({ system_prompt: customPrompt }).where(eq(agents.id, cikgu.id)).run();
    seed(db, env.hub.hub.config, env.hub.hub.secrets);
    expect(db.select().from(agents).where(eq(agents.id, cikgu.id)).get()!.system_prompt).toBe(customPrompt);
  });

  test("2. save_script_draft refuses unverified numbers not in fact_sheet", async () => {
    const tool = TOOL_REGISTRY["save_script_draft"]!;
    const badScript = {
      ...SAMPLE_SCRIPT,
      scenes: [
        {
          ...SAMPLE_SCRIPT.scenes[0]!,
          narration: "WiFi 7 ada kelajuan misteri 999 Gbps yang tidak wujud.",
          on_screen: "999 Gbps",
        },
        ...SAMPLE_SCRIPT.scenes.slice(1),
      ],
    };
    const fakeCtx = {
      projectContext: { projects: [{ id: "prj_1", slug: "info", name: "Info", brief: null, features: [], drafts: [], social: [], publish: null }] },
      projectId: "prj_1",
      saveDraft: () => ({ ok: true }),
    } as unknown as ToolContext;

    await expect(
      tool.execute(
        {
          project: "info",
          script: badScript,
          caption: "Test caption\nSumber: Wi-Fi Alliance",
          self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "" },
        },
        fakeCtx,
      ),
    ).rejects.toThrow(/Fact\/policy check failed|Unverified numbers/i);
  });

  test("3. Two-step flow: explainer_daily -> video_script (no render/upload) -> edit & approve -> 1 explainer_video job (no double job) -> video draft -> approve queues (0 posts)", async () => {
    fz.posts = [];
    env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1` });
    await env.pairRunner();
    const db = env.hub.hub.db;

    await env.api("/api/social-accounts/zernio", { body: { label: "Info", api_key: KEY_074 } });
    await env.api("/api/queues/acc_tt_info", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "20:00" }], paused: false },
    });

    const proj = (await env.api("/api/projects", { body: { slug: "info-harian", name: "Info Harian" } })).body.project;
    await env.api(`/api/projects/${proj.id}/social-accounts`, { method: "PUT", body: { accounts: { tiktok: "acc_tt_info" } } });

    const cikgu = db.select().from(agents).where(eq(agents.slug, "cikgu-tech")).get()!;
    db.update(agents).set({ provider: "mock", model: "mock-script" }).where(eq(agents.id, cikgu.id)).run();

    // Step 1: explainer_daily runs with save_script_draft -> creates pending `video_script` draft, NO render, NO upload!
    const captionText = "WiFi 7 laju 46 Gbps!\n\nSumber: Wi-Fi Alliance, IEEE";
    const dailyJob = (
      await env.api("/api/jobs", {
        body: {
          agent_id: cikgu.id,
          project_id: proj.id,
          type: "explainer_daily",
          title: "Skrip WiFi 7",
          input: {
            tiktok_account: "acc_tt_info",
            script: [
              {
                tool: "save_script_draft",
                input: {
                  project: "info-harian",
                  script: SAMPLE_SCRIPT,
                  caption: captionText,
                  self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "" },
                },
              },
              { text: "Skrip siap untuk semakan." },
            ],
          },
        },
      })
    ).body.job;
    await waitFor(() => env.hub.hub.store.state.jobs[dailyJob.id]?.status === "done", 15_000, "explainer_daily done");

    // Verify zero uploads & zero explainer_video jobs yet
    expect(db.select().from(uploads).all()).toHaveLength(0);
    expect(db.select().from(jobs).where(eq(jobs.type, "explainer_video")).all()).toHaveLength(0);

    const scriptDraft = db.select().from(contentDrafts).all().find((d) => d.kind === "video_script")!;
    expect(scriptDraft).toBeTruthy();
    expect(scriptDraft.status).toBe("draft");
    expect(scriptDraft.meta?.tiktok_account).toBe("acc_tt_info");
    expect(scriptDraft.meta?.fact_sheet).toHaveLength(3);

    // Telegram script card lists claim -> value -> source domain
    const cardText = env.hub.telegram.formatDraftCard(scriptDraft, "Cikgu Info", "Info Harian");
    expect(cardText).toContain("Kenapa WiFi 7 Laju 46 Gbps?");
    expect(cardText).toContain("Saluran 320 MHz (2x) → 320 MHz, 2x, 6 → wi-fi.org");
    expect(cardText).toContain("Kelajuan 46 Gbps vs 9.6 Gbps → 46 Gbps, 9.6 Gbps, 7 → ieee802.org");

    // Owner edits scene 1 narration + caption before approving -> edited script is what gets rendered!
    const editedScript = {
      ...SAMPLE_SCRIPT,
      scenes: [
        { ...SAMPLE_SCRIPT.scenes[0]!, narration: "WiFi 7 guna saluran 320 MHz — versi disunting pemilik!" },
        ...SAMPLE_SCRIPT.scenes.slice(1),
      ],
    };
    const editedCaption = "Kapsyen disunting pemilik!\n\nSumber: Wi-Fi Alliance";

    // Pause dispatcher briefly so we can inspect the queued explainer_video job before simulating its completion
    await env.api("/api/settings/pause", { body: { paused: true } });

    const appScript = await env.api(`/api/drafts/${scriptDraft.id}/decide`, {
      body: {
        decision: "approve",
        meta: { script: editedScript, caption: editedCaption },
      },
    });
    expect(appScript.status).toBe(200);
    const renderJobId = appScript.body.render_job_id as string;
    expect(renderJobId).toBeTruthy();

    // Approving twice MUST NOT create a second job (returns 409)
    const appTwice = await env.api(`/api/drafts/${scriptDraft.id}/decide`, { body: { decision: "approve" } });
    expect(appTwice.status).toBe(409);
    const renderJobs = db.select().from(jobs).where(eq(jobs.type, "explainer_video")).all();
    expect(renderJobs).toHaveLength(1);
    // Verify the EDITED script was passed into the explainer_video job (not the original!)
    const jobScript = renderJobs[0]!.input.script as typeof SAMPLE_SCRIPT;
    expect(jobScript.scenes[0]!.narration).toContain("versi disunting pemilik");

    // Simulate the direct explainer_video run finishing with a rendered upload + TTS down flag
    const filesDir = join(env.dir, "files");
    mkdirSync(filesDir, { recursive: true });
    writeFileSync(join(filesDir, "rendered_074.mp4"), new Uint8Array(128).fill(7));
    const renderRunId = "run_explainer_vid_1";
    const rnrId = db.select().from(runners).get()!.id;
    db.insert(runs)
      .values({ id: renderRunId, job_id: renderJobId, agent_id: renderJobs[0]!.agent_id, runner_id: rnrId, status: "running", log_path: "runs/ev.ndjson" })
      .run();
    db.insert(uploads)
      .values({ id: "up_rendered_074", workspace_id: "owner", run_id: renderRunId, name: "wifi7.mp4", content_type: "video/mp4", size: 128, path: "rendered_074.mp4" })
      .run();
    env.hub.hub.store.emit({ type: "run.started", payload: { run_id: renderRunId, job_id: renderJobId, agent_id: renderJobs[0]!.agent_id, runner_id: rnrId } }, { run_id: renderRunId, agent_id: renderJobs[0]!.agent_id });
    env.hub.hub.store.emit({ type: "agent.message", payload: { message_id: "m1", text: JSON.stringify({ video_id: "up_rendered_074", voice_synthesized: false }), final: true } }, { run_id: renderRunId, agent_id: renderJobs[0]!.agent_id });
    env.hub.hub.finishRun(renderRunId, { status: "done", tokens_in: 0, tokens_out: 0 });

    // Hub created a pending `video` draft with approved caption, script_draft_id, bulk_when="queue", and TTS-down note!
    const videoDraft = db.select().from(contentDrafts).all().find((d) => d.kind === "video")!;
    expect(videoDraft).toBeTruthy();
    expect(videoDraft.status).toBe("draft");
    expect(videoDraft.body).toBe(editedCaption);
    expect(videoDraft.meta?.script_draft_id).toBe(scriptDraft.id);
    expect(videoDraft.meta?.video_upload_id).toBe("up_rendered_074");
    expect(videoDraft.meta?.bulk_when).toBe("queue");
    expect(videoDraft.self_check?.notes).toContain("tanpa suara");
    expect(videoDraft.meta?.has_voice).toBe(false);

    // Step 2: approving the video draft queues it (0 Zernio posts!)
    const appVideo = await env.api(`/api/drafts/${videoDraft.id}/decide`, { body: { decision: "approve" } });
    expect(appVideo.status).toBe(200);
    expect(appVideo.body.queued).toBe(true);
    expect(appVideo.body.draft.publish_at).toBeTruthy();
    expect(appVideo.body.draft.meta.queued).toBe(true);
    expect(fz.posts).toHaveLength(0);
  });

  test("4. Reject with feedback starts revision run (input.feedback + previous_script); 4th round is refused; Telegram text reply works as feedback", async () => {
    env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1` });
    const db = env.hub.hub.db;
    const proj = (await env.api("/api/projects", { body: { slug: "rev-p", name: "Rev P" } })).body.project;
    const cikgu = db.select().from(agents).where(eq(agents.slug, "cikgu-tech")).get()!;
    db.update(agents).set({ provider: "mock", model: "mock-script" }).where(eq(agents.id, cikgu.id)).run();

    // Seed round 1 video_script draft
    const seedScriptDraft = (id: string, round: number) => {
      db.insert(contentDrafts)
        .values({
          id,
          workspace_id: "owner",
          project_id: proj.id,
          agent_id: cikgu.id,
          run_id: "",
          platform: "tiktok",
          kind: "video_script",
          title: SAMPLE_SCRIPT.topic,
          body: "Readable script",
          original_body: "Readable script",
          status: "draft",
          self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "" },
          meta: {
            post_type: "social",
            excerpt: "",
            tags: [],
            event_date: "",
            event_time: "",
            location: "",
            video_url: "",
            cover_upload_id: null,
            video_upload_id: null,
            social_account: "acc_tt_info",
            images: [],
            script: SAMPLE_SCRIPT,
            fact_sheet: SAMPLE_SCRIPT.fact_sheet,
            caption: "Cap",
            pillar: "tech",
            tiktok_account: "acc_tt_info",
            script_round: round,
          },
        })
        .run();
    };

    // Round 1 -> reject with feedback via API -> creates round 2 explainer_daily job with feedback + previous_script
    seedScriptDraft("drf_sc_r1", 1);
    const rej1 = await env.api("/api/drafts/drf_sc_r1/decide", { body: { decision: "reject", feedback: "Tukar contoh jadi lebih santai" } });
    expect(rej1.status).toBe(200);
    expect(rej1.body.revision_job_id).toBeTruthy();
    expect(rej1.body.revision_refused).toBeNull();
    const revJob = db.select().from(jobs).where(eq(jobs.id, rej1.body.revision_job_id)).get()!;
    expect(revJob.type).toBe("explainer_daily");
    expect(revJob.input.feedback).toBe("Tukar contoh jadi lebih santai");
    expect((revJob.input.previous_script as { topic?: string })?.topic).toBe(SAMPLE_SCRIPT.topic);
    expect(revJob.input.script_round).toBe(2);

    // Round 3 -> reject with feedback -> 4th round is REFUSED (no new job!)
    seedScriptDraft("drf_sc_r3", 3);
    const rej3 = await env.api("/api/drafts/drf_sc_r3/decide", { body: { decision: "reject", feedback: "Cuba lagi kali keempat" } });
    expect(rej3.status).toBe(200);
    expect(rej3.body.revision_job_id).toBeNull();
    expect(rej3.body.revision_refused).toContain("3 pusingan");

    // Telegram text reply to a video_script card -> taken as feedback and starts revision job!
    seedScriptDraft("drf_sc_tg", 1);
    const tgSent: string[] = [];
    const fakeTg = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const b = (await req.json().catch(() => ({}))) as { text?: string };
        if (b.text) tgSent.push(b.text);
        return Response.json({ ok: true, result: { message_id: 901 } });
      },
    });
    try {
      await env.api("/api/settings/integrations/telegram", {
        method: "PUT",
        body: { token: "123456:FAKE_TG_TOKEN_0123456789", chat_id: "777001" },
      });
      (env.hub.telegram as unknown as { apiBase: string }).apiBase = `http://127.0.0.1:${fakeTg.port}`;
      env.hub.telegram.registerScriptCardMessage(505, "drf_sc_tg");

      await env.hub.telegram.handleUpdate("123456:FAKE_TG_TOKEN_0123456789", {
        update_id: 1,
        message: {
          message_id: 506,
          chat: { id: 777001 },
          text: "Tambah fakta kelajuan upload sekali",
          reply_to_message: { message_id: 505, chat: { id: 777001 } },
        },
      });

      expect(env.hub.hub.content.draft("drf_sc_tg")?.status).toBe("rejected");
      expect(env.hub.hub.content.draft("drf_sc_tg")?.owner_feedback).toBe("Tambah fakta kelajuan upload sekali");
      expect(tgSent.some((t) => t.includes("Komen diterima"))).toBe(true);
    } finally {
      fakeTg.stop(true);
    }
  });

  test("5. TTS down: explainer_render still produces a valid silent video with a fallback note", async () => {
    const dir = mkdtempSync(join(tmpdir(), "explainer-tts-down-"));
    tempDirs.push(dir);
    let uploadedPath = "";
    const ctx = {
      workspace: dir,
      config: { shell_allowlist: [], read_paths: [], http_allowlist: [], max_steps: 10, skills: [] },
      permissionLevel: "review",
      signal: new AbortController().signal,
      requestApproval: async () => true,
      emit: () => {},
      agent: { slug: "cikgu-tech", name: "Cikgu Info" },
      gitea: null,
      handoffTargets: [],
      handoff: () => {},
      projectId: null,
      baselineDir: null,
      uploadArtifact: async () => "",
      projectContext: null,
      saveDraft: () => {},
      addFeatureNote: () => {},
      memoryStores: { memory: [], user: [] },
      memoryWriteApproval: false,
      saveMemory: () => {},
      skills: [],
      proposeSkill: () => {},
      searchSessions: async () => [],
      webSearch: async () => [],
      tts: async () => {
        throw new Error("Connection refused 127.0.0.1:5050");
      },
      consult: async () => ({ ok: false, error: "unused" }),
      attachments: [],
      downloadAttachment: async () => {},
      uploadVideo: async (p: string) => {
        uploadedPath = p;
        return { id: "up_silent_074", size: readFileSync(p).length };
      },
      renders: [],
      projectData: async () => ({}),
      clipAttach: async () => ({ id: "c", name: "c", content_type: "video/mp4", number: 1 }),
      describeImages: async () => "",
      videoData: async () => ({}),
      siteData: async () => ({}),
      webPost: async () => ({}),
    } as unknown as ToolContext;

    const res = await explainerRenderTool.execute(SAMPLE_SCRIPT, ctx);
    expect(res.ok).toBe(true);
    expect(res.summary).toContain("TTS tidak tersedia");
    const out = res.output as { voice_synthesized: boolean; video_id: string };
    expect(out.voice_synthesized).toBe(false);
    expect(existsSync(uploadedPath)).toBe(true);
    expect(ctx.renders[0]?.pillar).toBe("tech");
  }, 60_000);

  test("6. H1: video_script drafts cannot be published, scheduled, or queued (0 Zernio calls across every route)", async () => {
    fz.posts = [];
    env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1` });
    const db = env.hub.hub.db;

    await env.api("/api/social-accounts/zernio", { body: { label: "Info", api_key: KEY_074 } });
    await env.api("/api/queues/acc_tt_info", {
      method: "PUT",
      body: { slots: [{ day: "daily", time: "20:00" }], paused: false },
    });
    const proj = (await env.api("/api/projects", { body: { slug: "h1-info", name: "H1 Info" } })).body.project;
    await env.api(`/api/projects/${proj.id}/social-accounts`, { method: "PUT", body: { accounts: { tiktok: "acc_tt_info" } } });
    const cikgu = db.select().from(agents).where(eq(agents.slug, "cikgu-tech")).get()!;

    db.insert(contentDrafts)
      .values({
        id: "drf_h1_script",
        workspace_id: "owner",
        project_id: proj.id,
        agent_id: cikgu.id,
        run_id: "",
        platform: "tiktok",
        kind: "video_script",
        title: SAMPLE_SCRIPT.topic,
        body: "Skrip H1",
        original_body: "Skrip H1",
        status: "draft",
        self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "" },
        meta: {
          post_type: "social",
          excerpt: "",
          tags: [],
          event_date: "",
          event_time: "",
          location: "",
          video_url: "",
          cover_upload_id: null,
          video_upload_id: null,
          social_account: "acc_tt_info",
          images: [],
          script: SAMPLE_SCRIPT,
          fact_sheet: SAMPLE_SCRIPT.fact_sheet,
          caption: "Kapsyen\nSumber: Wi-Fi Alliance",
          pillar: "tech",
          tiktok_account: "acc_tt_info",
          set_id: "set_h1_script",
          script_round: 1,
        },
      })
      .run();

    const draft = env.hub.hub.content.draft("drf_h1_script")!;
    expect(env.hub.hub.canPublish(draft)).toBe(false);
    expect(env.hub.hub.social.canPost(draft)).toBe(false);

    const futureIso = new Date(Date.now() + 3_600_000).toISOString();

    // POST /api/drafts/:id/schedule -> 400
    const rSched = await env.api("/api/drafts/drf_h1_script/schedule", { body: { publish_at: futureIso } });
    expect(rSched.status).toBe(400);

    // POST /api/drafts/:id/queue -> 400
    const rQueue = await env.api("/api/drafts/drf_h1_script/queue", { method: "POST" });
    expect(rQueue.status).toBe(400);

    // POST /api/drafts/:id/publish -> 400
    const rPub = await env.api("/api/drafts/drf_h1_script/publish", { method: "POST" });
    expect(rPub.status).toBe(400);

    // POST /api/drafts/:id/decide with publish_at -> 400
    const rDecSched = await env.api("/api/drafts/drf_h1_script/decide", { body: { decision: "approve", publish_at: futureIso } });
    expect(rDecSched.status).toBe(400);

    // Direct social.post -> throws 400
    await expect(env.hub.hub.social.post("drf_h1_script")).rejects.toThrow(/video_script/i);

    // scheduleDraftSet -> no-op (stays draft, no publish_at)
    const setSched = await env.api("/api/drafts/sets/set_h1_script/schedule", { body: { publish_at: futureIso } });
    expect(setSched.status).toBe(200);
    expect(env.hub.hub.content.draft("drf_h1_script")?.publish_at).toBeNull();
    expect(env.hub.hub.content.draft("drf_h1_script")?.status).toBe("draft");

    // decideDraftSet -> does NOT publish or schedule
    const setDec = await env.api("/api/drafts/sets/set_h1_script/decide", { body: { decision: "approve" } });
    expect(setDec.status).toBe(200);
    expect(env.hub.hub.content.draft("drf_h1_script")?.status).toBe("approved");
    expect(env.hub.hub.content.draft("drf_h1_script")?.publish_at).toBeNull();
    expect(fz.posts).toHaveLength(0);
  });

  test("7. M1: retry-render refuses pending/rejected scripts and refuses while an existing render job is queued or running", async () => {
    env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1` });
    const db = env.hub.hub.db;
    const proj = (await env.api("/api/projects", { body: { slug: "m1-info", name: "M1 Info" } })).body.project;
    const cikgu = db.select().from(agents).where(eq(agents.slug, "cikgu-tech")).get()!;
    db.update(agents).set({ provider: "mock", model: "mock-script" }).where(eq(agents.id, cikgu.id)).run();

    const insertScript = (id: string, status: "draft" | "rejected" | "approved", renderJobId?: string) => {
      db.insert(contentDrafts)
        .values({
          id,
          workspace_id: "owner",
          project_id: proj.id,
          agent_id: cikgu.id,
          run_id: "",
          platform: "tiktok",
          kind: "video_script",
          title: SAMPLE_SCRIPT.topic,
          body: "Skrip M1",
          original_body: "Skrip M1",
          status,
          self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "" },
          meta: {
            post_type: "social",
            excerpt: "",
            tags: [],
            event_date: "",
            event_time: "",
            location: "",
            video_url: "",
            cover_upload_id: null,
            video_upload_id: null,
            social_account: null,
            images: [],
            script: SAMPLE_SCRIPT,
            fact_sheet: SAMPLE_SCRIPT.fact_sheet,
            caption: "Cap\nSumber: Wi-Fi Alliance",
            pillar: "tech",
            ...(renderJobId ? { render_job_id: renderJobId } : {}),
          },
        })
        .run();
    };

    // Pending script -> 409
    insertScript("drf_m1_pending", "draft");
    const rPending = await env.api("/api/drafts/drf_m1_pending/retry-render", { method: "POST" });
    expect(rPending.status).toBe(409);

    // Rejected script -> 409
    insertScript("drf_m1_rejected", "rejected");
    const rRejected = await env.api("/api/drafts/drf_m1_rejected/retry-render", { method: "POST" });
    expect(rRejected.status).toBe(409);
    expect(db.select().from(jobs).where(eq(jobs.type, "explainer_video")).all()).toHaveLength(0);

    // Approved script with a queued render job -> 409
    await env.api("/api/settings/pause", { body: { paused: true } });
    insertScript("drf_m1_approved", "approved");
    const first = env.hub.hub.studio!.startExplainerVideo("drf_m1_approved", "owner");
    expect(first.job.status).toBe("queued");

    const rWhileQueued = await env.api("/api/drafts/drf_m1_approved/retry-render", { method: "POST" });
    expect(rWhileQueued.status).toBe(409);

    // Once that job fails, retry-render succeeds and creates a new job
    db.update(jobs).set({ status: "failed" }).where(eq(jobs.id, first.job.id)).run();
    const rAfterFail = await env.api("/api/drafts/drf_m1_approved/retry-render", { method: "POST" });
    expect(rAfterFail.status).toBe(200);
    expect(rAfterFail.body.job_id).toBeTruthy();
    expect(rAfterFail.body.job_id).not.toBe(first.job.id);
  });

  test("8. M2 & L2: Telegram reply-as-feedback survives hub restart (new TelegramBot on same DB) and calls hub.afterReject", async () => {
    env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1` });
    const db = env.hub.hub.db;
    const proj = (await env.api("/api/projects", { body: { slug: "m2-info", name: "M2 Info" } })).body.project;
    const cikgu = db.select().from(agents).where(eq(agents.slug, "cikgu-tech")).get()!;
    db.update(agents).set({ provider: "mock", model: "mock-script" }).where(eq(agents.id, cikgu.id)).run();

    db.insert(contentDrafts)
      .values({
        id: "drf_m2_tg",
        workspace_id: "owner",
        project_id: proj.id,
        agent_id: cikgu.id,
        run_id: "",
        platform: "tiktok",
        kind: "video_script",
        title: SAMPLE_SCRIPT.topic,
        body: "Skrip M2",
        original_body: "Skrip M2",
        status: "draft",
        self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "" },
        meta: {
          post_type: "social",
          excerpt: "",
          tags: [],
          event_date: "",
          event_time: "",
          location: "",
          video_url: "",
          cover_upload_id: null,
          video_upload_id: null,
          social_account: null,
          images: [],
          script: SAMPLE_SCRIPT,
          fact_sheet: SAMPLE_SCRIPT.fact_sheet,
          caption: "Cap\nSumber: Wi-Fi Alliance",
          pillar: "tech",
          script_round: 1,
        },
      })
      .run();

    const tgSent: string[] = [];
    const fakeTg = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const b = (await req.json().catch(() => ({}))) as { text?: string };
        if (b.text) tgSent.push(b.text);
        return Response.json({ ok: true, result: { message_id: 902 } });
      },
    });
    try {
      await env.api("/api/settings/integrations/telegram", {
        method: "PUT",
        body: { token: "123456:FAKE_TG_TOKEN_0123456789", chat_id: "777002" },
      });
      // Register on the old TelegramBot instance (persists to settings)
      env.hub.telegram.registerScriptCardMessage(808, "drf_m2_tg");

      // Spy on hub.afterReject (L2)
      const afterRejectIds: string[] = [];
      const origAfterReject = env.hub.hub.afterReject.bind(env.hub.hub);
      env.hub.hub.afterReject = async (d) => {
        afterRejectIds.push(d.id);
        return origAfterReject(d);
      };

      // Simulate hub restart: brand-new TelegramBot instance with empty in-memory Map on the SAME DB
      const tgIntegrations = (env.hub.telegram as unknown as { integrations: ConstructorParameters<typeof TelegramBot>[1] }).integrations;
      const restartedBot = new TelegramBot(
        env.hub.hub,
        tgIntegrations,
        `http://127.0.0.1:${fakeTg.port}`,
        "test-secret-key",
      );

      await restartedBot.handleUpdate("123456:FAKE_TG_TOKEN_0123456789", {
        update_id: 10,
        message: {
          message_id: 809,
          chat: { id: 777002 },
          text: "Pendekkan babak kedua",
          reply_to_message: { message_id: 808, chat: { id: 777002 } },
        },
      });

      expect(env.hub.hub.content.draft("drf_m2_tg")?.status).toBe("rejected");
      expect(env.hub.hub.content.draft("drf_m2_tg")?.owner_feedback).toBe("Pendekkan babak kedua");
      expect(afterRejectIds).toEqual(["drf_m2_tg"]);
      expect(tgSent.some((t) => t.includes("Komen diterima"))).toBe(true);
    } finally {
      fakeTg.stop(true);
    }
  });

  test("9. M3 & L3: save_script_draft ignores pasted:true from model and enforces caption policy + Sumber: line", async () => {
    const tool = TOOL_REGISTRY["save_script_draft"]!;
    const fakeCtx = {
      projectContext: { projects: [{ id: "prj_1", slug: "info", name: "Info", brief: null, features: [], drafts: [], social: [], publish: null }] },
      projectId: "prj_1",
      saveDraft: (d: unknown) => {
        saved.push(d);
        return { ok: true };
      },
    } as unknown as ToolContext;
    const saved: unknown[] = [];

    // M3: pasted: true with an unsourced number MUST be refused
    const sneakyScript = {
      ...SAMPLE_SCRIPT,
      pasted: true,
      scenes: [
        { ...SAMPLE_SCRIPT.scenes[0]!, narration: "WiFi 7 ada 777 Gbps rahsia.", on_screen: "777 Gbps" },
        ...SAMPLE_SCRIPT.scenes.slice(1),
      ],
    };
    await expect(
      tool.execute(
        {
          project: "info",
          script: sneakyScript,
          caption: "Test caption\nSumber: Wi-Fi Alliance",
          self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "" },
        },
        fakeCtx,
      ),
    ).rejects.toThrow(/Unverified numbers/i);

    // L3 (changed 2026-12-06): a caption without a Sumber: line gets one built from the fact sheet, instead of a refusal
    // (the small model kept forgetting it and the whole script was thrown away).
    saved.length = 0;
    await tool.execute(
      {
        project: "info",
        script: SAMPLE_SCRIPT,
        caption: "WiFi 7 sangat laju tanpa baris sumber",
        self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "" },
      },
      fakeCtx,
    );
    const body = String((saved[0] as { meta?: { caption?: string } } | undefined)?.meta?.caption ?? "");
    expect(body.startsWith("WiFi 7 sangat laju tanpa baris sumber")).toBe(true);
    expect(body.split("\n").pop()).toMatch(/^Sumber: \S/);
  });

  test("10. L1: afterExplainerVideo records hd_failed fallback note on the created video draft", async () => {
    env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1` });
    const db = env.hub.hub.db;
    const proj = (await env.api("/api/projects", { body: { slug: "l1-info", name: "L1 Info" } })).body.project;
    const cikgu = db.select().from(agents).where(eq(agents.slug, "cikgu-tech")).get()!;

    db.insert(contentDrafts)
      .values({
        id: "drf_l1_script",
        workspace_id: "owner",
        project_id: proj.id,
        agent_id: cikgu.id,
        run_id: "",
        platform: "tiktok",
        kind: "video_script",
        title: SAMPLE_SCRIPT.topic,
        body: "Skrip L1",
        original_body: "Skrip L1",
        status: "approved",
        self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "" },
        meta: {
          post_type: "social",
          excerpt: "",
          tags: [],
          event_date: "",
          event_time: "",
          location: "",
          video_url: "",
          cover_upload_id: null,
          video_upload_id: null,
          social_account: null,
          images: [],
          script: SAMPLE_SCRIPT,
          fact_sheet: SAMPLE_SCRIPT.fact_sheet,
          caption: "Kapsyen L1\nSumber: Wi-Fi Alliance",
          pillar: "tech",
        },
      })
      .run();

    const tmpDir = mkdtempSync(join(tmpdir(), "explainer-l1-"));
    tempDirs.push(tmpDir);
    const tmpVid = join(tmpDir, "raw-explainer.mp4");
    writeFileSync(tmpVid, new Uint8Array(64));
    const up = env.hub.hub.publisher.adoptUpload("raw-explainer.mp4", "video/mp4", tmpVid, "owner");
    const runId = "run_l1_hd_fail";
    (env.hub.hub.store.state.runs as Record<string, unknown>)[runId] = {
      id: runId,
      output: JSON.stringify({ video_id: up.id, voice_synthesized: true, hd_failed: "ffmpeg exited 1" }),
    };

    const created = env.hub.hub.studio!.afterExplainerVideo(runId, {
      id: "job_l1_1",
      workspace_id: "owner",
      input: { script_draft_id: "drf_l1_script" },
    });
    expect(created).toBeTruthy();
    expect(created!.meta?.video_upload_id).toBe(up.id);
    expect(created!.self_check?.notes).toContain("Video HD gagal (ffmpeg exited 1)");
  });

  test("11. Leftover 073/074 #2: cancelling a queued explainer_video job before it starts triggers afterExplainerVideoFailed (publish_error + Telegram hook)", async () => {
    env = await createTestEnv({}, { zernioApiBase: `http://127.0.0.1:${fakeZernio.port}/api/v1` });
    const db = env.hub.hub.db;
    const proj = (await env.api("/api/projects", { body: { slug: "ev-cancel", name: "EV Cancel" } })).body.project;
    const cikgu = db.select().from(agents).where(eq(agents.slug, "cikgu-tech")).get()!;
    db.update(agents).set({ provider: "mock", model: "mock-script" }).where(eq(agents.id, cikgu.id)).run();

    db.insert(contentDrafts)
      .values({
        id: "drf_ev_cancel",
        workspace_id: "owner",
        project_id: proj.id,
        agent_id: cikgu.id,
        run_id: "",
        platform: "tiktok",
        kind: "video_script",
        title: SAMPLE_SCRIPT.topic,
        body: "Skrip Cancel",
        original_body: "Skrip Cancel",
        status: "approved",
        self_check: { facts_match_brief: true, only_released_features: true, no_overclaims: true, tone_and_language_match: true, notes: "" },
        meta: {
          post_type: "social",
          excerpt: "",
          tags: [],
          event_date: "",
          event_time: "",
          location: "",
          video_url: "",
          cover_upload_id: null,
          video_upload_id: null,
          social_account: null,
          images: [],
          script: SAMPLE_SCRIPT,
          fact_sheet: SAMPLE_SCRIPT.fact_sheet,
          caption: "Cap\nSumber: Wi-Fi Alliance",
          pillar: "tech",
        },
      })
      .run();

    const failedNotices: { draftId: string; reason: string }[] = [];
    env.hub.hub.studio!.onExplainerVideoFailed = (draft, reason) => {
      failedNotices.push({ draftId: draft.id, reason });
    };

    await env.api("/api/settings/pause", { body: { paused: true } });
    const { job } = env.hub.hub.studio!.startExplainerVideo("drf_ev_cancel", "owner");
    expect(job.status).toBe("queued");

    // Cancel while still queued (no run started yet)
    env.hub.hub.cancelJob(job.id, "dibatalkan sebelum mula");

    const updated = env.hub.hub.content.draft("drf_ev_cancel")!;
    expect(updated.publish_error).toContain("dibatalkan sebelum mula");
    expect(failedNotices).toHaveLength(1);
    expect(failedNotices[0]!.draftId).toBe("drf_ev_cancel");
    expect(failedNotices[0]!.reason).toContain("dibatalkan sebelum mula");
  });
});
