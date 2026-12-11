# Task 101: Belajar · glossary tooltips, level posters, header explorer, documentation skills

**Needs 095 reviewed first.** Read `docs/learn/network-roadmap.md` (section "Additions 2026-12-10").

## Build
1. **Glossary**:
   - `apps/web/src/learn/network/glossary.ts`: at least 250 terms, each with the English term, a short Malay
     meaning, a one-line English definition, aliases, and the lesson that teaches it.
   - Lesson text marks terms with `[[term]]`. The renderer turns them into a dotted underline that shows the
     definition on hover or tap; this is a pure parser with tests, and the output still goes through
     `markdown.ts`'s escaping.
   - `/learn/glossary`: search plus A–Z, each term linking to its lesson.
   - Go back over the 090–098 lessons and mark the key terms. A test checks that every `[[term]]` exists in the
     glossary.
2. **Level posters** (`/learn/poster/:level`):
   - a one-page infographic summary for each level: the key ideas, the diagrams, the numbers to remember (for
     example the subnet table, the AD values, the OSPF states), and the mnemonics (e.g. "All People Seem To Need
     Data Processing" for OSI);
   - built from data in each level's index, in HTML/SVG with design tokens, with a print style that fits one A4
     page (landscape);
   - a "Cetak / simpan PDF" button.
3. **`HeaderExplorer`**:
   - Ethernet II, IPv4, IPv6, TCP and UDP headers drawn to scale in 32-bit rows;
   - tap a field to see its bits, its meaning and an example value; a sample packet fills real values;
   - used in lessons 1-3, 1-5, 1-11 and 1-12 and on the tools page;
   - the field layouts are data, with a test that each header's field widths add up correctly (IPv4 = 160 bits
     without options, TCP = 160, UDP = 64, IPv6 = 320, Ethernet II = 14 bytes + FCS).
4. **Documentation skills**, lessons 9-7 to 9-10, same format:
   - 9-7 Drawing network diagrams: L2 vs L3 diagrams, standard icons, tools like draw.io.
   - 9-8 IP plan & VLAN plan spreadsheet: a template the owner can download as CSV.
   - 9-9 Change management & MOP: a method-of-procedure template, a rollback plan, maintenance windows.
   - 9-10 Incident report / RCA: a template, the 5-whys, a timeline.

   Each lesson has an exercise: do it for the office network (in general terms only).

## Rules and checks
The same as before.
- `bun run typecheck`, the parser and header tests, the full `bun test`, `bun run --cwd apps/web build`, the
  `-[Npx]` grep.
- Screenshots: a tooltip open, the glossary page, one poster and its print preview, the header explorer with a
  field selected.
- `101-report.md`, then `bun run verify --task 101`.

**Prompt for Gemini:**
```
Read tasks/gemini/101-learn-glossary-posters-headers.md and docs/learn/network-roadmap.md in the MyOfis repo and do
the whole task on top of 090–098. Glossary parser and header layouts with tests; tooltips go through markdown.ts
escaping. Typecheck, tests, build, screenshots (desktop + 390, light + dark) outside the repo, 101-report.md,
`bun run verify --task 101`. Do not git commit.
```
