# Task 085 Report: Honest run outcomes and daily real-model canary

## Summary of Changes

### Part A: Honest run outcomes (`runs.outcome`) & Flow Health
1. **Schema, migration, protocol, and reducer:**
   - Added `RunOutcome` (`"completed" | "step_limit" | "token_limit" | "time_limit" | "stuck" | "failed" | "cancelled"`) to `packages/shared/src/entities.ts`, extended `run.done` in `packages/shared/src/protocol.ts`, `run.finished` / `run.failed` in `packages/shared/src/events.ts`, and `RunView` in `packages/shared/src/reducer.ts`.
   - Added hand-written migration `apps/hub/drizzle/0021_run_outcome.sql` + `apps/hub/drizzle/meta/_journal.json` adding nullable `runs.outcome` and table `canary_results`, and updated `apps/hub/src/db/schema.ts`. `runs.status` is untouched for backward compatibility.
2. **Runner & hub outcome reporting:**
   - Updated `apps/runner/src/runtimes/types.ts`, `apps/runner/src/runtimes/aiSdk.ts` (keeping Claude's `toolRepair.ts` and `repairToolCall` untouched), and `apps/runner/src/client.ts` to emit exact `outcome` values (`step_limit`, `token_limit`, `stuck`, `finishReason === "length" → token_limit`, `completed`, `cancelled`, `failed`).
   - Updated `apps/hub/src/core.ts` (`finishRun`) to persist `runs.outcome` (mapping time-limit cancellations to `time_limit`) and include `outcome` in emitted run events.
   - Updated `apps/hub/src/explainerRequests.ts` so the explainer `stopped` step reads structured `run.outcome` directly instead of regex-matching error text, and exposes `run_outcome` on each request item.
3. **Flow health aggregation & UI:**
   - Added pure aggregation `aggregateFlowHealth` and DB loader `loadFlowHealth` in `apps/hub/src/flowHealth.ts` (14-day window, per-agent totals/completed/stopped-by-reason/failed/drafts, red dot on agents with 0 completed out of ≥ 3, last 5 problem runs newest-first, excluding internal canary runs).
   - Updated `apps/web/src/components/StatusBadge.vue`, `RunView.vue`, `JobView.vue`, and `ExplainerView.vue` to render Malay outcome chips ("Siap", "Berhenti: had langkah / had token / had masa / tersangkut", "Gagal") while gracefully handling legacy runs with `outcome: null`.
   - Built owner-only `/health/flows` (`apps/web/src/views/FlowHealthView.vue`, linked from `HealthView.vue` and registered in `router.ts`).

### Part B: Daily real-model canary (04:30 KL)
1. **Canary definitions & fixtures (`apps/hub/src/canary.ts`):**
   - **C1 (`c1_explainer_script`):** fixed 3-fact `example.gov.my` research fixture via `explainerFromResearch`, preferring `cikgu-tech` / `save_script_draft`; checks `outcome === "completed"`, `video_script` draft saved within 10 min, and all `fact_sheet` `source_url`s from the fixture.
   - **C2 (`c2_marketing_draft`):** fixture brief for `"Kedai Kopi Contoh"` using Marketing agent (`save_draft`); checks `outcome === "completed"` and ≥ 1 draft saved.
   - **C3 (`c3_receipt_reader`):** runs `hub.kutipan.readReceipt` on fake bank receipt fixture `apps/hub/src/fixtures/canary-receipt.png` (RM 14.14, ref `CANARY20261205`, fake names/accounts only).
2. **Isolation, archival, scheduling, budget, and Telegram alerts:**
   - Runs in hidden workspace `ws_canary` (filtered out of `Rooms.list()` in `apps/hub/src/rooms.ts`).
   - Drafts produced in `ws_canary` are auto-archived immediately as `status: "rejected"`, `owner_feedback: "canary"`, and never auto-published (`apps/hub/src/core.ts`).
   - Scheduled daily at **04:30 KL** via `Cron("30 4 * * *")` in `apps/hub/src/server.ts`, controlled by `canary.enabled` setting / `CANARY_ENABLED` (default on), with **Jalankan sekarang** (`POST /api/health/flows/canary/run`).
   - Per-canary token cap (40k for C1/C2) and daily room budget (140k < 150k); skips with `"skipped: budget"` when budget is exhausted.
   - Sends Telegram alerts only on failure or first pass after failure (`"C1/C2/C3 pulih"`).

### Docs & Tests
- Recorded decisions in `docs/decisions/learning-and-agents.md` (honest outcomes) and `docs/decisions/platform.md` (flow health & daily canary).
- Added `apps/runner/test/run-outcome.test.ts` (4 tests) and `apps/hub/test/flow-health-and-canary.test.ts` (4 tests).

## Screenshots (outside repo)

Captured against a temp SQLite hub with seeded fake data and visually inspected:
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\085\flows-085-1440-light.png` (`scrollWidth=1440`, `innerWidth=1440`, 0px horizontal overflow)
- `C:\Users\Hazman\.gemini\antigravity\brain\83f6823f-1310-4675-97fb-781b2d3ac89e\screenshots\085\flows-085-390-dark.png` (`scrollWidth=390`, `innerWidth=390`, 0px horizontal overflow)

## What Was NOT Run

- **Real **Jalankan sekarang** run on the live hub:** per instructions, this is the owner's step and was NOT run against the real hub or real LLM providers.
- No live Telegram API call or real WhatsApp worker was started.
- `git commit` was not run (per instructions).

## Verify (auto, 2026-12-05 15:45 KL, git 1cf0f72 + 63 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 2 | 20 s | fail |
| test | 1 | 486 s | 734 pass / 1 skip / 1 fail (Ran 736 tests across 134 files) |
| build | 0 | 5 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### typecheck (exit 2)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
apps/hub/src/canary.ts(31,3): error TS2353: Object literal may only specify known properties, and 'date' does not exist in type '{ topic: string; fact_sheet: { claim: string; value: string; source_url: string; quote: string; verified: boolean; title?: string | undefined; published_at?: string | undefined; source_type?: string | undefined; }[]; ... 12 more ...; verdict?: string | undefined; }'.
apps/hub/src/canary.ts(54,66): error TS2339: Property 'facts' does not exist on type '{ topic: string; fact_sheet: { claim: string; value: string; source_url: string; quote: string; verified: boolean; title?: string | undefined; published_at?: string | undefined; source_type?: string | undefined; }[]; ... 12 more ...; verdict?: string | undefined; }'.
apps/hub/src/canary.ts(54,77): error TS7006: Parameter 'f' implicitly has an 'any' type.
apps/hub/test/flow-health-and-canary.test.ts(135,96): error TS2339: Property 'facts' does not exist on type '{ topic: string; fact_sheet: { claim: string; value: string; source_url: string; quote: string; verified: boolean; title?: string | undefined; published_at?: string | undefined; source_type?: string | undefined; }[]; ... 12 more ...; verdict?: string | undefined; }'.
apps/runner/src/client.ts(717,25): error TS2339: Property 'outcome' does not exist on type '{ tokens_in: number; tokens_out: number; }'.
apps/runner/src/client.ts(721,49): error TS2339: Property 'outcome' does not exist on type '{ tokens_in: number; tokens_out: number; }'.
apps/runner/src/runtimes/aiSdk.ts(362,50): error TS2339: Property 'catch' does not exist on type 'PromiseLike<LanguageModelUsage>'.
apps/runner/src/runtimes/aiSdk.ts(370,52): error TS2339: Property 'catch' does not exist on type 'PromiseLike<FinishReason>'.
```

### test (exit 1)
```text
(pass) Video HD (hdPlan & WhatsApp args) > WhatsApp > 64 MB produces a soft size warning and never refuses
(pass) Video HD (hdPlan & WhatsApp args) > buildEditArgs produces WhatsApp keep-aspect scale, 2.5M maxrate, AAC 128k, 30 fps
(pass) TikTok HD with real ffmpeg > auto: a ready MOV is remuxed to MP4 untouched; a 25 fps wide clip is re-encoded to 1080×1920 30 fps [1578.00ms]
(pass) TikTok HD with real ffmpeg > auto: an already-prepared attachment is reused as-is without re-encoding or uploading again [47.00ms]
(pass) TikTok HD with real ffmpeg > isHdPrepared recognizes prepared filenames per target and video_tiktok_hd keeps exact old output shape [125.00ms]
(pass) TikTok HD with real ffmpeg > video_hd renders real testsrc2 clips for tiktok, whatsapp (landscape & portrait), and whatsapp_status [6203.00ms]
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > EditPlan.overlays adds overlay inputs and colorkey/overlay filter chain in buildEditArgs
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > per-boundary transition list computes finishedSeconds, subtitleCues, and xfade per cut
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > letterbox crop and per-clip fit override apply before 9:16 reframing
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > pure helpers: shotsFromScenes, parseCropdetect, parseSignalstats, parseVisionShotLine, chooseClipFit, evaluateReview
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > captionsAss wraps emoji 🔥 in a monochrome outline font override so libass never renders tofu
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > generateAnimatedCaptions + captionsAss wraps emoji exactly once with no /fn literal leakage
(pass) Task 024 & Task 026: overlays, per-boundary transitions, letterbox crop, emoji, shot index & review > repeat guard refuses the 3rd identical failed tool call with a clear error message
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > vertical, story (with segment), feed_4x5, and square produce expected scale/crop/blur and bitrate caps
(pass) Task 039: buildHdArgs for vertical, story, feed_4x5, square > 039 review fix #3: video_hd story on a 65 s lavfi clip outputs 2 files with part/parts [10453.00ms]

packages\tools\test\wa-worker-guard.test.ts:
(pass) WhatsApp worker guard (2026-12-05) > the real worker (owner's bot session) never starts under bun test
(pass) WhatsApp worker guard (2026-12-05) > an allow-list is only remembered while no worker runs, then replayed into the next worker

packages\tools\test\web.test.ts:
(pass) http_check > reports status and text [15.00ms]
(pass) http_check > host allowlist and scheme are enforced
(pass) browser_check (real Chromium via the Node worker) > healthy page: OK, screenshot uploaded, artifact event [1407.00ms]
(pass) browser_check (real Chromium via the Node worker) > visual diff: same page unchanged, changed background detected [3843.00ms]
(pass) browser_check (real Chromium via the Node worker) > broken pages: HTTP 500 and uncaught JS errors are reported [2422.00ms]
(pass) system_metrics and write_report > metrics and report

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment


1 tests failed:
(fail) Task 047 Part C: Quick Post (compress -> draft -> post, schedule, cross-room 404, original fit) > compress on -> HD job -> afterHd creates draft with HD upload id -> approves -> posts once via Zernio; schedule sets publish_at; cross-room upload -> 404 [453.00ms]

 734 pass
 1 skip
 1 fail
 7946 expect() calls
Ran 736 tests across 134 files. [486.18s]
```

</details>

## Verify (auto, 2026-12-05 15:54 KL, git 1cf0f72 + 63 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 2 | 19 s | fail |
| test | 0 | 497 s | 735 pass / 1 skip / 0 fail (Ran 736 tests across 134 files) |
| build | 0 | 4 s | ok |

<details>
<summary>Failed check output (last 40 lines)</summary>

### typecheck (exit 2)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
apps/hub/src/canary.ts(29,14): error TS2740: Type '{ topic: string; fact_sheet: { claim: string; value: string; title: string; source_url: string; quote: string; verified: true; }[]; }' is missing the following properties from type '{ topic: string; fact_sheet: { claim: string; value: string; source_url: string; quote: string; verified: boolean; title?: string | undefined; published_at?: string | undefined; source_type?: string | undefined; }[]; ... 12 more ...; verdict?: string | undefined; }': causes, timeline, conflicts, opinions, and 7 more.
```

</details>

## Verify (auto, 2026-12-05 15:55 KL, git 1cf0f72 + 63 changed files)
| check | exit | time | result |
| --- | --- | --- | --- |
| typecheck | 0 | 39 s | ok |


## Fixes after review

All findings from `085-review.md` were fixed (keeping Claude's `toolRepair.ts` / `repairToolCall` untouched):

- **M1 (Runner stuck detection after earlier text):** Added `else if (stuckRun >= STUCK_STEPS)` in `apps/runner/src/runtimes/aiSdk.ts` so a run that produced text in step 1 and then repeated 3 failing tool calls reports `outcome: "stuck"` instead of `"completed"`. Added test in `apps/runner/test/run-outcome.test.ts` (and allowed optional `text` on scripted tool steps in `apps/runner/src/runtimes/scripted.ts`).
- **M2 (Stopped outcome chip on Dashboard, JobView, DraftCard):** Passed `:outcome="lastRun(j)?.outcome ?? null"` to `StatusBadge` in `apps/web/src/views/DashboardView.vue`, added outcome display in `apps/web/src/views/JobView.vue` (job header + child jobs), and surfaced a stopped outcome chip in `apps/web/src/components/DraftCard.vue` when the producing run had a non-completed outcome.
- **L1 (C2 narrow tool set & no Publisher fallback):** Restricted `ws_canary` job tools in `apps/hub/src/core.ts` strictly to `save_draft`, `save_script_draft`, `read_brief`, `skills_list`, `skill_view` (no posting/sending tools), and updated `#runC2` in `apps/hub/src/canary.ts` to require `slug === "marketing"` with `save_draft` instead of falling back to Publisher.
- **L2 (C3 canary workspace & token accounting):** Updated `#runC3` in `apps/hub/src/canary.ts` to pass `CANARY_WORKSPACE` to `readReceipt` and record the token delta from `kutipan.ai_tokens.ws_canary`; updated `resolveWorkspaceLlm` in `apps/hub/src/kutipanAi.ts` so `ws_canary` resolves its provider config from the owner workspace.
- **L3 (C1 requires ≥ 1 fact):** Updated `evaluateC1` in `apps/hub/src/canary.ts` to require at least one fact in `fact_sheet` with a `source_url` from `CANARY_C1_ALLOWED_URLS` (empty `fact_sheet` now fails).
- **L4:** Added unit tests in `apps/hub/test/flow-health-and-canary.test.ts` covering L1–L5 including C2 via `runAll`.
- **L5 (Assistant denied on canary):** Added `POST`/`PUT` `/^\/health\/flows\/canary(\/|$)/` to `ASSISTANT_DENY_RULES` in `apps/hub/src/auth.ts`.

### Verification
- `bun test apps/runner/test/run-outcome.test.ts apps/hub/test/flow-health-and-canary.test.ts`: **10 pass / 0 fail** (74 expect calls).
- `bun run verify --only typecheck,build`: **typecheck exit 0**, **build exit 0**.
