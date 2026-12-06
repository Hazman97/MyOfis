import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { photoPickBrief } from "@agent-office/shared";
import { events, jobs, runs, uploads } from "./db/schema.ts";
import { HttpError } from "./repo.ts";
import { visibleAgents } from "./scope.ts";
import type { Hub } from "./core.ts";

export const PhotoPickBody = z.object({
  subfolder: z.string().trim().max(300).default(""),
  count: z.coerce.number().int().min(5).max(10).default(8),
  notes: z.string().trim().max(500).optional(),
});

export type PhotoRequestStatus = "running" | "done" | "failed" | "stopped";

export interface PhotoPickedItem {
  index: number;
  file: string;
  original: string;
  moment: string;
  why: string;
  score: number | null;
  thumbnail_upload_id: string | null;
}

export interface PhotoSkippedSummary {
  total: number;
  blurry: number;
  dark_or_bright: number;
  duplicate: number;
  heic: number;
  heic_note?: string;
}

export interface PhotoRequestItem {
  job_id: string;
  run_id: string | null;
  created_at: string;
  subfolder: string;
  count: number;
  notes: string;
  status: PhotoRequestStatus;
  message: string | null;
  output_folder: string | null;
  provider: string | null;
  total_scanned: number;
  picks: PhotoPickedItem[];
  skipped: PhotoSkippedSummary;
  captions: [string, string, string] | null;
}

const STOPPED_OUTCOMES = new Set(["step_limit", "token_limit", "time_limit", "stuck", "cancelled"]);

function isStoppedRun(run: { status?: string | null; outcome?: string | null } | null | undefined): boolean {
  if (!run) return false;
  if (run.outcome) return STOPPED_OUTCOMES.has(run.outcome);
  return run.status === "cancelled";
}

function stoppedLabel(outcome: string | null | undefined): string {
  switch (outcome) {
    case "step_limit":
      return "Larian dihentikan kerana mencapai had langkah.";
    case "token_limit":
      return "Larian dihentikan kerana mencapai had token.";
    case "time_limit":
      return "Larian dihentikan kerana mencapai had masa.";
    case "stuck":
      return "Larian dihentikan kerana ejen tersangkut.";
    default:
      return "Larian dihentikan.";
  }
}

function findPhotoPickerAgentOrNull(hub: Hub, ws: string) {
  const all = visibleAgents(hub.db, ws);
  return (
    all.find((a) => a.slug === "photo-picker") ??
    all.find((a) => a.tools.includes("photo_pick")) ??
    null
  );
}

function findPhotoPickerAgent(hub: Hub, ws: string) {
  const agent = findPhotoPickerAgentOrNull(hub, ws);
  if (!agent) {
    throw new HttpError(404, "Ejen Pemilih Gambar tidak ditemui dalam bilik ini.");
  }
  return agent;
}

export async function listPhotoFolders(hub: Hub, ws: string) {
  const agent = findPhotoPickerAgentOrNull(hub, ws);
  if (!agent) {
    return {
      configured: false as const,
      agent_id: null as string | null,
      agent_name: null as string | null,
      runner_online: false,
      error: "agent tak ada dalam bilik ini",
      root_count: 0,
      folders: [] as { name: string; count: number }[],
    };
  }
  const photoFolder = agent.config.photo_folder?.trim() ?? "";
  if (!photoFolder) {
    return {
      configured: false as const,
      agent_id: agent.id,
      agent_name: agent.name,
      runner_online: false,
      root_count: 0,
      folders: [] as { name: string; count: number }[],
    };
  }
  if (!agent.runner_id) {
    return {
      configured: true as const,
      agent_id: agent.id,
      agent_name: agent.name,
      runner_online: false,
      error: "Pin runner dulu",
      root_count: 0,
      folders: [] as { name: string; count: number }[],
    };
  }

  const res = await hub.sendPhotoCmd(agent.runner_id, "list_folders", { photo_folder: photoFolder });
  if (!res.ok) {
    return {
      configured: true as const,
      agent_id: agent.id,
      agent_name: agent.name,
      runner_online: false,
      error: res.error ?? "Gagal membaca folder dari runner.",
      root_count: 0,
      folders: [] as { name: string; count: number }[],
    };
  }

  const data = (res.data ?? {}) as { root_count?: number; folders?: { name: string; count: number }[] };
  return {
    configured: true as const,
    agent_id: agent.id,
    agent_name: agent.name,
    runner_online: true,
    root_count: typeof data.root_count === "number" ? data.root_count : 0,
    folders: Array.isArray(data.folders) ? data.folders : [],
  };
}

