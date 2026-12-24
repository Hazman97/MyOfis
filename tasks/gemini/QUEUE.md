# Gemini work queue (Claude, 2026-11-27)

Do the items **in this order, one at a time**. Do not skip ahead. Before each item, read `SUPERVISOR.md` and the
item's file. After each item, write/append its report (raw output only; anything not run is NOT RUN), then go to
the next item. **Stop at each CHECKPOINT** and wait: the owner will say "semak", Claude reviews and commits, then
the owner tells you to continue. Never commit. Never loosen a test. No real posting, no real WhatsApp/Gmail/Meta,
no real payments.

If an item depends on something that is not done, stop and say so in its report — do not build around it.

## Status 2026-12-03 (Claude) — read this first
On 2026-11-27 you built 047–056 in one go, before this queue existed. Their reports are in, but Claude has not
reviewed them yet. You **skipped Stage 1**: none of `039`–`042-report.md` has a "## Fixes after review" section.
Continue from here, in this order:
- **Stage 1** — items 1–5. Item 5 now also covers 049–056: re-check everything they post or schedule against the
  042 fixes. Item 6 is done, apart from whatever the re-check changes.
- **CHECKPOINT A** — stop.
- Stages 2, 3 and 5 are built: 052, 051, 053, 049, 050, 056, 054 and 055. Their Claude review comes at checkpoints
  A–E. Do not redo them unless a review asks you to.
- **Still to build, in this order:**
  1. ~~**Stage 1b:** `063` → `064` → `068` → CHECKPOINT A2~~ — **done, reviewed and committed 2026-12-04** (070 too).
  2. ~~**CHECKPOINT A fixes:** `047-048-review.md` + 042/040 follow-ups~~ — done; re-checked 2026-12-04: earlier
     Highs fixed, new findings in **`073-checkpoint-a-rereview-fixes.md`** (1 High, 5 Medium, 5 Low).
  2b. ~~`072`~~ — done, reviewed and committed 2026-12-04.

