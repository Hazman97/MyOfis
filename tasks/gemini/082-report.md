# Task 082 Report: "Pilih Gambar" page (`/photos`)

## Summary of changes

### Part A — Shared, Tools, Runner & Hub
- **`packages/shared/src/photos.ts`**:
  - Added pure `photoPickBrief({ subfolder, count, notes })` fixed Malay prompt template clamping `count` to `5..10` (default `8`), instructing `photo-picker` to call `photo_pick` with exact arguments, call `skill_view("ig-caption-santai")`, save 3 captions via `photo_caption_save`, and use only facts from `notes`.
  - Added pure `parseCaptionFile(content)` fallback parser for `caption.txt`.
- **`packages/shared/src/protocol.ts`**:
  - Added `photo.cmd` (`HubToRunner`, `list_folders` | `open_folder`) and `photo.res` (`RunnerToHub`) over the existing runner WebSocket (no new port).
- **`packages/tools/src/photos.ts` & `packages/tools/src/index.ts`**:
  - Added `listPhotoSubfolders(photoFolder)`: scans 1 level deep inside `photo_folder`, counts photos per subfolder and root, skips dot-folders and `Pilihan AI - *` output folders, reuses `resolvePhotoTarget`, and refuses/excludes any symlink resolving outside `photo_folder`.
  - Added `openPhotoFolderOnHost(photoFolder, targetPath)`: returns `400 "buka folder hanya untuk PC Windows"` on non-Windows, verifies `realpath(targetPath)` stays inside `realpath(photoFolder)`, and spawns `explorer.exe` with argv only (never a shell).
  - Recorded `thumbnail_upload_id` on `photo_pick` output items and `captions` on `photo_caption_save` output (additive, non-breaking).
- **`apps/runner/src/client.ts` & `apps/hub/src/core.ts`**:
  - Wired `#handlePhotoCmd` on the runner and `sendPhotoCmd` + `#photoWaiters` on the hub, targeting the `photo-picker` agent's pinned runner (`agent.runner_id`).
- **`apps/hub/src/photoRequests.ts` & `apps/hub/src/http.ts`**:
  - `GET /api/photos/folders` (room-scoped via `visibleAgents`; returns `{ configured: false }` when `photo_folder` is not set).
  - `POST /api/photos/pick` (validates `subfolder`, `count: 5..10`, `notes ≤ 500`, queues `photo_pick` job with `photoPickBrief` and no chat history).
  - `GET /api/photos/requests` (last 20 `photo_pick` jobs in the workspace, deriving status, output folder, story-ordered picks + thumbnail upload IDs, skipped counts, and 3 captions purely from run tool events without re-scanning disk).
  - `POST /api/photos/requests/:id/open-folder` (room-scoped; asks the pinned runner to open the output folder in Explorer after `realpath` check).

### Part B — Web Page (`/photos`) & Docs
- **`apps/web/src/api/http.ts`**: added `photoFolders`, `photoPick`, `photoRequests`, `photoOpenFolder`.
- **`apps/web/src/views/PhotosView.vue`**, **`apps/web/src/router.ts`**, **`apps/web/src/components/shell/AppShell.vue`**:
  - Added `/photos` ("Pilih Gambar") in the Work sidebar group & mobile More menu.
  - Form with folder select (with photo counts), count chips `5–10` (default `8`), notes box (`"Tarikh/tempat/nama yang boleh masuk caption (kalau nak)"`), and **Pilih** button; friendly card linking to Agents → Pemilih Gambar when `photo_folder` is not configured.
  - Results list (newest first, 5 s polling while any is running): 2-column grid on 390 px (3–4 columns on desktop), story order `#1..#N`, moment tag, reason under each, tap-to-view lightbox, skipped summary, **Buka folder** button, 3 caption cards (`1/2/3 baris`) with character count and **Salin** button, and failure/stop message with **Cuba lagi**.
  - Design tokens only; Tailwind v4 canonical spacing classes; casual Malay copy; no posting; originals never modified.
- **`docs/decisions/content-and-social.md`**: added one-bullet Task 082 decision note.

## Tests added
- `apps/hub/test/photo-picker-page.test.ts` (6 tests covering `photoPickBrief`, `parseCaptionFile`, `listPhotoSubfolders` including symlink escape refusal, `openPhotoFolderOnHost` outside-path refusal + non-Windows 400 + Windows `explorer.exe` argv spawn, not-configured `{ configured: false }` + 409, full hub flow with fake runner + fake run events + another room refused).

