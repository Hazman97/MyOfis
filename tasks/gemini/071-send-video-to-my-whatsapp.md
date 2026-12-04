# 071: Send finished videos to the owner's own WhatsApp (to forward to Status)

Owner (2026-12-04): after Video HD (or any render) finishes, MyOfis sends the video to his phone on WhatsApp. He
then forwards it to his WhatsApp Status by hand. MyOfis never posts the Status itself.

**Depends on 057** (the Baileys linked-device worker on the 2nd SIM). If 057 is not done, stop and say so.

Read first: `SUPERVISOR.md`, `057-whatsapp-collection-bot.md` + its report (worker protocol, session folder, ban-risk
notes), CLAUDE.md "Video HD …" (`hdPlan`, targets `whatsapp`, `whatsapp_status`, `story`, `storyParts`), "Brand
watermark (052)", "Telegram" (signed callback buttons), `apps/hub/src/studio.ts` (`videoHd`, `afterHd`).

## Rules
- The sender is the **bot number from 057** (2nd SIM), never the owner's main number. Do not link the owner's main
  WhatsApp. The owner saves the bot number as a contact.
- **Recipients:** only the numbers in `settings` `wa.self_numbers` (owner only, E.164, max 3). Any other number is
  refused in the hub **and** in the worker protocol (`wa.send_media` checks the list too).
- **The message must be forwardable to Status:**
  - send as a **video** message (not a document);
  - only files under the size limit that the Baileys version in use documents (check it and quote it in the report).
    Files over that limit go as a document with a note that they cannot go to Status this way.
  - Status length: only send `whatsapp_status` / `story` outputs, or files ≤ the Status length the 039 code uses.
    Longer videos go as plain videos with a note "terlalu panjang untuk Status — guna Video HD → WhatsApp Status".
- **Split Story parts** (`story_1..N`): sent in order, with captions `1/N`, `2/N`…, one every 3 s.
- **Rate limit:** at most 20 media messages per hour and 100 per day, plus a 2–5 s random gap between sends
  (lowers ban risk).
- **Never posts to `status@broadcast`.** Write a test for it.

## Hub
- `POST /api/videos/:uploadId/send-to-whatsapp {numbers?}` (`ownerOnly`):
  - room = the upload's room; owner rooms only;
  - it queues a send in the 057 worker;
  - it emits `wa.media_sent` / `wa.media_failed` events.
- **Auto option:** `settings` `wa.auto_send_hd` = `{enabled, targets: ["whatsapp_status", "story", "whatsapp"]}`.
  When `Studio.afterHd` finishes such an output, it sends automatically.
- **Telegram fallback:** when the WhatsApp worker is offline or logged out, send the file via Telegram
  (`sendVideo` ≤ 50 MB, else `sendDocument`) and say why.

## Web
- Video HD results, Video Studio and Quick Post results get a **"📲 Hantar ke WhatsApp saya"** button with a
  progress state (queued → sending → sent ✓ / failed with the reason).
- Settings → WhatsApp (the 057 page) gets:
  - "Nombor saya" (the list);
  - the auto-send switch + targets;
  - a "Hantar test" button that sends a 3 s sample video.
- Works at 360 px.

## Tests
- Recipient allow-list, enforced in both the hub and the worker protocol.
- `status@broadcast` and group JIDs are refused.
- Video vs document choice by size; Status-length note.
- Story parts sent in order with `1/N` captions.
- Rate limits.
- Auto-send fires only for the chosen targets and only once per output.
- The Telegram fallback when the worker is offline.
- Member gets 403.
Use the 057 fake worker; no real WhatsApp.

## Proof
Raw new tests, typecheck, full `bun test`, web build, and screenshots of the button states and settings. A real
send to the owner's phone is NOT RUN unless the owner tests it. Do not commit.

## Status 2026-12-04: DONE by Claude (owner asked). Gemini: skip this item.
