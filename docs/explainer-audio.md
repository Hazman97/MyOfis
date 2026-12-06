# Audio Latar & Kesan Bunyi Video Infografik (`explainer_render`)

Mulai Task 086, `explainer_render` menyokong muzik latar dan kesan bunyi (`whoosh` / `pop`) secara automatik jika anda meletakkan fail audio dalam folder tempatan pada PC runner. Tiada trek hak cipta dibundel dalam repo.

## Lokasi Folder

Pada Windows (PC runner):
- **Muzik latar:** `%LOCALAPPDATA%\MyOfis\audio\music\` (contoh: `lofi-soft.mp3`, `corporate-light.wav`)
- **Kesan bunyi (SFX):** `%LOCALAPPDATA%\MyOfis\audio\sfx\`
  - Fail bermula dengan `whoosh` (cth: `whoosh-1.wav`, `whoosh.mp3`) dimainkan pada setiap peralihan babak (`xfade`).
  - Fail bermula dengan `pop` (cth: `pop-1.wav`, `pop.mp3`) dimainkan apabila angka utama (`big_stat`) mendarat.

Format yang disokong: `.mp3`, `.m4a`, `.wav`, `.aac`, `.ogg`, `.flac`.

## Tingkah Laku
- Jika folder kosong atau tidak wujud, video dirender seperti biasa tanpa ralat.
- Muzik latar digelung secara automatik, dilaraskan pada `-20 dB`, direndahkan secara automatik di bawah suara (`sidechaincompress`), serta diberi *fade-in* (0.6 s) dan *fade-out* (1.0 s).
- Untuk mematikan muzik bagi skrip tertentu, tetapkan `music: false` dalam `ExplainerScript`.