## Screenshots (outside repo)
Captured via Playwright against the built `apps/web/dist` served locally with mocked `/api/photos/*` states (all 5 verified with `overflow: false` and `0` leftover `chrome-headless-shell` processes):
- Done (1440 px, light): `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\082\photos-done-1440-light.png`
- Done (390 px, dark, 2-column grid): `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\082\photos-done-390-dark.png`
- Empty (1440 px, light): `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\082\photos-empty-1440-light.png`
- Not configured (390 px, light): `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\082\photos-not-configured-390-light.png`
- Running (390 px, dark): `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\082\photos-running-390-dark.png`

## What was NOT run
- No real vision model call on real personal photos.
- No live Windows Explorer window spawned against a real photo folder (spawned argv verified via injectable `spawnFn` in unit tests).
- No `git commit`.

## Verify (auto, 2026-12-05 17:24 KL, git 1cf0f72 + 94 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 2 | 20 s | fail |
| test | 0 | 535 s | 756 pass / 1 skip / 0 fail (Ran 757 tests across 137 files) |
| build | 0 | 4 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### typecheck (exit 2)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
apps/hub/src/photoRequests.ts(421,25): error TS2345: Argument of type 'number' is not assignable to parameter of type '400 | 403 | 404 | 401 | 409 | 429 | 502 | 504'.
apps/hub/test/photo-picker-page.test.ts(164,14): error TS2322: Type '{ photo_folder: string; }' is not assignable to type '{ shell_allowlist: string[]; read_paths: string[]; http_allowlist: string[]; max_steps: number; max_run_minutes: number; max_run_tokens: number; runtime: "ai-sdk" | "opencode"; self_review: boolean; ... 8 more ...; mcp: { ...; }[]; } | SQL<...> | SQLiteColumn<...> | undefined'.
  Type '{ photo_folder: string; }' is missing the following properties from type '{ shell_allowlist: string[]; read_paths: string[]; http_allowlist: string[]; max_steps: number; max_run_minutes: number; max_run_tokens: number; runtime: "ai-sdk" | "opencode"; self_review: boolean; ... 8 more ...; mcp: { ...; }[]; }': shell_allowlist, read_paths, http_allowlist, max_steps, and 12 more.
apps/hub/test/photo-picker-page.test.ts(187,14): error TS2322: Type '{ photo_folder: string; }' is not assignable to type '{ shell_allowlist: string[]; read_paths: string[]; http_allowlist: string[]; max_steps: number; max_run_minutes: number; max_run_tokens: number; runtime: "ai-sdk" | "opencode"; self_review: boolean; ... 8 more ...; mcp: { ...; }[]; } | SQL<...> | SQLiteColumn<...> | undefined'.
  Type '{ photo_folder: string; }' is missing the following properties from type '{ shell_allowlist: string[]; read_paths: string[]; http_allowlist: string[]; max_steps: number; max_run_minutes: number; max_run_tokens: number; runtime: "ai-sdk" | "opencode"; self_review: boolean; ... 8 more ...; mcp: { ...; }[]; }': shell_allowlist, read_paths, http_allowlist, max_steps, and 12 more.
apps/hub/test/photo-picker-page.test.ts(203,31): error TS2345: Argument of type '{ runnerId: string; name: string; lastSeen: number; send(msg: { type: "welcome"; runner_id: string; heartbeat_interval_ms: number; } | { type: "run.assign"; assignment: { run_id: string; job: { id: string; type: string; title: string; input: Record<...>; project_id: string | null; }; ... 10 more ...; mcp_servers: { ...' is not assignable to parameter of type 'RunnerConn'.
  Property 'maxRuns' is missing in type '{ runnerId: string; name: string; lastSeen: number; send(msg: { type: "welcome"; runner_id: string; heartbeat_interval_ms: number; } | { type: "run.assign"; assignment: { run_id: string; job: { id: string; type: string; title: string; input: Record<...>; project_id: string | null; }; ... 10 more ...; mcp_servers: { ...' but required in type 'RunnerConn'.
apps/hub/test/photo-picker-page.test.ts(217,15): error TS2345: Argument of type '{ runnerId: string; name: string; lastSeen: number; send(msg: { type: "welcome"; runner_id: string; heartbeat_interval_ms: number; } | { type: "run.assign"; assignment: { run_id: string; job: { id: string; type: string; title: string; input: Record<...>; project_id: string | null; }; ... 10 more ...; mcp_servers: { ...' is not assignable to parameter of type 'RunnerConn'.
  Property 'maxRuns' is missing in type '{ runnerId: string; name: string; lastSeen: number; send(msg: { type: "welcome"; runner_id: string; heartbeat_interval_ms: number; } | { type: "run.assign"; assignment: { run_id: string; job: { id: string; type: string; title: string; input: Record<...>; project_id: string | null; }; ... 10 more ...; mcp_servers: { ...' but required in type 'RunnerConn'.
