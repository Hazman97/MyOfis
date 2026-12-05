# Task 081 review (Claude, 2026-12-05): fix these before 081 is accepted

The page and the endpoints are mostly right; the tests and the 7 states are good. Four problems break the owner's
main flow (paste research, then a script from verified facts only). Fix them in this order. Do not loosen any
test. Gemini never commits. `bun run verify` must be green at the end. (The `loop.test.ts` "connection drop" timeout
in your report is load-related: it passes alone 3/3. Re-run it if it fails again; do not change it.)

## R1. Official PDFs are always refused (High)
`fetchResearchSource` (`apps/hub/src/explainerRequests.ts:133-136`) rejects any content type that is not text, so
every government press release in PDF (MITI, BNM, DOSM, NADMA…) becomes "page not reachable". On the owner's real
Nvidia research, 2 of 7 facts were MITI PDFs; both are genuine and contain the quote.
- For `application/pdf` (or a body starting with `%PDF-`): read up to **10 MB**, extract the text with `unpdf`
  (already a hub dependency: `extractText(await getDocumentProxy(bytes), { mergePages: true })`), then match.
- Keep refusing other binary types.
- Test: the fake server serves a tiny PDF that contains the quote (generate it in the test, or commit a small fixture
  under `apps/hub/test/fixtures/`), and the fact is verified.

## R2. Berita Harian articles are always refused (High)
`htmlToText` deletes `<script>` and `<head>`. bharian.com.my serves the article body only inside a JSON string in a
`<script>` (HTML-escaped, `\/`, `©`) and the lead paragraph in `<meta name="description">` /
`og:description`. Claude checked this on the live pages: 2 of 7 real BH facts failed with visible-text-only
matching and passed with the steps below.
- Match the quote against, in order: (a) the visible text from `htmlToText`; (b) the `description` /
  `og:description` / `twitter:description` meta contents; (c) the raw HTML after decoding HTML entities and JSON
  string escapes (`\/`, `\"`, `\uXXXX`) and stripping tags. Verified if any one matches the quote **and** that same
  text contains the digits of `value`.
- Keep `checkFactInPageText` pure; add a pure `pageTextsForMatching(html): string[]` in `researchPrompt.ts` (tested).
- Test: a BH-style page whose quote exists only inside `<script>{"body":"&lt;p&gt;...quote...&lt;\/p&gt;"}</script>`
  and in `og:description` is verified; a page where the quote is nowhere is still refused.

## R3. "Tolak + komen" loses the verified facts and splits the card (High)
`reviseExplainerScript` (`apps/hub/src/studio.ts:1570`) creates a new `explainer_daily` job whose input has only the
owner's comment. Two problems:
1. The revision run has **no research and no "do not search" rule**, so Cikgu may web-search or invent facts while
   fixing the script. That defeats the import flow.
2. `/api/explainer/requests` shows the revision as a new card titled "Semakan skrip (2/3): …" with no request, and the
   original card turns into "failed: Skrip ditolak".

Fix:
- Carry the context into the revision job input: `research` (as checked), `explainer_request`, and a new
  `explainer_root_job_id` (the first job of the chain; copy it forward on every round).
- When the root job came from an import, the revision `text` must be built by a pure helper (in `researchPrompt.ts`,
  tested) that contains: the verified facts list (same format as `explainerFromResearch`), the previous script, the
  owner's comment, "JANGAN panggil web_search atau web_fetch", and "simpan semula dengan save_script_draft".
  Auto-mode (topic) revisions keep today's text plus the original brief's fact rules.
- `listExplainerRequests`: group jobs by `explainer_root_job_id ?? id`. Show one card per root, using the newest job
  in the chain for the step and the newest `video_script` draft. A rejected script whose revision job exists is
  `research` (label "Cikgu tengah baiki skrip (pusingan 2/3)"), not `failed`. Only the round-3 refusal is
  `failed` with the refusal message. Limit to the last 30 roots.
- Tests: import → script draft → reject with comment → the revision job's input has the research and the brief has
  only verified facts + "JANGAN panggil web_search"; the list shows one card in `research` with round 2; after round
  3 rejection the card is `failed` with the refusal text.

## R4. "Cuba lagi" throws the research away (High)
`retryRequest` (`apps/web/src/views/ExplainerView.vue:303-331`) calls `/start` for every failed card. For an
imported request that means Cikgu researches by himself; also `length_s` 45/75 is forced to 60.
- Add `POST /api/explainer/requests/:job_id/retry` (room-scoped; 404 for another room's job): create a new
  `explainer_daily` job with the **same input** as the root job (`text`, `research`, `explainer_request`, voice,
  account) and `explainer_root_job_id` = root, so it shows on the same card. Return `{ job_id }`.
- Keep the existing "render failed → `retryRenderDraft`" branch.
- The page calls the new endpoint for every other retry.
- Tests: retry of an import job copies `research` and the verified-only brief; retry from another room is 404; the
  card stays one card.

## R5. Small
- `ExplainerImportBody.length_s` accepts 30; `RESEARCH_LENGTHS` is 45/60/75/90. Use the same list on both sides
  (import: `RESEARCH_LENGTHS`; the auto form keeps 30/60/90).
- The 422 message lists failed facts; also show the reason in Malay on the page: `page not reachable` → "Link tak
  dapat dibuka", `quote not found` → "Petikan tiada dalam artikel", `number not found` → "Nombor tiada dalam
  artikel".

## Proof (append to `081-report.md`)
- `bun run verify` table (green).
- Per R1–R4: the test names.
- One screenshot of a card after "Tolak + komen" showing the round label (390 px, dark).
