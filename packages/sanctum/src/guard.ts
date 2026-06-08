/**
 * `TokenGuard` — authenticate a bearer token against a {@link TokenStore}.
 *
 * The Laravel Sanctum `Guard` equivalent. Given a plaintext `id|secret` bearer token it locates the
 * record by id, verifies the presented secret against the stored SHA-256 hash in CONSTANT TIME
 * ({@link timingSafeEqual}, length-guarded so unequal lengths never throw and never leak timing),
 * rejects expired tokens, and on success stamps `lastUsedAt` from the injected clock.
 */
import { timingSafeEqual } from 'node:crypto'

import { hashSecret, parseToken } from './factory'
import { findToken } from './store'

import type { TokenStore } from './store'
import type { PersonalAccessToken } from './token'

/**
 * Constant-time equality of two hex digest strings. Returns `false` immediately when the lengths
 * differ (so `timingSafeEqual`, which throws on unequal-length buffers, is never reached), and
 * otherwise compares the bytes without short-circuiting. Used to compare token hashes.
 */
export function hashesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

/**
 * Authenticates personal access tokens. Construct with a {@link TokenStore} and, optionally, a
 * clock seam (epoch ms) used to test expiry and stamp `lastUsedAt`.
 */
export class TokenGuard {
  private readonly store: TokenStore
  private readonly clock: () => number

  /**
   * @param store The token repository to look records up in.
   * @param clock Returns the current time in epoch ms; defaults to `Date.now`. Injectable for tests.
   */
  constructor(store: TokenStore, clock?: () => number) {
    this.store = store
    this.clock = clock ?? Date.now
  }

  /**
   * Resolve a plaintext bearer token to its record, or `null` if it is malformed, unknown, the
   * secret does not match (constant-time), or it has expired. On success the record's `lastUsedAt`
   * is set to the current clock time and persisted. The Sanctum token-resolution equivalent.
   */
  authenticate(bearer: string): PersonalAccessToken | null {
    const parts = parseToken(bearer)
    if (parts === null) return null
    const { id, secret } = parts

    const token = findToken(this.store, id)
    if (token === undefined) return null

    if (!hashesMatch(hashSecret(secret), token.tokenHash)) return null

    const now = this.clock()
    if (token.isExpired(now)) return null

    token.lastUsedAt = now
    this.store.save(token)
    return token
  }

  /**
   * Resolve a bearer token to the id of its owning model (`tokenable_id`), or `null` if the token
   * is invalid or carries no owner. Convenience over {@link authenticate} for guards that only need
   * the user id.
   */
  authenticateToken(bearer: string): string | number | null {
    const token = this.authenticate(bearer)
    if (token === null) return null
    return token.tokenableId ?? null
  }

  /** Whether `bearer` resolves to a valid, unexpired token. */
  check(bearer: string): boolean {
    return this.authenticate(bearer) !== null
  }
}
