# Task 103: A polished Photobooth page (monitor + remote settings)

The owner runs a photobooth business. At an event the booth tablet syncs with MyOfis every 15 s; on the
`/booth` page the owner watches it (online, battery, printer, paper left, sessions, latest photos) and changes its
settings from far away. **The logic is done and tested** (hub `apps/hub/src/booth.ts` + `apps/hub/test/booth.test.ts`,
12 tests). This task is the look only: the page works but is plain in places.

## Scope: edit ONLY
- `apps/web/src/views/BoothView.vue`: the template and classes. You may split parts of it into new components
  under `apps/web/src/components/booth/` (e.g. `BoothStatusTiles.vue`, `ThemePicker.vue`, `PhotoGrid.vue`) if that
  makes it cleaner; pass data down with props and changes up with emits.

**Keep exactly as they are:**
- every `api.*` call and its arguments (`booths`, `booth`, `boothPhotos`, `saveBoothSettings`, `boothAction`,
  `renameBooth`, `removeBooth`, `boothPairingCode`, `boothPairingState`);
- the polling (`refresh` every 5 s, the 1 s clock, the pairing poll every 2 s) and the cleanup in `onBeforeUnmount`;
- the draft / `baseRev` / `dirty` / `conflict` logic: unsaved edits are never overwritten by polling; a 409 shows
  the conflict box; Save is disabled while not dirty, saving, PIN invalid or in conflict;
- `keepTabletCounters` behaviour is on the hub: never send or edit `sessionCount`, `printCount`, `mediaUsed`;
- the `ago()` helper (Malay relative time) and the action list `ACTIONS` (types and confirm on "Roll baru");
- all UI text stays **Malay** (you may shorten or reword it, keep it Malay).

## Already in the page from task 104 (done first, 2026-12-22): keep it working
Task 104 was done before this one, so `BoothView.vue` already has the share-code UI. Keep all of it (you may move it
into `components/booth/` like the rest):
- the "Cari gambar tetamu" search (`api.boothPhotoByCode`, Enter searches, spinner, "Kod tidak dijumpai…" message);
- the code badge on grid tiles, the lightbox code with "Salin kod", the `booth_name` chip, the "Muat turun gambar
  penuh" link and the "Gambar penuh belum sampai dari booth" note.

Two fixes from Claude's review of 104 (do them in this task):
- The grid code badge sits bottom-left and covers the print's caption (the couple's names). Move it to the
  **top-left** corner.
- The lightbox `<img>` loads the full print (up to 12 MB) when it exists. Show the **thumbnail** (`upload_id`) in the
  lightbox; the full print is only for the download link.

## What to build
1. **Booth list** (left column on desktop, horizontal scroller on phone): each card shows the latest thumbnail,
   name, online dot (pulsing when a guest is mid-session), active event, battery, sessions and a thin paper-left
   bar (red at ≤ 10, amber at ≤ 20). The selected card is clearly marked.
2. **Status hero**: make it read at a glance from across the room:
   - a large online/offline/"Tetamu sedang bergambar" chip;
   - four tiles (Bateri, Sesi event ini, Kamera, Printer) with icons, tone by state (low battery and printer
     error in `danger`, warning in `signal`);
   - the paper-roll bar as a prominent element;
   - a small **preview of the active theme** (its background/text/accent swatch with the event title) so the
     owner sees what guests see.
3. **Remote actions**: a tidy button grid (icon on top or left, label below on phone), and the recent actions as a
   compact timeline with the state chips that exist today (Menunggu booth / Sedang dibuat / Siap / Gagal / Tiada
   jawapan).
4. **Settings form**: group into clear sections (Event · Tema · Template · Sesi · Printer & kertas · Booth) with
   section headers, two columns on desktop, one on phone. The theme picker cards should look like mini prints
   (theme background, title in the theme text colour, accent line) grouped or filtered by category. The sticky save
   bar stays sticky (above the phone bottom nav: keep `bottom-16 lg:bottom-0`).
5. **Photos**: a neat grid (3 columns phone, 4–6 desktop), hover shows the time; the lightbox gets previous/next
   buttons and arrow keys (UI state only), Esc closes, tap outside closes.
6. **Pairing card**: keep the 1-2-3 steps; make the code very large and easy to read on a phone held next to the
   tablet; the success state is celebratory but calm.
