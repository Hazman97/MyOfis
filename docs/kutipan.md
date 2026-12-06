# Panduan Kutipan (Bot WhatsApp Bayaran Bulanan)

Kutipan membantu anda mengutip bayaran langganan kongsi setiap bulan (contohnya **Netflix Family**, **YouTube Premium**, **Spotify**, **Apple Music**) dalam group WhatsApp sedia ada — bot mengingatkan ahli, membaca screenshot/PDF resit secara automatik, dan mengemas kini satu senarai status `✅ / ⏳` dalam group.

> **AMARAN RISIKO BAN:** Kutipan menggunakan sambungan WhatsApp Web tidak rasmi melalui pustaka **Baileys (`7.0.1`, lesen MIT)**. Ini melanggar terma WhatsApp dan nombor yang digunakan **berisiko disekat (banned)**.
> - **WAJIB guna kad SIM / nombor khas untuk bot.** Jangan sekali-kali guna nombor peribadi anda atau nombor rasmi perniagaan.
> - Bot dihadkan maksimum **20 mesej keluar sejam** dengan jarak rawak antara mesej supaya kekal perlahan dan selamat.
> - Bot hanya membaca mesej dari **group yang diaktifkan** dan **DM daripada admin/ahli berdaftar** — semua chat lain digugurkan terus tanpa disimpan atau dihantar ke AI.

---

## Apa yang diperlukan
1. Satu nombor WhatsApp khas (kad SIM tambahan) pada telefon lain.
2. Imbas kod QR (atau masukkan kod gandingan 8 aksara) sekali sahaja di **MyOfis → Settings → Integrations → WhatsApp**.
3. Masukkan nombor bot itu ke dalam group WhatsApp kutipan anda.

---

## Cara sediakan (contoh: Netflix Family)
1. Buka halaman **Kutipan** (`/kutipan`) dalam MyOfis (anda juga boleh buka di bilik peribadi khas, cth. bilik isteri).
2. Tekan **+ Kutipan baru** dan pilih pratetap **🎬 Netflix Family** (pratetap hanya isi nama & emoji — masukkan harga sebenar anda, cth. `14.14`).
3. Tetapkan:
   - **Tarikh akhir:** cth. `5` (setiap 5hb).
   - **Group WhatsApp:** tekan **Cari** dan pilih group Netflix anda.
   - **Baris bayaran:** bank + nombor akaun + nama penerima (disimpan dalam DB anda sahaja).
   - **Nama / no. akaun penerima sah:** kata kunci yang mesti ada pada resit (cth. `Siti, 7890, DuitNow`).
   - **Nombor telefon admin:** nombor anda / isteri yang dibenarkan mengurus kutipan melalui DM.
4. Tekan **Urus → Import dari group** untuk memilih peserta group yang membayar dan berikan nama pendek (cth. `Ali`, `Siti`, `Mira`) — buku alamat telefon anda tidak pernah dibaca. Untuk membetulkan kesilapan ejaan nama atau nombor telefon ahli, ketik nama ahli tersebut untuk sunting terus tanpa membuangnya.

### Menetapkan akaun bayaran & gambar QR
1. Buka kad kutipan (**Urus**) dan pergi ke bahagian **Akaun bayaran** (di atas **Tetapan bot**).
2. Tekan **+ Akaun** (sehingga **3 akaun**, cth. akaun anda dan akaun pasangan) dan isi:
   - **Label** (cth. `Maybank Siti`), **Bank** (`Maybank`), **No. akaun** (`1234567890`), dan **Nama pemegang akaun** (`Siti Ahmad`).
   - Tekan **Muat naik QR** untuk memuat naik gambar QR DuitNow / bank (PNG, JPG atau WebP, ≤ 2 MB). Gambar QR tidak pernah dipadam oleh pembersihan privasi resit 90 hari.
3. Tekan **Simpan**. **Pratonton senarai group** dikemas kini secara langsung, dan nama pemegang serta 4 digit terakhir setiap akaun dimasukkan secara automatik ke semakan penerima resit.
4. Suis **Hantar gambar QR dalam group** (dihidupkan secara lalai): apabila senarai status dihantar sebagai mesej baharu dalam group (bukan suntingan `< 15 minit`), bot menghantar setiap gambar QR selepas senarai dengan kapsyen `QR <Label>`. Peringatan DM ahli juga membawa gambar QR pertama jika ada.

