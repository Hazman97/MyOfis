# 066: Affiliate centre (TikTok Shop / Shopee products, sales and which video sold)

Owner (2026-12-03): MyOfis should cover affiliate work too. Misi 1K (the `tiktok` agent) grows the TikTok account
for TikTok Shop affiliate (yellow basket). Today nothing records the products, links or sales.

Read first: `SUPERVISOR.md`, CLAUDE.md "Video HD … two TikTok agents" (Misi 1K), "Link-in-Bio & Short Links (task
049)", "Pengurus Sosial (042)", "Posting Queue (048)", `BuiltinAgent.upgrade` (prompt upgrades only when
unedited), `REPORT_JOB_TYPES`.

## Data (migration, next free number)
- `affiliate_products`:
  - `id`, `workspace_id`, `project_id?`;
  - `platform` (`tiktok_shop | shopee | lazada | other`), `name`, `url`, `short_link_id?` (049);
  - `price_myr?`, `commission_pct?`, `image_upload_id?`, `notes`, `active`, `created_at`.
- `affiliate_sales`:
  - `id`, `workspace_id`, `product_id?`, `platform`;
  - `order_date`, `qty`, `gmv_myr`, `commission_myr`, `status` (pending/settled/cancelled);
  - `raw_product_name`, `row_hash` (unique, so re-importing the same file adds nothing).
- Drafts point to products with `meta.product_ids` (WebPost field, no migration).

## Import (no API: creators get CSV/XLSX exports)
- CSV only (tell the owner to save XLSX as CSV). Write a pure CSV parser (quotes, commas, newlines in fields, BOM)
  unless one already exists in the repo.
- **Column mapping:** pure `guessColumns(headers, platform)` knows common English/Malay header names but **never
  assumes**. The UI shows the guess and the owner confirms or changes it. The mapping is saved per platform in
  `settings` `affiliate.mapping.<ws>.<platform>`. Do not hard-code real header names you have not seen in a real
  export: write them as "guesses" in a list.
- **Matching rows to products:** by URL/product id when the export has one, else by normalised name (pure
  `matchProduct`, tested). Unmatched rows stay with `product_id = null` and show in an "Unmatched" list where one
  click links or creates the product.

## Attribution (an estimate, and labelled so)
Pure `attributeSales(sales, posts)`: a sale goes to the latest **posted** draft that has the product in
`meta.product_ids`, posted within 7 days before the order date, on the same platform family. Everything else is
"not attributed". The UI and reports always say "anggaran".

## Agents
- **Tool `affiliate_products`** `{action: list|search|get}` (read-only): name, link (the short link if set), price,
  commission and notes. Give it to Misi 1K, TikTok Poster and Pengurus Sosial through the upgrade path.
- **Tool `affiliate_report`** `{range}` returns the top products, top videos (estimate) and commission by week.
- **`save_draft`** accepts `product_ids`, checked against the room's active products.
- **Prompt upgrades** (only when unedited): pick products from the library; use only the library price and link;
  never invent a price or discount; say "beg kuning" for TikTok Shop.
- **Weekly report:** job type `affiliate_report`, schedule Monday 09:00 KL (seeded **off**), sent to Telegram like
  the other `REPORT_JOB_TYPES`. Facts are injected as `input.facts`.

## Web: `/affiliate` (Work menu)
- Products grid: add/edit, photo, a "Buat short link + QR" button (049), active switch.
- Import wizard: upload CSV → mapping → preview of 10 rows → import → the summary (new/duplicate/unmatched).
- Report: commission per week (simple CSS bars, no chart package), top products, top videos (anggaran), and the
  Unmatched list.
- DraftCard: product chips, and "Tag produk" on TikTok/Reels drafts.
- Works at 360 px.

## Tests
- The CSV parser edge cases.
- `guessColumns` never returns a mapping without asking when a required column is missing.
- Re-importing the same file adds 0 rows.
- `matchProduct`, and `attributeSales` (window, latest post wins, other platform ignored).
- The tool is scoped to the job's room.
- `save_draft` rejects unknown `product_ids`.
- The seeded schedule is off.

## Proof
Raw new tests, typecheck, full `bun test`, the web build, and screenshots with a **fake** CSV (made-up products;
no real sales data in the repo). Anything not run is NOT RUN. Do not commit.