7. **States**: loading skeletons for the list and detail, the empty state ("Belum ada booth"), the error banner,
   and a booth that has never synced ("Setting akan muncul selepas booth sync kali pertama").
8. **Phone (390 px):** no sideways scroll on the page; tap targets ≥ 40 px (`min-h-10`); everything stacks.
9. **Light and dark** both readable.

## Rules
- Follow `docs/FRONTEND.md`: design tokens only (`accent`, `info`, `signal`, `danger`, `surface`, `line`, `fg`,
  `muted`, `faint`…; no raw colours **except** the theme swatches, which must use the theme's own palette values
  from the API), canonical Tailwind v4 classes, no `-[Npx]` for spacing or sizes.
- Malay UI text.
- Do not edit: `apps/hub/`, `packages/`, `apps/runner/`, `apps/web/src/api/http.ts`, `router.ts`, `AppShell.vue`,
  `apps/web/scripts/seed-booth-preview.ts`.
- No new packages. Never delete or move files. Do not run `git commit`. No migrations, no auth changes.
- Playwright scripts: `try/finally browser.close()` and an overall time limit; no leftover `chrome-headless-shell`.

## Check before you hand back
1. `bun run typecheck`, `bun test apps/hub/test/booth.test.ts`, `bun run --cwd apps/web build` pass.
2. Tailwind check prints nothing:
   `grep -rnE "\-\[[0-9.]+px\]" apps/web/src | grep -vE "text-\[|leading-\[|tracking-\["`
3. **Screenshots are required** (owner's rule: every UI change comes with screenshots):
   - Start a **preview hub** on port 8811 (see `docs/decisions/core.md` → "Screenshots now need a preview hub"):
     `AUTH_MODE=local`, temp `DATABASE_PATH` / `FILES_DIR` / `BACKUP_DIR` / `WORKSPACES_DIR` / `PROJECTS_DIR` /
     `SKILLS_DIR`, `WEB_DIST_DIR=apps/web/dist`, `HUB_PORT=8811`, `PUBLIC_BASE_URL=http://127.0.0.1:8811`, and
     **empty** `TELEGRAM_BOT_TOKEN`, `TELEGRAM_OWNER_CHAT_ID`, `GITEA_TOKEN`, `GITEA_URL` so it never talks to the
     real bot. Never point anything at the owner's real hub or `data/`.
   - Seed it: `bun apps/web/scripts/seed-booth-preview.ts .env ../photobooth/assets/themes/themes.json [jpeg dir]`
     (any folder with `p0.jpg` and `p1.jpg` portrait photos; without it there are no thumbnails, say so in the
     report). Run the seed again right before shooting: a booth shows offline 60 s after its last sync.
   - `node apps/web/scripts/shots.mjs --base http://127.0.0.1:8811 --routes /booth --variants desktop-light,desktop-dark,phone-light,phone-dark --out <folder outside the repo>`
   - Plus: the pairing card (press "Sambung booth"), the lightbox open, and the settings form with an unsaved
     change on a phone (save bar visible above the bottom nav).
   - Look at every screenshot yourself: no clipped text, no sideways scroll, icons not squashed (give icons
     `shrink-0`), readable in dark mode. Fix and re-shoot.
   - Stop the preview hub you started.
4. Write `tasks/gemini/103-report.md` (format in `SUPERVISOR.md`), with the screenshot paths and a
   "What I did NOT do or could not check" section. Finish with `bun run verify --task 103`.
5. Tell the owner you are done; Claude reviews the diff and the screenshots ("semak 103").

---

**Prompt for Gemini:**

```
Read AGENTS.md and tasks/gemini/SUPERVISOR.md, then tasks/gemini/103-photobooth-page-polish.md in the MyOfis repo
and do the whole task. Edit only the files it lists; keep every api call, the polling, and the draft/baseRev/dirty/
conflict logic exactly as they are. Follow docs/FRONTEND.md. Screenshots are required: start the preview hub on
8811 as the task says, seed it, and shoot desktop + 390 px, light + dark, plus the extra states it lists, saved
outside the repo. Write tasks/gemini/103-report.md and run bun run verify --task 103. Do not git commit.
Tell me when you are done.
```
