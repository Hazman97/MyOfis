# 103 report

## Changed files
- `apps/web/src/views/BoothView.vue`: polished the Photobooth monitor and remote settings page while keeping every `api.*` call, polling interval (5 s refresh, 1 s clock, 2 s pairing poll) and `onBeforeUnmount` cleanup, `draft` / `baseRev` / `dirty` / `conflict` / `pinError` logic, `ago()` helper, and `ACTIONS` list unchanged. Grouped the settings form into 6 clear sections (**Event · Tema · Template · Sesi · Printer & kertas · Booth**) with section headers (2 columns desktop, 1 column phone), loading skeletons for list and detail, empty state, never-synced state, error banner, and sticky save bar (`bottom-16 lg:bottom-0`).
- `apps/web/src/components/booth/BoothList.vue`: desktop left-column list and phone horizontal snap scroller with latest thumbnail, online/session-pulsing dot, active event, battery tone, session count, thin paper-left bar (red ≤ 10, amber ≤ 20), clear selected state, and loading skeleton.
- `apps/web/src/components/booth/BoothStatusHero.vue`: read-at-a-glance status hero with large online/offline/"Tetamu sedang bergambar" chip, inline rename, active theme mini-print preview (event title, subtitle, accent bar, theme name), four state-toned status tiles (Bateri, Sesi event ini, Kamera, Printer), prominent paper-roll progress bar with low-paper badge, and pending-photos notice.
- `apps/web/src/components/booth/BoothActionsPanel.vue`: responsive remote action tile grid (icon above label, ConfirmButton for "Roll baru") and compact vertical timeline of recent actions with existing state chips (`Menunggu booth` / `Sedang dibuat` / `Siap` / `Gagal` / `Tiada jawapan`).
- `apps/web/src/components/booth/ThemePicker.vue`: category filter pills (`min-h-10`) and mini-print theme cards (background/text/accent from API palette, photo-slot preview, selected check badge, custom colour card + pickers).
- `apps/web/src/components/booth/BoothPhotos.vue`: preserves all Task 104 share-code UI ("Cari gambar tetamu" search, code badge, lightbox code + "Salin kod", `booth_name` chip, full-print download link, pending full-print note) and applies both Claude review fixes from 104:
  - Moved the grid share-code badge to the **top-left** corner (`left-1.5 top-1.5`) so it does not cover the print's bottom caption.
  - Lightbox `<img>` always loads the thumbnail (`api.uploadUrl(lightbox.upload_id)`); full print (`full_upload_id`) is used only for the download link.
  - Added hover timestamp pill on grid tiles and previous/next buttons + ArrowLeft/ArrowRight keyboard navigation + position counter in the lightbox (Esc and backdrop click still close).
- `apps/web/src/components/booth/BoothPairingCard.vue`: large single-line scannable pairing code (`text-3xl tracking-[0.18em] sm:text-5xl sm:tracking-[0.28em]`), countdown/expired state, 1-2-3 steps with copyable hub URL, and calm celebratory paired state.

## Commands run
- `bun run typecheck` → exit 0 (`tsc` across all packages/apps + `vue-tsc --noEmit -p tsconfig.json`)
- `bun test apps/hub/test/booth.test.ts` → `14 pass, 0 fail, 75 expect() calls`
- `bun run --cwd apps/web build` → `✓ built in 2.97s`
- Tailwind canonical class check (`Select-String` equivalent of `grep -rnE "\-\[[0-9.]+px\]" ... | grep -vE "text-\[|leading-\[|tracking-\["`) on `apps/web/src/views/BoothView.vue` and `apps/web/src/components/booth/*.vue` → 0 matches
- Preview hub on `http://127.0.0.1:8811` (`AUTH_MODE=local`, temp DB/files/workspaces, empty Telegram/Gitea tokens) seeded via `bun apps/web/scripts/seed-booth-preview.ts .env ../photobooth/assets/themes/themes.json $env:TEMP\myofis-103-preview\prints` (generated 400×600 portrait JPEGs `p0.jpg` and `p1.jpg`), captured via `shots.mjs` and Playwright extra-states script (`try/finally browser.close()`, 120 s timeout), preview hub stopped, leftover `chrome-headless-shell`: `0`
- Verified in Playwright lightbox assertion: `lightboxImgSrc` (`/api/uploads/upl_01mag1dzhxnc41af94vf6xbnvq`) !== `downloadHref` (`/api/uploads/upl_01mag1dzj4kvtz0zmp0wemsvnb`), zero horizontal overflow and zero console errors across all desktop (1440×900) and phone (390×844) variants.

