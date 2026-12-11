# Task 095: Belajar · Network Levels 7–9 (Advanced, Automation & Cloud, Kerjaya) + final pass

**Needs 094 reviewed first.** Read `docs/learn/network-roadmap.md` (Levels 7–9) and the earlier code.

## Build
1. **21 lessons**:
   - `L7-*.ts` (7-1 … 7-8), `L8-*.ts` (8-1 … 8-7), `L9-*.ts` (9-1 … 9-6).
   - Level 8 Python/Ansible labs: the code is shown and explained, and the labs run against Packet Tracer/GNS3 or
     the IOS simulator ideas, never against real devices.
   - Lesson 8-6 explains AWS VPC with a generic example, not the owner's account.
   - Level 9:
     - 9-2 is a 12-week CCNA plan that links each week to the lessons here;
     - 9-5 has at least 25 common interview questions, each with a model answer in English and a short Malay note
       on what the interviewer wants to hear.
2. **`BgpPath`**:
   - 5 autonomous systems; a prefix is advertised from AS 65005;
   - each hop prepends its AS number, and the receiving router compares paths;
   - the shortest AS path wins (one caption lists the other tie-breakers in order);
   - a link failure shows the path change.
3. **Final pass over the whole track:**
   - search covers all lessons;
   - every lesson has sources;
   - every ★ in the roadmap has its animation;
   - the roadmap shows all 10 levels;
   - the print styles work;
   - the phone layout is checked on every page.

   List anything missing in the report.

## Rules and checks
The same as before. Screenshots: `BgpPath` part-way through, the Level 9 interview lesson, and the full roadmap
(desktop + 390, light + dark). `095-report.md`, then `bun run verify --task 095`.

**Prompt for Gemini:**
```
Read tasks/gemini/095-learn-network-advanced-career.md and docs/learn/network-roadmap.md in the MyOfis repo and do
the whole task on top of 090–094. Facts correct and sourced. Typecheck, tests, build, screenshots (desktop + 390,
light + dark) outside the repo, 095-report.md, `bun run verify --task 095`. Do not git commit.
```
