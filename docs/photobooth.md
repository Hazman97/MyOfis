# Photobooth (`/booth` · Kawalan booth dari jauh)

The owner's photobooth tablets (Flutter app, separate repo `photobooth`) pair with MyOfis so settings can be changed and
each booth watched from anywhere. The booth always works offline on its own settings; MyOfis is an optional second way
to adjust it. Code: `apps/hub/src/booth.ts`, `apps/web/src/views/BoothView.vue`; tablet client
`lib/core/remote/booth_link.dart` in the photobooth repo. Design notes: `docs/decisions/platform.md` (Photobooth tablets).

## Setup (owner only)
1. After pulling new booth code, restart the hub (e.g. `pm2 restart myofis-hub`) so migrations `0022_booth`,
   `0023_booth_share`, `0024_booth_share_key` and `0025_booth_logs_assets` run.
2. MyOfis → **Photobooth** → **Sambung booth**: a pairing code (single use, 10 minutes).
3. On the tablet: tap the top-left corner 5 times, PIN → tab **Booth** → card **MyOfis**. Enter the MyOfis URL, the
   pairing code and a booth name. Behind Cloudflare Access, open the Cloudflare part and enter the same Service Token
   the runners use (Client ID + Secret); the secret stays on the tablet only.
4. The booth shows **Disambung** and appears in the MyOfis list within 15 seconds.

## What you can do from MyOfis
- **Watch:** online/offline, battery, camera, printer, paper left, sessions and prints, last photo, thumbnails.
- **Change settings:** events (name, theme, template, session options, which layouts and themes guests may choose),
  printer and paper, camera, booth options and operator
  PIN. Changes reach the tablet within ~15 s, but only when it is back at the start screen (never mid-session).
  If both sides changed settings, the most recent change wins; if someone saved before you, the page asks you to
  reload.
- **Own pictures:** upload a background (PNG/JPEG) or a print frame (transparent PNG) for an event: max 8 MB and 6000 px,
  60 per booth. The event stores `myofis:<id>.<ext>`; the tablet downloads the ones its settings use. A picture used by
  an event cannot be deleted.
- **Themes:** favourites, and save the active event's look as a theme ("Tema saya") on the tablet.
- **Extra photos:** e.g. take 6 and let the guest pick the best 4 ("Gambar tambahan untuk dipilih").
- **Reprint** a photo on the booth that took it (open the photo; needs a printer, refused while a guest is busy).
- **Tablet only:** browsing the full gallery, and picture files picked on the tablet itself.
- **Actions:** restart camera, check printer, test print (refused while a guest is busy), update themes, new paper
  roll (resets the paper counter).
- **Remove a booth:** its token stops working at once and its photos are deleted.

## Errors and problem reports
- The tablet logs errors by itself (camera, printer, saving, rendering, the MyOfis link, crashes and freezes) and people
  can press **Lapor masalah**: guests on an error screen, the operator in tab Booth. Entries wait on the tablet (up to 200)
  and are sent with the next sync; a booth that is not linked shares the log as text (WhatsApp, e-mail).
- Page: **Log ralat & laporan**. "Salin log" copies text to give to whoever fixes it; "Selesai" closes an entry, and it
  opens again when the same error comes back. The booth list shows the number of open errors and reports (not warnings).
- The tablet removes tokens, guest links and codes, phone numbers and e-mail addresses before an entry is stored; photos
  and the PIN are never in it. What a person types in a report is sent as typed, apart from those.
- Kept per booth: the latest 2000 entries. Routes: `POST /api/booth/logs` (booth token), `GET /api/booths/:id/logs`,
  `POST /api/booths/:id/logs/resolve` (owner).

## Photos and share codes
- Every print from a linked booth is uploaded as a thumbnail (for the page) and the full print (for sharing), with a
  6-character **share code** (e.g. `K7MQ2X`). Without internet the tablet keeps up to 300 prints and sends them later.
- `GET /api/booths/share/:code` finds a photo by its code (owner only).
- Kept per booth: the latest 1000 photos (older ones are deleted with their files).

## Guest delivery (QR on the booth's last screen)
Both ways are off until the owner turns them on (`GET/PUT /api/booths/guest-delivery`, panel `BoothSharePanel.vue`).
Code: `apps/hub/src/boothShare.ts`. The tablet learns what is on at its next sync and keeps it for offline use.
- **Web link** `/foto/<key>`: no login. The tablet makes the 142-bit key; the hub stores only its hash. The page shows that
  one print, is not indexed or cached, and stops after 30 days. A guest who scans before the upload lands sees a waiting page.
  Behind Cloudflare Access create a **separate** self-hosted application for the path `foto` only, with a Bypass /
  Everyone policy (same way as `docs/public-video-hd.md`). Never add the Bypass to the main MyOfis application.
- **WhatsApp**: the QR opens a chat with a ready message ("Kod: K7MQ2X"); the bot answers with the print, now or when it
  arrives (waits up to 12 h, in memory only). Messages without a photo code are never answered. The worker (`WA_BOOTH=1`) refuses to write to anyone who has not written in the last
  24 hours, and limits replies (12 per chat, 400 in total per hour). Guests' numbers are never stored or logged.
  It uses Baileys (unofficial, against WhatsApp's terms): use a separate number, never the Kutipan bot's or a
  personal one. Its session is in `%LOCALAPPDATA%\MyOfis\whatsapp\photobooth`.

## Safety
- Each booth has its own token (stored hashed); remove the booth to revoke it.
- The operator PIN is part of the synced settings, so it is stored in plain text in the hub database.
- Photos are owner-only (`/api/uploads/:id` with the owner session), except a guest's own print through their link when
  "QR muat turun" is on (see Guest delivery above).

## Troubleshooting
| Tablet says | Meaning |
|---|---|
| Kod pairing salah atau tamat tempoh | Make a new code in MyOfis (codes last 10 minutes, one use). |
| Cloudflare menolak (semak Service Token) | Wrong or missing Service Token, or the policy does not include it. |
| MyOfis belum ada modul Booth | The hub is running old code: restart it. |
| Booth ini telah dibuang dari MyOfis | The booth was removed: pair again. |
