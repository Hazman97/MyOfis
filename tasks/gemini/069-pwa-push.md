# 069: Install MyOfis on the phone (PWA) + push notifications

The owner wants MyOfis on his phone like an app, with approvals and drafts arriving as notifications, not only
through Telegram.

Read first: `SUPERVISOR.md`, CLAUDE.md "Telegram" (what is sent today and the signed `a:`/`d:` callbacks),
"AUTH_MODE=cf-access", "Members and workspaces" / "Rooms", `apps/web/vite.config.*`, `apps/web/index.html`. Check
RFC 8030 (Web Push), RFC 8291 (message encryption, aes128gcm) and RFC 8292 (VAPID), and the current iOS rules
(installed PWA only, iOS 16.4+). No new npm packages: use WebCrypto plus `jose` (already in the hub).

## PWA
- **Files:**
  - `apps/web/public/manifest.webmanifest`: name "MyOfis", short name, theme colours from the design tokens,
    `display: standalone`, start_url `/`.
  - Icons 192/512 + maskable, drawn in code like the office art (a script, committed PNGs).
- **Manifest link:** `<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">`.
  Cloudflare Access needs the cookie, or the manifest fetch is redirected to the login page.
- **Service worker** `apps/web/public/sw.js`, hand-written:
  - it caches only the built static assets (hashed files) and an offline page;
  - it **never caches `/api/*`, `/mcp`, uploads or HTML that holds data**;
  - an update shows a "Versi baru, muat semula" toast.

## Push
- **VAPID keys:** made on first use (ECDSA P-256). The private key is stored encrypted in `settings`; the public
  key is served to the web.
- **Table:** migration (next free number) adds `push_subscriptions`: `id`, `user_email`, `workspace_id`,
  `endpoint`, `p256dh`, `auth`, `device_label`, `categories` (JSON), `created_at`, `last_ok_at`.
- **Sending** (`apps/hub/src/push.ts`):
  - RFC 8291 aes128gcm payload encryption with WebCrypto ECDH + HKDF;
  - a VAPID JWT (ES256, `aud` = the push service origin, `exp` ≤ 12 h);
  - headers `TTL`, `Urgency`, `Topic`.
  - A 404/410 answer deletes the subscription; other failures are logged without the endpoint's secret parts.
- **Categories:**
  - approval needed;
  - new draft (with Lulus/Tolak actions);
  - scheduled post published or failed;
  - run failed (not chat);
  - budget exceeded;
  - reminders (project due dates);
  - health bad (from 063, when the hub is up).
  Members only get pushes for rooms they may enter.
- **Payload:** only a short title and body plus a URL. No secrets, captions are cut at 120 characters.
- **Actions:**
  - The notification's Lulus/Tolak call the existing decide routes from the SW with a one-time HMAC token in the
    payload (same idea as the Telegram callbacks; expires after 24 h; a used token is refused).
  - If the Access session has expired, the SW opens the app instead.
- **Per category, the owner chooses** Telegram / Push / both (`settings` `notify.routes`). The defaults keep
  today's Telegram behaviour.
- **Quiet hours** (KL time) per device: pushes are held, except approvals, which go out silently.

## Web
- Settings → **Notifications**:
  - "Pasang app" help: the Android install prompt, and the iOS steps (Share → Add to Home Screen);
  - Enable push on this device; a category list; quiet hours; "Hantar test";
  - the list of devices with Remove.

## Tests
- RFC 8291 Appendix A test vector (exact bytes).
- VAPID JWT claims and header format.
- A fake push service (`Bun.serve`) gets the correct headers and body; a 410 deletes the subscription.
- Routing Telegram vs push vs both.
- Member scoping.
- The one-time action token: expired, replayed and wrong signature are all refused.
- The SW does not cache `/api` (a unit test on its route function, exported for tests).

## Proof
Raw new tests, typecheck, full `bun test`, the web build, a Lighthouse-style installability check (Chrome
DevTools, or Playwright reading the manifest + SW registration) against a preview hub, and screenshots of the
Notifications page at 360 px. A real push to a real phone is NOT RUN unless the owner does it. Do not commit.
