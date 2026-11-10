/**
 * Token issuance and the plaintext/hash scheme — the Laravel Sanctum `HasApiTokens::createToken`
 * equivalent.
 *
 * TOKEN FORMAT (Sanctum parity):
 *   plaintext = `${id}|${secret}`
 * where `id` is the stored row id (here a UUID v4) and `secret` is `randomBytes(40)` rendered as
 * hex. The two are joined by a single `|`. On authentication the client sends the whole plaintext
 * as the bearer token; the id locates the row and the secret is verified against the hash.
 *
 * HASHING (Sanctum parity): Sanctum hashes ONLY the secret — the part AFTER the `|` — with SHA-256
 * and stores the lowercase hex digest. It does NOT hash the `id|` prefix. {@link hashSecret} is the
 * single definition of that rule and is used by both issuance and verification so they can never
 * drift. SHA-256 (not a slow KDF) is appropriate here because the secret is high-entropy random,
 * not a user-chosen password.
 */
import { createHash, randomBytes } from 'node:crypto'

import { uuid } from '@plinthjs/support'

import { PersonalAccessToken } from './token'

import type { TokenStore } from './store'

/** The default abilities granted when none are specified — full access, as in Sanctum. */
const DEFAULT_ABILITIES: readonly string[] = ['*']

/** Number of random bytes in the secret; 40 bytes → an 80-char hex secret (Sanctum uses ~40). */
const SECRET_BYTES = 40

/** The separator between the id and the secret in a plaintext token. */
export const TOKEN_SEPARATOR = '|'

/**
 * Hash the secret portion of a token with SHA-256, returning the lowercase hex digest. This is the
 * canonical hashing rule — it takes the SECRET ONLY (never the `id|` prefix), matching Sanctum, and
 * is shared by issuance and verification so the two stay in lockstep.
 */
export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

/**
 * Split a plaintext bearer token into its `{ id, secret }` parts, or `null` if it is not in the
 * `id|secret` form. The id is everything before the first `|`; the secret is everything after, so a
 * secret may itself contain `|` without ambiguity. Empty id or empty secret yields `null`.
 */
export function parseToken(plainTextToken: string): { id: string; secret: string } | null {
  const index = plainTextToken.indexOf(TOKEN_SEPARATOR)
  if (index <= 0) return null
  const id = plainTextToken.slice(0, index)
  const secret = plainTextToken.slice(index + 1)
  if (secret.length === 0) return null
  return { id, secret }
}

/** Generate a fresh high-entropy secret as a hex string. */
function generateSecret(): string {
  return randomBytes(SECRET_BYTES).toString('hex')
}

/** Options for {@link createToken} — the named parameters of Sanctum's `createToken`. */
export interface CreateTokenOptions {
  /** A human-readable name for the token. */
  name: string
  /** The abilities to grant; defaults to `['*']` (full access). */
  abilities?: string[]
  /** Epoch milliseconds when the token should expire; omit for a non-expiring token. */
  expiresAt?: number
  /** The owning model's primary key (`tokenable_id`). */
  tokenableId?: string | number
  /** The owning model's type/morph name (`tokenable_type`). */
  tokenableType?: string
}

/** Overridable seams for {@link createToken}, primarily for deterministic tests. */
export interface CreateTokenSeams {
  /** Clock used for `createdAt`; defaults to `Date.now`. Epoch milliseconds. */
  now?: () => number
  /** Id generator; defaults to a UUID v4. */
  generateId?: () => string
  /** Secret generator; defaults to 40 random bytes as hex. */
  generateSecret?: () => string
}

/**
 * The result of issuing a token. {@link plainTextToken} is the full `id|secret` string and is
 * returned EXACTLY ONCE — it is never recoverable from {@link accessToken}, which holds only the
 * hash.
 */
export interface NewAccessToken {
  /** The persisted record (hash only — no plaintext). */
  accessToken: PersonalAccessToken
  /** The full plaintext token to hand to the client this one time. */
  plainTextToken: string
}

/**
 * Issue a new personal access token, persist its record (hash only) to `store`, and return the
 * record together with the one-time plaintext. The Laravel Sanctum `HasApiTokens::createToken`
 * equivalent.
 */
export function createToken(
  store: TokenStore,
  options: CreateTokenOptions,
  seams?: CreateTokenSeams,
): NewAccessToken {
  const now = (seams?.now ?? Date.now)()
  const id = (seams?.generateId ?? uuid)()
  const secret = (seams?.generateSecret ?? generateSecret)()
  const abilities = options.abilities ?? [...DEFAULT_ABILITIES]

  const attributes = {
    id,
    name: options.name,
    tokenHash: hashSecret(secret),
    abilities,
    createdAt: now,
  } as ConstructorParameters<typeof PersonalAccessToken>[0]
  if (options.tokenableId !== undefined) attributes.tokenableId = options.tokenableId
  if (options.tokenableType !== undefined) attributes.tokenableType = options.tokenableType
  if (options.expiresAt !== undefined) attributes.expiresAt = options.expiresAt

  const accessToken = new PersonalAccessToken(attributes)
  store.save(accessToken)

  return { accessToken, plainTextToken: `${id}${TOKEN_SEPARATOR}${secret}` }
}

/** Alias for {@link createToken}, matching the `issueToken` naming used elsewhere in Plinth. */
export const issueToken: (
  store: TokenStore,
  options: CreateTokenOptions,
  seams?: CreateTokenSeams,
) => NewAccessToken = createToken
