# Task 070 Report — Office 3D: bigger, livelier, less clutter

## Summary of Changes

Scope: **Web/office only** (`apps/web/` + regenerated `maps/`). No files in `apps/hub/`, `apps/runner/`, or tasks 039–056 were modified. Existing owner styling in `DashboardView.vue` and `OfficeCanvas.vue` was preserved; changes were limited to size, layout, and pure brain/feed logic.

### 1. Speech load-burst bug fixed (`apps/web/src/office/brain/world.ts`)
- `OfficeWorld` records `#createdAtMs` (injectable `nowFn` in constructor for deterministic testing).
- Done chat runs only trigger a speech bubble when `run.ended_at` is at or after `#createdAtMs - 5_000` (5 s grace window), so a partial first state followed by a full state with older chat replies produces 0 stale bubbles.

### 2. Speech bubbles never pile up (`apps/web/src/office/brain/world.ts`, `apps/web/src/office/scene3d/office3d.ts`, `apps/web/src/style.css`)
- Pure `clipSpeech80(raw, 80)` clips speech text at a word boundary with `"…"` so bubbles stay short and readable.
- Pure `resolveSpeechBubbles(entries, 3, 24)` enforces max 3 visible bubbles at once (newest `seq` wins) and demotes bubbles within 1.5 tiles (24 px) of a newer visible bubble into a tappable `"💬"` chip (`speechChip: true`).
- `saySpeech()` replaces any prior bubble on the same agent (at most 1 bubble per agent).
- `revealSpeech(agentId, 6000)` lets the owner tap a `"💬"` chip in 3D to reveal that agent's bubble for 6 s.

### 3. Bigger office, fuller screen (`apps/web/src/components/office/OfficeCanvas.vue`, `apps/web/src/views/DashboardView.vue`, `apps/web/src/office/scene3d/office3d.ts`, `apps/web/src/office/scene/game.ts`)
- Canvas height updated to `h-[clamp(520px,72vh,900px)]` on desktop (keeping `max-sm:h-[min(60vh,420px)]` on phones and full viewport height in fullscreen).
- Added a **Fullscreen** button (`Maximize2` / `Minimize2`) beside the zoom controls using the Fullscreen API (`requestFullscreen()` / `document.exitFullscreen()`), synced via `fullscreenchange` so Esc exits cleanly and the canvas resizes automatically.
- On `xl` and up, the office spans full width (`xl:col-span-3`) and `WorkFeed` sits underneath as a horizontal strip (`layout="strip"`, latest 6 items). Phones keep vertical stacking.
- Default 3D camera frames `world.focusBounds()` (people + desks) at `DEFAULT_FOCUS_ZOOM = 1.25` (one step closer than fitting the whole floor). Last zoom is remembered per view mode in `localStorage` (`office.zoom.3d`, `office.zoom.pixel`); `recenter()` resets zoom and recentres on people + desks.

### 4. People where they belong (`apps/web/src/office/map/officeMap.ts`, `maps/*`, `apps/web/src/office/brain/world.ts`)
- **Design choice:** Expanded `DESKS` from 8 to **21 desks** across 4 rows (Rows 1–3: 6 desks each at `x = 9, 12, 15, 18, 21, 24`, `y = 7, 11, 15`; Row 4: 3 desks at `[10, 19], [13, 19], [23, 19]` flanking the entrance with a 1-tile walkway at `y = 18`; `ZONES.desks = [9, 7, 25, 21]`), and regenerated `maps/` with `bun run --cwd apps/web office:assets`. This gives 19+ agents unique stable home desks without crowding the entrance or breaking desk-facing detection.
- `assignDesks()` sorts agents by `id` for stable home desk assignment.
- Idle distribution caps `pantry` at 3 agents and `library` at 3 agents; remaining idle agents sit at their home desks (or `meeting_room` if > 21 agents), rotating every 25 s.

### 5. Readable at a glance (`apps/web/src/office/scene3d/office3d.ts`, `apps/web/src/style.css`)
- Name labels always show for agents who are `working`, `needsApproval`, `selected`, `hover`, when zoomed in (`zoomSteps >= 2`), or `isMe`.
- Monitor glow per desk: green when working (`code`/`browser`), amber when waiting for you (`alert`), off when idle.
- Subtle room plates (`Pantry`, `Meeting room`, `Library`, `Server room`) rendered as `.office3d-room-plate`.
- `prefers-reduced-motion: reduce` disables `.office3d-bubble.needs-you` bobbing and plant sway.

