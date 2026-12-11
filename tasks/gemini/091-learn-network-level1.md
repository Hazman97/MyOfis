# Task 091: Belajar · Network Level 1 (Model & alamat) + Lab tools page

**Needs 090 reviewed first.** Read `docs/learn/network-roadmap.md` (Level 1 syllabus, lesson rules, animation
table) and the 090 code: the lesson format, `AnimStepper`, `subnet.ts`, `learn.ts`.

Level 1 is the most important level for the exam and the job, especially subnetting. Take your time with it.

## Build
1. **13 lessons** `apps/web/src/learn/network/L1-*.ts` (1-1 … 1-13 in the roadmap), added to the track index. Each
   lesson follows the lesson rules: analogy, figure where marked ★, lab, mistakes, quiz, cards, interview,
   sources. The subnetting lessons (1-6, 1-7, 1-8):
   - teach the "magic number" (block size) method step by step, with 3 worked examples each;
   - the quiz uses `text` answers (graded with the normalising `gradeQuiz`).
2. **Animations** (components in `apps/web/src/components/learn/`, all on `AnimStepper`, tokens only,
   reduced-motion safe):
   - `EncapsulationStack`:
     - two stacks (sender, receiver) with a wire between;
     - the data block gains coloured headers going down (L7→L1: data, segment + TCP header, packet + IP header,
       frame + Ethernet header/FCS, bits);
     - it crosses the wire as bits, then loses the headers going up;
     - each step names the layer, the PDU and one protocol.
   - `MacLearning`:
     - a switch with 4 ports and a PC on each, plus its MAC table (empty at first);
     - step through: A→B (unknown → flood, learn A), B→A (learn B, forward one port), C→A, and an entry ageing out.
   - `SubnetVisualiser`:
     - type an IP and drag a prefix slider (/0–/32);
     - shows 32 bits coloured network/host, the mask in binary and dotted decimal, network, broadcast, first/last
       host, usable hosts, wildcard;
     - all values come from `subnetInfo`.
   - `SubnetDrill`:
     - random questions from a pure generator in `subnet.ts`, with tests, seeded so the tests are stable:
       network?, broadcast?, usable hosts?, which subnet is this host in?, how many /x fit in /y?;
     - a timer, a streak and the best score (saved as `drillBest`);
     - wrong answers show the worked steps.
   - `ArpExchange`: PC A wants PC B's MAC: a broadcast "Who has 192.168.1.20?", all PCs get it, only B replies
     unicast, and A's ARP cache fills. A second run skips ARP (cache hit).
   - `TcpHandshake`:
     - SYN / SYN-ACK / ACK with sequence numbers;
     - data with a window of 3 segments (one is lost and resent);
     - FIN / ACK close;
     - a toggle shows UDP alongside (no handshake, no resend).
   - `TracerouteTtl`: 4 routers. Probe TTL=1 dies at R1 ("time exceeded"), TTL=2 at R2 … then the reply from the
     destination; the hop list fills like `tracert` output.
3. **Lab tools page** `/learn/tools`: `SubnetVisualiser`, `SubnetDrill`, `BinaryConverter`, plus a VLSM helper:
   - input: a network and a list of host counts;
   - output: the subnets, largest first;
   - pure function in `subnet.ts`, with tests.

   Link the page from the roadmap header.

## Rules and checks
The same as 090 (FRONTEND.md, phone 390, light/dark, Malay UI, no new packages, no commit). Facts must be correct
and sourced; Claude checks every subnet answer.
- `bun run typecheck`; `bun test packages/shared/test/subnet.test.ts packages/shared/test/learn.test.ts`; the full
  `bun test`; `bun run --cwd apps/web build`; the `-[Npx]` grep prints nothing.
- Screenshots (desktop + 390, light + dark):
  - each animation part-way through;
  - the drill after a wrong answer;
  - the tools page.
- `091-report.md`, then `bun run verify --task 091`.

**Prompt for Gemini:**
```
Read tasks/gemini/091-learn-network-level1.md and docs/learn/network-roadmap.md in the MyOfis repo and do the
whole task on top of 090. Pure logic in packages/shared with tests. Facts correct and sourced. Typecheck, tests,
build, screenshots (desktop + 390, light + dark) outside the repo, 091-report.md, `bun run verify --task 091`.
Do not git commit.
```
