# Hantar video ke WhatsApp saya

MyOfis boleh hantar video yang dah siap (Video HD, Story, WhatsApp Status) terus ke WhatsApp kau. Lepas tu kau
**forward sendiri** ke Status. MyOfis tak pernah post Status, tak masuk group, dan hanya hantar ke nombor yang kau
set.

## Apa yang perlu
- **SIM kedua** untuk nombor bot (nombor prepaid murah pun boleh), dengan WhatsApp dipasang di mana-mana phone.
- PC runner utama (yang ada repo MyOfis + Node). Runner yang dipasang dengan installer satu baris tak boleh, sebab
  dia tak ada Baileys.

> ⚠️ Ini guna sambungan WhatsApp **tidak rasmi** (Baileys, linked device). Ia melanggar syarat WhatsApp dan nombor
> bot **boleh disekat**. Sebab tu jangan sekali-kali guna nombor utama kau sebagai bot. MyOfis kurangkan risiko:
> hantar ke nombor kau sahaja, maksimum 20 fail sejam / 100 sehari, jarak 2–5 saat antara mesej, tak baca mesej masuk.

## Sambung (sekali sahaja)
1. MyOfis → **Settings → Integrations → WhatsApp**.
2. Bahagian **1. Sambung nombor bot**: taip nombor bot → **Dapatkan kod**. Kod 8 huruf keluar dalam beberapa saat.
3. Di phone bot: WhatsApp → ⋮ → **Linked devices** → **Link a device** → **Link with phone number instead** →
   masukkan kod tu (dalam 3 minit).
4. Status bertukar jadi **Disambung**.
5. Bahagian **2. Nombor saya**: masukkan nombor kau sendiri (sampai 3) → **Simpan**. Save nombor bot dalam contact
   phone kau supaya video dia senang dijumpa.

## Guna
- **Video HD** → hasil yang dah siap → **📲 Hantar ke WhatsApp saya**. Story yang dipecah dihantar ikut turutan
  dengan caption `1/3`, `2/3`…
- **Auto:** tick "Hantar automatik bila Video HD siap" dan pilih sasaran (default: WhatsApp Status + Story).
- Di WhatsApp: tekan lama video tu → **Forward** → **My status**.

## Kalau ada masalah
- WhatsApp gagal (bot terputus, tak disambung): fail dihantar melalui **Telegram** dengan sebab dia.
- Video lebih 100 MB dihantar sebagai dokumen (tak boleh terus ke Status). Guna sasaran **WhatsApp Status** dalam
  Video HD untuk video yang memang untuk Status.
- Nak putuskan: Settings → WhatsApp → **Putuskan**. Login bot disimpan di
  `%LOCALAPPDATA%\MyOfis\whatsapp\bot` pada PC runner; padam folder tu pun sama.