---

## Bagaimana ahli membayar ("hantar screenshot je")
1. Ahli cuma hantar screenshot atau PDF resit bayaran ke dalam group WhatsApp.
2. Bot terus beri reaksi **⏳** (tiada balasan teks yang menyemakkan group).
3. AI menyemak:
   - **Identiti = akaun WhatsApp penghantar** (nombor / LID), bukan nama paparan (`pushName`).
   - Jumlah mencukupi, tarikh dalam tempoh kutipan, nama/akaun penerima sepadan, nombor rujukan & gambar resit belum pernah digunakan, dan penghantar belum bayar bulan ini.
   - Jika ahli membayar untuk orang lain (cth. kapsyen `"untuk Siti + Mira"` dengan jumlah 2×) atau bayar beberapa bulan sekali gus (cth. 3× → `Valid till` automatik +3 bulan), bot uruskan secara automatik.
   - Jika nama pembayar pada resit berbeza (contohnya guna akaun bank pasangan), resit tetap diterima dengan nota untuk admin.
4. Jika semua sah → bot tukar reaksi kepada **✅** dan mengemas kini senarai status dalam group (edit mesej lama jika `< 15 minit`, atau hantar mesej baharu selepas 15 minit — bot **tidak pernah memadam** mesej lama).
5. Jika ada yang tidak pasti (jumlah kurang, penerima lain, penghantar tiada dalam senarai) → bot beri reaksi **❓** dan hantar DM semakan kepada admin. Admin cuma balas `1` (sah / tambah ahli + sah), `2` (tolak / abaikan), atau `3` (sah untuk bulan depan).

---

## Arahan DM untuk Admin (bahasa biasa)
Admin boleh DM terus ke nombor bot dalam BM/Inggeris:
- `tambah Mira 0123456789`
- `buang Abu`
- `siapa belum bayar?`
- `tukar jumlah RM12`
- `Ali dah bayar cash`
- `hantar senarai`
- `berhenti ingatkan Siti bulan ni`

Jika anda mengurus lebih daripada satu kutipan pada satu nombor bot (cth. Netflix + YouTube), nyatakan nama kutipan di depan:
- `netflix: siapa belum bayar?`
- `youtube: tambah Mira 0123456789`
- `semua: siapa belum bayar?`

---

## Tetapan Bot (suis hidup/mati)
Pada setiap kad kutipan di `/kutipan`, bahagian **Tetapan bot** membolehkan anda hidup/matikan setiap jenis mesej (peringatan DM, gabung peringatan pelbagai kutipan, DM "Terima kasih", DM semakan admin, salinan Telegram, ringkasan bulanan, reaksi group, senarai status, pin senarai, peringatan tarikh akhir group, dan mod Auto ✅ / manual). Perubahan berkuat kuasa serta-merta untuk penghantaran seterusnya.

## Sebelum guna dengan ahli sebenar

Setiap kutipan baharu bermula dalam **Mod ujian** (`test_mode: true`) supaya mesej peringatan DM tidak dihantar kepada ahli sebenar secara tidak sengaja. Sebelum membuka kutipan kepada ahli sebenar, pastikan keempat-empat perkara ini selesai:

1. **Pengenalan bot dihantar** — tekan **Hantar pengenalan bot** pada kad kutipan supaya ahli dalam group tahu nombor bot ini milik admin, cara hantar resit, dan cara balas `STOP` secara DM jika tidak mahu peringatan DM.
2. **Akaun bayaran ditetapkan** — masukkan sekurang-kurangnya satu akaun bayaran (atau baris bayaran) dalam bahagian **Akaun bayaran** (termasuk QR jika ada). Bot tidak membenarkan mod ujian dimatikan selagi akaun bayaran kosong.
3. **Mod ujian dimatikan** — tekan **Buka untuk ahli sebenar**, semak senarai ahli aktif yang akan mula menerima DM, kemudian tekan **Sahkan & buka**. Sepanjang 7 hari pertama selepas pengenalan dihantar, DM ahli dihadkan kepada 20 DM/hari merentas semua kutipan.
4. **Senarai "Perlu semak" kosong** — semak dan sahkan atau tolak semua resit yang masih berada dalam bahagian **Perlu semak** pada kad kutipan.
