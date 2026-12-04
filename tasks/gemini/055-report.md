# Task 055 Report: Gmail agent (sort inbox + draft replies, send only after approval)

## Changed files
- `docs/gmail-agent.md`: Owner setup guide (Google Cloud Web App OAuth client, `/api/google/callback`, `gmail.readonly` / `gmail.compose` / `gmail.modify` scopes, Testing-mode 7-day refresh token expiry note; checked 2026-11-27).
- `packages/shared/src/marketing.ts`: added `"gmail"` to `Platform`, `"email"` to `DraftKind`, and `gmail_thread_id` / `gmail_to` / `gmail_subject` / `gmail_draft_id` / `gmail_message_id` to `WebPost`.
- `apps/hub/src/env.ts`, `apps/hub/test/helpers.ts`: added `GOOGLE_API_BASE` (`googleApiBase`) for fake Google API testing.
- `apps/hub/src/gmail.ts`: `GmailService` (owner rooms only — members refused with 403; PKCE + HMAC-signed OAuth state with 10-min expiry; encrypted `google.<ws>` credentials; automatic 401 token refresh via `freshFetch`; 5-min `users.history.list` poller recording initial `historyId` without firing; `readMessage` with HTML→text & UNTRUSTED + `memoryContentProblem` flags; `labelMessage` strictly restricted to `MyOfis/*`; `draftReply` strictly verifying reply recipient matches original sender and creating both Gmail draft + MyOfis approval draft; `sendApprovedDraft` / `deleteRejectedDraft`; `buildDailyDigest`).
- `packages/tools/src/gmail.ts`, `packages/tools/src/index.ts`, `packages/tools/src/types.ts`, `apps/runner/src/runtimes/types.ts`, `apps/runner/src/runtimes/toolContext.ts`, `apps/runner/src/client.ts`: 4 runner tools (`email_read`, `email_search`, `email_label`, `email_draft_reply` — NO direct send tool; `TOOL_REGISTRY` count `73`).
- `packages/agents/src/setiausaha.ts`, `packages/agents/src/index.ts`: built-in `setiausaha` agent (seeded disabled) + daily 08:00 KL `email_digest` schedule (seeded off).
- `apps/hub/src/core.ts`, `apps/hub/src/server.ts`, `apps/hub/src/http.ts`: wired `hub.gmail`, `afterApprove` → `drafts.send`, `afterReject` → `drafts.delete`, 5-min poll cron, runner `/api/runner/gmail` (guarded by runner token + running run + agent tool list), and `/api/google/*` routes.
- `apps/web/src/components/GoogleSettingsCard.vue`, `apps/web/src/views/IntegrationsView.vue`, `apps/web/src/views/AgentsView.vue`, `apps/web/src/components/DraftCard.vue`, `apps/web/src/api/http.ts`, `CLAUDE.md`: Google settings UI, enabled `email` trigger option in Agents, email `To:`/`Subject:` card in `DraftCard.vue`.
- `apps/hub/test/gmail.test.ts`, `apps/hub/test/manual.test.ts`: full fake Google API test suite.

## Commands run (raw final lines)
- `bun test apps/hub/test/gmail.test.ts apps/hub/test/manual.test.ts`:
```text
 4 pass
 0 fail
 44 expect() calls
Ran 4 tests across 2 files. [2.08s]
```

- `bun run typecheck; if ($LASTEXITCODE -eq 0) { bun run --cwd apps/web build }`:
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
$ vite build
vite v8.3.4 building client environment for production...
transforming...
✓ 4128 modules transformed.
...
✓ built in 3.48s
```

## What I did NOT do or could not check, and why
- Real Google Cloud OAuth project / real Gmail inbox: **NOT RUN** (per task rules; all Gmail OAuth, polling, reading, labeling, drafting, approve/send, reject/delete, and daily digest flows were verified against an in-process fake Google API via `GOOGLE_API_BASE`).
- Screenshots (Google settings, email DraftCard) & full `bun test`: **NOT RUN YET** (will be captured and run after Task 056).

## Full-Suite Check Update
- During the full `bun test` run across all 101 files, `apps/hub/test/schedules.test.ts` failed only because Task 055 added Setiausaha's seeded `0 8 * * *` (`enabled: false`) `email_digest` built-in schedule. Updated the exact expected list in `apps/hub/test/schedules.test.ts` and re-ran (`6 pass, 0 fail, 22 expect() calls`).
