# Task 079: AI picks the best photos from a folder, copies them to a new folder, and writes the caption

The owner has hundreds of wedding photos on this PC and does not know which to post. He wants one agent that reads a
folder, throws out the bad and near-duplicate shots, picks the best 5–10 as a story, **copies** them into one new
folder, and writes a short caption that reads like a normal person's post (not "AI-sounding") into a text file in
that folder. The owner posts to Instagram himself by picking that folder. **No posting, no drafts** in this task.

Scope: new `packages/shared/src/photos.ts` (pure) + tests; new tool file `packages/tools/src/photos.ts` + tests;
`packages/tools/src/index.ts` (register); `packages/shared/src/entities.ts` (`AgentConfig.photo_folder`); new
built-in agent `packages/agents/src/photoPicker.ts`; new built-in skill `ig-caption-santai`;
`apps/web/src/views/AgentsView.vue` (one folder field, owner only, like `clip_folder`); `docs/photo-picker.md`;
`docs/manual.html` (one section). No new npm packages. Never commit.

## 1. Folder and safety
- `AgentConfig.photo_folder`: absolute path on the runner PC, owner only (same rules and validation as
  `clip_folder`). Tools take `subfolder` (relative, no `..`, must stay inside `photo_folder` after `realpath`).
- The agent must run on the PC that has the photos: the Agents form shows a warning when `photo_folder` is set and
  the agent has no pinned runner. A missing folder answers a clear error.
- The owner's photos are **never** moved, renamed, changed or deleted. Only two things are written:
  - the cache `<photo_folder>/.myofis-photos/` (thumbnails + `index.json`);
  - the output folder `<photo_folder>/Pilihan AI - <subfolder> - <YYYY-MM-DD HHmm>/` (a new folder each run; never
    overwrite an existing one).
- Photos are personal. Only the agent's own provider sees them (seed the agent on `canopy-ai`, the owner's own
  server). The tool output names the provider that saw the photos.

## 2. Tool `photo_pick {subfolder, count (5–10, default 8), notes?}`
1. List `.jpg .jpeg .png .webp` (case-insensitive), at most 2,000 files. `.heic` is skipped with a count in the
   output ("convert HEIC to JPG first"), unless the local ffmpeg can decode it (try one file).
2. Per file (cached by path + size + mtime in `index.json`, so a second run is fast): one ffmpeg call makes a 512 px
   thumbnail and reads `blurdetect` (blur) and `signalstats` (YAVG brightness). A 9×8 grey thumbnail gives a dHash.
   Max 2 ffmpeg processes at once, argv only, scrubbed env.
3. Pure logic in `packages/shared/src/photos.ts`:
   - `dHash(gray9x8: Uint8Array): bigint`, `hamming(a, b)`;
   - `groupNearDuplicates(items, maxDistance = 6)`: keep the sharpest of each group;
   - `technicalScore({blur, yavg})`: blur lower = better; too dark (< 40) or blown out (> 220) loses points;
   - `pickStory(rated, count)`: variety across `moment` labels (persiapan, akad/nikah, sanding, keluarga, kawan,
     detail, lain-lain), best score first inside each moment, final order = story order, then score;
   - `outputName(index, moment, originalName)` → `01-akad-IMG_1234.jpg` (safe characters only).
4. Vision on a shortlist only (top 45 by technical score after duplicates): build contact sheets of 9 numbered tiles
   with ffmpeg `tile`, at most 5 sheets, and call `ctx.describeImages` once per sheet. Ask for strict JSON per tile:
   `{n, moment, eyes_closed, faces_clear, smile, keep (0–10), why (≤ 8 words)}`. Bad JSON → retry once, then fall
   back to technical score only (say so in the output). Tokens count toward the run as usual.
5. **Copy** the picks into the new output folder with `outputName` (byte copy, keep the original file's date).
6. Output: the output folder path, the picks in order with moment + one-line reason, how many were skipped as
   blurry / dark / duplicate, and the provider name. Also attach up to 4 small thumbnails of the picks to the chat
   reply through the existing attach route (as photos), so the owner sees them in Chat/Telegram.

## 3. Tool `photo_caption_save {folder, captions: [string, string, string]}` + skill `ig-caption-santai`
- `folder` must be an output folder made by `photo_pick` in this run (the tool remembers it per run).
- Writes `caption.txt` (UTF-8) in that folder: "Pilihan 1 (1 baris)", "Pilihan 2 (2 baris)", "Pilihan 3 (3 baris)",
  each with its caption, ready to copy.
- Refuses (and says why, so the model rewrites) when `aiSoundingProblems(caption)` is not empty or the 8-word copy
  check below fails.

Skill `ig-caption-santai` (built-in, written once like `tiktok-captions-bm`). Do **not** copy other people's
captions. The skill describes the patterns that normal posts use, and the agent writes its own words:
- 1–3 short lines, everyday Malay (Manglish is fine), first person, past tense; one line can be a doa or thanks;
- at most 2 emoji, at most 3 hashtags (or none), no hashtag walls;
- name the moment plainly (date, place, "akhirnya sah") instead of big feelings;
- banned AI-sounding phrases, checked by a pure `aiSoundingProblems(caption)` in `photos.ts`:
  "sebuah perjalanan", "detik indah ini", "tidak dapat digambarkan dengan kata-kata", "kenangan terindah selamanya",
  "dalam lembaran baru kehidupan", "momen yang tidak akan dilupakan", "embark", "journey", "cherish every moment",
  em dashes (—), more than one exclamation mark.
- The agent may `web_search` to see what kind of captions people write, but never pastes one: refuse a caption that
  shares 8+ consecutive words with any `web_search` / `web_fetch` text from the same run.

## 4. Agent `photo-picker` ("Pemilih Gambar")
Tools: `photo_pick`, `photo_caption_save`, `skill_view`, `skills_list`, `memory`, `web_search`. Prompt: ask the owner
for the subfolder if missing; run `photo_pick`; `skill_view ig-caption-santai`; write 3 captions; `photo_caption_save`;
reply with the folder path, the picks list and the 3 captions. Seed enabled, on canopy-ai, `max_run_minutes` 30.

## Tests (each fails without the change)
- dHash/hamming on fixed arrays; near-duplicate groups keep the sharpest; dark/blown-out penalties;
- `pickStory` spreads moments and keeps story order; never returns more than `count` or fewer than 2;
- `outputName` strips unsafe characters and keeps the extension;
- `aiSoundingProblems` catches every banned phrase, em dash, >2 emoji, >3 hashtags; passes a plain caption;
- the 8-word copy check; `photo_caption_save` refuses a folder not made in this run;
- path safety: `..`, absolute subfolder, a symlink out of the folder → refused;
- originals untouched: hash every source file before and after a run → identical; a second run makes a new output
  folder and never overwrites the first;
- tool run on a temp folder with generated JPGs (ffmpeg `testsrc` + a blurred copy + a duplicate): blurred and
  duplicate are skipped, picks copied with the right names, cache reused on the second run (no new ffmpeg calls),
  fake `describeImages`;
- vision JSON parse + one retry + fallback.

## Proof
`bun run verify --task 079`, plus one real run of `photo_pick` + `photo_caption_save` on a temp folder of 30
generated images (paste the output and the `caption.txt`). Do not touch the owner's real photo folders. Do not commit.