## New order (owner, 2026-12-05): MyOfis is for the owner's own use first
The owner does not sell MyOfis. He uses it himself, fully automated, and grows his own creator account (TikTok
affiliate) as the proof that it works. So the creator autopilot and the WhatsApp collection bot come first, and
the selling/customer items move to the end. Do the items **in this order**, one at a time, and stop at each stop:
  1. ~~**`074-review.md`** fixes (H1, M1–M3, L1–L3) → append "## Fixes after review" to `074-report.md` → **stop**.
     074 was built before 073; that order break is accepted, do not undo it.~~ Done, reviewed and committed 2026-12-05.
  2. ~~**`073`** (reuse the `meta.bulk_when` queue branch that 074 added; do not add a second mechanism) → **stop**
     (Claude re-checks Checkpoint A). No auto-posting to real accounts before this passes.~~ Done, reviewed and committed 2026-12-05 (Checkpoint A passed).
  3. **`057`** WhatsApp collection bot ("Kutipan", Netflix money), including all its "Update 2026-12-05" sections.
     Do the two leftovers at the top of 057 ("Leftovers from the 073/074 review") first → **stop**.
  3b. Small ops items (owner's improvement list, 2026-12-05), after 057 is reviewed, in this order: **`076`**
     `bun run verify` (use it to finish every later task) → **`075`** watchdog low-memory alert → **`078`** split
     CLAUDE.md (a move, checked by a script) → **stop**.
  3c. **`079`** photo picker: AI picks + copies to a new folder + caption.txt, no posting (owner request 2026-12-05) → **stop**.
  3c2. ~~done, see 057-review-3~~ **`057-review-2.md`** fixes (Claude re-review 2026-12-05: N1 summary, N2 receipt reader room, forged runner incoming, N5–N12) → **stop**.
  3c3. ~~done, see 081-review~~ **`081`** "Video Infografik" page (owner request 2026-12-05: a form instead of a chat prompt) → **stop**.
  3c3b. **`081-review.md`** fixes (Claude review 2026-12-05: PDFs, Berita Harian pages, revision keeps the facts, retry keeps the research) → **stop**.
  3c3c. **`057-review-3.md`** fixes (runner /state deadlock, duplicate race, serial queue, summary backlog, unlink alert, dirty flush) → **stop**.
  3c3d. **`083`** Kutipan payment accounts (2+ accounts, QR images) + polish before real users (owner test 2026-12-05) → **stop**.
  3c3e. **`084`** Kutipan go-live safety: bot intro + STOP, test mode, no go-live without an account, "Perlu semak" list (owner 2026-12-05) → **stop**.
  3c3f. **`085`** Honest run outcomes (step/token limit visible) + `/health/flows` + daily real-model canary (owner 2026-12-05) → **stop**.
  3c3g. **`086`** Infographic videos really move: seek-capture render, template entrance animations, kinetic captions, hook, xfade transitions, icons, music/SFX folder, camera push-ins (owner 2026-12-05: "nak kesemua") → **stop**.
  3c3h. **`087`** Story-style explainers: beats synced to narration, punch word, section titles, source pill, callout, `stage` scenes from a fixed parts library, long "story" format (owner reference video 2026-12-05) → **stop**.
  3c4. **`082`** "Pilih Gambar" page for the 079 photo picker → **stop**.
  3c5. **Review fixes (Claude review 2026-12-05), in this order, one at a time:** `057-review-4.md` → `084-review.md`
     (both block inviting real Kutipan members) → `083-review.md` → `085-review.md` →
     (`089` is done by **Claude**, not Gemini — skip it) → `081-review-2.md` →
     `082-review.md` → `086-review.md` → `087-review.md` → **stop**.
  3c6. **`088`** archive-story explainers: real photos with credits, annotations, Malaysia map (owner reference
     2026-12-05) → **stop**.
  3d. **FROZEN (owner 2026-12-05: fix what exists first; ask the owner before starting)** **`080`** 3D low-poly scenes for explainer videos, Phase A (owner request 2026-12-05) → **stop**. Big task:
     build it in the order of its sections (schema → director → props → renderer → assembly → quality gate) and
     write progress into `080-report.md` after each section, so a review can start part-way if needed.
  4. **`066`** affiliate centre → **stop**.
  5. **`044`** weekly autopilot → **stop**.
  6. `045` post performance, then **`077`** performance feedback loop (needs 045 + 066), then `046` comments/DM
     replies → **CHECKPOINT D**.
  7. Stage 7 (`062`, `061`) → **CHECKPOINT G**.
  8. Then `065`, `067`, `069` (Stage 8 without 066).
  9. Last (selling/customers, owner not doing this now): `059`, `058`, `060`.

## Stage 1 — review fixes (must come first: real accounts and real posts depend on them)
1. `041-review.md` fixes → append "## Fixes after review" to `041-report.md`
2. `042-review.md` fixes → `042-report.md`
3. `040-review.md` fixes (incl. item 6, the 043 leftovers) → `040-report.md`
4. `039-review.md` fixes → `039-report.md`
5. Re-check your 047 and 048 work against the 042 fixes (non-TikTok accounts disabled by default, project mapping,
   `set_id` prefixed with the run id) and adjust; note it in `047-report.md` / `048-report.md`.
6. Finish `047-zernio-link-and-quick-post.md` and `048-queue-slots-bulk-upload.md` (already started).

**CHECKPOINT A** — stop. (Claude reviews 039–042 fixes, 047, 048.)

## Stage 2 — video and posting tools
7. `052-watermark-intro-outro.md`
8. `051-first-comment-hashtag-sets.md`
9. `053-long-video-to-shorts-reframe.md`

**CHECKPOINT B** — stop.

## Stage 3 — performance and public pages
10. `045-post-performance-all-platforms.md`
11. `049-link-in-bio-short-links.md`
12. `050-evergreen-repost.md`
13. `056-post-preview-signature-more-platforms.md`

**CHECKPOINT C** — stop.

## Stage 4 — autopilot and inbox
14. `044-weekly-autopilot.md`
15. `046-comments-dm-replies.md`

**CHECKPOINT D** — stop.

## Stage 5 — triggers, MCP, Gmail
16. `054-triggers-and-mcp.md`
17. `055-gmail-agent.md`

**CHECKPOINT E** — stop.

## Stage 6 — WhatsApp, payments, customers
18. `057-whatsapp-collection-bot.md`
18b. ~~`071`~~ done by Claude 2026-12-04
19. `059-bijokpay-link.md`
20. `058-simple-crm.md`
21. `060-whatsapp-smashpoint-agent.md`

**CHECKPOINT F** — stop.

## Stage 7 — skills and motion videos
22. `062-skill-packs-copywriting-motion.md`
23. `061-motion-videos-remotion-remocn.md` (licence check first; stop if Remotion's licence does not fit)

**CHECKPOINT G** — stop.

## While Claude reviews CHECKPOINT A (2026-12-04)
- `070-office-3d-bigger-livelier.md`: web/office only, independent of the code under review. When done, write
  `070-report.md` and **stop**. The owner then tells you whether Checkpoint A has passed, and only then do you go
  on to Stage 1b.

## Stage 1b: MyOfis as the centre, part 1 (runs right after CHECKPOINT A)
- `063-watchdog-health-page.md`. This comes first: the hub crash-looped 132 times on 2026-12-03 and nobody knew.
- `064-services-page-pm2.md`
- `068-offsite-encrypted-backup.md`

**CHECKPOINT A2**: stop.

## Stage 8: MyOfis as the centre, part 2
- `065-myofis-mcp-server.md`
- `066-affiliate-centre.md`
- `067-ai-cost-page.md`
- `069-pwa-push.md`

**CHECKPOINT H**: stop.

## Stage 9: Belajar · Network (owner's learning page, plan in docs/learn/network-roadmap.md) — added 2026-12-10
One task at a time; **stop after each one** for Claude's review (every lesson's facts are checked). Order:
1. `090-learn-network-foundation.md`
2. `091-learn-network-level1.md`
3. `092-learn-network-level2.md`
4. `096-learn-noc-tickets.md`
5. `099-learn-reminders-goals.md`
6. `100-learn-ai-tutor.md`
7. `093-learn-network-switching-routing.md`
8. `094-learn-network-wireless-security.md`
9. `095-learn-network-advanced-career.md`
10. `097-learn-placement-mock-exam.md`
11. `098-learn-malaysia-vendors-linux.md`
12. `101-learn-glossary-posters-headers.md`
13. `102-learn-videos-hardware-lab.md`

## Stage 10: Photobooth (owner's photobooth business, logic in apps/hub/src/booth.ts) — added 2026-12-22
Look-only task; screenshots required (preview hub + `apps/web/scripts/seed-booth-preview.ts`).
1. `103-photobooth-page-polish.md`
2. `104-photobooth-share-code.md` (find a guest's photo by share code, full-print download) — **done first**
   (2026-12-22, reviewed); 103 now keeps 104's UI and carries two fixes from that review.
3. `105-photobooth-event-style.md` (event style, date, hashtag, guest designs; carries two fixes from the 103 review).
   Handoff goes through `tasks/handoff/` in the photobooth repo.

## Later (not queued yet)
- The 032 nit (very short looped clips over 80).
- The older queue, 028–036.
- Auto-update.
- User management: room roles, Access sync, audit log.
