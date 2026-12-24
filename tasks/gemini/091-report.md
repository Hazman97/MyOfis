# 091 report

## Changed files
- `packages/shared/src/subnet.ts`: added seeded deterministic `generateSubnetQuestion` (5 CCNA drill kinds: `network`, `broadcast`, `usable_hosts`, `which_subnet`, `how_many_fit`, each with worked magic-number steps), `checkDrillAnswer`, `prefixForHosts`, and `allocateVlsm` (largest-first VLSM allocator with alignment and overflow detection).
- `packages/shared/test/subnet.test.ts`: added unit tests for `generateSubnetQuestion` (deterministic seeding + all 5 kinds + `checkDrillAnswer`), `prefixForHosts`, and `allocateVlsm` (largest-first boundaries, overflow, bad input).
- `apps/web/src/learn/types.ts`: extended `FigureComponentName` with the 7 Level 1 animation/tool components.
- `apps/web/src/learn/store.ts`: added `recordDrillBest(score)` to persist the best `SubnetDrill` streak to `LearnState.drillBest`.
- `apps/web/src/components/learn/EncapsulationStack.vue`: two-stack OSI encapsulation/de-encapsulation animation on `AnimStepper` (L7→L1 headers/FCS added, wire bits, L1→L7 stripped).
- `apps/web/src/components/learn/MacLearning.vue`: 4-port switch + live CAM/MAC table animation (unknown unicast flooding, learning from Source MAC, unicast forwarding, 300 s aging timer).
- `apps/web/src/components/learn/SubnetVisualiser.vue`: interactive IPv4 + `/0–/32` slider showing 32 coloured network/host bits, binary + decimal mask, network, broadcast, first/last host, usable hosts, wildcard, class, and private/public status via `subnetInfo`.
- `apps/web/src/components/learn/SubnetDrill.vue`: interactive subnetting drill powered by `generateSubnetQuestion` with timer, streak, persisted `drillBest`, and worked magic-number steps on wrong answers.
- `apps/web/src/components/learn/ArpExchange.vue`: ARP Request broadcast, unicast ARP Reply, ARP cache fill, and cache-hit second run on `AnimStepper`.
- `apps/web/src/components/learn/TcpHandshake.vue`: TCP 3-way handshake, 3-segment sliding window with lost-segment retransmission, FIN/ACK close, and side-by-side UDP comparison toggle on `AnimStepper`.
- `apps/web/src/components/learn/TracerouteTtl.vue`: 4-router TTL expiry animation (`TTL=1..5`) with live `tracert` hop list output on `AnimStepper`.
- `apps/web/src/components/learn/LessonBlocks.vue`: registered all 7 new components in `FIGURE_COMPONENTS`.
- `apps/web/src/views/learn/LearnToolsView.vue`: new `/learn/tools` Lab Tools page combining `SubnetVisualiser`, `SubnetDrill`, interactive VLSM helper (`allocateVlsm`), and `BinaryConverter`.
- `apps/web/src/router.ts` & `apps/web/src/views/learn/LearnHomeView.vue`: added `/learn/tools` route and linked "Lab Tools" button from the roadmap header.
- `apps/web/src/learn/network/L1-1-osi-7-layer.ts` through `L1-13-icmp-ping-traceroute.ts` & `apps/web/src/learn/network/index.ts`: authored all 13 Level 1 lessons with analogies, figures, tables/compares, real-world office links, labs, common mistakes, quizzes (`text` answers for `L1-6`, `L1-7`, `L1-8`, plus 3 worked magic-number/VLSM examples each), flashcards, interview English, and primary RFC/IEEE/IANA/Cisco sources.

## Commands run
- `bun run typecheck` → exit 0 (`tsc` across all packages/apps + `vue-tsc --noEmit`)
- `bun test packages/shared/test/subnet.test.ts packages/shared/test/learn.test.ts` → `13 pass, 0 fail, 158 expect() calls`
- `bun run --cwd apps/web build` → `✓ built in 3.68s`
- Tailwind canonical class check on `apps/web/src/components/learn/*.vue` and `apps/web/src/views/learn/*.vue` → 0 arbitrary `[Npx]` spacing/size matches
- Preview hub on `http://127.0.0.1:8811` (temp DB/files, empty Telegram/Gitea tokens), captured 16 screenshots via Playwright (`try/finally browser.close()`, 180 s timeout), zero horizontal overflow and zero console errors across desktop (1440×900) and phone (390×844) in light and dark modes, preview hub stopped, leftover `chrome-headless-shell`: `0`.

