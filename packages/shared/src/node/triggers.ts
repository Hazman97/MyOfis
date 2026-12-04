import { createHmac, timingSafeEqual } from "node:crypto";
import { WEBHOOK_WINDOW_SECONDS } from "../triggers.ts";

/** Sign `<ts>.<body>` with HMAC-SHA256 -> `v1=<hex>`. Node-only (Task 073 L6). */
export function signWebhookHmac(secret: string, timestampSec: number, rawBody: string): string {
  const mac = createHmac("sha256", secret).update(`${timestampSec}.${rawBody}`).digest("hex");
  return `v1=${mac}`;
}

/** Verify `X-MyOfis-Signature: v1=<hex>` over `<ts>.<body>` within a 5-minute window. Node-only (Task 073 L6). */
export function verifyWebhookHmac(
  secret: string,
  timestampSec: number,
  rawBody: string,
  signatureHeader: string,
  nowMs = Date.now(),
): { ok: boolean; reason?: string } {
  if (!Number.isFinite(timestampSec)) return { ok: false, reason: "invalid timestamp" };
  const skew = Math.abs(Math.floor(nowMs / 1000) - Math.floor(timestampSec));
  if (skew > WEBHOOK_WINDOW_SECONDS) return { ok: false, reason: "timestamp outside 5-minute window" };
  const m = signatureHeader.trim().match(/^v1=([0-9a-fA-F]{64})$/);
  if (!m) return { ok: false, reason: "malformed signature header" };
  const expected = createHmac("sha256", secret).update(`${Math.floor(timestampSec)}.${rawBody}`).digest();
  const actual = Buffer.from(m[1]!, "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false, reason: "signature mismatch" };
  }
  return { ok: true };
}
