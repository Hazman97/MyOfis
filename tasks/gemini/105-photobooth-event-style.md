# Task 105: Edit the event style from the Photobooth page

The tablet app now has a style per event: name lettering, ornament, date, hashtag, and extra designs guests may
choose. The owner wants to set these from `/booth` too. The hub stores the settings JSON as it is and the web types
are ready (`BoothEvent`, `BoothEventStyle`, `BoothCatalog` in `apps/web/src/api/http.ts`), so **no hub change**.

## Edit ONLY
- `apps/web/src/views/BoothView.vue`
- `apps/web/src/components/booth/` (a new `EventStyleForm.vue` is fine)
- `apps/web/scripts/seed-booth-preview.ts`: add the new catalog lists and one styled event

## Facts
- `style` holds only what the owner changed. **A missing key means "as the theme says"**: resetting a field deletes
  its key. Never write empty strings or defaults into it.
- Older tablets do not send `fonts`, `titleLayouts`, `titleEffects`, `ornaments`, `maxGuestThemes` in the catalog.
  Hide a control when its list is missing. When all are missing, hide the style section and show one muted line:
  "Kemas kini app booth untuk ubah gaya dari sini."
- Loading a booth must not add keys to the draft; that would make the form dirty without a change.
- `backgroundImage` and `printOverlay` are files on the tablet: show "Ada" / "Tiada" only, and keep the values.
- Ranges: `titleSize` 0.7 to 1.4 (default 1), `ornamentStrength` 0 to 2 (default 1). Colours are `#RRGGBB`.
- `guestThemeIds`: at most `catalog.maxGuestThemes`, never the event's own `themeId`, only ids in `catalog.themes`.
- Seed values. Layouts: `plain`, `script_amp`, `stacked`, `monogram`, `lines`, `upper`. Effects: `none`, `shadow`,
  `outline`. Fonts and ornament ids: copy from photobooth `lib/core/theming/font_library.dart` and `ornaments.dart`.
  `maxGuestThemes`: 3.
- The app has two new filters: add `glam` ("Glam") and `film` ("Filem") to the default filter options in
  `BoothView.vue`. The new print templates arrive through the catalog, nothing to add for them.

## What to build
1. **Event** section: hashtag, "Tunjuk tarikh" switch (missing = on), date text (placeholder "Kosong = tarikh hari
   gambar diambil").
2. New section **Gaya nama**, after Tema: font (grouped), layout, size slider, colour, effect; accent colour, ornament
   and its strength; "Ikut tema asal" removes all style keys except the two image files.
3. New section **Pilihan tetamu**: the guest designs, with "n / 3 dipilih" and the rest disabled at the limit.
4. The tablet's fonts are not on the web: show font names in the normal UI font, with this note: "Rupa sebenar
   dilihat pada booth." Do not load fonts from the internet.

## Two fixes from Claude's review of 103 (same file, do them here)
- **`addEvent()` copies the event shallowly**, so the new event shares `style` and `guestThemeIds` with the old one
  and editing one changes both. Deep-copy it (JSON, like `resetDraft`), and keep the counters at 0.
- **`save()` can lose an edit**: after the request it sets `loadedJson` from the *current* draft, so something typed
  while saving is marked as saved. Take the snapshot before the request, send that, and store that in `loadedJson`.

Otherwise keep every `api.*` call, the polling, and the draft / baseRev / dirty / conflict logic as they are.
UI text is Malay. Follow `docs/FRONTEND.md`. No new packages, no commit.

## Checks
1. `bun run typecheck`, `bun test apps/hub/test/booth.test.ts`, `bun run --cwd apps/web build`.
2. Preview hub on **8811** with a temp DB (never the real hub on 8788), seeded. In the browser, prove: loading does
   not make the form dirty; a reset removes the keys; a new event does not change the old one; an edit typed during a
   save stays dirty; the guest limit holds.
3. Screenshots outside the repo, 1440 px and 390 px, light and dark: style section, guest designs at the limit,
   and the page for an old tablet (catalog without the new lists; seed Booth 2 that way).
4. Write `105-report.md` as `SUPERVISOR.md` says and run `bun run verify --task 105`.
5. Then write `tasks/handoff/105-ready-1.md` in the **photobooth** repo (sibling folder; see its README).
