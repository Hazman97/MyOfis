# Task 081: "Video Infografik" page: make an explainer video from a form, not a chat prompt

The owner asked (2026-12-05): "why is everything an agent chat, why is there no page of its own?" Today an
infographic video needs a long prompt pasted into the Cikgu Tech chat (topic, sources, fact rules, script shape). He
wants a page: type a topic (or ask for a trending one), press **Buat**, watch the steps, approve the script, approve the
video. The agent still does the work in the background; the page writes the prompt for him.

Read first: `CLAUDE.md`, `docs/FRONTEND.md`, `docs/decisions/video.md` (074 two-step flow, explainer),
`docs/decisions/learning-and-agents.md` (run limits, context budget, no refetch), `apps/hub/src/studio.ts`
(`reviseExplainerScript`, `video_script` drafts, `explainer_video`), `packages/shared/src/explainer.ts`.

## What exists (reuse it, do not build a second flow)
- Agent `cikgu-tech` with `save_script_draft` + `explainer_render`. A run that calls `save_script_draft` makes a
  `video_script` draft. **Approve** starts one `explainer_video` job; **reject with feedback** starts a revision run
  (max 3 rounds). The finished video becomes a video draft → approve → queue (074).
- Job type `explainer_daily` already carries `input.text`, `feedback`, `previous_script`, `script_round`,
  `tiktok_account`.

## Part A: hub (logic + tests)
1. `POST /api/explainer/start` (signed-in; room = caller's workspace) with zod body:
   `{ topic?: string (≤200), trending?: boolean, length_s: 30|60|90 (default 60), style: "2d" (3D comes with 080),
   voice?: string, project_id?: string, tiktok_account?: string, notes?: string (≤500) }`.
   Exactly one of `topic` or `trending: true`.
   - Pick the room's enabled agent that has `save_script_draft` (prefer slug `cikgu-tech`); 409 in plain Malay if none.
   - Build the job text from a **template in `packages/shared/src/explainer.ts`** (pure function
     `explainerBrief(opts)`, tested). It must contain the fact rules the owner liked:
     - at least 3 sources from 2 different kinds (official + news);
     - every number must come from a page read in this run;
     - official figures win over news, with "menurut …";
     - no invented numbers;
     - hook in the first 3 s, 4–5 scenes, close with follow + "Sumber:" at the end of the caption;
     - casual Malay;
     - save with `save_script_draft`, fix and save again when the fact check refuses it;
     - list the sources at the end;
     - when `web_search` fails, use `web_fetch` on known Malaysian sources (list them: met.gov.my,
       publicinfobanjir.water.gov.my, nadma.gov.my, bernama.com, thestar.com.my, malaymail.com, bharian.com.my,
       astroawani.com).
     - "Trending" mode first finds one topic from the last 7 days confirmed by 2 different news sources.
   - Create an `explainer_daily` job (trigger `manual`, `input.text` = the brief, plus `explainer_request` = the
     parsed body) in a **fresh chat-free context** (no chat history). Return `{ job_id }`.
2. `GET /api/explainer/requests` (room-scoped): the last 30 explainer jobs with, per item:
   - the topic;
   - the step: `research` (job queued/running, no script draft yet), `script_review` (a `video_script` draft pending),
     `rendering` (`explainer_video` job running), `video_review` (a video draft pending), `done` (approved/queued),
     `failed` (with the run's error text), `stopped` (token or time limit, with the stop message);
   - the draft ids;
   - the run id.
   Derive this from existing jobs/runs/drafts (the job id links them: follow `run → draft.meta` links that 074 already
   writes; add a `meta.explainer_job_id` on new script drafts if a link is missing). No new table unless you can't
   avoid it; if you add one, hand-write the migration (see `docs/decisions/core.md` — `db:generate` regenerates
   everything here; do not use it).
3. Tests (temp DB, mock runtime, no network):
   - start → job with the brief;
   - trending vs topic validation;
   - another room cannot see or start in this room;
   - the step list for each state (queued, script pending, rendering, video pending, failed with error, token stop);
   - `explainerBrief` snapshot-like checks for the fact rules.

## Part B: web page `/explainer` ("Video Infografik")
- Add it to the sidebar near Video Studio / Clip Factory, and to the phone tab bar overflow if that is where similar
  pages are.
- **Form:**
  - topic textbox (placeholder "Contoh: Kenapa Selangor selalu banjir?");
  - a **"Cari topik trending"** toggle that hides the topic box;
  - length chips 30/60/90 s;
  - style (2D now; show 3D disabled with "lepas task 080");
  - voice select (from the TTS settings, if any);
  - project and TikTok account selects (same sources as other pages);
  - optional notes;
  - a big **Buat** button.
- **List of requests** (newest first), each a card with:
  - the topic and a step bar `Research → Skrip → Lulus skrip → Render → Lulus video → Siap`, with the current step
    highlighted;
  - **Skrip ready:** show the script scenes, caption and source list inline, with **Lulus**, **Edit** (the existing
    draft edit) and **Tolak + komen** (the existing reject-with-feedback). Use the same API calls the Drafts page uses.
  - **Video ready:** a player plus **Lulus** / **Tolak**.
  - **Failed or stopped:** the plain message and a **Cuba lagi** button that starts the same request again.
  - A link "lihat log" to `/runs/:id`.
- Poll the list every 10 s while any item is in `research` or `rendering`, and stop when none is.
- 390 px: one column, no sideways scroll, tap targets ≥ 40 px. Light and dark readable.

## Rules
- No real posting; tests use fakes. Gemini never commits.
- Design tokens only (`docs/FRONTEND.md`).
- UI text in casual Malay (the owner's page).
- Do not change the 074 approve/reject logic; call it.
- Do not loosen any test.
- Record the decision in `docs/decisions/video.md` (one bullet).

## Proof (in `081-report.md`)
- `bun run verify` summary.
- Screenshots of `/explainer` (outside the repo):
  - desktop and 390 px, light and dark;
  - one card in each state, seeded in a preview hub with a temp DB.
- State plainly what was NOT run (e.g. no real canopy-ai run).
