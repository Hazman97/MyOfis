# 070: 3D office: bigger, clearer, livelier

Owner (2026-12-04, screenshot of the Dashboard → Office, 3D): "ada improvement x untuk UI ni, bagi menarik lagi,
sekarang nampak kecik". What the screenshot shows:
- **The office is small.** The canvas is about 800×680 inside a wide page, and the default view shows the whole
  floor, so the people are tiny. 19 agents are on duty, but the desks are empty.
- **Speech bubbles pile up.** About 8 chat replies ("Restate: You want me to check the website…", "boleh kamu
  ceritakan…") stack on top of each other in one corner and cannot be read.
- **Everyone stands in one bottom corner.** Names are not visible; only "Owner (you)" has a label.
- **The Work feed shows only old drafts** (4–25 days ago), so it does not feel alive.

Read first: `SUPERVISOR.md` (UI rules, Playwright rules), CLAUDE.md "Playing in the office", "3D office", "Catch-up
rule". Code: `apps/web/src/office/brain/world.ts`, `office/scene3d/office3d.ts`, `components/office/OfficeCanvas.vue`,
`views/DashboardView.vue`, `components/office/WorkFeed.vue`, `apps/web/src/workFeed.ts`, and the
`.office3d-*` rules in `style.css`. The owner restyled DashboardView/OfficeCanvas himself: keep his look, change
size/layout/logic only. **Logic goes in the brain (pure, tested); the scene only draws.**

## 1. Bug: old chat replies pop up on load
`world.ts` (~line 451) marks done runs as seen only on the `first` reconcile. If the first state is empty or
partial, every older chat run looks new when the full state arrives, so a burst of bubbles appears.
- **Fix:** only runs that end after the world started (`ended_at` ≥ the time the world was created, minus 5 s)
  may speak.
- **Test:** a partial first state, then the full state → 0 bubbles.

## 2. Bubbles never pile up (brain, pure, tested)
- At most **3** speech bubbles show at once (the newest win). The others become a small "💬" chip on their agent;
  tapping the chip shows the text for 6 s.
- Two bubbles whose people stand closer than ~1.5 tiles: the older becomes a chip.
- Bubble text ≤ 80 characters, cut on a word boundary with "…".
- Show at most one queued reply per agent.

## 3. Bigger office
- **Layout:**
  - On `xl` and up, the office takes the full width (`col-span-3`), and the Work feed moves under it as a
    horizontal strip of the latest 6 items (or to a toggleable side drawer; pick one and say why).
  - Canvas height `clamp(520px, 72vh, 900px)`.
  - On phones, keep today's stacking.
- **Fullscreen:** a button (⛶) beside the zoom controls (Fullscreen API; Esc leaves). Resize correctly.
- **Default view:** frame the bounding box of the people + their desks (not the whole floor), one step closer than
  today. The centre button returns to it. Remember the owner's last zoom per view mode in `localStorage`.

## 4. People where they belong (brain)
- Every agent has a **home desk** (stable by agent id order).
  - Idle agents sit at it or take short walks: pantry, library, or the window, never more than ~3 at the same spot.
  - Working agents type at their desk.
  - Meeting/consult families use the meeting room as today.
- **When there are more agents than desks** (19 now): add desk rows to the map in `art/officeMap` (then regenerate
  `maps/` via `office:assets`; the drift test must pass). Or seat the extra agents at the lounge sofas and the
  meeting table. Desks are better; say what you did.
- Keep the catch-up rule (the first step arrives within 2 s).

## 5. Names and status you can read
- **Name labels:** always shown for agents that are working, need you, or are hovered/selected. All labels show
  when zoomed in ≥ 2 steps. Hide the others to avoid clutter.
- **Monitor glow per desk:** green = working, amber = needs you, off = idle (today some monitors are red/green
  without a clear meaning; match them to the agent's state).
- **Room name plates** on the floor or walls: Pantry, Meeting room, Library, Server room. They are small and
  follow light/dark.

## 6. Livelier, without costing much CPU
- Soft shadows from one directional light (keep 30 fps when blurred, as today).
- A slight warm/cool tint by KL time of day (morning / day / evening / night), computed in the brain from the
  clock.
- A small floor texture or tile pattern.
- Plants sway a little.
- **Reduced motion:** honour `prefers-reduced-motion` (no sway, no bobbing; walking is still allowed).

## 7. Work feed that feels live
`workFeed()` (pure) mixes, newest first:
- runs started/done/failed;
- approvals waiting;
- drafts made/decided;
- posts published;
- schedules fired.
Chat jobs are skipped (same rule as the Board). Items older than 7 days collapse into "Lama" behind a "Tunjuk"
link. Keep the "N needs you" chip. Each item links to its page.

## Tests (apps/web/test)
- The load-burst bug.
- The bubble limit and the collision rule.
- Home desks are stable and unique; no more than 3 at one idle spot.
- The time-of-day tint mapping.
- `workFeed` ordering, chat skipped, the 7-day collapse.
- The `maps/` drift test.

## Proof
Raw new tests, typecheck, full `bun test`, the web build, and screenshots from a preview hub with ~19 seeded
agents (several working, 2 needing you, 3 recent chat replies) at 1440 px, 1920 px, 360 px, in light and dark,
plus fullscreen. Use `apps/web/scripts/office-shot.mjs` and follow the 3D headless rules (shoot within 3 s, close
the browser, check that no chrome-headless-shell is left). Anything not run is NOT RUN. Do not commit.
