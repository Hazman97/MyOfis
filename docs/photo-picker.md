# Photo Picker (`photo-picker` · Pemilih Gambar)

Picks the best 5–10 story photos from a folder on the owner's PC, **copies** them into a new folder, and writes 3 everyday Malay/Manglish Instagram caption options into `caption.txt`. **No posting and no drafts** — the owner posts to Instagram manually by picking the output folder.

## Setup (owner only)
1. Open **Agents → Pemilih Gambar (`photo-picker`)**.
2. Set **Photo folder (on the runner PC)** to the root folder holding your photo albums (e.g. `C:\Users\Hazman\Pictures\Kahwin`).
3. **Pin the runner** that lives on the PC holding those photos (the form warns if `photo_folder` is set without a pinned runner).
4. Keep the provider on **canopy-ai** (your own server) so personal photos stay on your own provider. Every `photo_pick` result names the provider that saw the photos.

## How it works
1. Ask **Pemilih Gambar** in Chat or Telegram: e.g. *"Pilih 8 gambar terbaik dari folder Akad"*.
2. `photo_pick` scans `.jpg`, `.jpeg`, `.png`, `.webp` (up to 2,000 files; `.heic` is skipped with a reminder to convert to JPG unless local ffmpeg supports it).
3. Each photo is analyzed once with a single local ffmpeg call (`blurdetect`, `signalstats` brightness, 512 px thumbnail, and 9×8 grayscale dHash) and cached in `<photo_folder>/.myofis-photos/` (`thumbs/` + `index.json`), so repeat runs are fast.
4. Blurry, very dark/blown-out, and near-duplicate shots (Hamming distance ≤ 6, keeping the sharpest) are skipped.
5. Up to 45 shortlist photos are tiled into contact sheets (9 tiles per sheet, max 5 sheets) and rated by the agent's own vision model. If vision returns invalid JSON twice, `photo_pick` falls back to technical score and says so.
6. The best 5–10 photos are spread across story moments (`persiapan`, `akad/nikah`, `sanding`, `keluarga`, `kawan`, `detail`, `lain-lain`), byte-copied into `<photo_folder>/Pilihan AI - <subfolder> - <YYYY-MM-DD HHmm>/` (preserving original timestamps; never overwriting an existing output folder), and up to 4 thumbnails are attached to the chat reply.
7. The agent reads the `ig-caption-santai` skill and calls `photo_caption_save` to write 3 everyday options (`Pilihan 1 (1 baris)`, `Pilihan 2 (2 baris)`, `Pilihan 3 (3 baris)`) to `caption.txt` inside that folder. AI clichés, em dashes (`—`), >1 exclamation mark, >2 emoji, >3 hashtags, and 8-word copies from web search are automatically rejected.

## Safety guarantees
- **Originals are never moved, renamed, edited, or deleted.**
- `subfolder` must be relative (no `..`, no absolute paths) and must stay inside `photo_folder` after `realpath`.
- `photo_caption_save` only writes into an output folder created by `photo_pick` in the same run.
