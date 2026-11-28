import crypto from "node:crypto";

// 32 unambiguous uppercase alphanumeric characters (excludes 0, O, 1, I)
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const SIGNATURE_HEX_REGEX = /^[0-9a-f]{16}$/;

/**
 * Generate a 256-bit random hex secret key for HMAC signing.
 */
export function generateSecretKey(): string {
  return crypto.randomBytes(32).toString("hex");
}

/**
 * Generate a crisp, human-readable, cryptographically uniform guest code: `DW-XXXX-XXXX`.
 * Uses 32-char alphabet mapped via `byte & 31` for zero modulo bias.
 */
export function generateGuestCode(): string {
  const bytes = crypto.randomBytes(8);
  let part1 = "";
  let part2 = "";

  for (let i = 0; i < 4; i += 1) {
    part1 += CODE_ALPHABET[bytes[i] & 31];
  }
  for (let i = 4; i < 8; i += 1) {
    part2 += CODE_ALPHABET[bytes[i] & 31];
  }

  return `DW-${part1}-${part2}`;
}

/**
 * Compute a 16-character lowercase hex HMAC-SHA256 signature bound to eventId, guestId, and code.
 */
export function signGuestToken(
  secret: string,
  eventId: string,
  guestId: string,
  code: string,
): string {
  const message = `${eventId}|${guestId}|${code.trim().toUpperCase()}`;
  return crypto
    .createHmac("sha256", secret)
    .update(message, "utf8")
    .digest("hex")
    .slice(0, 16);
}

/**
 * Verify a guest QR HMAC signature in constant time, safely rejecting malformed hex or wrong length.
 */
export function verifyGuestSignature(
  secret: string,
  eventId: string,
  guestId: string,
  code: string,
  signature: string,
): boolean {
  if (typeof signature !== "string") {
    return false;
  }

  const normalized = signature.trim().toLowerCase();
  if (!SIGNATURE_HEX_REGEX.test(normalized)) {
    return false;
  }

  const expected = signGuestToken(secret, eventId, guestId, code);
  const expectedBuf = Buffer.from(expected, "hex");
  const providedBuf = Buffer.from(normalized, "hex");

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}
