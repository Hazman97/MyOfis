# Review 081 fixes, round 2 (Claude, 2026-12-05) — PASS with fixes

R1–R5 are done in code. Re-run: explainer-page + researchPrompt tests pass, typecheck clean.

## Medium
- **M1. A quote with an ellipsis never verifies.** `checkFactInPageText` (`packages/shared/src/researchPrompt.ts`
  ~202-219) needs the whole normalised quote as one substring. Researchers join two parts of a page with "..." or
  "…" (the real Nvidia import failed on exactly this). Fix: split the normalised quote on `/\s*(?:\.{3,}|…)\s*/`,
  drop empty parts, and require every part (each ≥ 12 chars, else ignore it) to appear in the same page text, in
  order. Digits check unchanged. Tests: both ellipsis forms, parts out of order fail, one missing part fails.
- **M2. A revision loses the story format.** `reviseExplainerScript` (`apps/hub/src/studio.ts` ~1622-1639) does not
  copy `format` / `theme` into the revision job input, and `explainerRevisionFromResearch` does not mention the
  format. A rejected story comes back as a 4–6 scene short. Fix: copy both from the root job input, say the format
  in the revision brief; test.

## Low
- **L1.** `retryExplainerRequest` restarts at round 1, so the 3-round cap can be bypassed. Carry the chain's highest
  `script_round`.
- **L2.** Import lengths are hard-coded 45/60/75/90 (`explainerRequests.ts` ~233). Build them from
  `RESEARCH_LENGTHS`.

Append "## Fixes after review 2" to `081-report.md`.
