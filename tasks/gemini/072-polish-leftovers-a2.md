# Task 072: polish leftovers from the A2 review (small, web + docs only)

Read `CLAUDE.md` and `tasks/gemini/SUPERVISOR.md` first. Scope is **apps/web/src/office/**, `docs/manual.html`
and `pm2.ts`'s location. Do **not** touch posting/social code (`apps/hub/src/social.ts`, quick post, queue, drafts):
Claude is reviewing it (CHECKPOINT A).

## 1. 3D office: icons on top of names (070 leftover)
- `office3d.ts`: the ❗ / 🌐 / tool icon (`bubbleObj`) sits on the name label (`labelObj`). Raise the icon about
  0.3 units above the label, so both are readable (check Coach, Researcher, Pak Guard, Coder in the 1440 shot).
- A 💬 chip can overlap another agent's visible bubble. Extend the pure `resolveSpeechBubbles` rule so a chip is also
  checked against visible bubbles' drawn positions (bubble height ≈ 1.2 tiles above the feet); if it overlaps, shift
  the chip sideways by up to 1 tile. Test it in `office-brain.test.ts`.
- 360 px phones: the Play-controls hint card covers most of the canvas and the "N running · N waiting" pill overlaps it.
  Make the hint a small dismissible chip at the bottom on `max-sm`, remembered in `localStorage` once dismissed.

## 2. Manual: Services, Health, Offsite backup, WhatsApp (064/063/068/071 leftovers)
Add short sections to `docs/manual.html` (same style as the existing sections, in BM like the rest):
- **Health** (`/health`): what each item means and what the watchdog does by itself (clears the Bun cache once an hour
  at most, restarts, tells you on Telegram).
- **Services** (`/services`): the allow-list, why `stop myofis-hub` is refused, and the Telegram commands
  `/services`, `/svcstart`, `/svcstop`, `/svcrestart <name>` (`/start` still shows your chat id).
- **Offsite backup**: set up, passphrase warning (lose it = lose the backup), restore command from docs/offsite-backup.md.
- **WhatsApp to me**: link to docs/whatsapp-to-me.md content (spare SIM only, forward to Status by hand).
Add them to the manual's table of contents.

## 3. Move `pm2.ts` out of `packages/shared`
`packages/shared` is meant to be pure code that the web also imports. Move `packages/shared/src/pm2.ts` to
`packages/tools/src/pm2.ts` (or a Node-only `packages/shared/src/node/pm2.ts` that `index.ts` does **not**
re-export) and update the imports in `apps/hub/src/services.ts`, `apps/watchdog`, and the tests. Behaviour must not
change; all services/watchdog tests stay green.

## Proof
- `bun run typecheck`, full `bun test`, `bun run --cwd apps/web build`: paste the real totals.
- Screenshots in `shots-072/` (gitignored): 1440 light with the icons fixed, 360 dark with the hint chip.
- Write `072-report.md`. Do not commit. Then **stop**.
