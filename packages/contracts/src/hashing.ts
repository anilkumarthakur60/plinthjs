/**
 * Hashing contract. A {@link Hasher}
 * hashes secrets (passwords) one-way, verifies a candidate against a stored hash in constant time,
 * and reports when a stored hash should be recomputed because its cost parameters have changed.
 */

/**
 * Tunable hashing cost options. Expressed openly
 * as a record so each driver (bcrypt, argon, scrypt) can accept its own cost knobs.
 */
export type HashOptions = Record<string, unknown>

/**
 * The password hasher contract
 * surface. Implementations are expected to use a self-describing hash format so parameters can be
 * detected by {@link Hasher.needsRehash} and evolve over time.
 */
export interface Hasher {
  /** Hash a value one-way, returning a self-describing hash string. The `make()` equivalent. */
  make(value: string, options?: HashOptions): string
  /** Verify a value against a hash in constant time. The `check()` equivalent. */
  check(value: string, hash: string): boolean
  /** Whether a hash should be recomputed because its cost differs from `options`. The `needsRehash()` equivalent. */
  needsRehash(hash: string, options?: HashOptions): boolean
}