apps/hub/test/photo-picker-page.test.ts(227,30): error TS2345: Argument of type '{ runnerId: string; name: string; lastSeen: number; send(msg: { type: "welcome"; runner_id: string; heartbeat_interval_ms: number; } | { type: "run.assign"; assignment: { run_id: string; job: { id: string; type: string; title: string; input: Record<...>; project_id: string | null; }; ... 10 more ...; mcp_servers: { ...' is not assignable to parameter of type 'RunnerConn'.
  Property 'maxRuns' is missing in type '{ runnerId: string; name: string; lastSeen: number; send(msg: { type: "welcome"; runner_id: string; heartbeat_interval_ms: number; } | { type: "run.assign"; assignment: { run_id: string; job: { id: string; type: string; title: string; input: Record<...>; project_id: string | null; }; ... 10 more ...; mcp_servers: { ...' but required in type 'RunnerConn'.
apps/hub/test/photo-picker-page.test.ts(286,17): error TS2769: No overload matches this call.
  Overload 1 of 2, '(value: { type: string | SQL<unknown> | Placeholder<string, any>; payload: Record<string, unknown> | SQL<unknown> | Placeholder<string, any>; ts: string | SQL<...> | Placeholder<...>; id?: number | ... 2 more ... | undefined; workspace_id?: string | ... 3 more ... | undefined; agent_id?: string | ... 3 more ... | undefined; run_id?: string | ... 3 more ... | undefined; }): SQLiteInsertBase<...>', gave the following error.
    Argument of type '({ ts: string; run_id: string; job_id: string; agent_id: string; type: string; payload: { tool: string; ok: boolean; summary: string; output: { folder: string; provider: string; total_scanned: number; skipped: { ...; }; picks: ({ ...; } | { ...; })[]; }; }; } | { ...; })[]' is not assignable to parameter of type '{ type: string | SQL<unknown> | Placeholder<string, any>; payload: Record<string, unknown> | SQL<unknown> | Placeholder<string, any>; ts: string | SQL<...> | Placeholder<...>; id?: number | ... 2 more ... | undefined; workspace_id?: string | ... 3 more ... | undefined; agent_id?: string | ... 3 more ... | undefined;...'.
      Type '({ ts: string; run_id: string; job_id: string; agent_id: string; type: string; payload: { tool: string; ok: boolean; summary: string; output: { folder: string; provider: string; total_scanned: number; skipped: { ...; }; picks: ({ ...; } | { ...; })[]; }; }; } | { ...; })[]' is missing the following properties from type '{ type: string | SQL<unknown> | Placeholder<string, any>; payload: Record<string, unknown> | SQL<unknown> | Placeholder<string, any>; ts: string | SQL<...> | Placeholder<...>; id?: number | ... 2 more ... | undefined; workspace_id?: string | ... 3 more ... | undefined; agent_id?: string | ... 3 more ... | undefined;...': type, payload, ts
apps/hub/test/photo-picker-page.test.ts(372,10): error TS2769: No overload matches this call.
  Overload 1 of 2, '(value: { type: string | SQL<unknown> | Placeholder<string, any>; payload: Record<string, unknown> | SQL<unknown> | Placeholder<string, any>; ts: string | SQL<...> | Placeholder<...>; id?: number | ... 2 more ... | undefined; workspace_id?: string | ... 3 more ... | undefined; agent_id?: string | ... 3 more ... | undefined; run_id?: string | ... 3 more ... | undefined; }): SQLiteInsertBase<...>', gave the following error.
    Object literal may only specify known properties, and 'job_id' does not exist in type '{ type: string | SQL<unknown> | Placeholder<string, any>; payload: Record<string, unknown> | SQL<unknown> | Placeholder<string, any>; ts: string | SQL<...> | Placeholder<...>; id?: number | ... 2 more ... | undefined; workspace_id?: string | ... 3 more ... | undefined; agent_id?: string | ... 3 more ... | undefined;...'.
  Overload 2 of 2, '(values: { type: string | SQL<unknown> | Placeholder<string, any>; payload: Record<string, unknown> | SQL<unknown> | Placeholder<string, any>; ts: string | SQL<...> | Placeholder<...>; id?: number | ... 2 more ... | undefined; workspace_id?: string | ... 3 more ... | undefined; agent_id?: string | ... 3 more ... | undefined; run_id?: string | ... 3 more ... | undefined; }[]): SQLiteInsertBase<...>', gave the following error.
    Object literal may only specify known properties, and 'ts' does not exist in type '{ type: string | SQL<unknown> | Placeholder<string, any>; payload: Record<string, unknown> | SQL<unknown> | Placeholder<string, any>; ts: string | SQL<...> | Placeholder<...>; id?: number | ... 2 more ... | undefined; workspace_id?: string | ... 3 more ... | undefined; agent_id?: string | ... 3 more ... | undefined;...'.
