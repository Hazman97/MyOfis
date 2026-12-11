# Task 102: Belajar · explainer videos per level + real hardware lab guide

**Needs 101 reviewed first.** Read `docs/learn/network-roadmap.md` (section "Additions 2026-12-10"), the Video
Infografik feature (`apps/web/src/views/ExplainerView.vue` and its hub code), and how uploads are stored and served.

## Build
1. **Video block**:
   - a new block type `video { uploadId, caption, chapters?: {t, label}[] }`;
   - it plays a video the owner made in Video Infografik or uploaded, through the existing authenticated upload URL
     (no public links);
   - chapters are clickable.
2. **"Buat video" for a level**:
   - On the level card, an owner-only button that opens Video Infografik with the topic and a short script prefilled
     from the level summary (its key ideas, in Malay). Prefill through the explainer page's existing inputs or query
     params; if there is no way to prefill, add one in the same style as its other inputs.
   - The owner makes the video there as usual. When the video is done, an "Attach ke Belajar" action on it picks the
     level or lesson. The attachment is saved in the learner state (`videos: Record<lessonId | levelId, uploadId[]>`,
     old states still parse) and shown as a video block at the top of that lesson or level.
   - Never generate videos automatically: the owner starts each one.
3. **Hardware lab track** ("Lab sebenar", lessons H-1 … H-6, same format):
   - H-1: what to buy, with price ranges as of a cited date:
     - a small MikroTik (e.g. hAP series), a cheap managed switch, a used Cisco 2960 or similar, a console cable;
     - and why Packet Tracer/GNS3 are still enough for CCNA.
   - H-2: safety rules for the office network, as a "Jangan" list:
     - never plug a home lab into the office LAN without a separate VLAN or port;
     - no DHCP servers on the office LAN;
     - no scanning other people's devices;
     - keep the iRIV goat-gate network untouched.
   - H-3: first MikroTik setup (reset, Winbox, a WAN/LAN split, DHCP, NAT).
   - H-4: VLANs on the MikroTik plus the managed switch (trunk, access, inter-VLAN).
   - H-5: a Tailscale subnet router to reach the lab from anywhere.
   - H-6: capture your own traffic with Wireshark/tcpdump and find the DHCP, DNS and TCP handshakes from the lessons.

   Each lab has the expected results and a "kalau tak jadi" troubleshooting list.

## Rules and checks
The same as before. Videos stay behind auth. No automatic video jobs; tests use fakes.
- `bun run typecheck`, the touched tests, the full `bun test`, `bun run --cwd apps/web build`, the `-[Npx]` grep.
- Screenshots: a lesson with a video block, the prefilled explainer page, and one hardware lab lesson.
- `102-report.md`, then `bun run verify --task 102`.

**Prompt for Gemini:**
```
Read tasks/gemini/102-learn-videos-hardware-lab.md and docs/learn/network-roadmap.md in the MyOfis repo and do the
whole task on top of 090–101. Videos stay behind auth, the owner starts every video, tests use fakes. Typecheck,
tests, build, screenshots (desktop + 390, light + dark) outside the repo, 102-report.md,
`bun run verify --task 102`. Do not git commit.
```
