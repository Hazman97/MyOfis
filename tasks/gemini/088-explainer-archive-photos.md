# Task 088: "archive story" explainers with real photos, annotations and a Malaysia map

Do this **after the 086 and 087 review fixes** (`086-review.md`, `087-review.md`). It builds on the frames render,
beats, themes and the story format.

## Why
The owner showed a third reference (2026-12-05, a 48 s Malay history TikTok). Ideas only: do not copy that creator's
name, handle, banner wording or layouts 1:1. What it does that we cannot do yet:
1. **Real images**: archive photos and old newspaper clippings in a torn-paper frame, slightly tilted, sometimes two
   side by side, or a small photo with an arrow to a big object.
2. **Annotations drawn on the image**: a red hand-drawn circle around a face or a word in a clipping, an arrow, an
   underline. They draw on (stroke animation) in sync with the narration.
3. **Map of Peninsular Malaysia by state**: a pin drops, a state fills with the accent colour, a dotted route draws
   from state to state.
4. **Two-level headline** every 1.5–2 s: a small italic serif lead ("Lepas Solat") + a big bold sans word ("Jumaat"),
   sometimes typed letter by letter with a cursor.
5. **Dramatic transitions**: RGB glitch, white flash, an accent-colour torn-paper wipe, and a sunburst background for
   the climax.
6. **Props**: calendar (year or day + month), document "LAPORAN" with a stamp, a big "?" over a photo.
7. A **title banner** pinned at the top for the whole video, and a tiny **source credit** line at the bottom for every
   image ("Foto: <source>, <year>").

## Rules
- Same as 086/087: no Docker, offline render (images are local files by render time), low priority + GPU lock,
  old scripts unchanged, Gemini never commits, temp dirs, no real posting.
- **Never generate or fake a photo of a real person or a real document.** No AI image generation in this task.
  Every image is either the owner's own file or a downloaded file with a recorded licence.
- **Every image shows its credit** on screen while visible. No image without a source and licence record.
- The small model (Cikgu, 32k) only **picks image ids and writes short texts**. It never writes coordinates or SVG.
- Fact rules stay: numbers in headlines, calendar props and annotations must be in `fact_sheet`.

## Part A: image library per video
- A video can have up to 20 images. Each image record: `{ id, file, source_title, source_url?, licence, credit,
  year?, kind: "photo" | "clipping" | "document" | "other" }`, stored next to the job (not in the repo).
- Two ways in:
  1. **Owner folder**: on the `/explainer` page, "3. Gambar (pilihan)": pick a subfolder under a new
     `explainer_images` root (same safe-path rules as the 082 photo picker: realpath + inside-root, no `..`/UNC).
     The owner types the credit per image (prefilled from the file name); licence = "milik/kebenaran pemilik".
  2. **Wikimedia Commons search** (runner tool `commons_search` + `commons_fetch`): query the Commons API
     (use `freshFetch`), keep only files whose licence is Public domain, CC0, CC BY or CC BY-SA; store author, licence
     and file page URL; download the image (size cap 8 MB, magic-byte check, re-encode to JPEG ≤ 2000 px). Anything
     else is skipped with the reason. The research step may suggest queries; the owner ticks which images to use.
- Images go to the render as local files only.

## Part B: annotation boxes (no model coordinates)
- For each image, a **vision pass** (the existing receipt/photo vision provider path, owner's configured provider)
  returns up to 6 named boxes: faces, and words/lines in clippings (`{ label, x, y, w, h }` in 0–1 units). Cached per
  image hash.
- Cikgu refers to a box by its label (e.g. `"face-1"`, `"word:Kelantan"`). Unknown label → the beat falls back to no
  annotation (logged), never a guessed position.
- The page shows each image with its boxes so the owner can drag/resize or delete a box before rendering.

## Part C: new script pieces (all optional)
- Visual template `photo`: `{ image, frame: "torn" | "plain", tilt?: -4..4, focus?: box label }` with a slow
  Ken Burns push toward `focus`. `photo_pair`: two images side by side, optional "VS" badge.
- Beat actions: `{ kind: "circle", target: box }`, `{ kind: "arrow", from: box | "inset", to: box }`,
  `{ kind: "underline", target: box }`, `{ kind: "inset", image }` (small photo in a corner),
  `{ kind: "question", target? }` (big accent "?").
- Template `map_my`: `{ pins?: state[], fill?: state[], route?: state[] , label? }` for the 11 Peninsular states +
  Federal Territories (Sabah/Sarawak optional as an inset). **Map data**: Natural Earth admin-1 (public domain),
  simplified to ≤ 40 KB of SVG paths, vendored with its source note in `assets/maps/LICENSES`.
- Props as stage parts: `calendar` (`{ top, big }`, e.g. "TAHUN"/"1969", "OGOS 1970"/"6"), `report` (document with
  title + optional stamp), plus the 087 stamp.
- Scene `headline: { lead?: string (≤ 24), main: string (≤ 24), style?: "plain" | "typed" }` shown at the top of the
  scene, replacing `on_screen` when set.
- Script `banner?: string (≤ 60)`: pinned title at the top for the whole video.
- Transitions: add `glitch`, `flash`, `paper_wipe` to the 086 builder (ffmpeg filters or rendered overlay frames,
  your choice; offline), and scene `background: "sunburst"` for a climax. The builder picks: `paper_wipe` at a new
  section, `flash` before a `punch`/climax, `glitch` at most twice per video, cuts otherwise.
- Theme `archive`: dark grain + paper scenes alternating, accent from the Brand Kit (fallback orange-red).

## Part D: Cikgu prompt + page
- A short prompt section (watch the 32k budget): "use `photo` when an image fits the sentence; circle the face/word
  being talked about; map for places; calendar for dates; headline every scene".
- Cikgu gets the image list as `id, kind, credit, year, box labels` only (no pixels).
- `/explainer`: Gaya gets "Arkib (gambar sebenar)"; the images card from Part A; preview with boxes.

## Tests
- Commons licence filter (allowed/blocked), magic-byte check, size cap; safe-path for the owner folder.
- Box label resolution and the "unknown label → no annotation" fallback.
- Map: every state id renders, fill/route/pin positions inside the safe zone.
- Annotation draw-on timing (stroke offset at `t`), headline typed timing, transition builder choices.
- Validation: credit required for every used image; numbers in headline/calendar checked against `fact_sheet`.

## Proof (`088-report.md`)
- `bun run verify` table.
- A real rendered sample (≥ 40 s, story format, theme `archive`) from a fixture with **public-domain Commons images
  only** (record each URL + licence), on a non-sensitive history topic; contact sheet of 16 frames; render time.
- State plainly what was NOT run (e.g. no real model vision call if you used a fixture box file).

## Prompt for Gemini
Read `tasks/gemini/SUPERVISOR.md` and `tasks/gemini/088-explainer-archive-photos.md`, then do task 088. Start only
after the 086 and 087 review fixes are done. Never commit. Write `tasks/gemini/088-report.md`.
