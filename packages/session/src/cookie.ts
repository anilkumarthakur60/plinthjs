/**
 * Cookie parsing, serialization, and optional signing — the Laravel `Illuminate\Cookie` /
 * `Symfony\HttpFoundation\Cookie` plus `CookieValuePrefix` HMAC layer. {@link parseCookies} turns a
 * request `Cookie:` header into a record; {@link serializeCookie} builds a `Set-Cookie:` value with
 * the usual attributes. Signed cookies ({@link sign} / {@link unsign}) prepend an HMAC-SHA256 tag so
 * tampering is detected via a timing-safe compare — the `EncryptCookies`/`hash_equals` equivalent.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'

/** `SameSite` cookie policy values — the Laravel `same_site` session config equivalent. */
export type SameSite = 'Strict' | 'Lax' | 'None'

/** Attributes for {@link serializeCookie} — mirrors the `Symfony\HttpFoundation\Cookie` options. */
export interface CookieOptions {
  /** URL path the cookie is scoped to. Emits `Path=`. */
  path?: string
  /** Domain the cookie is scoped to. Emits `Domain=`. */
  domain?: string
  /** Lifetime in seconds. Emits `Max-Age=`; `0` expires the cookie immediately. */
  maxAge?: number
  /** Absolute expiry. A `Date` or epoch-ms number; emits `Expires=` as an HTTP date. */
  expires?: Date | number
  /** When `true`, emits `HttpOnly` so the cookie is hidden from client-side scripts. */
  httpOnly?: boolean
  /** When `true`, emits `Secure` so the cookie is only sent over HTTPS. */
  secure?: boolean
  /** Cross-site policy; emits `SameSite=`. */
  sameSite?: SameSite
}

/**
 * Parse a request `Cookie:` header into a name/value record — the `$_COOKIE` populate equivalent.
 * Splits on `;`, trims surrounding whitespace, URL-decodes each value, and ignores malformed pairs
 * (no `=`). On duplicate names the first occurrence wins, matching browser/PHP behaviour.
 */
export function parseCookies(header: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (header.length === 0) return out
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    const name = part.slice(0, eq).trim()
    if (name.length === 0 || Object.hasOwn(out, name)) continue
    const rawValue = part.slice(eq + 1).trim()
    out[name] = decodeValue(rawValue)
  }
  return out
}

/**
 * Build a `Set-Cookie:` header value — the `Symfony\HttpFoundation\Cookie::__toString` equivalent.
 * The value is URL-encoded; attributes are appended in a stable order. `maxAge`/`expires` are only
 * emitted when supplied, so an omitted lifetime yields a session cookie.
 */
export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  const segments = [`${name}=${encodeURIComponent(value)}`]
  if (options.path !== undefined) segments.push(`Path=${options.path}`)
  if (options.domain !== undefined) segments.push(`Domain=${options.domain}`)
  if (options.maxAge !== undefined) segments.push(`Max-Age=${Math.trunc(options.maxAge)}`)
  if (options.expires !== undefined) {
    const date = typeof options.expires === 'number' ? new Date(options.expires) : options.expires
    segments.push(`Expires=${date.toUTCString()}`)
  }
  if (options.httpOnly === true) segments.push('HttpOnly')
  if (options.secure === true) segments.push('Secure')
  if (options.sameSite !== undefined) segments.push(`SameSite=${options.sameSite}`)
  return segments.join('; ')
}

/** Separator between a signed cookie's HMAC tag and its payload — chosen to never appear in base64url. */
const SIGNATURE_SEPARATOR = '|'

/**
 * Sign a cookie value with an HMAC-SHA256 tag — the `CookieValuePrefix`/`EncryptCookies` integrity
 * layer. Returns `"<tag>|<value>"` where `tag` is the URL-safe base64 HMAC of `value` under
 * `secret`. The payload itself is not encrypted, only authenticated; pair with {@link unsign}.
 */
export function sign(value: string, secret: string): string {
  return `${hmac(value, secret)}${SIGNATURE_SEPARATOR}${value}`
}

/**
 * Verify and strip a signed cookie produced by {@link sign} — returns the original value, or `null`
 * when the format is wrong or the tag does not match (tamper). The comparison is timing-safe so it
 * leaks nothing about how far a forged tag matched.
 */
export function unsign(signed: string, secret: string): string | null {
  const sep = signed.indexOf(SIGNATURE_SEPARATOR)
  if (sep === -1) return null
  const tag = signed.slice(0, sep)
  const value = signed.slice(sep + 1)
  const expected = hmac(value, secret)
  const given = Buffer.from(tag, 'utf8')
  const want = Buffer.from(expected, 'utf8')
  if (given.length !== want.length) return null
  return timingSafeEqual(given, want) ? value : null
}

/** URL-safe base64 HMAC-SHA256 of `value` under `secret`. */
function hmac(value: string, secret: string): string {
  return createHmac('sha256', secret).update(value).digest('base64url')
}

/** Decode a cookie value, falling back to the raw text when it is not valid percent-encoding. */
function decodeValue(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}
