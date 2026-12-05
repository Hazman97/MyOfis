# Status, environment & handoff notes

## Status and next steps (handoff, 2026-10-17)
Read this first when picking the project up in a new session.
**PENDING (read first, updated 2026-10-17 end of session)**
- 2026-10-18: Ketua + consult_team, token health (Threads auto-renew, Facebook check → Telegram), files mirrored in backups, Manual page in the app. 240 tests green, web built. Owner: restart hub + runner (seeds Editor and Ketua, adds /api/manual), then try Chat → Ketua.
- Latest: Editor (local video edit + TikTok FHD export) built, 236 tests green, web built. Owner: restart hub + runner (migration 0007 adds `uploads.run_id`; Editor is seeded on boot), then test in Chat → Editor. Next: TikTok Content Posting API + YouTube Data API (owner must create the developer apps; ask first). Gemini 008 reviewed, committed and pushed. KIV: add Editor + Instagram/Threads sections to docs/manual.html.
- Code: everything built and green: 214 tests, typecheck and web build OK. The domain serves the latest build.
- Owner to do:
  - (done 2026-10-17: `consult_agent` added to Marketing + Researcher in the owner DB; Researcher prompt updated to read named sites with web_fetch and fall back when search is off; DB backup in data/backups/before-researcher-patch-*.db)
  - Add a Brave or Tavily key in Settings → Integrations → Web search.
  - Test with `docs/cuba-sistem.md` through https://myofis.bijokdev.com.
  - Sign off Phases 4, 5 and 4.5.
  - Rotate the canopy-ai key.
  - Commit.
  - Say "padam backup": Claude then deletes the old `.env` copy at `%TEMP%\env.backup`.
- Gemini queue:
  - 003 and 004 reviewed and passed (scripts untouched, wiring intact). Owner: `git rm -r --cached shots-004` (now in .gitignore);

  - next: hand over 005 (3 files), then 006 (whole-app UX polish; office pan/recenter and chat stick-to-bottom logic already fixed by Claude).
- Publisher (website posts) built and **live** 2026-10-17: smashpoint-api Worker deployed (https://smashpoint-api.hazman5001.workers.dev, endpoint /agent-office/publish), secrets AGENT_OFFICE_SECRET + FIREBASE_SERVICE_ACCOUNT set (token + Firestore read verified), SmashPoint project created in the hub and connected (Test passed). Owner should delete the downloaded service-account JSON from Documents. First real publish = owner's own test.
- Done 2026-10-17 (owner: "proceed kesemuanya"): Telegram chat + draft buttons, full edit before approve, Skills Browse, Kerani (bookings), update/take down live posts, Facebook Page posting. 227 tests. Owner: restart hub + runner; connect the Facebook Page (docs/facebook-page.md); turn on Kerani's 08:00 schedule if wanted. Instagram auto-post is still open.
- Not started:
  - "Kerani" camera-rental agent: ask the owner where bookings are stored (Google Calendar / Sheet / own site DB / WhatsApp only).
  - 3D (OpenSCAD/Blender).
  - Routing jobs by runner `programs`.
  - `git worktree` workspaces (low value).


**Phases**
- Phases 1–3: done and signed off by the owner.
- Phase 4: built and waiting for the owner's sign-off. 175 tests pass (incl. `apps/hub/test/acceptance-phase4.test.ts`); typecheck and build are green.
- Phase 5: built (cf-access, tunnel docs, remote runners, replay, agent memory) and waiting for the owner's sign-off. The real-world check in docs/cloudflare-tunnel.md §5 needs the owner's domain.
- Phase 4.5 (Hermes-style learning) and the improvement list (backup, Researcher, consult_agent, preferences, one-line runner install, Cloudflare live): built, 214 tests green. Gemini: 003 to review ("semak 003"), then 004, then 005.
- UI helper: the owner relays UI tasks to Gemini (Antigravity) from `tasks/gemini/NNN-*.md`; Claude reviews the diff, tests and screenshots. Task 001 passed review; task 002 passed; 003 (work pages) is with Gemini; 004 (Skills + Memory look) is ready to hand over.

**Owner's environment**
- Hub on :8788, web dev on :5180. Never kill workerd or the canopynet dev servers.
- All agents use the `canopy-ai` provider (owner's own server), including Marketing and English Coach.
- Telegram bot **@MyOfis_monmon_bot** is connected (token encrypted in `settings`; a test message was delivered).
- Gitea is not set up yet; it is faked in tests.
- The owner restyled `apps/web/src/style.css`, `views/DashboardView.vue` and `components/office/OfficeCanvas.vue` themselves (a "Linear/Vercel" look). Keep their edits; change only logic in those files.

**Done 2026-10-17 (after the handoff note): chat stays in the job pipeline but is hidden from the Board**
- New `apps/web/src/jobs.ts`: pure `isChatJob(j)` (`type === "chat"`) and `boardJobs(jobs)` (drops chat).
- `DashboardView.vue`: the kanban (`byColumn`) and `stats` use `boardJobs(office.jobsNewestFirst)`. Add a small "+ N chat messages" line (chat jobs created today) under the Done today tile, linking to `/chat`.
- `apps/hub/src/telegram.ts`, `run.failed` case: skip the ❌ notice when the job's type is `chat` (the owner sees it in the chat). Approvals, drafts, reports and budget notices stay.
- Tests:
  - `apps/web/test/jobs.test.ts`;
  - in `apps/hub/test/telegram.test.ts`, a failing chat job sends no ❌ message.
- Then add one line about this to the README "Chat" section.

**Open questions for the owner** (skills, memory, Researcher and consult are done; 3D and the camera-rental "Kerani" agent are still open: ask where bookings are stored)
- Is "Hermes" (set up on another PC) Nous Research's *Hermes Agent* or just a *Hermes model*?
  - Hermes model: add it as a provider.
  - Hermes Agent: a runner-side runtime like OpenCode, and/or import its SKILL.md skills.
- What next? The recommended order is Phase 4.5 first, then Phase 5:
  - **Phase 4.5:**
    - a Researcher agent with web search/fetch;
    - SKILL.md skills that the owner approves;
    - agents asking each other and waiting for the answer;
    - 3D models via OpenSCAD/Blender scripts;
    - the Hermes import.
  - **Phase 5:** Cloudflare Tunnel + Access, a second runner, replay mode.

**Waiting for the owner's OK**
- Two LEARNINGS.md proposals (write them only after the owner agrees):
  1. Inline shell edit scripts (`bun -e '…'`, heredocs) break on quotes; use the Edit/Write tools.
  2. Zod fields with defaults differ between `z.input` and `z.output`; use the output type for validated data passed around (e.g. `FeatureNoteData`).
- The owner should rotate the canopy-ai API key (it was pasted in chat once).

**Owner's guide**
- `docs/manual.html` is the main manual: the hub serves it at `/api/manual` (`MANUAL_PATH`) and the app shows it at **/manual** (menu System → Manual, phone: More → Manual). `docs/panduan-agent-office.html` is the older short guide.
- Update it when features change.


## Focus decision (owner, 2026-12-05)
- Fix what exists before adding features: new feature tasks (starting with 080, 3D explainer scenes) are frozen until
  the owner says otherwise. The order is in `tasks/gemini/QUEUE.md`: 081-review, 057-review-3, 083 (Kutipan payment
  accounts + QR), 084 (Kutipan go-live safety), 085 (honest run outcomes + `/health/flows` + daily real-model
  canary), then 082.
- Kutipan must not be used with real members until 057-review-3, 083 and 084 are reviewed (ban risk on the spare
  SIM; duplicate payments; test-mode DMs).