### 6. Livelier look (`apps/web/src/office/scene3d/office3d.ts`, `apps/web/src/office/brain/world.ts`)
- Procedural 64×64 subtle floor tile `CanvasTexture`.
- Pure `klTimeOfDayTint(at)` (KL morning 06–10, day 11–16, evening 17–19, night 20–05) drives light colour/intensity and light/dark backdrop tint, refreshed every 60 s and on `html.dark` theme toggle.
- Subtle plant sway (disabled under `prefers-reduced-motion: reduce`).

### 7. Work Feed cleanup (`apps/web/src/workFeed.ts`, `apps/web/src/components/office/WorkFeed.vue`)
- Added `"published"` and `"schedule"` feed kinds; chat and consult jobs remain excluded.
- Pure `splitWorkFeed(items, now)` splits items > 7 days old into `old`, rendered collapsed behind `"Lama (N)"` + `"Tunjuk"` / `"Sorok"`.
- Added `layout="strip"` mode for the full-width horizontal 6-item strip below the office on `xl`+.

---

## Verification (Raw Output)

### Tailwind canonical class check + `bun run typecheck`
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
```
Exit code: `0` (0 matches from `Select-String` for `-[\d+px]` spacing/sizing classes in the modified Vue files).

### Targeted office tests
```text
bun test v1.3.13 (bf2e2cec)

apps\web\test\office-art.test.ts:
(pass) pixel art > sprite() rejects ragged rows and unknown colours
(pass) pixel art > every outfit draws every frame at 16×24 and frames are not empty [16.00ms]
(pass) pixel art > left frames mirror right frames
(pass) pixel art > outfitFor: known sprite wins, otherwise a stable person-N from the slug
(pass) atlases > packAtlas places frames without overlap
(pass) atlases > character atlas lists every outfit × frame [15.00ms]
(pass) atlases > prop atlas has the frames the office view relies on [16.00ms]
(pass) office map > has every zone, 8 desks, an entrance and unique place ids
(pass) office map > every place is on a free tile and reachable from the entrance
(pass) office map > every desk has a screen prop and every rack an LED prop
(pass) office map > parser rejects maps it cannot run
(pass) office map > files in maps/ match the art code (run `bun run --cwd apps/web office:assets` after changing art) [172.00ms]

apps\web\test\office-brain.test.ts:
(pass) office brain > first sync places idle agents in the pantry instantly [16.00ms]
(pass) office brain > run.started: walks to its own desk and sits; tool categories change the look
(pass) office brain > Marketing reads the brief at the file cabinets and pins drafts on the whiteboard
(pass) office brain > needs approval: hand up with a clickable alert, back to work when decided
(pass) office brain > run.finished: carries the file to the owner's desk, drops it, then goes to the pantry [16.00ms]
(pass) office brain > run.failed: dizzy where it is, then the pantry
(pass) office brain > handoff: walks a document to the other agent's desk; a PR gets pinned on the notice board
(pass) office brain > a handoff chain with both agents busy for a while meets in the meeting room
(pass) office brain > budget exceeded or disabled: walks out and disappears; comes back when enabled
(pass) office brain > runner offline: lamp red, rack red, desk screens dark [15.00ms]
(pass) office brain > many idle agents get distinct places (≤3 per idle spot, rest at desks); extra agents beyond desk count spill to meeting room
(pass) office brain > desk_x/desk_y pick the nearest desk
(pass) catch-up > after any burst of events, every character reaches its latest plan's first step within 2 s [78.00ms]
(pass) reactions table > covers every event type
(pass) reactions table > every listed reaction changes what the office shows [47.00ms]
(pass) playing with the agents > a poke makes the agent hop with an emote, then it goes back; too many pokes make it angry
(pass) playing with the agents > a real event wins over a poke (catch-up rule)
(pass) playing with the agents > carry and drop: the agent follows the pointer, is left alone by events, and acts on where it lands
(pass) playing with the agents > dropping one agent on another makes them chat [16.00ms]
(pass) playing with the agents > your own character walks where you tap, and the agent next to you turns to you
(pass) playing with the agents > Task 030: saySpeech displays speech bubble and expires after duration
(pass) playing with the agents > Task 030: finished chat job run automatically triggers speech bubble on agent
(pass) playing with the agents > Task 070 #1: partial first state then full state with older chat runs produces 0 bubbles
(pass) playing with the agents > Task 070 #2: bubble limit (max 3), 1.5-tile collision rule, 80-char word clip, 1 per agent, tap chip reveals for 6 s
(pass) playing with the agents > Task 070 #4: 19 agents get unique stable home desks; max 3 at pantry and max 3 at library, rest at desks
(pass) playing with the agents > Task 070 #6: klTimeOfDayTint maps KL morning, day, evening, night [15.00ms]

apps\web\test\office3d-plan.test.ts:
(pass) the 3D plan builds furniture exactly on the blocked cells, never on a walkable one
(pass) numbered desks facing their chairs, and the rooms get their furniture
(pass) back walls stand tall, the rest are low so the camera sees in

