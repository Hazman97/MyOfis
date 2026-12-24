# LEARNINGS.md

> Log silap & fix yang pernah jadi dalam project ni. AI kena baca fail ni di awal setiap session (rule #18 dalam AGENTS.md). Entry baru ditambah hanya lepas user confirm (rule #17).
> Bila file ni > ~30 entries, entries berstatus `enforced`/`obsolete`/tak relevan dipindah ke `LEARNINGS_ARCHIVE.md` (rule #19).

---

## Archive index

<!--
Section ni kosong sehingga archive pertama dibuat. Jangan duplicate entries aktif kat sini — hanya list entries yang dah dipindah ke archive.
Format: - [YYYY-MM-DD] [area] [severity] — Ringkasan (→ LEARNINGS_ARCHIVE.md)
-->

---

## Panduan entry

<!--
FIELD DEFINITIONS
- Tarikh: ambil dari `date` command. Jangan teka tarikh.
- Area: nama modul/lapisan project (contoh: db, api, frontend, auth, infra, payment, notification). Guna nama yang dah dipakai dalam entries lain kalau ada.
- Severity = impak kalau silap yang sama BERULANG:
    high   = data loss, security hole, downtime, atau user tak boleh complete task utama
    medium = bug nampak ke user / perlu rework ketara, tapi ada workaround
    low    = friction dev, style, atau silap kecil yang cepat dikesan
- Status:
    active   = masih perlu diingat manual
    enforced = dah dicatch automatik (lint/test/type) — calon archive
    obsolete = code/area berkaitan dah dibuang — calon archive

TEMPLATE (copy block bawah, tanpa ```):

```
## [YYYY-MM-DD] [area] [high|medium|low] — Ringkasan singkat isu
❌ **Silap:** apa yang jadi / assumption yang salah
🔍 **Root cause:** kenapa ia jadi (bukan setakat symptom)
✅ **Fix:** penyelesaian betul
📌 **Elak lagi:** rule/pattern spesifik — kalau boleh, nyatakan check automatik yang patut ditambah
🔗 **Ref:** file / commit / PR berkaitan
🏷️ **Status:** active
```

SEBELUM TAMBAH: search entries bawah untuk root cause yang sama. Kalau ada, update entry tu (tambah Ref, kemas kini Fix) instead of buat entry baru. Kalau pelajaran sama berulang kali kedua, cadangkan tukar jadi lint rule/test (rule #19).
-->

---

## Entries

<!-- Entry baru ditambah kat bawah ni, terbaru paling bawah. -->

## [2026-10-16] [infra] [low] — `bun --cwd X run script` print help, tak run script
❌ **Silap:** tulis `bun --cwd apps/web run build` dalam root package.json scripts
🔍 **Root cause:** flag `--cwd` kena letak lepas `run`: `bun run --cwd apps/web build`
✅ **Fix:** tukar semua root scripts ke `bun run --cwd <dir> <script>`
📌 **Elak lagi:** run setiap root script sekali lepas tambah/ubah
🔗 **Ref:** package.json
🏷️ **Status:** active

## [2026-10-16] [hub] [medium] — Bun 1.3.x `server.stop(true)` hang lepas server sendiri close WebSocket
❌ **Silap:** assume `await server.stop(true)` sentiasa resolve
🔍 **Root cause:** bug Bun: kalau server pernah panggil ws.close()/terminate() (revoke, heartbeat timeout), stop(true) tak resolve. Close dari client tak kena.
✅ **Fix:** `Promise.race([server.stop(true), Bun.sleep(500)])` dalam apps/hub/src/server.ts
📌 **Elak lagi:** bila upgrade Bun, test semula revoke test; buang workaround kalau dah fixed
🔗 **Ref:** apps/hub/src/server.ts, apps/hub/test/api.test.ts ("revoked runner…")
🏷️ **Status:** enforced

## [2026-10-16] [infra] [low] — Port 8787 hub clash dengan `wrangler dev` (workerd)
❌ **Silap:** start hub kat 8787 masa wrangler dev running → EADDRINUSE / request kena workerd (404)
🔍 **Root cause:** 8787 default kedua-dua spec hub dan wrangler
✅ **Fix:** HUB_PORT=8788 (+ PUBLIC_BASE_URL, HUB_DEV_URL) bila wrangler jalan
📌 **Elak lagi:** check `Get-NetTCPConnection -LocalPort 8787` sebelum start hub; jangan kill workerd
🔗 **Ref:** README.md (Port clash)
🏷️ **Status:** active

## [2026-10-17] [runner] [high] — Bun fetch guna semula socket keep-alive yang dah mati → tergantung selamanya
❌ **Silap:** assume fetch biasa selamat untuk panggilan yang ada jurang masa panjang (approval owner, upload, LLM)
🔍 **Root cause:** Bun reuse socket pooled yang server dah tutup (idle timeout) dan tunggu tanpa error; curl/`localhost` berjaya, `127.0.0.1` (pool sama) stall
✅ **Fix:** `freshFetch` (packages/shared/src/net.ts): `keepalive:false` + timeout, untuk runner→hub, runner→OpenCode, LLM, Gitea
📌 **Elak lagi:** panggilan dalaman wajib guna freshFetch; acceptance test cover (decide lepas ~10s idle)
🔗 **Ref:** packages/shared/src/net.ts, apps/hub/test/acceptance.test.ts
🏷️ **Status:** enforced

## [2026-10-17] [runner] [medium] — Windows: process anak tak mati bila parent dibunuh; folder EBUSY
❌ **Silap:** proc.kill() pada `opencode` (launcher npm) — opencode.exe terus hidup, pegang pipe & folder
🔍 **Root cause:** launcher spawn child; Windows tak bunuh tree; fail handle dilepaskan lambat
✅ **Fix:** resolveOpenCode() cari opencode.exe sebenar; killTree (taskkill /T /F) + tunggu exit; rmSync maxRetries dalam test
📌 **Elak lagi:** setiap child process: killTree + await exit sebelum padam folder
🔗 **Ref:** apps/runner/src/opencode/binary.ts, server.ts
🏷️ **Status:** enforced
## [2026-10-17] [infra] [low] — Git Bash tukar argumen yang mula dengan `/` jadi path Windows
❌ **Silap:** `node apps/web/scripts/shots.mjs --routes "/,/agents"` dari Git Bash → Playwright buka `http://127.0.0.1:5180C:/Program Files/Git/`
🔍 **Root cause:** MSYS path conversion tukar apa-apa argumen yang nampak macam path POSIX (`/...`) sebelum sampai ke program Windows
✅ **Fix:** letak `MSYS_NO_PATHCONV=1` depan command (atau jalankan dari PowerShell)
📌 **Elak lagi:** argumen route/URL path dari Git Bash → sentiasa `MSYS_NO_PATHCONV=1`
🔗 **Ref:** apps/web/scripts/shots.mjs, CLAUDE.md (Phase 3)
🏷️ **Status:** active

## [2026-10-17] [frontend] [low] — Phaser `fps.limit: 60` skip frame kat skrin 60Hz
❌ **Silap:** nak cap 30 fps bila window blur, ingat boleh set `fps.limit` dan tukar nilai masa runtime
🔍 **Root cause:** `stepLimitFPS` cuma render bila delta terkumpul ≥ `_limitRate`; kat 60Hz delta ~16.6ms kadang-kadang bawah 16.67ms → frame skip, jadi tersentak. Fungsi step dipilih masa start, jadi tukar `fpsLimit` je tak cukup
✅ **Fix:** start dengan `fps: { limit: 60 }` (supaya stepLimitFPS dipakai), terus set `game.loop._limitRate = 0` masa focus (tiada had), `1000/30` masa BLUR
📌 **Elak lagi:** jangan set had fps sama dengan refresh rate skrin; guna had cuma untuk turunkan fps
🔗 **Ref:** apps/web/src/office/scene/game.ts (createOfficeGame)
🏷️ **Status:** active

## [2026-10-20] [frontend] [low] — Tailwind v4: kelas `[Npx]` dan `!kelas` keluar amaran "suggestCanonicalClasses"
❌ **Silap:** tulis kelas gaya Tailwind v3: `max-w-[120px]`, `min-h-[44px]`, `w-[420px]`, `!mb-0`
🔍 **Root cause:** Tailwind v4 ada skala spacing dinamik (1 unit = 0.25rem = 4px) yang terima nombor apa saja termasuk perpuluhan, dan tanda important letak di HUJUNG kelas. Bentuk lama masih jalan tapi extension VS Code tanda sebagai amaran setiap kali.
✅ **Fix:** guna bentuk kanonik:
  - px ÷ 4 untuk size/spacing: `max-w-[120px]` → `max-w-30`, `min-h-[44px]` → `min-h-11`, `max-w-[130px]` → `max-w-32.5`, `w-[420px]` → `w-105`;
  - important di hujung: `!mb-0` → `mb-0!`;
  - nilai yang bukan spacing (contoh `text-[11px]`, warna, `grid-cols-[…]`) kekal dalam `[...]`.
📌 **Elak lagi:**
  - setiap AI (Claude, Gemini) yang sentuh `.vue`/`.css`: jangan tulis `-[Npx]` untuk w/h/min-*/max-*/size/p*/m*/gap/inset/top/left/right/bottom/translate. Kira `N/4` dan guna kelas skala.
  - Semak sebelum hand back: `grep -rnE "\-\[[0-9.]+px\]" apps/web/src` (hanya `text-[Npx]` dan bukan-spacing yang dibenarkan).
  - Peraturan penuh: `docs/FRONTEND.md` (AGENTS.md suruh baca fail tu untuk kerja UI).
🔗 **Ref:** commit cdb9c6a (kelas ditukar), apps/web/src/views/VideoStudioView.vue
🏷️ **Status:** active

## [2026-11-18] [infra] [medium] — Skrip screenshot Playwright tak tutup browser → PC berat berjam-jam
❌ **Silap:** skrip screenshot Gemini (`capture-030.mjs`, Node + Playwright) tersangkut / dibatalkan tanpa tutup Chrome headless. Chrome terus render office 3D selama ~1 jam lebih.
🔍 **Root cause:** office 3D (Three.js/WebGL) dalam Chrome headless guna **SwiftShader** (WebGL dikira CPU, tiada GPU) → ~70% CPU seluruh PC. `browser.close()` tak dipanggil bila skrip gagal/dibatalkan, dan tiada had masa. Defender nampak "makan kuat" sebab scan fail yang ditulis Chrome.
✅ **Fix:** bunuh pokok proses `node` skrip tu (`taskkill /PID <node> /T /F`); CPU turun dari ~70% ke ~21%.
📌 **Elak lagi:**
  - setiap skrip browser (Claude, Gemini): `try { … } finally { await browser.close() }` + had masa keseluruhan (contoh `setTimeout(() => process.exit(1), 120_000).unref()`);
  - shot office 3D: tunggu sekejap (≤ 3 s) lepas render, ambil gambar, terus tutup; jangan biar page hidup;
  - lepas kerja browser, semak tiada `chrome-headless-shell` tertinggal: `Get-Process chrome-headless-shell`;
  - PC berat tiba-tiba: semak `Get-Process | Sort CPU -Desc` dan `% Processor Time` sebelum salahkan Defender.
🔗 **Ref:** tasks/gemini/SUPERVISOR.md (peraturan skrip browser), apps/web/scripts/shots.mjs, apps/web/scripts/office-shot.mjs
🏷️ **Status:** active

## [2026-12-22] [infra] [high] — `git worktree remove --force` padam isi `node_modules` repo utama melalui junction
❌ **Silap:** buat git worktree (salinan HEAD bersih untuk semak test) dan sambung `node_modules` worktree ke `node_modules` repo utama guna junction Windows (`mklink /J`). Lepas tu `git worktree remove --force` → isi `node_modules` repo utama (root, `apps/hub`, `packages/*`) habis terpadam.
🔍 **Root cause:** kat Windows, `git worktree remove --force` masuk ke dalam junction dan padam fail sasaran, bukan setakat buang link. Junction nampak macam folder biasa kepada git.
✅ **Fix:** `bun install --frozen-lockfile` kat root repo utama (pasang semula ikut lockfile), kemudian `bun run typecheck` + test untuk sahkan.
📌 **Elak lagi:**
  - jangan sekali-kali junction/symlink `node_modules` (atau folder lain repo utama) ke dalam worktree; jalankan `bun install` sendiri dalam worktree, atau guna `git stash` untuk semak HEAD bersih;
  - sebelum buang worktree: buang junction dulu dengan `cmd /c rmdir <junction>` (buang link sahaja), baru `git worktree remove`;
  - jangan guna `--force` pada worktree yang ada link ke luar.
🔗 **Ref:** sesi Photobooth/BoothLink (task 103), `bun.lock`
🏷️ **Status:** active
