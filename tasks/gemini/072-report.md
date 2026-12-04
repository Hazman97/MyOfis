# 072 Report — Polish Leftovers from A2 (Office 3D, Manual, Shared Index)

## Summary of Changes

### 1. 3D Office Polish
- **`apps/web/src/office/scene3d/office3d.ts`**:
  - Raised status icon bubble (`bubbleObj`) from `y = 1.9` to `y = 2.55` (well above the name label at `y = 1.55`), speech bubble (`speechBubbleObj`) from `y = 2.25` to `y = 2.95`, and speech chip (`speechChipObj`) from `y = 1.9` to `y = 2.5`, applying `c.speechChipOffsetX ?? 0` horizontally in `draw()`.
- **`apps/web/src/office/brain/world.ts`**:
  - Extended pure `resolveSpeechBubbles(entries, maxVisible = 3, minDistPx = 24)` to return `{ visible, chips, chipOffsets }`. Each demoted `💬` chip checks against visible bubbles' drawn positions (`BUBBLE_HEIGHT_PX = 1.2 * T` above the speaker's feet) and shifts sideways by `±1` tile (`chipOffsets`) when closer than `minDistPx`.
  - Exposed `speechChipOffsetX?: number` on `CharacterSnapshot`, populated in `characters()`.
- **`apps/web/test/office-brain.test.ts`**:
  - Added unit test verifying a demoted `💬` chip overlapping a visible speech bubble's drawn position shifts sideways (`Math.abs(chipOffsets.get("c1")) === 1`).
- **`apps/web/src/components/office/OfficePlayHint.vue`**:
  - Added a `matchMedia("(max-width: 639px)")` listener (cleaned up in `onBeforeUnmount`) so resizing onto narrow screens auto-collapses the guide into the compact dismissible `"How to play"` chip (remembered in `localStorage` under `myofis-play-hint`), positioned cleanly below the office card header bar (`max-sm:top-14 max-sm:left-2.5`) away from the bottom-left queue pill.

### 2. `docs/manual.html` (BM)
- Added 4 TOC links under `Sistem` and 4 matching `<section>` blocks before `<footer>`:
  - `#health` — **52. Health & Watchdog**: health checks, watchdog 1×/hour self-heal, and link to `docs/watchdog.md`.
  - `#services` — **53. Services PM2**: allow-list, why `stop myofis-hub` is refused (detached restart only), Telegram commands `/services`, `/svcstart`, `/svcstop`, `/svcrestart`, and `/start` remaining the chat-id reply.
  - `#offsite-backup` — **54. Backup Offsite (R2 / S3)**: setup steps, warning to keep the passphrase and `SECRETS_KEY` safely outside the PC, and the restore command from `docs/offsite-backup.md`.
  - `#whatsapp-to-me` — **55. WhatsApp ke nombor saya**: spare-SIM warning, manual forward to Status workflow, and reference to `docs/whatsapp-to-me.md`.

### 3. Move `pm2.ts` out of `packages/shared` main index
- Moved `packages/shared/src/pm2.ts` → `packages/shared/src/node/pm2.ts` (updating `./redact.ts` → `../redact.ts` while preserving the exact `runPm2` timeout race and env scrubbing).
- Added `"./node/pm2": "./src/node/pm2.ts"` to `packages/shared/package.json` `exports`.
- Removed `export * from "./pm2.ts";` from `packages/shared/src/index.ts`.
- Updated the two callers (`apps/hub/src/services.ts` and `apps/watchdog/src/watchdog.ts`) to import PM2 helpers from `@agent-office/shared/node/pm2`.

---

## Verification (Raw Output)

### Targeted tests (`office-brain`, `services`, `watchdog`)
```text
$ bun test apps/web/test/office-brain.test.ts packages/shared/test/services.test.ts apps/hub/test/services.test.ts apps/watchdog/test/watchdog.test.ts
bun test v1.3.13 (bf2e2cec)

 39 pass
 0 fail
 439 expect() calls
Ran 39 tests across 4 files. [5.51s]
```

### Typecheck (`bun run typecheck`)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
Command exited with code 0.
```

### Web build (`bun run --cwd apps/web build`)
```text
$ vite build
vite v8.3.4 building client environment for production...
transforming...
✓ 4143 modules transformed.
rendering chunks...
computing gzip size...
dist/index.html                                                       1.46 kB │ gzip:   0.56 kB
...
dist/assets/office3d-qxMeFuMW.js                                    515.76 kB │ gzip: 133.55 kB
dist/assets/game-BYcAle1C.js                                      1,206.14 kB │ gzip: 322.39 kB

✓ built in 2.99s
Command exited with code 0.
```

### Full test suite (`bun test`)
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 569 pass
 1 skip
 0 fail
 6719 expect() calls
Ran 570 tests across 110 files. [429.39s]
Command exited with code 0.
```

### Screenshots (`shots-072/`)
Captured via Node + Playwright against a temp-DB hub (`ERRORS []`, `BUBBLE_STATS {"bubbles":3,"chips":1,"statusBubbles":8,"labels":8}`, `0` `chrome-headless-shell` processes remaining):
- `shots-072/072-1440-light.png` — 1440×900 light mode: visually verified status icons (`!`, globe) float clearly above agent name pills (`Coach`, `Researcher`, `Pak Guard`, `Coder`) with no overlap.
- `shots-072/072-360-dark.png` — 360×800 dark mode: visually verified `"How to play"` renders as a compact dismissible chip cleanly below the `HQ FLOOR DECK` header bar, with no overlap against the header, 3D scene, or bottom-left queue pill.

---

## Scope & Safety
- No posting/social code touched.
- No git commit made; temp DBs only; `data/` untouched; all headless browsers closed (`0` remaining).
