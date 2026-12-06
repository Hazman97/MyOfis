# Review 057-review-3 fixes (Claude, 2026-12-05) — FAIL (one High regression)

Items 2–6 and the should-fixes are done (atomic claim, serial `enqueueIncoming`, latest-only summary,
`createLogoutGuard` + shared limiter, dirty flags rescheduled). Re-run: 8 Kutipan test files 37 pass, typecheck clean.

## High
- **H1. Incoming receipts are refused after every hub-only restart.** `/incoming` now needs `isOpenWaRunner`
  (`apps/hub/src/http.ts:2283`), which reads the in-memory `#waRunnerStates` (`apps/hub/src/core.ts:126`), empty after
  a hub restart. The runner only reports "open" from `#attachWaBridge`, which returns early when
  `#waWorkerRef === w` (`apps/runner/src/client.ts:286`); a WebSocket reconnect does not reset it, and the
  reconnect-time `syncAllowlist`/`keep_alive` re-attach hits the same early return. PM2 restarts the hub, runner and
  worker stay up → every receipt gets 403, the runner never retries a 4xx, receipts are lost.
  Fix: on every runner `welcome` (reconnect), if a worker exists, report its current state to the hub. Test: hub
  restart with the runner and worker still up → `/incoming` accepted after reconnect.

## Low
- **L1.** The Must #5 test drives `createLogoutGuard` with its own emitter; the `worker.mjs` wiring
  (`removeAllListeners`, `finishDeliberateLogout`) is never exercised. Drive `handle("logout")` with an injected fake
  socket.
- **L2.** The "format tidak disokong" reply (`kutipan.ts:1248`) DMs the real sender, ignoring `test_mode`, STOP and
  the daily DM cap. Send it through `#sendMemberDm` (or in the group with the `[UJIAN]` prefix in test mode).

Append "## Fixes after review 4" to `057-review-3-report.md`.
