# Link-in-Bio & Short Links (`/l/*`)

Satu halaman awam mudah alih untuk setiap projek (pautan produk, TikTok Shop affiliate, tempahan, WhatsApp, dan 6 pos terkini) bersama pautan pendek (`/l/s/<id>`) yang mengira klik tanpa kuki atau IP mentah.

## 1. Tetapan dalam MyOfis
1. Buka **Projects → (projek) → Bio**.
2. Tetapkan **Slug awam** (contoh: `kedai-kopi` → `https://<domain-anda>/l/kedai-kopi`), tajuk, pengenalan, dan avatar.
3. Tambah pautan (**link**, **product**, **booking**, **whatsapp**), seret untuk susun, dan tekan **Simpan halaman Bio**.
4. Aktifkan **Terbitkan halaman awam** untuk menyiarkan halaman. Gunakan **Salin URL** atau **QR PNG** untuk diletakkan di bio TikTok / Instagram / kad perniagaan.
5. **Pendekkan link dalam kapsyen** (lalai aktif): pautan `https://` dalam kapsyen IG, FB, Threads, YouTube, dan laman web ditukar kepada `https://<domain>/l/s/<id>` secara automatik untuk menjejak klik mengikut draf. (Kapsyen TikTok tidak boleh diklik — letakkan pautan di Bio TikTok anda.)

## 2. Cloudflare Access — Aplikasi Bypass Berasingan untuk `/l/*`
Sama seperti Public Video HD (`docs/public-video-hd.md`), **jangan** ubah aplikasi Cloudflare Access utama yang melindungi MyOfis. Sebaliknya cipta **satu aplikasi Self-hosted berasingan** khusus untuk laluan `l`:

1. Buka **Cloudflare Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. **Application name:** `MyOfis Link-in-Bio Public`
3. **Application domain:** domain MyOfis anda (contoh: `myofis.bijokdev.com`), **Path:** `l` (ini membuka `/l/*` sahaja — `/api/*`, `/settings/*`, dan semua halaman pemilik kekal terkunci).
4. **Policy:**
   - **Policy name:** `Public Bypass`
   - **Action:** `Bypass`
   - **Include:** `Everyone`
5. Simpan. Uji di tetingkap Incognito:
   - `https://<domain>/l/<slug>` → halaman bio terbuka terus (HTTP 200).
   - `https://<domain>/api/state` → masih meminta log masuk Cloudflare Access / 401.

## 3. Keselamatan & Privasi
- **Tiada kuki** dan **tiada IP mentah** disimpan dalam pangkalan data. Pengiraan pelawat unik menggunakan cincangan SHA-256 `IP + User-Agent + garam harian` yang berputar setiap hari.
- Hanya maklumat minimum direkodkan pada setiap klik: `short_id`, minit (`YYYY-MM-DDTHH:MM`), negara daripada pengepala `CF-IPCountry`, hos perujuk (`referrer_host` sahaja, tanpa laluan/parameter), dan tanda bot.
- Semua teks yang dipaparkan dilepaskan (HTML-escaped), tiada skrip sebaris (`Content-Security-Policy: default-src 'none'; ...`), hanya URL `https:`, `tel:`, dan `mailto:` dibenarkan, dan had kadar **60 permintaan/minit setiap IP** dikuatkuasakan pada `/l/*`.
- Laluan gambar `/l/:slug/img/:n` hanya melayani gambar yang dilampirkan secara rasmi pada halaman bio yang diterbitkan tersebut.
