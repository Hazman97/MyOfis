# 105 report

## Changed files
- `apps/web/src/components/booth/EventStyleForm.vue`: new component for **Gaya nama** (grouped font select with "Rupa sebenar dilihat pada booth." note, layout buttons, size slider 0.7–1.4, effect buttons, optional title/accent colour pickers, ornament select + strength slider 0–2, read-only tablet image "Ada / Tiada" badges, "Ikut tema asal" reset preserving `backgroundImage`/`printOverlay`) and **Pilihan tetamu** (guest design picker with `n / 3 dipilih` chip, disabling unselected cards at the limit, never including the event's own `themeId`). Hides controls whose catalog list is missing, and shows the muted fallback `"Kemas kini app booth untuk ubah gaya dari sini."` when an older tablet sends no style lists. Deletes keys on reset so missing keys mean "as the theme says".
- `apps/web/src/views/BoothView.vue`: added Hashtag, "Tunjuk tarikh" switch (missing = on), and "Tarikh majlis" input to the Event section without mutating draft keys on load; wired `<EventStyleForm>` after Tema; added `glam` ("Glam") and `film` ("Filem") to `defaultFilter`; fixed `addEvent()` to deep-copy the event via JSON (keeping `sessionCount`/`printCount` at 0); fixed `save()` to snapshot `draft` before the request so edits typed while saving remain dirty.
- `apps/web/scripts/seed-booth-preview.ts`: added `fonts`, `titleLayouts`, `titleEffects`, `ornaments`, `maxGuestThemes: 3`, and a styled wedding event (with `hashtag`, `eventDate`, `guestThemeIds` at 3/3 limit, and `style` including `backgroundImage`) to Booth 1; kept Booth 2 on an older tablet catalog without style lists.

## Commands run
- `bun run typecheck` → passed (`vue-tsc --noEmit -p tsconfig.json`, exit 0)
- `bun test apps/hub/test/booth.test.ts` → `14 pass, 0 fail, 75 expect() calls`
- `bun run --cwd apps/web build` → `✓ built in 4.32s`
- Tailwind canonical `[Npx]` check on `BoothView.vue` and `apps/web/src/components/booth/` → 0 matches
- Preview hub on `http://127.0.0.1:8811` (temp DB/files, empty Telegram/Gitea tokens) seeded via `bun apps/web/scripts/seed-booth-preview.ts .env ../photobooth/assets/themes/themes.json <temp prints dir>`, verified in Playwright (`try/finally browser.close()`, 120s timeout, 0 console errors, 0 horizontal overflow, 0 leftover `chrome-headless-shell`):
  - `PASS: Loading a booth does not make the form dirty`
  - `PASS: Guest limit chip shows 3 / 3 dipilih`
  - `PASS: Unselected guest themes are disabled at limit (33 disabled)`
  - `PASS: New event font set to Montserrat`
  - `PASS: Original event font stayed Allura (deep copy verified)`
  - `PASS: Reset cleared font to Ikut tema`
  - `PASS: Reset removed all style keys except backgroundImage (got: {"backgroundImage":"/storage/emulated/0/booth_bg.jpg"})`
  - `PASS: Edit typed during save stays dirty (Save button still enabled)`
  - `PASS: In-flight edit was not overwritten by save/loadDetail`

## Screenshots (outside the repo)
Saved in `C:\Users\Hazman\AppData\Local\Temp\myofis-105-shots\`:
- Desktop 1440×900 (light & dark):
  - `desktop-light-style.png`, `desktop-dark-style.png`
  - `desktop-light-guest-limit.png`, `desktop-dark-guest-limit.png`
  - `desktop-light-old-tablet.png`, `desktop-dark-old-tablet.png`
- Phone 390×844 (light & dark, zero horizontal overflow):
  - `phone-light-style.png`, `phone-dark-style.png`
  - `phone-light-guest-limit.png`, `phone-dark-guest-limit.png`
  - `phone-light-old-tablet.png`, `phone-dark-old-tablet.png`

## What I did NOT do or could not check, and why
- Did not verify end-to-end sync of edited style fields back to a live paired tablet (tablet MyOfis pairing is postponed per `004-answer-1.md`; verified the PUT payload and round-trip against the preview hub on port 8811).

## Questions for the owner / Claude
- None.

## Verify (auto, 2026-12-23 23:08 KL, git 2ba6e36 + 62 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 45 s | ok |
| test | 1 | 596 s | 838 pass / 1 skip / 2 fail (Ran 841 tests across 143 files) |
| build | 0 | 7 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### test (exit 1)
```text
(pass) Video HD (hdPlan & WhatsApp args) > buildEditArgs produces WhatsApp keep-aspect scale, 2.5M maxrate, AAC 128k, 30 fps
(pass) TikTok HD with real ffmpeg > auto: a ready MOV is remuxed to MP4 untouched; a 25 fps wide clip is re-encoded to 1080×1920 30 fps [1516.00ms]
(pass) TikTok HD with real ffmpeg > auto: an already-prepared attachment is reused as-is without re-encoding or uploading again [47.00ms]
(pass) TikTok HD with real ffmpeg > isHdPrepared recognizes prepared filenames per target and video_tiktok_hd keeps exact old output shape [125.00ms]
(pass) TikTok HD with real ffmpeg > video_hd renders real testsrc2 clips for tiktok, whatsapp (landscape & portrait), and whatsapp_status [6125.00ms]
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > EditPlan.overlays adds overlay inputs and colorkey/overlay filter chain in buildEditArgs
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > per-boundary transition list computes finishedSeconds, subtitleCues, and xfade per cut
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > letterbox crop and per-clip fit override apply before 9:16 reframing
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > pure helpers: shotsFromScenes, parseCropdetect, parseSignalstats, parseVisionShotLine, chooseClipFit, evaluateReview
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > captionsAss wraps emoji 🔥 in a monochrome outline font override so libass never renders tofu
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > generateAnimatedCaptions + captionsAss wraps emoji exactly once with no /fn literal leakage
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > repeat guard refuses the 3rd identical failed tool call with a clear error message
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > vertical, story (with segment), feed_4x5, and square produce expected scale/crop/blur and bitrate caps
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > 039 review fix #3: video_hd story on a 65 s lavfi clip outputs 2 files with part/parts [10344.00ms]

packages\tools\test\wa-worker-guard.test.ts:
(pass) WhatsApp worker guard (2026-12-05) > the real worker (owner's bot session) never starts under bun test
(pass) WhatsApp worker guard (2026-12-05) > an allow-list is only remembered while no worker runs, then replayed into the next worker

packages\tools\test\web.test.ts:
(pass) http_check > reports status and text
(pass) http_check > host allowlist and scheme are enforced
(pass) browser_check (real Chromium via the Node worker) > healthy page: OK, screenshot uploaded, artifact event [1281.00ms]
(pass) browser_check (real Chromium via the Node worker) > visual diff: same page unchanged, changed background detected [4359.00ms]
(pass) browser_check (real Chromium via the Node worker) > broken pages: HTTP 500 and uncaught JS errors are reported [2485.00ms]
(pass) system_metrics and write_report > metrics and report

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment


2 tests failed:
(fail) Task 084: Kutipan go-live safety before real members > 1. Consent gate, intro endpoint, STOP/START, and 7-day 20 DM/day cap [735.00ms]
(fail) 057 Review Fixes (H1–H2, M3–M9, L10–L15) > H1: runner <-> hub bridge (group receipt -> react + list, admin DM, non-enabled group dropped, logged_out -> Telegram) [1000.00ms]

 838 pass
 1 skip
 2 fail
 8896 expect() calls
Ran 841 tests across 143 files. [595.53s]
```

</details>
