# 104 report

## Changed files
- `apps/web/src/views/BoothView.vue`: added "Cari gambar tetamu" share-code search box (`api.boothPhotoByCode`, Enter-to-search, busy spinner, 404 inline error), corner share-code badges on photo grid tiles (only when `share_code` is set), and upgraded lightbox with large monospace share code, "Salin kod" copy button, `booth_name` chip, full-print download link (`/api/uploads/<full_upload_id>` with `download`), and muted pending note when `full_upload_id` is null. Kept all existing API calls, polling, draft/baseRev/dirty/conflict logic, `ago()`, and `ACTIONS` unchanged.

## Commands run
- `bun run typecheck` → passed (`vue-tsc --noEmit -p tsconfig.json`, exit 0)
- `bun test apps/hub/test/booth.test.ts` → `14 pass, 0 fail, 75 expect() calls`
- `bun run --cwd apps/web build` → `✓ built in 3.28s`
- Tailwind canonical class check on `apps/web/src/views/BoothView.vue` → 0 arbitrary `[Npx]` spacing/size matches (remaining matches in the repo are in untouched files: `BriefPanel.vue`, `PostPreview.vue`, `SidePanel.vue`, `KutipanView.vue`)
- Preview hub on `http://127.0.0.1:8811` (temp DB/files, empty Telegram/Gitea tokens) seeded via `bun apps/web/scripts/seed-booth-preview.ts .env ../photobooth/assets/themes/themes.json <temp prints dir>`, captured with Playwright (`try/finally browser.close()`, 120s timeout), hub stopped, leftover `chrome-headless-shell`: `0`

## Screenshots (outside the repo)
Saved in `C:\Users\Hazman\AppData\Local\Temp\myofis-104-shots\`:
- Desktop 1440×900 (light & dark):
  - `desktop-light-grid-codes.png`, `desktop-dark-grid-codes.png`
  - `desktop-light-search-found.png`, `desktop-dark-search-found.png`
  - `desktop-light-search-missing.png`, `desktop-dark-search-missing.png`
  - `desktop-light-no-full.png`, `desktop-dark-no-full.png`
- Phone 390×844 (light & dark, zero horizontal overflow):
  - `phone-light-grid-codes.png`, `phone-dark-grid-codes.png`
  - `phone-light-search-found.png`, `phone-dark-search-found.png`
  - `phone-light-search-missing.png`, `phone-dark-search-missing.png`
  - `phone-light-no-full.png`, `phone-dark-no-full.png`

## What I did NOT do or could not check, and why
- Task 103 (`103-photobooth-page-polish.md`) was not yet applied in the repo (`components/booth/` does not exist yet), so task 104 was implemented directly on `apps/web/src/views/BoothView.vue` as currently present.
- Did not visually verify an older photo with `share_code === ""` in the preview seed (the seed script assigns `SEEDA0`–`SEEDJ9` to all 10 seeded photos; template guards `v-if="lightbox.share_code"` and `v-else-if="lightbox.share_code"` hide code UI when empty).
- Did not test clicking the browser file download action to disk or clipboard copy in an interactive non-headless browser (verified the rendered `href="/api/uploads/<full_upload_id>"` and `download` attribute and button presence in the lightbox screenshots).

## Questions for the owner / Claude
- None.

## Verify (auto, 2026-12-22 08:48 KL, git 2ba6e36 + 21 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 37 s | ok |
| test | 1 | 500 s | 826 pass / 1 skip / 2 fail (Ran 829 tests across 142 files) |
| build | 0 | 4 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### test (exit 1)
```text
(pass) Video HD (hdPlan & WhatsApp args) > buildEditArgs produces WhatsApp keep-aspect scale, 2.5M maxrate, AAC 128k, 30 fps
(pass) TikTok HD with real ffmpeg > auto: a ready MOV is remuxed to MP4 untouched; a 25 fps wide clip is re-encoded to 1080×1920 30 fps [1469.00ms]
(pass) TikTok HD with real ffmpeg > auto: an already-prepared attachment is reused as-is without re-encoding or uploading again [62.00ms]
(pass) TikTok HD with real ffmpeg > isHdPrepared recognizes prepared filenames per target and video_tiktok_hd keeps exact old output shape [110.00ms]
(pass) TikTok HD with real ffmpeg > video_hd renders real testsrc2 clips for tiktok, whatsapp (landscape & portrait), and whatsapp_status [5953.00ms]
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > EditPlan.overlays adds overlay inputs and colorkey/overlay filter chain in buildEditArgs
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > per-boundary transition list computes finishedSeconds, subtitleCues, and xfade per cut
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > letterbox crop and per-clip fit override apply before 9:16 reframing
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > pure helpers: shotsFromScenes, parseCropdetect, parseSignalstats, parseVisionShotLine, chooseClipFit, evaluateReview
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > captionsAss wraps emoji 🔥 in a monochrome outline font override so libass never renders tofu
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > generateAnimatedCaptions + captionsAss wraps emoji exactly once with no /fn literal leakage
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > repeat guard refuses the 3rd identical failed tool call with a clear error message
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > vertical, story (with segment), feed_4x5, and square produce expected scale/crop/blur and bitrate caps
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > 039 review fix #3: video_hd story on a 65 s lavfi clip outputs 2 files with part/parts [10313.00ms]

packages\tools\test\wa-worker-guard.test.ts:
(pass) WhatsApp worker guard (2026-12-05) > the real worker (owner's bot session) never starts under bun test
(pass) WhatsApp worker guard (2026-12-05) > an allow-list is only remembered while no worker runs, then replayed into the next worker

packages\tools\test\web.test.ts:
(pass) http_check > reports status and text
(pass) http_check > host allowlist and scheme are enforced
(pass) browser_check (real Chromium via the Node worker) > healthy page: OK, screenshot uploaded, artifact event [1391.00ms]
(pass) browser_check (real Chromium via the Node worker) > visual diff: same page unchanged, changed background detected [3703.00ms]
(pass) browser_check (real Chromium via the Node worker) > broken pages: HTTP 500 and uncaught JS errors are reported [2328.00ms]
(pass) system_metrics and write_report > metrics and report

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment


2 tests failed:
(fail) Task 084: Kutipan go-live safety before real members > 1. Consent gate, intro endpoint, STOP/START, and 7-day 20 DM/day cap [688.00ms]
(fail) Task 064: PM2 Services API & Telegram confirm signature > Telegram self-restart is refused when the offset cannot be confirmed [812.00ms]

 826 pass
 1 skip
 2 fail
 8768 expect() calls
Ran 829 tests across 142 files. [499.91s]
```

</details>
