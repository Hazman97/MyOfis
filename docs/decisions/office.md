# Office (2D pixel, replay & 3D)

## Decisions taken beyond the spec (Phase 3)
- **Office art is our own, drawn in code** (owner decision: no licence risk, swappable later). `apps/web/src/office/art/` → `bun run --cwd apps/web office:assets` writes `maps/` (Tiled `office.tmj`, `tiles.png`, character/prop atlases, `preview.png`). A test fails if `maps/` drifts from the code. The hub serves `maps/` at `/api/office/assets/:name` (`MAPS_DIR`), so art swaps need no rebuild.
- The office is driven only by reducer output: `AgentView` gained `thinking` and `moment` (handoff / delivered / failed / pr_opened, tagged with the event id). `apps/web/src/office/brain/` (pure, tested) turns state into characters; `office/scene/game.ts` (Phaser, lazy chunk) only draws. Keep logic out of the scene.
- Catch-up rule: every change replans; the first step must arrive within `CATCH_UP_MS` (2 s), and walking speeds up to make it. Older moments are dropped. `REACTIONS` in `brain/reactions.ts` lists what each event type shows; keep it in sync when adding events.
- Integer zoom only (pixel-perfect); the default rounds up when ≥ 60% of the next step fits, then you pan. 30 fps when the window is blurred (Phaser `fps.limit` + `_limitRate` toggled), paused when hidden (Phaser default).
- The design system lives in `apps/web/src/style.css` (tokens + `@theme inline`; light + dark). Screenshot check: `node apps/web/scripts/shots.mjs` (Node + Playwright; set `MSYS_NO_PATHCONV=1` when calling from Git Bash).

## Decisions taken beyond the spec (Phase 5)
- Replay (`apps/web/src/office/replay.ts`, pure and tested; `views/ReplayView.vue`) rebuilds state from every event before the window and caps gaps at 4 s. It uses its own OfficeWorld, never the live store.

## Decisions taken beyond the spec (Ketua, token health, files backup, 2026-10-18)
- **Playing in the office** (owner request, 2026-10-19). The logic is in the brain (`world.ts`), the scene only forwards input and draws.
  - **Brain API:**
    - `poke(id)`: a jump + emote; 4 pokes in 6 s = `angry`; 300 ms cooldown; ignored while the agent needs approval.
    - `grab` / `holdAt` / `drop`: a held character is skipped by reconcile and tick. `drop` acts on `zoneAt()` (the smallest zone wins, since the whiteboard is inside the meeting room): pantry coffee, meeting room, library, another agent = both chat. It returns a `DropAction` (`{open:"drafts"}` for the whiteboard, `{open:"chat",agent}` for the owner's desk).
    - `setMe` / `meWalkTo` / `meStep` / `nearMe()`: your own character, id `me`, look `boss`, never touched by reconcile. The nearest agent within 40 px turns to face it.
  - **Rules:** every play action goes through `#act` = `#plan([...steps, intentStep(intent)])`, so a real event still re-plans (catch-up rule). The new `Target` kind `{tile}` is not claimed.
  - **Snapshot fields:** `held`, `isMe`, `effect: "jump"`. New bubbles: `heart`, `angry`, `note`, `smile`, `exclaim` (art in `props.ts`, the `boss` outfit in `characters.ts`; regenerate `maps/`).
  - **Reducer:** a `praised` moment on `draft.decided` (not rejected) → heart hop.
  - **Scene input** (`game.ts`, only with `interactive: true`; Replay leaves it off):
    - on an agent: a 6 px move = carry, 500 ms = menu, a right-click = menu, a tap = select + poke;
    - on the floor: a 4 px move = pan, a tap = walk;
    - arrow keys / WASD (not while typing).
  - **Vue:** the menu is emitted in viewport coordinates → `AgentRadialMenu.vue` (fixed; the backdrop must `@contextmenu.prevent` or the opening right-click closes it). Dashboard handles drop actions and the "Chat with X" chip.
  - Gemini 013 styles them.
- **3D office** (owner, 2026-10-20: "like Taskuary, proper and cantik"; choices: Three.js 3D, Office + Dashboard, cute low-poly people). `three@0.170.0`, lazy chunk `office/scene3d/`.
  - Same brain: `office3d.ts` implements the same `OfficeGame` interface as the Phaser scene and only draws `OfficeWorld` snapshots (events, catch-up, pokes, carrying, your character unchanged). `OfficeCanvas.vue` has a **3D / Pixel** switch (`localStorage office.view`, default 3D).
  - `plan.ts` (pure, tested `apps/web/test/office3d-plan.test.ts`): walls from the map's "walls" layer (rows 0–1 and column 0 tall, the rest low = cut-away diorama); furniture = connected blocked non-wall cells split into rectangles (`rectangles()`, so nothing covers a walkable cell), kind by zone, front = the side with a place next to it; chairs from places. 1 tile = 1 unit, map y → z; camera orthographic from the south-east.
  - Art is our own, built from shapes in code (no downloaded models): `furniture.ts` (contract at the top; Gemini 021 styles it), `palette.ts`, `character.ts` (outfits from `art/characters.ts`; walk/sit/type/hand/jump/held poses).
  - Labels and bubbles are CSS2DObjects (toggle `.visible`, CSS2DRenderer rewrites `display`), styled by `.office3d-label` / `.office3d-bubble` in style.css.
  - Gotcha: the first rAF timestamp can be older than `performance.now()`; a negative `dt` made the brain's clock negative and crashed `#chatters` (clamped to ≥ 0).
  - Work feed: `workFeed()` / `feedCounts()` (`apps/web/src/workFeed.ts`, pure, tested) and `fmtAgo`; Gemini 021 builds `WorkFeed.vue` beside the office.
  - Check: `apps/web/scripts/office-shot.mjs <base> <out.png> [3d|pixel] [zoom]` against a preview hub.

## Decisions taken beyond the spec (later tasks)
- **3D office bigger and livelier (task 070):** 21 home desks (by agent id), max 3 bubbles + 💬 chips (60 s), burst fix with an injected clock (Replay passes its window start), fullscreen wraps the overlays too, focus box stored once, brain returns `showName` + `screenGlows()`, KL time-of-day light, work feed newest first with `needs_you` pinned.