export function startPhotoPickRequest(hub: Hub, ws: string, rawBody: unknown): { job_id: string } {
  const body = PhotoPickBody.parse(rawBody);
  const agent = findPhotoPickerAgent(hub, ws);
  if (!agent.enabled) {
    throw new HttpError(409, "Ejen Pemilih Gambar sedang dimatikan. Aktifkan dalam Agents dulu.");
  }
  const photoFolder = agent.config.photo_folder?.trim() ?? "";
  if (!photoFolder) {
    throw new HttpError(409, "Set Photo folder dalam Agents → Pemilih Gambar dahulu.");
  }

  const sub = body.subfolder.trim();
  if (sub && (sub.includes("..") || /^[a-zA-Z]:/.test(sub) || sub.startsWith("/") || sub.startsWith("\\"))) {
    throw new HttpError(400, "Nama subfolder tidak sah.");
  }

  const brief = photoPickBrief({
    subfolder: sub,
    count: body.count,
    notes: body.notes,
  });

  const job = hub.createJob(
    {
      agent_id: agent.id,
      project_id: null,
      type: "photo_pick",
      title: sub ? `Pilih ${body.count} gambar: ${sub}`.slice(0, 200) : `Pilih ${body.count} gambar`,
      input: {
        text: brief,
        photo_request: {
          subfolder: sub,
          count: body.count,
          notes: body.notes ?? "",
        },
      },
      trigger: "manual",
    },
    ws,
  );

  return { job_id: job.id };
}

function extractCaptionsFromEvents(
  runEvents: { type: string; payload: Record<string, unknown> }[],
): { captions: [string, string, string] | null } {
  let callCaptions: [string, string, string] | null = null;
  let savedCaptions: [string, string, string] | null = null;

  for (const ev of runEvents) {
    if (ev.type === "agent.tool_call" && ev.payload.tool === "photo_caption_save") {
      const args = ev.payload.args as { captions?: unknown } | undefined;
      if (Array.isArray(args?.captions) && args.captions.length >= 3) {
        const c = args.captions.slice(0, 3).map((x) => String(x ?? "").trim());
        if (c.every(Boolean)) callCaptions = [c[0]!, c[1]!, c[2]!];
      }
    }
    if (ev.type === "agent.tool_result" && ev.payload.tool === "photo_caption_save" && ev.payload.ok === true) {
      const data = ev.payload.data as { captions?: unknown } | undefined;
      if (Array.isArray(data?.captions) && data.captions.length >= 3) {
        const c = data.captions.slice(0, 3).map((x) => String(x ?? "").trim());
        if (c.every(Boolean)) savedCaptions = [c[0]!, c[1]!, c[2]!];
      } else if (callCaptions) {
        savedCaptions = callCaptions;
      }
    }
  }

  return { captions: savedCaptions };
}

