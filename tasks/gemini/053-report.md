# Task 053 Report: Long video → many shorts (highlights + score) + auto reframe to 9:16

## Changed files
- `packages/shared/src/highlights.ts`: pure `candidateWindows`, `snapModelHighlights` (drops out-of-video times, snaps valid ones to nearest candidate), `pickHighlights`, and `HighlightCandidate` / `ScoredHighlight` / `StoredHighlights` schemas.
- `packages/shared/src/reframe.ts`: pure `cropPath` (dead-zone jitter suppression, max pan speed, gap hold, scene-cut jump, multi-speaker turns) and `buildCropXExpr` (piecewise-linear ffmpeg `crop` X expression ≤ 120 keyframes).
- `packages/shared/src/video.ts`, `packages/shared/src/marketing.ts`, `packages/shared/src/index.ts`: added `Clip.reframe`, `DIRECT_JOBS.make_shorts`, `WebPost.score`, and exports.
- `apps/hub/drizzle/0015_uploads_highlights.sql`, `apps/hub/drizzle/meta/_journal.json`, `apps/hub/src/db/schema.ts`: migration adding `uploads.highlights` JSON column.
- `packages/tools/browser/worker.mjs`, `assets/models/LICENSES`: added `{ mode: "faces" }` in the Node worker with pinned YuNet ONNX (MIT licence) + SHA-256 check and graceful fallback to centre crop when `onnxruntime-node` or model file is absent.
- `packages/tools/src/video.ts`: `buildEditArgs` applies dynamic piecewise-linear `crop` when `Clip.reframe.keyframes` is present.
- `packages/tools/src/highlights.ts`, `packages/tools/src/index.ts`, `packages/tools/src/types.ts`: added `find_highlights` and `make_shorts` tools (`TOOL_REGISTRY` count `69`).
- `apps/hub/src/http.ts`, `apps/hub/src/studio.ts`, `apps/runner/src/runtimes/direct.ts`, `packages/agents/src/editor.ts`: wired `highlights_get`/`highlights_put` runner video-data actions (guarded by runner token + running run + agent tool list + job attachment membership), `POST /api/videos/:id/highlights`, `POST /api/videos/:id/shorts`, `make_shorts` direct runtime, and Editor tools.
- `apps/web/src/api/http.ts`, `apps/web/src/views/VideoStudioView.vue`, `CLAUDE.md`: added Video Studio "Jadikan shorts" panel (videos ≥ 60 s) + scored highlights list with per-short render buttons.
- `packages/tools/test/highlights-reframe.test.ts`, `apps/hub/test/manual.test.ts`: unit, synthetic track, real ffmpeg reframe moving-box render, and 3-min lavfi `find_highlights` + `make_shorts` tests.

## Commands run (raw final lines)
- `bun test packages/tools/test/highlights-reframe.test.ts apps/hub/test/manual.test.ts`:
```text
 9 pass
 0 fail
 65 expect() calls
Ran 9 tests across 2 files. [16.21s]
```

- `bun run typecheck; if ($LASTEXITCODE -eq 0) { bun run --cwd apps/web build }`:
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
$ vite build
vite v8.3.4 building client environment for production...
transforming...
✓ 4119 modules transformed.
...
✓ built in 3.66s
```

## What I did NOT do or could not check, and why
- Real talking-head landscape clip from the owner's PC + live YuNet ONNX download: **NOT RUN** (no owner video file specified; verified with a real 3-min lavfi video + real ffmpeg moving white box reframe render and verified missing-ONNX fallback to centre crop).
- Full `bun test` across all 97 files: **NOT RUN YET** (will be run after completing the ordered batch 053–056, or can be re-run individually).
