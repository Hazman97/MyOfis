# 079 report

## Changed files
- `packages/shared/src/photos.ts`: Pure photo-curation logic — `dHash` (9×8 grayscale → 64-bit bigint), `hamming`, `groupNearDuplicates` (keeps sharpest), `technicalScore` (blur + dark < 40 / blown-out > 220 penalties), `pickStory` (moment variety, story order then score, min 2 / max `count`), `outputName` (safe characters + preserved extension), `parseVisionSheetJson`, `aiSoundingProblems`, and `sharedWordCopyProblem` (8-word copy guard). Exported from `packages/shared/src/index.ts`.
- `packages/shared/src/entities.ts`: Added `AgentConfig.photo_folder` (owner-only absolute path on runner PC).
- `packages/shared/test/photos.test.ts`: 9 unit tests covering dHash/hamming, near-duplicate grouping, exposure/blur penalties, story spreading & bounds, `outputName`, `aiSoundingProblems`, 8-word copy check, and vision JSON parsing.
- `packages/tools/src/photos.ts`: Implemented `photo_pick` (relative subfolder + `realpath` escape guard, `.jpg/.jpeg/.png/.webp` up to 2,000 files, `.heic` decode probe/skip notice, single-call ffmpeg 512px thumb + `blurdetect` + `signalstats` + 9×8 gray dHash with max 2 concurrent ffmpeg processes & scrubbed env, `.myofis-photos/` cache, top-45 shortlist tiled into up to 5×9 contact sheets via `ctx.describeImages` with 1 retry & technical-score fallback, byte-copy into unique `Pilihan AI - <subfolder> - <YYYY-MM-DD HHmm>` folder preserving original dates, originals untouched, up to 4 thumbnails attached) and `photo_caption_save` (per-run folder guard, AI-cliché + 8-word web copy guard, writes UTF-8 `caption.txt`). Registered in `packages/tools/src/index.ts`.
- `packages/tools/src/types.ts`, `packages/tools/src/research.ts`, `apps/runner/src/runtimes/toolContext.ts`: Added `providerName` and per-run `webTexts` capture on `ToolContext` for provider reporting and 8-word web copy checks.
- `packages/tools/test/photos.test.ts`: 3 end-to-end tool tests covering path/symlink safety, real ffmpeg generation/blur/duplicate skipping, SHA-256 original integrity, warm cache reuse (0 ffmpeg calls on 2nd run), non-overwriting output folders, vision retry + fallback, and `photo_caption_save` guards.
- `packages/agents/src/photoPicker.ts`, `packages/agents/src/index.ts`, `apps/hub/src/seed.ts`: Added built-in skill `ig-caption-santai`, built-in agent `photo-picker` ("Pemilih Gambar", `max_run_minutes: 30`, enabled, `preferredProvider: "canopy-ai"`), and updated `apps/hub/test/memory.test.ts` for the new built-in skill.
- `apps/hub/src/auth.ts`, `apps/hub/src/http.ts`: Guarded `config.photo_folder` as owner-only (matching `clip_folder`).
- `apps/web/src/views/AgentsView.vue`: Added owner-only **Photo folder (on the runner PC)** field with warning banner when set without a pinned runner.
- `docs/photo-picker.md`, `docs/manual.html`: Added setup/safety documentation and BM manual section 56.

## Proof run (30 generated images in a temp folder)
Ran `photo_pick` + `photo_caption_save` on a temp folder of 30 generated JPGs (22 varied frames, 4 exact duplicates, 2 blurred, 2 dark) and cleaned up the temp folder afterward:

```json
{
  "ok": true,
  "summary": "Picked 8/30 photos → C:\\Users\\Hazman\\AppData\\Local\\Temp\\myofis-079-demo-iEJjBO\\Pilihan AI - Kahwin-Demo - 2026-12-05 0714 · skipped: 2 blurry, 2 dark/bright, 15 duplicate · provider: canopy-ai",
  "output": {
    "folder": "C:\\Users\\Hazman\\AppData\\Local\\Temp\\myofis-079-demo-iEJjBO\\Pilihan AI - Kahwin-Demo - 2026-12-05 0714",
    "picks": [
      { "index": 1, "file": "01-persiapan-IMG_0016.jpg", "original": "IMG_0016.jpg", "moment": "persiapan", "score": 94.7, "why": "momen persiapan jelas & kemas" },
      { "index": 2, "file": "02-persiapan-IMG_0006.jpg", "original": "IMG_0006.jpg", "moment": "persiapan", "score": 91, "why": "momen persiapan jelas & kemas" },
      { "index": 3, "file": "03-akad-IMG_0001.jpg", "original": "IMG_0001.jpg", "moment": "akad/nikah", "score": 91.4, "why": "momen akad/nikah jelas & kemas" },
      { "index": 4, "file": "04-sanding-IMG_0022.jpg", "original": "IMG_0022.jpg", "moment": "sanding", "score": 86.6, "why": "momen sanding jelas & kemas" },
      { "index": 5, "file": "05-keluarga-IMG_0010.jpg", "original": "IMG_0010.jpg", "moment": "keluarga", "score": 77.6, "why": "momen keluarga jelas & kemas" },
      { "index": 6, "file": "06-kawan-IMG_0005.jpg", "original": "IMG_0005.jpg", "moment": "kawan", "score": 93.6, "why": "momen kawan jelas & kemas" },
      { "index": 7, "file": "07-detail-IMG_0011.jpg", "original": "IMG_0011.jpg", "moment": "detail", "score": 84.6, "why": "momen detail jelas & kemas" },
      { "index": 8, "file": "08-lain-lain-IMG_0017.jpg", "original": "IMG_0017.jpg", "moment": "lain-lain", "score": 85.6, "why": "momen lain-lain jelas & kemas" }
    ],
    "total_scanned": 30,
    "skipped": { "blurry": 2, "dark_or_bright": 2, "duplicate": 15, "heic": 0 },
    "provider": "canopy-ai",
    "vision_used": true,
    "vision_fallback": false,
    "attached_thumbnails": 4
  }
}
```

