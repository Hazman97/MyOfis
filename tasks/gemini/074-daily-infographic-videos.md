# Task 074: daily infographic videos (topic → facts + script, owner checks → voice-over video → owner approves)

Read `CLAUDE.md`, `SUPERVISOR.md`, `029-tech-explainer-video.md` + `029-report.md` + `029-review.md` first.
Start only after 073 has passed review (this task posts through the queue).

## Goal (owner, 2026-12-04)
"1 bot fikir nak post pasal apa, cari maklumat, buat video infografik dengan voice-over, then editor siapkan video."
Owner's choices:
- **Voice:** Edge TTS (free Microsoft `ms-MY` voices) through a local OpenAI-compatible server. No Docker.
- **Approval, two steps (owner changed this on 2026-12-04):**
  1. **Script first:** the owner checks the facts, sources, narration and caption **before any video is made**.
     Nothing is rendered until the script is approved.
  2. **Then the finished video** before it goes into the queue. Nothing posts before that.
- **Topics:** four pillars: technology and gadgets, general knowledge and interesting facts, money and daily tips,
  and this week's news/trends.
- **Frequency:** **1 video a day**, to one TikTok account chosen in the schedule, using the posting queue.

Most of the pipeline exists already: agent `cikgu-tech` (packages/agents/src/explainer.ts), tool
`explainer_render` (packages/tools/src/explainer.ts, hub TTS via `POST /api/runner/tts`, HyperFrames or the ffmpeg
fallback, whisper captions), the TTS card in Settings → Integrations, `video_hd`, the skill `tiktok-captions-bm`,
the queue (048) and the Telegram draft cards. **Reuse them; do not build a second renderer.**

## 1. Edge TTS server (docs + Services, no code in our repo)
- Write `docs/edge-tts.md` (English):
  - set up a small local OpenAI-compatible Edge TTS server on the hub PC **without Docker**: Python venv, pinned
    version, run on `127.0.0.1:5050`, its own API key;
  - check the project's licence first and write it in the doc; if it is unclear, stop and say so in the report;
  - run it as PM2 app `edge-tts` (`pm2 start … --name edge-tts`) and add `edge-tts` to the Services allow-list
    example;
  - fill the TTS card: base URL `http://127.0.0.1:5050/v1`, model `tts-1`, voice `ms-MY-YasminNeural`
    (alternative `ms-MY-OsmanNeural`), speed 1.0, then press **Test**.
- Add one paragraph to `docs/manual.html` (BM) under the Video section, and a warning that it is unofficial: if
  Microsoft blocks it, videos fall back to on-screen text (that fallback already exists, keep it working).
- **Do not install anything on the owner's PC.** The owner (or Claude, if the owner asks) does the setup.

## 2. Wider scope for Cikgu Tech (prompt V2, via `BuiltinAgent.upgrade`)
- Keep the slug `cikgu-tech`; the display name may become "Cikgu Info". Replace the prompt only when it equals the
  V1 text (the existing rule).
- Four pillars, rotated. One memory entry keeps the last 10 topics + pillars (use `memory` patch, short), and
  `session_search` checks for repeats in the last 30 days before choosing.
- Fact rules (put them in the prompt **and** in a pure validator in `packages/shared`, tested):
  - every number in the narration and scenes appears in `fact_sheet` with a `source_url` (existing rule, keep);
  - **news/trend pillar:** ≥ 2 independent sources (different domains), each dated within the last 7 days;
  - **money pillar:** general tips only, no named investment products, no "guaranteed" returns;
  - **health topics** (from general knowledge): general facts only, no medical advice, always "rujuk doktor";
  - skip politics, religion and race topics, and claims about named private people.
- Caption with the `tiktok-captions-bm` skill, ending with `Sumber: <sources>`, ≤ 2,200 characters.

## 3. Step 1: daily script job (LLM, no rendering)
- New job type `explainer_daily`. Built-in schedule for `cikgu-tech`, **19:00 KL, seeded off** (offered once like
  the other built-in schedules). The schedule's `input.tiktok_account` picks the account (Settings → Social
  accounts), as for `tiktok_post`.