export function listPhotoRequests(hub: Hub, ws: string): PhotoRequestItem[] {
  const jobRows = hub.db
    .select()
    .from(jobs)
    .where(and(eq(jobs.workspace_id, ws), eq(jobs.type, "photo_pick")))
    .orderBy(desc(jobs.created_at))
    .limit(20)
    .all();

  if (!jobRows.length) return [];

  const jobIds = jobRows.map((j) => j.id);
  const runRows = hub.db
    .select()
    .from(runs)
    .where(inArray(runs.job_id, jobIds))
    .orderBy(desc(runs.started_at))
    .all();

  const latestRunByJob = new Map<string, (typeof runRows)[number]>();
  for (const r of runRows) {
    if (!latestRunByJob.has(r.job_id)) latestRunByJob.set(r.job_id, r);
  }

  const runIds = [...latestRunByJob.values()].map((r) => r.id);
  const evRows = runIds.length
    ? hub.db
        .select({ run_id: events.run_id, type: events.type, payload: events.payload })
        .from(events)
        .where(
          and(
            inArray(events.run_id, runIds),
            inArray(events.type, ["agent.tool_call", "agent.tool_result", "run.failed", "job.cancelled"]),
          ),
        )
        .orderBy(asc(events.id))
        .all()
    : [];

  const eventsByRun = new Map<string, { type: string; payload: Record<string, unknown> }[]>();
  for (const ev of evRows) {
    if (!ev.run_id) continue;
    const arr = eventsByRun.get(ev.run_id) ?? [];
    arr.push({ type: ev.type, payload: (ev.payload ?? {}) as Record<string, unknown> });
    eventsByRun.set(ev.run_id, arr);
  }

  // Load image uploads attached during those runs (thumbnails uploaded via clipAttach)
  const runUploads = runIds.length
    ? hub.db
        .select({ id: uploads.id, run_id: uploads.run_id, name: uploads.name, content_type: uploads.content_type })
        .from(uploads)
        .where(and(eq(uploads.workspace_id, ws), inArray(uploads.run_id, runIds)))
        .orderBy(asc(uploads.created_at))
        .all()
    : [];

  const thumbsByRun = new Map<string, { id: string; name: string }[]>();
  for (const u of runUploads) {
    if (!u.run_id || !u.content_type.startsWith("image/")) continue;
    const arr = thumbsByRun.get(u.run_id) ?? [];
    arr.push({ id: u.id, name: u.name });
    thumbsByRun.set(u.run_id, arr);
  }

  return jobRows.map((job) => {
    const run = latestRunByJob.get(job.id) ?? null;
    const runEvs = run ? eventsByRun.get(run.id) ?? [] : [];
    const reqMeta = (job.input?.photo_request && typeof job.input.photo_request === "object"
      ? job.input.photo_request
      : {}) as Record<string, unknown>;

    // Also include attachments carried on job.input.attachments (from clipAttach)
    const inputAttachments = Array.isArray(job.input?.attachments)
      ? (job.input.attachments as { id?: string; name?: string; content_type?: string }[])
          .filter((a) => typeof a?.id === "string" && typeof a?.content_type === "string" && a.content_type.startsWith("image/"))
          .map((a) => ({ id: a.id!, name: a.name ?? "" }))
      : [];
    const runThumbs = run ? thumbsByRun.get(run.id) ?? [] : [];
    const availableThumbs = runThumbs.length ? runThumbs : inputAttachments;

    let outputFolder: string | null = null;
    let provider: string | null = null;
    let totalScanned = 0;
    let picks: PhotoPickedItem[] = [];
    let skipped: PhotoSkippedSummary = { total: 0, blurry: 0, dark_or_bright: 0, duplicate: 0, heic: 0 };
    let pickSummary: string | null = null;

    for (const ev of runEvs) {
      if (ev.type === "agent.tool_result" && ev.payload.tool === "photo_pick" && ev.payload.ok === true) {
        const out = (ev.payload.data ?? {}) as Record<string, unknown>;
        outputFolder = typeof out.folder === "string" ? out.folder : null;
        provider = typeof out.provider === "string" ? out.provider : null;
        totalScanned = typeof out.total_scanned === "number" ? out.total_scanned : 0;
        if (typeof ev.payload.summary === "string") pickSummary = ev.payload.summary;

        const sk = (out.skipped && typeof out.skipped === "object" ? out.skipped : {}) as Record<string, unknown>;
        const blurry = typeof sk.blurry === "number" ? sk.blurry : 0;
        const darkOrBright = typeof sk.dark_or_bright === "number" ? sk.dark_or_bright : 0;
        const duplicate = typeof sk.duplicate === "number" ? sk.duplicate : 0;
        const heic = typeof sk.heic === "number" ? sk.heic : 0;
        skipped = {
          total: blurry + darkOrBright + duplicate + heic,
          blurry,
          dark_or_bright: darkOrBright,
          duplicate,
          heic,
          ...(typeof out.heic_note === "string" ? { heic_note: out.heic_note } : {}),
        };

        if (Array.isArray(out.picks)) {
          picks = out.picks.map((raw, idx) => {
            const p = (raw ?? {}) as Record<string, unknown>;
            const file = String(p.file ?? "");
            const directThumb = typeof p.thumbnail_upload_id === "string" && p.thumbnail_upload_id ? p.thumbnail_upload_id : null;
            const matchedThumb =
              directThumb ??
              availableThumbs.find((t) => file && t.name.includes(file))?.id ??
              null;
            return {
              index: typeof p.index === "number" ? p.index : idx + 1,
              file,
              original: String(p.original ?? file),
              moment: String(p.moment ?? "lain-lain"),
              why: String(p.why ?? ""),
              score: typeof p.score === "number" ? p.score : null,
              thumbnail_upload_id: matchedThumb,
            };
          });
        }
      }
    }

    const { captions } = extractCaptionsFromEvents(runEvs);

    // Derive status + message
    let status: PhotoRequestStatus = "running";
    let message: string | null = pickSummary;

    const failEv = [...runEvs].reverse().find((e) => e.type === "run.failed" || e.type === "job.cancelled");
    const stateErr = run ? hub.store.state.runs[run.id]?.error ?? null : null;
    const evErr =
      (typeof failEv?.payload.error === "string" && failEv.payload.error.trim()) ||
      (typeof failEv?.payload.reason === "string" && failEv.payload.reason.trim()) ||
      null;

    if (job.status === "queued" || job.status === "running") {
      status = "running";
      message = job.status === "queued" ? "Menunggu runner..." : "Sedang memilih gambar...";
    } else if (job.status === "cancelled" || isStoppedRun(run)) {
      status = "stopped";
      message = stateErr || evErr || stoppedLabel(run?.outcome);
    } else if (job.status === "failed" || run?.status === "failed") {
      status = "failed";
      message = stateErr || evErr || "Pemilihan gambar gagal.";
    } else {
      status = "done";
      if (!picks.length && !outputFolder) {
        status = "failed";
        message = stateErr || evErr || "Larian selesai tetapi tiada gambar dipilih.";
      }
    }

    return {
      job_id: job.id,
      run_id: run?.id ?? null,
      created_at: job.created_at,
      subfolder: typeof reqMeta.subfolder === "string" ? reqMeta.subfolder : "",
      count: typeof reqMeta.count === "number" ? reqMeta.count : 8,
      notes: typeof reqMeta.notes === "string" ? reqMeta.notes : "",
      status,
      message,
      output_folder: outputFolder,
      provider,
      total_scanned: totalScanned,
      picks,
      skipped,
      captions,
    };
  });
}