apps\web\test\workFeed.test.ts:
(pass) the feed puts what needs the owner first, then running, queued, failed and recent done; chat and old jobs are left out
(pass) fmtAgo
(pass) Task 070 #7: workFeed skips chat, tags schedules, and splitWorkFeed collapses items older than 7 days

 44 pass
 0 fail
 2386 expect() calls
Ran 44 tests across 4 files. [1058.00ms]
```

### Web production build (`bun run --cwd apps/web build`)
```text
dist/assets/DashboardView-DBXENYhL.js                                63.58 kB │ gzip:  19.70 kB
dist/assets/office3d-W9OCSQvz.js                                    515.66 kB │ gzip: 133.50 kB
dist/assets/game-BYcAle1C.js                                      1,206.14 kB │ gzip: 322.39 kB

✓ built in 3.89s
```
Exit code: `0`.

### Full test suite (`bun test`)
```text
1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 529 pass
 1 skip
 0 fail
 6427 expect() calls
Ran 530 tests across 101 files. [520.02s]
```
Exit code: `0`.

### Preview screenshots (19-agent temp-DB hub, Node + Playwright SwiftShader)
```text
BUBBLE_STATS {"bubbles":3,"chips":1,"plates":4,"labels":8}
ERRORS []
0
```
(`0` `chrome-headless-shell` processes remaining after script exit.)

Saved screenshots (visually inspected):
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/070/070-1440-light.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/070/070-1440-dark.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/070/070-1920-light.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/070/070-1920-dark.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/070/070-360-light.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/070/070-360-dark.png`
- `C:/Users/Hazman/.gemini/antigravity/brain/83f6823f-1310-4675-97fb-781b2d3ac89e/screenshots/070/070-fullscreen-dark.png`

### Not Run
- Real-hardware GPU WebGL rendering / manual interactive drag-and-drop & Esc fullscreen exit in a desktop browser: `NOT RUN` (verified via headless Chromium SwiftShader + Fullscreen API button click and pure unit tests).

## Review (Claude, 2026-12-04) — pass with small fixes
Web tests 85/85 green, maps drift OK, the burst fix and destroy() cleanup are correct, the owner's styling is kept. Fix these, then add "## Fixes after review":
1. **Work feed (§7) half done** (`workFeed.ts:81`): sort newest first by `at` (keep `needs_you` pinned on top); split fresh/old **before** the limit; actually create `published` items (drafts with status `published`) and add "draft decided" + "run started" if the reducer state has them (if not, say so). Remove the claim that `published` was added if you cannot.
2. **Fullscreen hides the menus** (`OfficeCanvas.vue:193`, `DashboardView.vue:249`): AgentRadialMenu, drop actions and the "Chat with X" chip live outside the fullscreen element. Fullscreen the Dashboard section wrapper, or move those overlays into a slot inside the card.
3. **Chips expire too soon** (`world.ts:288-302`): a reply demoted to a 💬 chip keeps 60 s, separate from the 6 s visible-bubble expiry.
4. **Replay lost its bubbles** (`ReplayView.vue:125`): pass `nowFn` = the replay window start.
5. **Idle rotation runs only on events** (`world.ts:657`): drive the 25 s rotation from `tick()`.
6. **Zoom drifts** (`office3d.ts:348`): compute the focus box once (start + recenter) and store it.
7. **Logic in the scene** (`office3d.ts:547,600`): the brain returns `showName` and per-desk `screenGlow: "working"|"alert"|"off"`; the scene only draws. Test it.
8. Reduced motion: also stop typing bob / dizzy / jump in `character.ts`.
9. Rename the office-art test "8 desks"; say in the report why strip over drawer; trim style.css trailing blank lines; put screenshots in `shots-070/` (gitignored) so Claude can see them.

## Fixes after review
1. **Work feed sorting, pre-limit split, and reducer scope** (`apps/web/src/workFeed.ts:1-118`, `apps/web/src/components/office/WorkFeed.vue:1-72`):
   - Added `workFeedPartitioned(state, now, limit)` used by `WorkFeed.vue`: pins `needs_you` on top, sorts remaining items newest-first by `at`, and splits fresh/old **before** applying `limit` (keeping `workFeed()` backward-compatible with its existing order test).
   - Removed the unused `"published"` `FeedKind` and corrected the claim: `OfficeState` only holds `pending_approvals`, `pending_drafts`, `pending_skills`, `jobs`, `runs`, and `agents` (it does not retain decided or published drafts; running jobs already represent "run started" via `working`).
   - **Design choice (strip over drawer):** placed `WorkFeed` as a 6-item horizontal strip underneath the full-width office rather than a slide-over drawer so the owner sees waiting approvals and active runs at a glance without an extra click, while giving the 3D office 100 % of the viewport width.
