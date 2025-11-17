/**
 * CSRF token primitives — the Laravel `Illuminate\Session\Store::token()` / `csrf_token()` helpers
 * and the `VerifyCsrfToken` middleware's constant-time comparison. A token is random bytes encoded
 * as URL-safe base64 ({@link generateToken}); verification ({@link verifyToken}) is length-guarded
 * and uses `crypto.timingSafeEqual` so it leaks no timing information about how far two tokens
 * matched. Randomness comes from `node:crypto`, so this is the one place entropy is read directly.
 */

import { randomBytes, timingSafeEqual } from 'node:crypto'

/** Byte length of a freshly minted CSRF token before encoding — 30 bytes -> 40 base64url chars. */
const TOKEN_BYTES = 30

/**
 * Mint a fresh CSRF token — the `Str::random(40)` / `Session::regenerateToken()` source equivalent.
 * Returns 30 cryptographically random bytes encoded as URL-safe base64 (≈40 characters, no padding,
 * no `+`/`/` so it is safe in headers, form fields, and cookies).
 */
export function generateToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url')
}

/**
 * Constant-time string comparison for CSRF tokens — the `hash_equals` equivalent used by Laravel's
 * `VerifyCsrfToken` middleware. Returns `false` immediately when the encoded byte lengths differ
 * (`timingSafeEqual` throws on a length mismatch), otherwise defers to `crypto.timingSafeEqual` so
 * no information about the position of the first mismatching byte leaks via timing.
 */
export function verifyToken(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}