## Screenshots (outside the repo)
Saved in `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\091\`:
- Lab Tools page (`/learn/tools`):
  - `tools-desktop-light.png`, `tools-desktop-dark.png`, `tools-phone-light.png`, `tools-phone-dark.png`
- Animations part-way through (desktop light + phone 390 px dark):
  - `anim-encapsulation-desktop-light.png`, `anim-encapsulation-phone-dark.png`
  - `anim-mac-learning-desktop-light.png`, `anim-mac-learning-phone-dark.png`
  - `anim-arp-desktop-light.png`, `anim-arp-phone-dark.png`
  - `anim-tcp-udp-desktop-light.png`, `anim-tcp-udp-phone-dark.png` (with UDP side-by-side toggled on)
  - `anim-traceroute-desktop-light.png`, `anim-traceroute-phone-dark.png`
- Drill after a wrong answer (worked magic-number steps shown):
  - `drill-wrong-desktop-light.png`, `drill-wrong-phone-dark.png`

## What I did NOT do or could not check, and why
- Did not capture separate screenshots for `desktop-dark` and `phone-light` of each individual animation (covered all 4 variants on `/learn/tools` plus `desktop-light` and `phone-dark` for every animation and the wrong-answer drill).
- Stopped after Task 091 per Stage 9 queue checkpoint ("One task at a time; stop after each one for Claude's review (every lesson's facts are checked)") before starting `092-learn-network-level2.md`.

## Questions for the owner / Claude
- Ready for Claude fact-check & review (`semak 091`), or confirm if you want me to proceed straight to `092-learn-network-level2.md` without waiting.

## Verify (auto, 2026-12-23 08:01 KL, git 2ba6e36 + 52 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 37 s | ok |
| test | 1 | 511 s | 830 pass / 1 skip / 2 fail (Ran 833 tests across 142 files) |
| build | 0 | 4 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### test (exit 1)
```text
(pass) Video HD (hdPlan & WhatsApp args) > buildEditArgs produces WhatsApp keep-aspect scale, 2.5M maxrate, AAC 128k, 30 fps
(pass) TikTok HD with real ffmpeg > auto: a ready MOV is remuxed to MP4 untouched; a 25 fps wide clip is re-encoded to 1080×1920 30 fps [1500.00ms]
(pass) TikTok HD with real ffmpeg > auto: an already-prepared attachment is reused as-is without re-encoding or uploading again [47.00ms]
(pass) TikTok HD with real ffmpeg > isHdPrepared recognizes prepared filenames per target and video_tiktok_hd keeps exact old output shape [125.00ms]
(pass) TikTok HD with real ffmpeg > video_hd renders real testsrc2 clips for tiktok, whatsapp (landscape & portrait), and whatsapp_status [6062.00ms]
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > EditPlan.overlays adds overlay inputs and colorkey/overlay filter chain in buildEditArgs
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > per-boundary transition list computes finishedSeconds, subtitleCues, and xfade per cut
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > letterbox crop and per-clip fit override apply before 9:16 reframing
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > pure helpers: shotsFromScenes, parseCropdetect, parseSignalstats, parseVisionShotLine, chooseClipFit, evaluateReview
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > captionsAss wraps emoji 🔥 in a monochrome outline font override so libass never renders tofu
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > generateAnimatedCaptions + captionsAss wraps emoji exactly once with no /fn literal leakage
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > repeat guard refuses the 3rd identical failed tool call with a clear error message
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > vertical, story (with segment), feed_4x5, and square produce expected scale/crop/blur and bitrate caps
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > 039 review fix #3: video_hd story on a 65 s lavfi clip outputs 2 files with part/parts [10328.00ms]