## Screenshots (outside the repo)
Saved in `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\103\`:
- Standard 4 variants (`shots.mjs`):
  - `desktop-light_booth.png`
  - `desktop-dark_booth.png`
  - `phone-light_booth.png`
  - `phone-dark_booth.png`
- Extra required states:
  - `extra-pairing-desktop-light.png` (pairing card open, desktop light)
  - `extra-pairing-phone-dark.png` (pairing card open, phone 390 px dark, single-line large code)
  - `extra-lightbox-desktop-light.png` (lightbox open on photo with full print, prev/next buttons, thumbnail image, download link)
  - `extra-lightbox-phone-dark.png` (lightbox open on photo without full print yet, pending note, phone dark)
  - `extra-dirty-savebar-phone-light.png` (settings form with unsaved change on phone light, sticky save bar above bottom nav)
  - `extra-dirty-savebar-phone-dark.png` (settings form with unsaved change on phone dark, sticky save bar above bottom nav)

## What I did NOT do or could not check, and why
- Did not visually screenshot the empty state ("Belum ada booth"), the "Tetamu sedang bergambar" pulsing session state, the pairing success banner, or the 409 conflict banner against the preview hub because `seed-booth-preview.ts` seeds two booths in `idle` state and the task's required shot list covers the seeded page, pairing card, lightbox, and dirty phone save bar.
- Did not run `grep` on untouched files in `apps/web/src/` outside the task's edited files (earlier `104-report.md` noted pre-existing `[Npx]` matches in unrelated views/components).
- Did not touch any file outside `apps/web/src/views/BoothView.vue` and `apps/web/src/components/booth/`.

## Questions for the owner / Claude
- None.

## Verify (auto, 2026-12-23 07:40 KL, git 2ba6e36 + 23 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 41 s | ok |
| test | 1 | 533 s | 824 pass / 1 skip / 4 fail (Ran 829 tests across 142 files) |
| build | 0 | 5 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### test (exit 1)
```text
(pass) TikTok HD with real ffmpeg > isHdPrepared recognizes prepared filenames per target and video_tiktok_hd keeps exact old output shape [125.00ms]
(pass) TikTok HD with real ffmpeg > video_hd renders real testsrc2 clips for tiktok, whatsapp (landscape & portrait), and whatsapp_status [6094.00ms]
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > EditPlan.overlays adds overlay inputs and colorkey/overlay filter chain in buildEditArgs
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > per-boundary transition list computes finishedSeconds, subtitleCues, and xfade per cut
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > letterbox crop and per-clip fit override apply before 9:16 reframing
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > pure helpers: shotsFromScenes, parseCropdetect, parseSignalstats, parseVisionShotLine, chooseClipFit, evaluateReview
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > captionsAss wraps emoji 🔥 in a monochrome outline font override so libass never renders tofu
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > generateAnimatedCaptions + captionsAss wraps emoji exactly once with no /fn literal leakage
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > repeat guard refuses the 3rd identical failed tool call with a clear error message
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > vertical, story (with segment), feed_4x5, and square produce expected scale/crop/blur and bitrate caps
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > 039 review fix #3: video_hd story on a 65 s lavfi clip outputs 2 files with part/parts [10485.00ms]

packages\tools\test\wa-worker-guard.test.ts:
(pass) WhatsApp worker guard (2026-12-05) > the real worker (owner's bot session) never starts under bun test
(pass) WhatsApp worker guard (2026-12-05) > an allow-list is only remembered while no worker runs, then replayed into the next worker [15.00ms]

packages\tools\test\web.test.ts:
(pass) http_check > reports status and text
(pass) http_check > host allowlist and scheme are enforced [16.00ms]
(pass) browser_check (real Chromium via the Node worker) > healthy page: OK, screenshot uploaded, artifact event [1390.00ms]
(pass) browser_check (real Chromium via the Node worker) > visual diff: same page unchanged, changed background detected [3860.00ms]
(pass) browser_check (real Chromium via the Node worker) > broken pages: HTTP 500 and uncaught JS errors are reported [2344.00ms]
(pass) system_metrics and write_report > metrics and report

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment


4 tests failed:
(fail) Ketua's morning briefing: seeded off at 07:30, gets fresh facts from the hub, and the model sees them [5031.00ms]
  ^ this test timed out after 5000ms.
(fail) Task 084: Kutipan go-live safety before real members > 1. Consent gate, intro endpoint, STOP/START, and 7-day 20 DM/day cap [781.00ms]
(fail) Task 047 Part C: Quick Post (compress -> draft -> post, schedule, cross-room 404, original fit) > compress on -> HD job -> afterHd creates draft with HD upload id -> approves -> posts once via Zernio; schedule sets publish_at; cross-room upload -> 404 [422.00ms]
(fail) Task 064: PM2 Services API & Telegram confirm signature > Telegram self-restart is refused when the offset cannot be confirmed [1546.00ms]

 824 pass
 1 skip
 4 fail
 8757 expect() calls
Ran 829 tests across 142 files. [532.46s]
```

</details>