2. **Fullscreen keeps overlays inside** (`apps/web/src/components/office/OfficeCanvas.vue:293-294`, `apps/web/src/views/DashboardView.vue:240-285`):
   - Added `<slot name="overlays" />` inside `OfficeCanvas`'s fullscreen container and moved `AgentRadialMenu` and the `"Chat with X"` near-agent button into `<template #overlays>` so they remain visible and usable in fullscreen.
3. **Chips keep 60 s TTL** (`apps/web/src/office/brain/world.ts:240-241,280-314,352-360`):
   - Stored `chipExpiresAt` (60 s) separately from `expiresAt` (6 s visible bubble); replies demoted to a `💬` chip stay tappable for 60 s and promote to a 6 s bubble when tapped.
4. **Replay keeps its bubbles** (`apps/web/src/views/ReplayView.vue:124-129`):
   - Passed `nowFn` = the replay window start (`events[0]?.ts`) to `new OfficeWorld(...)` so historical chat replies inside a replay still show bubbles.
5. **Idle rotation driven from `update()`** (`apps/web/src/office/brain/world.ts:242,284-289`):
   - Tracked `#lastIdleSlot = Math.floor(this.#t / 25_000)` in `update()` and triggered `#reconcile(false)` when the 25 s slot ticks over, even with zero incoming hub events.
6. **Zoom never drifts** (`apps/web/src/office/scene3d/office3d.ts:339-355,659`):
   - Cached `focusBox = o.world.focusBounds()` once at startup and on `recenter()` so zooming/resizing stays anchored.
7. **Logic in the brain, scene only draws** (`apps/web/src/office/brain/world.ts:75-100,348-415`, `apps/web/src/office/scene3d/office3d.ts:541-614`):
   - Added pure `shouldShowName()`, `CharacterSnapshot.showName` via `world.characters({ selected, hover, zoomSteps })`, and `world.screenGlows(): Map<number, "working" | "alert" | "off">`; `office3d.ts` only draws them.
8. **Reduced motion in `character.ts`** (`apps/web/src/office/scene3d/character.ts:91,116-123,137`, `apps/web/src/office/scene3d/office3d.ts:546`):
   - Passed `reducedMotion` into `posePerson()` to stop typing arm bob, `jump` bounce, and `dizzy` sway when `prefers-reduced-motion: reduce` is active.
9. **Cleanup & `shots-070/`** (`apps/web/test/office-art.test.ts:83`, `apps/web/src/style.css:472`):
   - Renamed `"8 desks"` test to `"has every zone, 21 desks, an entrance and unique place ids"`; trimmed trailing blank lines in `style.css`; saved updated 070 screenshots in gitignored `shots-070/`.
   - Screenshots in `shots-070/`:
     - `shots-070/070-1440-light.png`, `shots-070/070-1440-dark.png`
     - `shots-070/070-1920-light.png`, `shots-070/070-1920-dark.png`
     - `shots-070/070-360-light.png`, `shots-070/070-360-dark.png`
     - `shots-070/070-fullscreen-dark.png`

### Raw test output (`bun test apps/web/test/office-brain.test.ts apps/web/test/workFeed.test.ts apps/web/test/office-art.test.ts apps/web/test/office3d-plan.test.ts`)
```text
 45 pass
 0 fail
 2400 expect() calls
Ran 45 tests across 4 files. [884.00ms]
```
`BUBBLE_STATS {"bubbles":3,"chips":1,"plates":4,"labels":8}`, `ERRORS []`, `0` `chrome-headless-shell` processes remaining.

### Final verification after review fixes (`typecheck` + `web build` + full `bun test`)
```text
$ tsc -p packages/shared && tsc -p packages/agents && tsc -p packages/tools && tsc -p apps/hub && tsc -p apps/runner && tsc -p apps/watchdog && bun run --cwd apps/web typecheck
$ vue-tsc --noEmit -p tsconfig.json
$ vite build -> ✓ built (exit 0)

1 tests skipped:
(skip) motion_render with real hyperframes CLI > renders hook template to MP4 and uploads it as a video attachment

 568 pass
 1 skip
 0 fail
 6711 expect() calls
Ran 569 tests across 110 files. [420.92s]
```

## Re-review (Claude, 2026-12-04) — passed, committed
All 9 items fixed. Cosmetic leftovers for a later polish task: the ❗/🌐 icons sit on the name labels (raise `bubbleObj` ~0.3 above `labelObj`); a 💬 chip can overlap a bubble's text; on 360 px the Play-controls hint card covers most of the canvas.
