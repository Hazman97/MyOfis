import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { AgentConfig, parseCaptionFile, photoPickBrief, type HubToRunner, type RunnerEventBody } from "@agent-office/shared";
import { ffmpegBin, listPhotoSubfolders, openPhotoFolderOnHost, photoCaptionSaveTool, photoPickTool, runTool, type ToolContext } from "@agent-office/tools";
import { readFileSync } from "node:fs";
import { agents, events, jobs, providers, runners, runs, uploads } from "../src/db/schema.ts";
import { listPhotoFolders, listPhotoRequests, openPhotoRequestFolder, startPhotoPickRequest } from "../src/photoRequests.ts";
import { createTestEnv, type TestEnv } from "./helpers.ts";

let env: TestEnv;
let photoPickerId = "";
const temps: string[] = [];

function makeTempDir(prefix = "myofis-082-"): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  temps.push(d);
  return d;
}

beforeAll(async () => {
  env = await createTestEnv();
  const db = env.hub.hub.db;

  if (!db.select().from(providers).where(eq(providers.slug, "mock-llm")).get()) {
    db.insert(providers)
      .values({
        id: "prv_mock_082",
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

  db.insert(runners)
    .values({
      id: "rnr_082",
      name: "pc-hazman",
      token_hash: "hash_082",
      created_at: new Date().toISOString(),
    })
    .run();

  const existing = db.select().from(agents).where(eq(agents.slug, "photo-picker")).get();
  if (!existing) throw new Error("seeded photo-picker agent missing");
  photoPickerId = existing.id;
  db.update(agents)
    .set({
      enabled: true,
      provider: "mock-llm",
      model: "test-model",
      runner_id: "rnr_082",
    })
    .where(eq(agents.id, photoPickerId))
    .run();
});

afterAll(async () => {
  await env.close();
  while (temps.length) {
    try {
      rmSync(temps.pop()!, { recursive: true, force: true });
    } catch {}
  }
});

describe("Task 082 — Pure helpers (photoPickBrief, parseCaptionFile, listPhotoSubfolders, openPhotoFolderOnHost)", () => {
  test("photoPickBrief builds fixed template with exact values and clamps count 5..10", () => {
    const b1 = photoPickBrief({ subfolder: "Akad Nikah", count: 8, notes: "14 Disember di Masjid Putra" });
    expect(b1).toContain('photo_pick({ subfolder: "Akad Nikah", count: 8, notes: "14 Disember di Masjid Putra" })');
    expect(b1).toContain('skill_view("ig-caption-santai")');
    expect(b1).toContain("photo_caption_save");
    expect(b1).toContain("14 Disember di Masjid Putra");

    const b2 = photoPickBrief({ subfolder: "Sanding", count: 99 });
    expect(b2).toContain('photo_pick({ subfolder: "Sanding", count: 10 })');
    expect(b2).toContain("JANGAN reka tarikh");
  });

  test("parseCaptionFile parses 3 caption options", () => {
    const parsed = parseCaptionFile(
      "Pilihan 1 (1 baris)\nAlhamdulillah sah.\n\nPilihan 2 (2 baris)\nAkhirnya sah juga.\nTerima kasih semua.\n\nPilihan 3 (3 baris)\nBaris satu.\nBaris dua.\nBaris tiga.\n",
    );
    expect(parsed).toEqual([
      "Alhamdulillah sah.",
      "Akhirnya sah juga.\nTerima kasih semua.",
      "Baris satu.\nBaris dua.\nBaris tiga.",
    ]);
  });

  test("listPhotoSubfolders lists 1-level subfolders with photo counts and refuses symlink escape", () => {
    const root = makeTempDir("myofis-082-root-");
    const outside = makeTempDir("myofis-082-out-");
    mkdirSync(join(root, "Akad"), { recursive: true });
    mkdirSync(join(root, "Sanding"), { recursive: true });
    mkdirSync(join(root, ".myofis-photos"), { recursive: true });
    mkdirSync(join(root, "Pilihan AI - Akad - 2026-12-05 1400"), { recursive: true });

    writeFileSync(join(root, "cover.jpg"), "a");
    writeFileSync(join(root, "Akad", "01.jpg"), "a");
    writeFileSync(join(root, "Akad", "02.png"), "a");
    writeFileSync(join(root, "Akad", "notes.txt"), "ignore");
    writeFileSync(join(root, "Sanding", "01.webp"), "a");
    writeFileSync(join(outside, "secret.jpg"), "secret");

    let linked = false;
    try {
      symlinkSync(outside, join(root, "EscapeLink"), process.platform === "win32" ? "junction" : "dir");
      linked = true;
    } catch {
      linked = false;
    }

    const res = listPhotoSubfolders(root);
    expect(res.root_count).toBe(1);
    expect(res.folders).toEqual([
      { name: "Akad", count: 2 },
      { name: "Sanding", count: 1 },
    ]);
    expect(res.folders.some((f) => f.name === "EscapeLink")).toBe(false);
    if (linked) {
      expect(res.refused_symlinks).toContain("EscapeLink");
    }
  });

  test("openPhotoFolderOnHost refuses outside paths, refuses non-Windows with 400, spawns explorer.exe with argv on Windows", () => {
    const root = makeTempDir("myofis-082-open-");
    const outDir = join(root, "Pilihan AI - Akad - 2026-12-05 1400");
    const outside = makeTempDir("myofis-082-outside-");
    mkdirSync(outDir, { recursive: true });

    const nonWin = openPhotoFolderOnHost(root, outDir, { platform: "linux" });
    expect(nonWin.ok).toBe(false);
    if (!nonWin.ok) {
      expect(nonWin.status).toBe(400);
      expect(nonWin.error).toContain("buka folder hanya untuk PC Windows");
    }

    const escaped = openPhotoFolderOnHost(root, outside, { platform: "win32" });
    expect(escaped.ok).toBe(false);
    if (!escaped.ok) expect(escaped.status).toBe(403);

    const spawned: string[][] = [];
    const okRes = openPhotoFolderOnHost(root, outDir, {
      platform: "win32",
      spawnFn: (argv) => spawned.push(argv),
    });
    expect(okRes.ok).toBe(true);
    expect(spawned).toEqual([["explorer.exe", realpathSync(outDir)]]);
  });
});

describe("Task 082 — Hub /api/photos/* endpoints & room scoping", () => {
  test("not configured returns { configured: false } and pick refuses with 409", async () => {
    const hub = env.hub.hub;
    hub.db
      .update(agents)
      .set({ config: AgentConfig.parse({ photo_folder: "" }) })
      .where(eq(agents.id, photoPickerId))
      .run();

    const foldersRes = await listPhotoFolders(hub, "owner");
    expect(foldersRes.configured).toBe(false);

    expect(() => startPhotoPickRequest(hub, "owner", { subfolder: "Akad", count: 8 })).toThrow(/Photo folder/i);
  });

  test("folders listing + pick job + request derivation from fake run events + open-folder + another room refused", async () => {
    const hub = env.hub.hub;
    const root = makeTempDir("myofis-082-hub-");
    const akadDir = join(root, "Akad");
    const outDir = join(root, "Pilihan AI - Akad - 2026-12-05 1430");
    const outsideDir = makeTempDir("myofis-082-hub-outside-");
    mkdirSync(akadDir, { recursive: true });
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(akadDir, "IMG_1.jpg"), "x");
    writeFileSync(join(akadDir, "IMG_2.jpg"), "x");

    hub.db
      .update(agents)
      .set({ config: AgentConfig.parse({ photo_folder: root }) })
      .where(eq(agents.id, photoPickerId))
      .run();

    // Attach a fake runner connection for rnr_082
    const spawnedOpen: string[][] = [];
    const fakeConn = {
      runnerId: "rnr_082",
      name: "pc-hazman",
      maxRuns: 2,
      lastSeen: Date.now(),
      send(msg: HubToRunner) {
        if (msg.type !== "photo.cmd") return;
        const pf = String(msg.args.photo_folder ?? "");
        if (msg.cmd === "list_folders") {
          const data = listPhotoSubfolders(pf);
          queueMicrotask(() =>
            hub.runnerMessage(fakeConn, {
              type: "photo.res",
              req_id: msg.req_id,
              ok: true,
              data,
            }),
          );
        } else if (msg.cmd === "open_folder") {
          const res = openPhotoFolderOnHost(pf, String(msg.args.folder ?? ""), {
            platform: "win32",
            spawnFn: (argv) => spawnedOpen.push(argv),
          });
          queueMicrotask(() =>
            hub.runnerMessage(
              fakeConn,
              res.ok
                ? { type: "photo.res", req_id: msg.req_id, ok: true, data: { opened: res.opened } }
                : { type: "photo.res", req_id: msg.req_id, ok: false, status: res.status, error: res.error },
            ),
          );
        }
      },
      close() {},
    };
    hub.conns.set("rnr_082", fakeConn);

    try {
      // 1. Folders listing over fake runner
      const listed = await listPhotoFolders(hub, "owner");
      expect(listed.configured).toBe(true);
      expect(listed.runner_online).toBe(true);
      expect(listed.folders).toEqual([{ name: "Akad", count: 2 }]);

      // 2. Another room gets { configured: false, error: "agent tak ada dalam bilik ini" } (L4)
      const otherRoom = await listPhotoFolders(hub, "rm_other_room");
      expect(otherRoom.configured).toBe(false);
      expect(otherRoom.error).toBe("agent tak ada dalam bilik ini");

      // 2b. Unpinned runner returns { configured: true, runner_online: false, error: "Pin runner dulu" } (L1)
      hub.db.update(agents).set({ runner_id: null }).where(eq(agents.id, photoPickerId)).run();
      try {
        const unpinned = await listPhotoFolders(hub, "owner");
        expect(unpinned.configured).toBe(true);
        expect(unpinned.runner_online).toBe(false);
        expect(unpinned.error).toBe("Pin runner dulu");
        const directUnpinned = await hub.sendPhotoCmd(null, "list_folders", { photo_folder: root });
        expect(directUnpinned.ok).toBe(false);
        expect(directUnpinned.status).toBe(409);
      } finally {
        hub.db.update(agents).set({ runner_id: "rnr_082" }).where(eq(agents.id, photoPickerId)).run();
      }

      // 3. Pick creates job with fixed template and no thread_id
      const created = startPhotoPickRequest(hub, "owner", {
        subfolder: "Akad",
        count: 6,
        notes: "14 Disember di Masjid Putra",
      });
      expect(created.job_id).toBeTruthy();

      const jobRow = hub.db.select().from(jobs).where(eq(jobs.id, created.job_id)).get()!;
      expect(jobRow.type).toBe("photo_pick");
      expect(String(jobRow.input?.text ?? "")).toContain('photo_pick({ subfolder: "Akad", count: 6, notes: "14 Disember di Masjid Putra" })');
      expect(jobRow.input?.thread_id).toBeUndefined();

      // 4. Seed fake run + upload + tool events and verify listPhotoRequests derives everything
      const runId = "run_082_fake";
      hub.db
        .insert(runs)
        .values({
          id: runId,
          job_id: created.job_id,
          agent_id: photoPickerId,
          runner_id: "rnr_082",
          status: "done",
          outcome: "completed",
          accepted: true,
          started_at: new Date().toISOString(),
          ended_at: new Date().toISOString(),
        })
        .run();
      hub.db.update(jobs).set({ status: "done" }).where(eq(jobs.id, created.job_id)).run();

      hub.db
        .insert(uploads)
        .values({
          id: "upl_082_1",
          workspace_id: "owner",
          run_id: runId,
          name: "pick-01-akad-IMG_1.jpg",
          content_type: "image/jpeg",
          size: 1234,
          path: "fake.jpg",
          created_at: new Date().toISOString(),
        })
        .run();

      hub.db
        .insert(events)
        .values([
          {
            ts: new Date().toISOString(),
            run_id: runId,
            agent_id: photoPickerId,
            type: "agent.tool_result",
            payload: {
              call_id: "call_1",
              tool: "photo_pick",
              ok: true,
              summary: `Picked 2/10 photos → ${outDir}`,
              data: {
                folder: outDir,
                provider: "canopy-ai",
                total_scanned: 10,
                skipped: { blurry: 3, dark_or_bright: 2, duplicate: 3, heic: 0 },
                picks: [
                  { index: 1, file: "01-akad-IMG_1.jpg", original: "IMG_1.jpg", moment: "akad/nikah", score: 92, why: "senyum jelas", thumbnail_upload_id: "upl_082_1" },
                  { index: 2, file: "02-keluarga-IMG_2.jpg", original: "IMG_2.jpg", moment: "keluarga", score: 88, why: "gambar ramai tajam" },
                ],
              },
            },
          },
          {
            ts: new Date().toISOString(),
            run_id: runId,
            agent_id: photoPickerId,
            type: "agent.tool_result",
            payload: {
              call_id: "call_2",
              tool: "photo_caption_save",
              ok: true,
              summary: "Saved 3 captions",
              data: {
                folder: outDir,
                path: join(outDir, "caption.txt"),
                captions: [
                  "Alhamdulillah sah.",
                  "14 Disember, Masjid Putra.\nTerima kasih keluarga dan kawan.",
                  "Hari yang penat tapi puas hati.\n14 Disember di Masjid Putra.\nDoakan kami kekal bahagia.",
                ],
              },
            },
          },
        ])
        .run();

      const reqs = listPhotoRequests(hub, "owner");
      expect(reqs.length).toBeGreaterThanOrEqual(1);
      const first = reqs.find((r) => r.job_id === created.job_id)!;
      expect(first.status).toBe("done");
      expect(first.output_folder).toBe(outDir);
      expect(first.picks).toHaveLength(2);
      expect(first.picks[0]!.thumbnail_upload_id).toBe("upl_082_1");
      // M2: pick 2 has no matching thumbnail upload -> must stay null (no positional fallback)
      expect(first.picks[1]!.thumbnail_upload_id).toBeNull();
      expect(first.picks[0]!.why).toBe("senyum jelas");
      expect(first.skipped.total).toBe(8);
      expect(first.captions).toHaveLength(3);
      expect(first.captions![0]).toBe("Alhamdulillah sah.");

      // 5. Open folder succeeds inside photo_folder
      const openRes = await openPhotoRequestFolder(hub, "owner", created.job_id);
      expect(openRes.ok).toBe(true);
      expect(spawnedOpen).toEqual([["explorer.exe", realpathSync(outDir)]]);

      // 6. Another room cannot open this job's folder
      await expect(openPhotoRequestFolder(hub, "rm_other_room", created.job_id)).rejects.toThrow(/tidak ditemui/i);

      // 7. Open folder refuses an output folder pointing outside photo_folder
      const badJob = startPhotoPickRequest(hub, "owner", { subfolder: "Akad", count: 5 });
      const badRunId = "run_082_escape";
      hub.db
        .insert(runs)
        .values({
          id: badRunId,
          job_id: badJob.job_id,
          agent_id: photoPickerId,
          runner_id: "rnr_082",
          status: "done",
          outcome: "completed",
          accepted: true,
          started_at: new Date().toISOString(),
          ended_at: new Date().toISOString(),
        })
        .run();
      hub.db.update(jobs).set({ status: "done" }).where(eq(jobs.id, badJob.job_id)).run();
      hub.db
        .insert(events)
        .values({
          ts: new Date().toISOString(),
          run_id: badRunId,
          agent_id: photoPickerId,
          type: "agent.tool_result",
          payload: {
            call_id: "call_escape",
            tool: "photo_pick",
            ok: true,
            summary: "escape",
            data: { folder: outsideDir, picks: [], skipped: { blurry: 0, dark_or_bright: 0, duplicate: 0, heic: 0 } },
          },
        })
        .run();

      await expect(openPhotoRequestFolder(hub, "owner", badJob.job_id)).rejects.toThrow(/luar photo_folder/i);
    } finally {
      hub.conns.delete("rnr_082");
    }
  });

  test("082-review H1 + M1 end-to-end: real runTool(photo_pick) + runTool(photo_caption_save) -> real agent.tool_result events -> GET /api/photos/requests shows all 5 thumbnails, folder, and captions", async () => {
    const hub = env.hub.hub;
    const root = makeTempDir("myofis-082-e2e-");
    const subDir = join(root, "Kenduri");
    mkdirSync(subDir, { recursive: true });

    // Generate 6 distinct sharp JPGs with real ffmpeg
    const ff = ffmpegBin()!;
    const patterns = [
      "testsrc2=size=640x480:rate=1",
      "smptebars=size=640x480:rate=1",
      "mandelbrot=size=640x480:rate=1",
      "life=size=640x480:rate=1",
      "cellauto=size=640x480:rate=1",
      "sierpinski=size=640x480:rate=1",
    ];
    for (let i = 0; i < patterns.length; i++) {
      const outJpg = join(subDir, `IMG_00${i + 1}.jpg`);
      const proc = Bun.spawnSync([ff, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", patterns[i]!, "-frames:v", "1", outJpg]);
      expect(proc.exitCode).toBe(0);
    }

    hub.db
      .update(agents)
      .set({ config: AgentConfig.parse({ photo_folder: root }) })
      .where(eq(agents.id, photoPickerId))
      .run();

    const created = startPhotoPickRequest(hub, "owner", {
      subfolder: "Kenduri",
      count: 5,
      notes: "Majlis di Shah Alam",
    });
    const runId = "run_082_e2e_real";
    const now = new Date().toISOString();
    hub.db
      .insert(runs)
      .values({
        id: runId,
        job_id: created.job_id,
        agent_id: photoPickerId,
        runner_id: "rnr_082",
        status: "running",
        started_at: now,
      })
      .run();

    const ctx: ToolContext = {
      workspace: root,
      config: AgentConfig.parse({ photo_folder: root }),
      permissionLevel: "safe",
      signal: new AbortController().signal,
      requestApproval: async () => true,
      emit: (ev: RunnerEventBody) => {
        hub.db
          .insert(events)
          .values({
            ts: new Date().toISOString(),
            run_id: runId,
            agent_id: photoPickerId,
            type: ev.type,
            payload: ev.payload as Record<string, unknown>,
          })
          .run();
      },
      agent: { slug: "photo-picker", name: "Pemilih Gambar" },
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
      tts: async () => null,
      consult: async () => ({ ok: false, answer: "" }),
      attachments: [],
      downloadAttachment: async () => {},
      uploadVideo: async () => ({ id: "v", size: 0 }),
      renders: [],
      projectData: async () => ({}),
      clipAttach: async (filePath, name, contentType) => {
        const bytes = new Uint8Array(readFileSync(filePath));
        const saved = hub.publisher.saveUpload(name, contentType, bytes, "owner");
        hub.db.update(uploads).set({ run_id: runId }).where(eq(uploads.id, saved.id)).run();
        return { id: saved.id, name, content_type: contentType, number: 1 };
      },
      describeImages: async () => "",
      providerName: "test-local",
      webTexts: [],
      videoData: async () => ({}),
      siteData: async () => ({}),
      webPost: async () => ({}),
      jobType: "photo_pick",
    };

    const pickOut = await runTool(photoPickTool, { subfolder: "Kenduri", count: 5, notes: "Majlis di Shah Alam" }, ctx);
    expect(pickOut.ok).toBe(true);
    const outFolder = (pickOut.output as { folder: string }).folder;
    expect(outFolder).toBeTruthy();

    const capOut = await runTool(
      photoCaptionSaveTool,
      {
        folder: outFolder,
        captions: [
          "Majlis di Shah Alam hari ini.",
          "Lama tak jumpa semua.\nTerima kasih yang sudi hadir ke Shah Alam.",
          "Penat mengemas dari pagi tapi puas hati.\nSemua berjalan lancar di Shah Alam.\nJumpa lagi di majlis seterusnya.",
        ],
      },
      ctx,
    );
    expect(capOut.ok).toBe(true);

    hub.db.update(runs).set({ status: "done", outcome: "completed", ended_at: new Date().toISOString() }).where(eq(runs.id, runId)).run();
    hub.db.update(jobs).set({ status: "done" }).where(eq(jobs.id, created.job_id)).run();

    const httpResp = await env.api<{ requests: Array<{ job_id: string; status: string; output_folder: string | null; picks: Array<{ thumbnail_upload_id: string | null }>; captions: [string, string, string] | null }> }>("/api/photos/requests");
    expect(httpResp.status).toBe(200);
    const card = httpResp.body.requests.find((r) => r.job_id === created.job_id);
    expect(card).toBeDefined();
    expect(card!.status).toBe("done");
    expect(card!.output_folder).toBe(outFolder);
    expect(card!.picks).toHaveLength(5);
    // M1: all 5 picks have real thumbnails (not capped at 4)
    expect(card!.picks.every((p) => typeof p.thumbnail_upload_id === "string" && p.thumbnail_upload_id.length > 0)).toBe(true);
    expect(card!.captions).toEqual([
      "Majlis di Shah Alam hari ini.",
      "Lama tak jumpa semua.\nTerima kasih yang sudi hadir ke Shah Alam.",
      "Penat mengemas dari pagi tapi puas hati.\nSemua berjalan lancar di Shah Alam.\nJumpa lagi di majlis seterusnya.",
    ]);
  });
});
