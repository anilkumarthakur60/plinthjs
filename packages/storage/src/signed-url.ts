/**
 * Dependency-free signed temporary URLs — the Laravel `Storage::temporaryUrl()` /
 * `URL::temporarySignedRoute()` equivalent for disks. A temporary URL carries `expires` (Unix
 * timestamp in milliseconds, matching the JS-native ms convention used by `lastModified`) and
 * `signature` (hex HMAC-SHA256 over `"<url path>|<expires>"`) query parameters. The signature is
 * computed over the URL's *path* component, so a relative base (`/storage`) and an absolute one
 * (`https://cdn.example.com/storage`) sign identically and an HTTP route can validate either via
 * {@link verifyTemporaryUrl} without knowing the disk configuration.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

/** The decomposed query payload of a temporary URL, for verifying without re-parsing a string. */
export interface TemporaryUrlParts {
  /** The URL path component that was signed (e.g. `/storage/avatars/a.png`). */
  path: string
  /** Expiry as a Unix timestamp in milliseconds. */
  expires: number
  /** Hex HMAC-SHA256 signature over `"<path>|<expires>"`. */
  signature: string
}

/** Options for {@link verifyTemporaryUrl}. */
export interface VerifyTemporaryUrlOptions {
  /** The shared secret the URL was signed with. */
  key: string
  /** Override "now" (ms timestamp) for expiry checks — useful in tests. Defaults to `Date.now()`. */
  now?: number
}

/** Extract the path component of `url` — handles absolute URLs, otherwise strips any query. */
function urlPathname(url: string): string {
  if (url.startsWith('http://') || url.startsWith('https://')) return new URL(url).pathname
  const query = url.indexOf('?')
  return query === -1 ? url : url.slice(0, query)
}

/** Compute the hex HMAC-SHA256 signature for a URL path + expiry under `key`. */
function sign(path: string, expires: number, key: string): string {
  return createHmac('sha256', key)
    .update(`${path}|${String(expires)}`)
    .digest('hex')
}

/**
 * Append `expires`/`signature` query parameters to `url`, signing its path component with `key`.
 * Used by the disks' `temporaryUrl` implementations; exported for ad-hoc signing.
 */
export function createTemporaryUrl(url: string, expiresAt: Date | number, key: string): string {
  const expires = typeof expiresAt === 'number' ? expiresAt : expiresAt.getTime()
  const signature = sign(urlPathname(url), expires, key)
  const separator = url.includes('?') ? '&' : '?'
  return `${url}${separator}expires=${String(expires)}&signature=${signature}`
}

/** Parse a temporary URL string into its verified parts, or `null` when malformed. */
function parseTemporaryUrl(url: string): TemporaryUrlParts | null {
  let parsed: URL
  try {
    // The base only matters for relative URLs; the host is never read back.
    parsed = new URL(url, 'http://plinth.invalid')
  } catch {
    return null
  }
  const expiresRaw = parsed.searchParams.get('expires')
  const signature = parsed.searchParams.get('signature')
  if (expiresRaw === null || signature === null) return null
  const expires = Number(expiresRaw)
  if (!Number.isFinite(expires)) return null
  return { path: parsed.pathname, expires, signature }
}

/**
 * Verify a temporary URL (or its decomposed {@link TemporaryUrlParts}) against the signing `key`:
 * the signature must match (constant-time comparison) and the URL must not be expired. Designed
 * for an HTTP route guarding `/storage/...` downloads — deps-free signed URLs.
 */
export function verifyTemporaryUrl(
  url: string | TemporaryUrlParts,
  options: VerifyTemporaryUrlOptions,
): boolean {
  const parts = typeof url === 'string' ? parseTemporaryUrl(url) : url
  if (parts === null) return false
  const expected = sign(urlPathname(parts.path), parts.expires, options.key)
  const actual = Buffer.from(parts.signature, 'hex')
  const wanted = Buffer.from(expected, 'hex')
  if (actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) return false
  return parts.expires >= (options.now ?? Date.now())
}