- The run: choose topic → research → `fact_sheet` → full `ExplainerScript` (the input `explainer_render` takes) →
  caption. It does **not** call `explainer_render` or `video_hd`: in this job type those tools are not given.
- It ends with a new tool `save_script_draft` → a draft of new kind **`video_script`**:
  - `body` = a readable version for the owner: topic + pillar, hook, then each scene (type, on-screen numbers,
    narration), then the caption;
  - `meta.script` = the `ExplainerScript`, `meta.fact_sheet`, `meta.caption`, `meta.pillar`,
    `meta.tiktok_account`;
  - refused unless the step-2 validator passes (each number in narration/scenes is in the fact sheet, etc.).
- Chat also works: "buat skrip pasal X" gives the same `video_script` draft, so the owner can ask for one any time.

## 4. Owner checks the script (Telegram + Drafts)
- **Telegram card** for `video_script`: topic, pillar, hook, each scene's narration (short), and **the fact sheet as
  a list: claim → value → source domain** (max 8 lines; "+N more" with a link to the draft in the app).
  Buttons: **Lulus → buat video** / **Tolak**. Replying to the card with text = feedback (see below).
- **Drafts page** (`DraftCard`): show the scenes and the fact table with clickable sources. The owner can **edit**
  narration lines, on-screen numbers and the caption before approving (the existing edit-before-approve pattern).
  Edits are validated again (a number not in the fact sheet → warning; the owner can still approve, the warning is
  saved in `meta.owner_override`).
- **Reject with feedback** (Drafts "Tolak dengan komen" or a Telegram reply) → a new `explainer_daily` run for the
  same topic with the feedback in `input.feedback` and the old script in `input.previous_script`; it fixes the
  facts and makes a new `video_script` draft. Max 3 rounds per topic, then it stops and says so.
- **Approve the script** → the hub creates a **direct job** `explainer_video` (no LLM, 0 tokens, like
  `video_render`), routed to a runner with ffmpeg:
  `explainer_render(meta.script)` → `video_hd` (`vertical`, `brand: true` when the Brand Kit has it).
  On success the hub makes the **video draft** (kind `video`, platform `tiktok`) with the approved caption,
  `meta.fact_sheet`, `meta.script_draft_id`, `meta.tiktok_account`, and the queue intent from 073.
  On failure: Telegram message with the reason, and the script draft gets a "Cuba render semula" button.
- If TTS fails, render the silent fallback and say so in the video draft's notes.

## 5. Step 2: owner approves the video
- The video draft's Telegram card shows the video (`sendVideo` ≤ 50 MB, already done for video drafts) + topic.
  **Approve = queue** into the account's next slot (reuse the 073 mechanism, no second one); reject = nothing posts.
- Budget: the script job is LLM only (≤ 20 min, normal token limits); the direct render job ≥ 60 min.

## Tests (all fakes: TTS, web search, Zernio; no real posting)
- the validator (trend: 2 domains + dates; money/health wording rules; numbers ↔ fact sheet);
- the prompt upgrade only replaces an unedited V1;
- the schedule is seeded off and carries `tiktok_account`;
- a fake `explainer_daily` run ends with a pending **`video_script`** draft and **no render** (no
  `explainer_render` / `video_hd` call, no upload);
- `save_script_draft` refuses a script whose numbers are not in the fact sheet;
- approving the script creates one `explainer_video` direct job (approving twice does not make two); its success
  makes a pending video draft with the approved caption + `script_draft_id`; approving that queues it (0 posts);
- an edited script is what gets rendered (not the original);
- reject with feedback → a new run with `input.feedback` + `input.previous_script`; a 4th round is refused;
- the Telegram script card lists claim → value → source domain; a text reply to it is taken as feedback;
- TTS down → the draft is still made, with a note.

## Proof
`bun run typecheck`, full `bun test`, `bun run --cwd apps/web build`: paste the real totals. One real render
with a **fake** TTS server is enough (attach the MP4 path in the report, under `shots-074/`, gitignored).
Write `074-report.md`. Do not commit. Then **stop**.