```

</details>

## Verify (auto, 2026-12-05 17:35 KL, git 1cf0f72 + 94 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 38 s | ok |
| test | 0 | 552 s | 756 pass / 1 skip / 0 fail (Ran 757 tests across 137 files) |
| build | 0 | 5 s | ok |


## Fixes after review

All findings from `082-review.md` were fixed:

- **H1 (Real `agent.tool_call` / `agent.tool_result` event contract):** Added optional size-capped (≤ 16 KB), redacted `data` field to `agent.tool_result` in `packages/shared/src/events.ts`, `ToolOutput.eventData` in `packages/tools/src/types.ts`, and `runTool` in `packages/tools/src/run.ts`. Only `photo_pick` and `photo_caption_save` in `packages/tools/src/photos.ts` populate `eventData` (no secrets). Updated `apps/hub/src/photoRequests.ts` to query and match real `agent.tool_call` and `agent.tool_result` events (`payload.data`).
- **M1 (All thumbnails attached for `photo_pick` page jobs):** Passed `jobType: ctx.assignment.job.type` into `ToolContext` (`apps/runner/src/runtimes/toolContext.ts`), and updated `photoPickTool` (`packages/tools/src/photos.ts`) to attach thumbnails for all picks (≤ 10) when `ctx.jobType === "photo_pick"` while keeping the 4-thumbnail cap for chat/Telegram runs.
- **M2 (No positional thumbnail fallback):** Removed `availableThumbs[idx]` fallback in `apps/hub/src/photoRequests.ts`; thumbnails match strictly by `thumbnail_upload_id` or filename.
- **L1 (Unpinned runner refused, no fallback):** Updated `Hub.sendPhotoCmd` (`apps/hub/src/core.ts`) to return `409` when `runnerId` is null (never falling back to an arbitrary connected runner), and `listPhotoFolders` (`apps/hub/src/photoRequests.ts`) to return `{ configured: true, runner_online: false, error: "Pin runner dulu" }`.
- **L2 (No local `caption.txt` disk fallback):** Removed `existsSync`/`readFileSync` fallback in `apps/hub/src/photoRequests.ts`; captions come purely from `agent.tool_call` / `agent.tool_result.data`.
- **L3 (Scrubbed env for `explorer.exe`):** Passed `env: scrubbedFfmpegEnv()` to `Bun.spawn` in `openPhotoFolderOnHost` (`packages/tools/src/photos.ts`).
- **L4 (`GET /api/photos/folders` without agent):** Returns `{ configured: false, agent_id: null, agent_name: null, runner_online: false, error: "agent tak ada dalam bilik ini", root_count: 0, folders: [] }` instead of throwing 404. Updated `PhotoFoldersResponse` in `apps/web/src/api/http.ts`.
- **L5 (Remove duplicate `photo.cmd`):** Removed `photo.cmd` from `HubToWeb` in `packages/shared/src/protocol.ts` (declared only in `HubToRunner`).

### Real End-to-End Verification & Screenshots
- `bun test apps/hub/test/photo-picker-page.test.ts packages/tools/test/photos.test.ts`: **10 pass / 0 fail** (113 expect calls), including a new real end-to-end test running real `runTool(photoPickTool)` + `runTool(photoCaptionSaveTool)` over 6 ffmpeg-generated JPGs, emitting real `agent.tool_call`/`agent.tool_result` events to SQLite, and verifying `GET /api/photos/requests` returns all 5 real thumbnails, output folder, and all 3 captions.
- Real end-to-end Playwright screenshots of `/photos` served directly from a live temp SQLite hub (no mocked API):
  - `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\082\photos-real-e2e-1440-light.png` (`1440×1440`, 5/5 real `<img>` loaded, captions & folder shown, 0px overflow)
  - `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\082\photos-real-e2e-390-dark.png` (`390×390`, 0px overflow)
