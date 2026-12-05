# Task 082: "Pilih Gambar" page: pick photos from a form, see the result as a grid

The owner asked (2026-12-05) for a page of its own instead of chatting with the Pemilih Gambar agent (079). The flow:
1. Choose a folder (for example his wedding photos), how many photos (5–10) and optional notes.
2. Press **Pilih**.
3. See the photos the AI picked, each with its reason, and 3 caption options with copy buttons.
4. Open the output folder with one button.
The agent still does the work (`photo_pick` → `skill_view` → `photo_caption_save`).

Read first: `CLAUDE.md`, `docs/FRONTEND.md`, `docs/photo-picker.md`, `tasks/gemini/079-*`,
`packages/tools/src/photos.ts`, `packages/agents/src/photoPicker.ts`.

## Part A: hub + runner (logic + tests)
1. `GET /api/photos/folders` (signed-in, owner room or the agent's room): the subfolders of the `photo-picker` agent's
   `photo_folder`, one level deep, with photo counts.
   - The listing runs **on the runner the agent is pinned to** (the folder is on that PC). Reuse an existing runner
     request/response pattern; do not open a new port.
   - Never return paths outside `photo_folder`; reuse `resolvePhotoTarget`.
   - If `photo_folder` is not set, return `{ configured: false }` so the page can say "Set Photo folder dalam Agents".
2. `POST /api/photos/pick` `{ subfolder: string, count: 5..10 (default 8), notes?: string ≤500 }`:
   - Create a job for the `photo-picker` agent. Its `input.text` is a fixed template (pure function in
     `packages/shared/src/photos.ts`, tested) telling it to:
     - run `photo_pick` with exactly these values;
     - `skill_view("ig-caption-santai")`;
     - save 3 captions with `photo_caption_save`;
     - use only facts from the notes.
   - No chat history.
   - Return `{ job_id }`.
3. `GET /api/photos/requests`: the last 20 picks, each with:
   - the status (`running` / `done` / `failed` / `stopped`, plus the message);
   - the output folder path;
   - the picked photos in story order (file name, reason, thumbnail upload id from the run's attachments);
   - how many photos were skipped and why;
   - the 3 captions, read from the run's `photo_caption_save` call or `caption.txt`.
   Derive all of this from the run's tool results; do not re-scan the disk.
4. `POST /api/photos/requests/:id/open-folder`: ask the runner to open the output folder in Explorer.
   - Spawn `explorer.exe` with argv and the path only after a `realpath` check that it is inside `photo_folder`.
   - Never use a shell.
   - On a non-Windows runner, return 400 "buka folder hanya untuk PC Windows".
5. Tests (temp dirs, fake runner, no network):
   - folders listing, including a symlink escape refused;
   - not configured;
   - pick creates the job with the template;
   - the request list is built from fake run events;
   - open-folder refuses paths outside `photo_folder`;
   - another room is refused.

## Part B: web page `/photos` ("Pilih Gambar")
- **Form:**
  - a folder select (from `/folders`, with counts);
  - count chips 5–10 (default 8);
  - a notes box with the hint "Tarikh/tempat/nama yang boleh masuk caption (kalau nak)";
  - a **Pilih** button.
  - If not configured: a friendly card linking to Agents → Pemilih Gambar.
- **Results** (newest first):
  - a grid of the picked photos with numbers in story order, the reason under each, and tap to view big;
  - the skipped count;
  - the 3 caption cards, each with a **Salin** button (clipboard), the 1/2/3-line labels and a character count;
  - a **Buka folder** button;
  - the status chip while running (poll every 5 s while any is running);
  - the failure or stop message with **Cuba lagi**.
- 390 px: a 2-column grid, no sideways scroll, tap targets ≥ 40 px. Light and dark readable.

## Rules
- The original photos are never modified, moved or deleted (079 rule).
- Thumbnails only via the existing upload route.
- No posting anywhere.
- Gemini never commits.
- Design tokens only.
- UI text in casual Malay.
- Record the decision in `docs/decisions/content-and-social.md` (one bullet).

## Proof (in `082-report.md`)
- `bun run verify` summary.
- Screenshots of `/photos` (outside the repo) in these states: empty, not configured, running, and done with a seeded
  fake result. Take them at desktop and 390 px, light and dark.
- State plainly what was NOT run (e.g. no real vision call on real photos).