Generated `caption.txt`:
```text
Pilihan 1 (1 baris)
14 Disember, Masjid Putra. Akhirnya sah juga 🤍

Pilihan 2 (2 baris)
14 Disember di Shah Alam, alhamdulillah semua berjalan lancar.
Terima kasih mak ayah dan kawan-kawan yang datang doakan kami 🤍

Pilihan 3 (3 baris)
Dari pagi sampai petang penat tapi puas hati.
Syukur ramai yang sudi luang masa datang majlis kami.
Moga rumah tangga kami kekal sampai bila-bila. #nikah #2026
```

## What I did NOT do or could not check, and why
- Did not touch any of the owner's real photo folders.
- Did not visually inspect `AgentsView.vue` in a live browser (verified via `vue-tsc` and `vite build`).
- Did not commit (per task instructions).

## Verify (auto, 2026-12-05 07:25 KL, git 155af28 + 76 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 42 s | ok |
| test | 1 | 544 s | 662 pass / 1 skip / 2 fail (Ran 665 tests across 120 files) |
| build | 0 | 15 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### test (exit 1)
```text
(pass) Video HD (hdPlan & WhatsApp args) > every target remuxes an already-fitting file
(pass) Video HD (hdPlan & WhatsApp args) > phone 4K HEVC 10-bit VFR re-encodes with clear reasons for all targets
(pass) Video HD (hdPlan & WhatsApp args) > Status > 60 s produces a split warning and never refuses
(pass) Video HD (hdPlan & WhatsApp args) > WhatsApp > 64 MB produces a soft size warning and never refuses
(pass) Video HD (hdPlan & WhatsApp args) > buildEditArgs produces WhatsApp keep-aspect scale, 2.5M maxrate, AAC 128k, 30 fps
(pass) TikTok HD with real ffmpeg > auto: a ready MOV is remuxed to MP4 untouched; a 25 fps wide clip is re-encoded to 1080×1920 30 fps [1594.00ms]
(pass) TikTok HD with real ffmpeg > auto: an already-prepared attachment is reused as-is without re-encoding or uploading again [47.00ms]
(pass) TikTok HD with real ffmpeg > isHdPrepared recognizes prepared filenames per target and video_tiktok_hd keeps exact old output shape [140.00ms]
(pass) TikTok HD with real ffmpeg > video_hd renders real testsrc2 clips for tiktok, whatsapp (landscape & portrait), and whatsapp_status [6329.00ms]
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > EditPlan.overlays adds overlay inputs and colorkey/overlay filter chain in buildEditArgs
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > per-boundary transition list computes finishedSeconds, subtitleCues, and xfade per cut
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > letterbox crop and per-clip fit override apply before 9:16 reframing [15.00ms]
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > pure helpers: shotsFromScenes, parseCropdetect, parseSignalstats, parseVisionShotLine, chooseClipFit, evaluateReview
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > captionsAss wraps emoji 🔥 in a monochrome outline font override so libass never renders tofu
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > generateAnimatedCaptions + captionsAss wraps emoji exactly once with no /fn literal leakage
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > repeat guard refuses the 3rd identical failed tool call with a clear error message
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > vertical, story (with segment), feed_4x5, and square produce expected scale/crop/blur and bitrate caps
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > 039 review fix #3: video_hd story on a 65 s lavfi clip outputs 2 files with part/parts [10610.00ms]

packages\tools\test\web.test.ts:
(pass) http_check > reports status and text [15.00ms]
(pass) http_check > host allowlist and scheme are enforced
(pass) browser_check (real Chromium via the Node worker) > healthy page: OK, screenshot uploaded, artifact event [1422.00ms]
(pass) browser_check (real Chromium via the Node worker) > visual diff: same page unchanged, changed background detected [4094.00ms]
(pass) browser_check (real Chromium via the Node worker) > broken pages: HTTP 500 and uncaught JS errors are reported [2515.00ms]
(pass) system_metrics and write_report > metrics and report

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment


2 tests failed:
(fail) /api/system describes the running system from code: schema with foreign keys, counts, versions, no secrets [344.00ms]
(fail) skills > agent proposes, owner approves, file is written; patch and delete also wait for approval [922.00ms]

 662 pass
 1 skip
 2 fail
 7345 expect() calls
Ran 665 tests across 120 files. [543.45s]
```

</details>

## Verify (auto, 2026-12-05 07:36 KL, git 155af28 + 77 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 41 s | ok |
| test | 0 | 500 s | 664 pass / 1 skip / 0 fail (Ran 665 tests across 120 files) |
| build | 0 | 3 s | ok |
