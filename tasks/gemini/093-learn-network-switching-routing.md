# Task 093: Belajar · Network Levels 3–4 (Switching & Routing, CCNA core) + IOS CLI simulator

**Needs 092 reviewed first.** Read `docs/learn/network-roadmap.md` (Levels 3–4 and the animation table) and the
090–092 code.

## Build
1. **20 lessons** `L3-*.ts` (3-1 … 3-10) and `L4-*.ts` (4-1 … 4-10). Every config lesson has:
   - a Packet Tracer lab (the topology described in words and drawn with the existing Mermaid component, the steps,
     and the `show` output to expect);
   - the matching commands in the cheat sheet (add a "Cisco IOS" section to `cheats.ts`).
2. **`IosCli`**: a small Cisco IOS simulator. It is a learning aid, not a full IOS; say so in its caption.
   - Pure engine in `packages/shared/src/ioscli.ts`, with tests:
     - modes: user `>`, privileged `#`, `(config)#`, `(config-if)#`, `(config-vlan)#`;
     - `enable`, `configure terminal`, `exit`, `end`, `?` (lists the commands for the mode);
     - unique-prefix abbreviations (`conf t`, `sh ip int br`), `% Invalid input` with the caret;
     - `hostname`, `interface`, `ip address`, `no shutdown`, `vlan`/`name`, `switchport mode access|trunk`,
       `switchport access vlan`, `ip route`, `router ospf`/`network … area`;
     - `show running-config`, `show ip interface brief`, `show vlan brief`, `show ip route` (built from the
       state), `copy running-config startup-config`.
   - The component is a terminal look with history (arrow up/down) and a "task" mode: a lesson gives a goal
     ("create VLAN 10 named SALES and put Fa0/1 in it"), and a pure checker says when the state meets it.
3. **Animations** on `AnimStepper`:
   - `VlanTagging`: a frame from VLAN 10 enters the access port (untagged), gets an 802.1Q tag (TPID 0x8100, VID 10)
     on the trunk, and loses it at the far access port. A frame from VLAN 20 cannot reach VLAN 10 without a router.
   - `BroadcastStorm` + `StpElection`:
     - 3 switches in a triangle; without STP one broadcast multiplies until the links are red;
     - with STP: BPDUs, the lowest bridge ID wins root, root/designated ports, one port blocked;
     - then a link fails and the blocked port moves to forwarding.
   - `LongestPrefix`: a routing table (0.0.0.0/0, 10.0.0.0/8, 10.1.0.0/16, 10.1.1.0/24) and a destination. The
     owner picks the route, then the answer is shown with the bit match. Random destinations come from a pure
     function with tests.
   - `OspfNeighbours`: Down → Init → 2-Way → ExStart → Exchange → Loading → Full, with the hello/DBD/LSR/LSU
     packets; the DR/BDR election on a shared segment.
   - `SpfDijkstra`: a 6-router graph with costs. Dijkstra step by step (the visited set, tentative costs, the chosen
     edge), ending in the shortest-path tree and the routing table. The algorithm is a pure function with tests.
   - `GatewayFailover`: two routers share a virtual IP/MAC (HSRP). The active one fails, hellos stop, the standby
     takes over, and the PC's gateway does not change.

## Rules and checks
The same as before. Commands and outputs must match real Cisco IOS behaviour for these commands (Claude checks).
Screenshots: the CLI in the middle of a task, each animation part-way through. `093-report.md`, then
`bun run verify --task 093`.

**Prompt for Gemini:**
```
Read tasks/gemini/093-learn-network-switching-routing.md and docs/learn/network-roadmap.md in the MyOfis repo and
do the whole task on top of 090–092. Pure logic (IOS engine, Dijkstra, prefix match) in packages/shared with tests.
Facts correct and sourced. Typecheck, tests, build, screenshots (desktop + 390, light + dark) outside the repo,
093-report.md, `bun run verify --task 093`. Do not git commit.
```
