# Task 052 Report: Brand watermark + intro/outro on videos

## Step 1: Shared schemas, `video_card` template, `hdPlan()` & `watermarkOverlaySpec()`
- Added `BrandWatermarkPosition`, `BrandVideoWatermark`, `BrandVideoIntro`, `BrandVideoOutro`, `BrandVideo`, and `BrandKit.video` in `packages/shared/src/marketing.ts`.
- Added `"video_card"` to `DesignTemplateId`, optional `width`/`height` overrides in `DesignRenderOptions`, and the offline `video_card` HTML template in `packages/shared/src/design.ts`.
- Added `HdBrandOption`, `watermarkOverlaySpec()` (clamps size 6–20%, opacity 0.3–1, margin 1–20%, and keeps ≥ 12% bottom safe zone on vertical 9:16 frames), and optional `brand` parameter to `hdPlan()` in `packages/shared/src/video.ts`. Missing logo skips watermark with warning `"Logo jenama tiada; watermark dilangkau."` and never fails the render.

## Step 2: `buildHdArgs`, `video_hd` tool, runner direct runtime & hub routes
- Extended `buildHdArgs()` in `packages/tools/src/video.ts` with optional `brand?: HdBrandOption`: adds logo `-i`, `scale`/`format=rgba,colorchannelmixer=aa=<opacity>`/`overlay`, and intro/outro still-card `-loop 1` + silent `anullsrc` `concat`, returning `finishedSeconds`.
- Updated `runVideoHd()` and `videoHdTool` (`brand: z.boolean().default(false)`, `project?: string`): resolves project Brand Kit, downloads room-scoped logo upload, renders `video_card` PNGs via Playwright worker, applies outro only on the last part of split Stories, and preserves GPU lock + NVENC → x264 fallback.
- Wired `brand` and `project_id` through `apps/runner/src/runtimes/direct.ts`, `apps/hub/src/studio.ts` (`videoHd`, `quickPost`, `bulkQuickPost`), and `apps/hub/src/http.ts` (`POST /api/videos/:id/hd`). Public Video HD (`/video-hd/public`) never passes `brand`.

## Step 3: Web UI & Docs
- Added **Video** card in Projects → Brand (`apps/web/src/components/BriefPanel.vue`) with watermark controls, intro/outro controls, and a live 9:16 browser preview (showing logo placement + 12% TikTok UI safe zone, zero server render).
- Added per-project **"Letak logo (watermark & kad jenama)"** switch in `apps/web/src/views/QuickPostView.vue` (Single & Bulk, defaults ON when enabled in Brand Kit) and **"Letak logo & kad jenama"** checkbox in `apps/web/src/views/VideoHdView.vue`.
- Updated `apps/web/src/api/http.ts`, `apps/web/src/views/DesignStudioView.vue`, and `CLAUDE.md`.

## Step 4: Tests, Frame Grabs, Screenshot & Final Verification
- Visual proofs (captured on temp DB & dir, never `data/`; confirmed `chrome-headless-shell count: 0`):
  - Branded render frame grab PNG (start = intro card at 0.5 s, middle = watermarked clip at 3.0 s, end = outro card at 5.8 s):
    `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\052\052-branded-frames.png`
  - Projects → Brand → Video card with live 9:16 watermark preview:
    `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\052\052-brand-video-card.png`

### Raw command outputs
- `bun test packages/tools/test/brand-video.test.ts`:
```text
 5 pass
 0 fail
 44 expect() calls
Ran 5 tests across 1 file. [4.82s]
```

- `bun run typecheck; if ($LASTEXITCODE -eq 0) { bun run --cwd apps/web build }`:
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
$ vite build
vite v8.3.4 building client environment for production...
transforming...
✓ 4117 modules transformed.
...
✓ built in 4.50s
```

- Full `bun test`:
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 501 pass
 1 skip
 0 fail
 5986 expect() calls
Ran 502 tests across 96 files. [497.73s]
```

- Live posting to social platforms: **NOT RUN**.
