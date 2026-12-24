# Task 104: Find a guest's photo by its code (Photobooth page)

**Do this after task 103 is reviewed** (same page). At an event, every print a linked booth makes now gets a
6-character **share code** (e.g. `K7MQ2X`), and the tablet uploads the **full print** next to the thumbnail. A guest
who wants their photo can quote the code; the owner finds it on `/booth` and downloads or forwards the full print.
**The logic is done and tested** (`apps/hub/src/booth.ts` `savePhoto` / `photoByCode`, `apps/hub/test/booth.test.ts`,
14 tests). This task is the UI for it only. Guide: `docs/photobooth.md`.

## Data you get (already in `apps/web/src/api/http.ts`, do not edit it)
- `BoothPhoto` now has `share_code: string` ("" for older photos) and `full_upload_id: string | null` (null while the
  full print is still on its way from the tablet).
- `api.boothPhotoByCode(code)` → `{ photo: BoothPhoto & { booth_name: string } }`; throws a 404 error
  ("kod tidak dijumpai") when unknown. Dashes, spaces and lower case are fine (`k7m-q2x` works).
- Images: thumbnail `/api/uploads/<upload_id>`, full print `/api/uploads/<full_upload_id>` (owner session, same as
  the thumbnails today).

## Scope: edit ONLY
- `apps/web/src/views/BoothView.vue` and components under `apps/web/src/components/booth/` (from task 103).

**Keep exactly as they are:** everything task 103 lists (api calls, polling, draft/baseRev/dirty/conflict logic,
`ago()`, `ACTIONS`), Malay text.

## What to build
1. **"Cari gambar tetamu"** box at the top of the Photos section: one input (large, monospace, uppercase,
   placeholder `K7MQ2X`) + "Cari" button; Enter also searches. It calls `api.boothPhotoByCode`. Found → open the
   lightbox on that photo (it may belong to another booth: show the `booth_name`). Not found → a friendly inline
   message "Kod tidak dijumpai. Semak semula dengan tetamu." Busy → spinner on the button.
2. **Lightbox**: show the share code big and easy to read out loud (with a "Salin kod" button), the time, and:
   - "Muat turun gambar penuh" (a link to `/api/uploads/<full_upload_id>` with the `download` attribute) when
     `full_upload_id` is set;
   - when it is null: a muted note "Gambar penuh belum sampai dari booth" (and the thumbnail is still shown);
   - nothing about codes for older photos with `share_code === ""`.
3. **Photo grid**: a small code label on each tile (corner badge), only when `share_code` is set.
4. Phone 390 px: no sideways scroll, tap targets ≥ 40 px. Light and dark readable.

## Rules
- Follow `docs/FRONTEND.md` (tokens, canonical Tailwind v4, no `-[Npx]` for spacing/sizes).
- Do not edit: `apps/hub/`, `packages/`, `apps/runner/`, `apps/web/src/api/http.ts`, `router.ts`, `AppShell.vue`,
  `apps/web/scripts/seed-booth-preview.ts`.
- No new packages. Never delete or move files. Do not run `git commit`. No migrations, no auth changes.
- Playwright scripts: `try/finally browser.close()` and an overall time limit; no leftover `chrome-headless-shell`.

## Check before you hand back
1. `bun run typecheck`, `bun test apps/hub/test/booth.test.ts`, `bun run --cwd apps/web build` pass.
2. Tailwind check prints nothing:
   `grep -rnE "\-\[[0-9.]+px\]" apps/web/src | grep -vE "text-\[|leading-\[|tracking-\["`
3. **Screenshots are required.** Preview hub on 8811 exactly as task 103 describes (never the owner's real hub or
   `data/`), seeded with `bun apps/web/scripts/seed-booth-preview.ts .env ../photobooth/assets/themes/themes.json <jpeg dir>`.
   The seed gives photos codes `SEEDA0` … `SEEDJ9`; the last two (`SEEDI8`, `SEEDJ9`) have no full print yet.
   Shoot desktop + 390 px phone, light + dark:
   - `search-found.png`: search `seed-a0` (lower case, dash) → lightbox with code and download link;
   - `search-missing.png`: search `ZZZZZZ` → not-found message;
   - `no-full.png`: lightbox for `SEEDJ9` (no full print yet);
   - `grid-codes.png`: the grid with code badges.
   Look at every screenshot yourself; fix and re-shoot. Stop the preview hub you started.
4. Write `tasks/gemini/104-report.md` (format in `SUPERVISOR.md`) with the screenshot paths and a
   "What I did NOT do or could not check" section. Finish with `bun run verify --task 104`.
5. Tell the owner you are done; Claude reviews ("semak 104").

---

**Prompt for Gemini:**

```
Read AGENTS.md and tasks/gemini/SUPERVISOR.md, then tasks/gemini/104-photobooth-share-code.md in the MyOfis repo
and do the whole task (only after 103 is done). Edit only BoothView.vue and components/booth/; keep every api call,
the polling and the draft/baseRev/dirty/conflict logic exactly as they are. Follow docs/FRONTEND.md. Screenshots
are required: preview hub on 8811, seeded, desktop + 390 px, light + dark, plus the states the task lists, saved
outside the repo. Write tasks/gemini/104-report.md and run bun run verify --task 104. Do not git commit.
Tell me when you are done.
```
