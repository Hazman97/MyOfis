# Task 096: Belajar · "Tiket NOC" troubleshooting simulator

**Needs 092 reviewed first** (it uses ideas from Levels 0–2). Read `docs/learn/network-roadmap.md` (section
"Additions 2026-12-10") and the 090–092 code.

Troubleshooting is what a network engineer does every day and what interviewers test most. This simulator gives
the owner a ticket, lets him run commands and read real-looking output, and scores how he found the root cause.

## Build
1. **Engine** `packages/shared/src/tickets.ts` (pure, with tests):
   - A `Ticket` has `id`, `level` (which lessons it needs), `title`, `report` (what the user says, in Malay),
     `topology` (devices + links, drawn with the existing Mermaid component), `commands`, `rootCause`, `fix`,
     `explain` and `parTime`.
   - `commands`: a map from `device + command` to a fixed output. Commands are typed or picked from a list;
     unique-prefix matching like the IOS engine.
   - `rootCause`: one of a list of choices the owner picks when ready.
   - `runCommand(ticket, session, device, input)` → the output (or "command not known on this device"); it records
     the step.
   - `diagnose(ticket, session, choice)` → right or wrong.
   - `scoreTicket(session)`:
     - stars from steps used vs par, wrong guesses, and hints taken;
     - a wrong diagnosis costs a star but the ticket goes on.
   - Hints: 3 per ticket, each costs a little.
2. **15 tickets** in `apps/web/src/learn/network/tickets/` covering, among others:
   - a cable unplugged / interface down;
   - an APIPA 169.254 address (DHCP server down or DHCP scope full);
   - a wrong default gateway;
   - a wrong subnet mask;
   - a DNS failure ("ping 8.8.8.8 OK but google.com fails");
   - a duplicate IP;
   - an access port in the wrong VLAN;
   - a VLAN not allowed on a trunk;
   - native VLAN mismatch;
   - STP blocked port (expected, not a fault);
   - a missing static route / no return route;
   - an ACL blocking port 443;
   - NAT not configured for a new subnet;
   - MTU/fragmentation through a VPN;
   - "Wi-Fi slow" from channel overlap.

   The outputs must look like real Windows (`ipconfig /all`, `ping`, `tracert`, `nslookup`, `arp -a`) and Cisco IOS
   (`show ip int brief`, `show vlan brief`, `show interfaces trunk`, `show ip route`, `show access-lists`,
   `show ip nat translations`). Each ticket says which lessons it needs; locked until those are done (with a
   "buka juga" override).
3. **Page** `/learn/tickets`:
   - The ticket list: title, difficulty, best stars.
   - A ticket screen: the user's report like a helpdesk ticket, the topology, a device picker, a terminal, and the
     step log.
   - "Aku dah jumpa punca" opens the root-cause choices.
   - At the end: stars, the ideal path (the commands a senior would run, in order) and the explanation, with links
     to the lessons.
   - Best stars per ticket are saved in the learner state (add `tickets: Record<id, number>` to `LearnState`;
     `parseLearnState` accepts old states without it).

## Rules and checks
The same as 090 (FRONTEND.md, 390 px, light/dark, Malay UI, no new packages, no commit). Every output must be
consistent with its root cause (Claude walks every ticket).
- `bun run typecheck`, `bun test packages/shared/test/tickets.test.ts` (include one full walk-through per ticket:
  the ideal path reaches the right diagnosis), the full `bun test`, `bun run --cwd apps/web build`, and the `-[Npx]`
  grep.
- Screenshots (desktop + 390, light + dark): the list, a ticket mid-way, and the result screen.
- `096-report.md`, then `bun run verify --task 096`.

**Prompt for Gemini:**
```
Read tasks/gemini/096-learn-noc-tickets.md and docs/learn/network-roadmap.md in the MyOfis repo and do the whole
task on top of 090–092. Pure engine with tests (one walk-through per ticket). Outputs must look like real Windows /
Cisco IOS and match the root cause. Typecheck, tests, build, screenshots (desktop + 390, light + dark) outside the
repo, 096-report.md, `bun run verify --task 096`. Do not git commit.
```