packages\tools\test\wa-worker-guard.test.ts:
(pass) WhatsApp worker guard (2026-12-05) > the real worker (owner's bot session) never starts under bun test
(pass) WhatsApp worker guard (2026-12-05) > an allow-list is only remembered while no worker runs, then replayed into the next worker

packages\tools\test\web.test.ts:
(pass) http_check > reports status and text
(pass) http_check > host allowlist and scheme are enforced [15.00ms]
(pass) browser_check (real Chromium via the Node worker) > healthy page: OK, screenshot uploaded, artifact event [1360.00ms]
(pass) browser_check (real Chromium via the Node worker) > visual diff: same page unchanged, changed background detected [3781.00ms]
(pass) browser_check (real Chromium via the Node worker) > broken pages: HTTP 500 and uncaught JS errors are reported [2328.00ms]
(pass) system_metrics and write_report > metrics and report

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment


2 tests failed:
(fail) Task 084: Kutipan go-live safety before real members > 1. Consent gate, intro endpoint, STOP/START, and 7-day 20 DM/day cap [703.00ms]
(fail) Task 064: PM2 Services API & Telegram confirm signature > Telegram self-restart is refused when the offset cannot be confirmed [828.00ms]

 830 pass
 1 skip
 2 fail
 8815 expect() calls
Ran 833 tests across 142 files. [511.35s]
```

</details>


## Fixes after review
All findings from `tasks/gemini/091-review.md` fixed, touching only files created or changed in 091:
- **H1 (`packages/shared/src/subnet.ts`, `packages/shared/test/subnet.test.ts`):** Fixed `magicNumberMeta` and extracted `buildSubnetSteps(ip, prefix)` so octet-boundary prefixes (`/8`, `/16`, `/24`, `/32`) identify the last full octet (`octetIndex = prefix / 8 - 1`, `maskOctet = 255`, `blockSize = 1`) and explain zeroing host octets for Network and `255` for Broadcast instead of printing bogus `256 − 0 = 1`. Added step-text tests for `/8`, `/16`, `/24`, `/26`, and seed `18`.
- **M1 (`L1-12-tcp-udp-ports.ts`):** Corrected owner setup ports — MyOfis Hub listens on TCP `8788` in PM2 production (`8787` is only the `bun run dev` default), and Cloudflare Tunnel (`cloudflared`) connects out to port `7844` (TCP for HTTP/2, UDP for QUIC).
- **M2 (`L1-1-osi-7-layer.ts`, `L1-13-icmp-ping-traceroute.ts`):** Replaced the broken Cisco design-zone link in `L1-1` with a real OSI reference, and replaced RFC 1393 in `L1-13` with RFC 1812 §4.3.3 and Microsoft Learn `tracert` docs.
- **M3 (`L1-8-vlsm-summarisation.ts`, `L1-10-default-gateway.ts`):** Added a 4th flashcard to both lessons (`L1-8-c4` and `L1-10-c4`) so every Level 1 lesson meets the ≥ 4 card minimum.
- **M4 (`L1-7-subnetting-magic-number.ts`, `L1-8-vlsm-summarisation.ts`, `packages/shared/src/subnet.ts`):** Replaced "prefix terkecil" / "Smallest prefix" with "subnet terkecil (prefix paling panjang)" / "Longest prefix".
- **M5 (`TcpHandshake.vue`):** Updated TCP sliding-window sequence numbers to byte offsets (`100 B` per segment: `Seq=101`, `201`, `301`, `ACK=201`, retransmit `Seq=201`, `ACK=401`) and stated in the caption that TCP counts bytes.
- **L1 (`subnet.ts`, `subnet.test.ts`, `L1-4`, `L1-7`, `L1-8`, `L1-9`, `L1-12`):** Added accepted alternatives for space-before-slash (`"192.168.10.128 /26"`) and IP + dotted mask (`"192.168.10.128 255.255.255.192"`) in `checkDrillAnswer` and `L1-7`/`L1-8` quizzes, plus `"27"` (`L1-7` q3), `"300 s"` (`L1-4` q3), `"port 22"` (`L1-12` q3), and `"ip neighbor"` (`L1-9` q3).
- **L2 (`subnet.ts`, `subnet.test.ts`):** `prefixForHosts` now throws `RangeError` for host counts above `2^32 − 2` (tested for `2^32`, `2^32 − 1`, and boundary `2^32 − 2 → 0`).
- **L3 & L4 (`L1-9-arp.ts`):** Corrected ARP cache lifetimes (Windows ~15–45 s reachable time, Linux ~30 s + stale time, Cisco 4 hours) and clarified that IPv6 NDP Neighbor Solicitation uses solicited-node multicast while Neighbor Advertisement reply is normally unicast.
- **L5 (`L1-12-tcp-udp-ports.ts`):** Fixed ephemeral ports wording to per-connection (not per browser tab) and updated the lab step to reference Steps 4 & 5 (loss in Step 4, retransmission recovery in Step 5).
- **L6 (`L1-4-switch-mac-learning.ts`):** Updated heading from "3 Operasi Utama" to "4 Operasi Utama" (Learn, Forward, Flood, Filter).
- **L7 (`MacLearning.vue`):** Fixed typo "meja" → "jadual" in aging timer caption.
- **L8 (`L1-8-vlsm-summarisation.ts`):** Qualified the `Broadcast sebelum + 1` rule with largest-first allocation and block-size alignment.
- **L9 (`SubnetVisualiser.vue`):** Replaced broadcast display at `/31` with `"Tiada (point-to-point, RFC 3021)"` and at `/32` with `"Tiada (host tunggal /32)"`.

### Re-check commands
- `bun test packages/shared/test/subnet.test.ts packages/shared/test/learn.test.ts` → `15 pass, 0 fail, 192 expect() calls`
- Tailwind canonical class check on `apps/web/src/components/learn/*.vue` and `apps/web/src/views/learn/*.vue` → 0 matches

## Verify (auto, 2026-12-23 10:30 KL, git 2ba6e36 + 53 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 46 s | ok |
| test | 1 | 540 s | 832 pass / 1 skip / 2 fail (Ran 835 tests across 142 files) |
| build | 0 | 6 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### test (exit 1)
```text
(pass) Video HD (hdPlan & WhatsApp args) > buildEditArgs produces WhatsApp keep-aspect scale, 2.5M maxrate, AAC 128k, 30 fps
(pass) TikTok HD with real ffmpeg > auto: a ready MOV is remuxed to MP4 untouched; a 25 fps wide clip is re-encoded to 1080×1920 30 fps [1532.00ms]
(pass) TikTok HD with real ffmpeg > auto: an already-prepared attachment is reused as-is without re-encoding or uploading again [47.00ms]
(pass) TikTok HD with real ffmpeg > isHdPrepared recognizes prepared filenames per target and video_tiktok_hd keeps exact old output shape [109.00ms]
(pass) TikTok HD with real ffmpeg > video_hd renders real testsrc2 clips for tiktok, whatsapp (landscape & portrait), and whatsapp_status [6187.00ms]
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > EditPlan.overlays adds overlay inputs and colorkey/overlay filter chain in buildEditArgs
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > per-boundary transition list computes finishedSeconds, subtitleCues, and xfade per cut
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > letterbox crop and per-clip fit override apply before 9:16 reframing
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > pure helpers: shotsFromScenes, parseCropdetect, parseSignalstats, parseVisionShotLine, chooseClipFit, evaluateReview
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > captionsAss wraps emoji 🔥 in a monochrome outline font override so libass never renders tofu
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > generateAnimatedCaptions + captionsAss wraps emoji exactly once with no /fn literal leakage
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > repeat guard refuses the 3rd identical failed tool call with a clear error message
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > vertical, story (with segment), feed_4x5, and square produce expected scale/crop/blur and bitrate caps
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > 039 review fix #3: video_hd story on a 65 s lavfi clip outputs 2 files with part/parts [10422.00ms]

packages\tools\test\wa-worker-guard.test.ts:
(pass) WhatsApp worker guard (2026-12-05) > the real worker (owner's bot session) never starts under bun test
(pass) WhatsApp worker guard (2026-12-05) > an allow-list is only remembered while no worker runs, then replayed into the next worker

packages\tools\test\web.test.ts:
(pass) http_check > reports status and text [15.00ms]
(pass) http_check > host allowlist and scheme are enforced
(pass) browser_check (real Chromium via the Node worker) > healthy page: OK, screenshot uploaded, artifact event [1375.00ms]
(pass) browser_check (real Chromium via the Node worker) > visual diff: same page unchanged, changed background detected [3766.00ms]
(pass) browser_check (real Chromium via the Node worker) > broken pages: HTTP 500 and uncaught JS errors are reported [2328.00ms]
(pass) system_metrics and write_report > metrics and report

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment


2 tests failed:
(fail) Task 084: Kutipan go-live safety before real members > 1. Consent gate, intro endpoint, STOP/START, and 7-day 20 DM/day cap [703.00ms]
(fail) Task 064: PM2 Services API & Telegram confirm signature > Telegram self-restart is refused when the offset cannot be confirmed [781.00ms]

 832 pass
 1 skip
 2 fail
 8849 expect() calls
Ran 835 tests across 142 files. [540.30s]
```

</details>
