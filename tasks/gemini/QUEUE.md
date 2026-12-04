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
  2a. **`073`** → **stop** (Claude re-checks A again).
  2b. ~~`072`~~ — done, reviewed and committed 2026-12-04.
  3. `045` → **CHECKPOINT C** (only after the owner says Checkpoint A passed).
  4. `044`, `046` → **CHECKPOINT D**.
  5. Stage 6 → **CHECKPOINT F**.
  6. Stage 7 → **CHECKPOINT G**.
  7. Stage 8 → **CHECKPOINT H**.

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

## Later (not queued yet)
- The 032 nit (very short looped clips over 80).
- The older queue, 028–036.
- Auto-update.
- User management: room roles, Access sync, audit log.