export async function openPhotoRequestFolder(
  hub: Hub,
  ws: string,
  jobId: string,
): Promise<{ ok: true; opened: string }> {
  const job = hub.db
    .select()
    .from(jobs)
    .where(and(eq(jobs.id, jobId), eq(jobs.workspace_id, ws), eq(jobs.type, "photo_pick")))
    .get();
  if (!job) {
    throw new HttpError(404, "Permintaan gambar tidak ditemui.");
  }

  const req = listPhotoRequests(hub, ws).find((r) => r.job_id === jobId);
  if (!req?.output_folder) {
    throw new HttpError(400, "Folder output belum tersedia untuk larian ini.");
  }

  const agent = findPhotoPickerAgent(hub, ws);
  const photoFolder = agent.config.photo_folder?.trim() ?? "";
  if (!photoFolder) {
    throw new HttpError(409, "Set Photo folder dalam Agents → Pemilih Gambar dahulu.");
  }

  const res = await hub.sendPhotoCmd(agent.runner_id ?? null, "open_folder", {
    photo_folder: photoFolder,
    folder: req.output_folder,
  });
  if (!res.ok) {
    const st = res.status;
    const code: 400 | 403 | 404 | 409 | 502 | 504 =
      st === 403 || st === 404 || st === 409 || st === 502 || st === 504 ? st : st === 503 ? 502 : 400;
    throw new HttpError(code, res.error ?? "Gagal membuka folder output.");
  }
  const opened = (res.data as { opened?: string } | undefined)?.opened ?? req.output_folder;
  return { ok: true, opened };
}
