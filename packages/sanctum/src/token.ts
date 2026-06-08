/**
 * `PersonalAccessToken` — the Laravel Sanctum `PersonalAccessToken` model equivalent.
 *
 * A record of an issued API token. The plaintext token is NEVER stored; only its SHA-256 hash
 * ({@link PersonalAccessToken.tokenHash}) is. A token also carries an ability list that scopes what
 * it may do — {@link PersonalAccessToken.can} mirrors Sanctum's `tokenCan()`, where the wildcard
 * `'*'` grants every ability and any other ability requires an exact string match.
 */

/** The wildcard ability that grants every permission, as in Laravel Sanctum. */
export const WILDCARD_ABILITY = '*'

/**
 * The persisted shape of a personal access token — the columns of Sanctum's
 * `personal_access_tokens` table. The plaintext is intentionally absent: only {@link tokenHash} is
 * kept. Optional columns are omitted entirely when unset (never present-but-`undefined`) so the
 * record round-trips cleanly under `exactOptionalPropertyTypes`.
 */
export interface PersonalAccessTokenAttributes {
  /** The token id — the part before the `|` in the plaintext, used to look the record up. */
  id: string
  /** A human-readable name for the token (e.g. the device or integration it was issued for). */
  name: string
  /** The lowercase SHA-256 hex digest of the secret (the part of the plaintext after the `|`). */
  tokenHash: string
  /** The abilities granted to the token; `['*']` grants everything. */
  abilities: string[]
  /** The primary key of the owning model (`tokenable_id`), if the token belongs to one. */
  tokenableId?: string | number
  /** The type/morph name of the owning model (`tokenable_type`), if the token belongs to one. */
  tokenableType?: string
  /** Epoch milliseconds when the token was last used to authenticate, if ever. */
  lastUsedAt?: number
  /** Epoch milliseconds when the token expires; absent means it never expires. */
  expiresAt?: number
  /** Epoch milliseconds when the token was created. */
  createdAt: number
}

/**
 * A personal access token record. Construct directly from attributes, or via
 * {@link PersonalAccessToken.from}. Behaviour ({@link can}/{@link cant}/{@link isExpired}) lives
 * here; persistence lives behind a `TokenStore`.
 */
export class PersonalAccessToken implements PersonalAccessTokenAttributes {
  /** @see PersonalAccessTokenAttributes.id */
  readonly id: string
  /** @see PersonalAccessTokenAttributes.name */
  readonly name: string
  /** @see PersonalAccessTokenAttributes.tokenHash */
  readonly tokenHash: string
  /** @see PersonalAccessTokenAttributes.abilities */
  readonly abilities: string[]
  /** @see PersonalAccessTokenAttributes.tokenableId */
  readonly tokenableId?: string | number
  /** @see PersonalAccessTokenAttributes.tokenableType */
  readonly tokenableType?: string
  /** @see PersonalAccessTokenAttributes.lastUsedAt — mutable: refreshed by the guard on auth. */
  lastUsedAt?: number
  /** @see PersonalAccessTokenAttributes.expiresAt */
  readonly expiresAt?: number
  /** @see PersonalAccessTokenAttributes.createdAt */
  readonly createdAt: number

  constructor(attributes: PersonalAccessTokenAttributes) {
    this.id = attributes.id
    this.name = attributes.name
    this.tokenHash = attributes.tokenHash
    this.abilities = [...attributes.abilities]
    if (attributes.tokenableId !== undefined) this.tokenableId = attributes.tokenableId
    if (attributes.tokenableType !== undefined) this.tokenableType = attributes.tokenableType
    if (attributes.lastUsedAt !== undefined) this.lastUsedAt = attributes.lastUsedAt
    if (attributes.expiresAt !== undefined) this.expiresAt = attributes.expiresAt
    this.createdAt = attributes.createdAt
  }

  /** Build a token from a plain attributes object. The `PersonalAccessToken::make()` equivalent. */
  static from(attributes: PersonalAccessTokenAttributes): PersonalAccessToken {
    return new PersonalAccessToken(attributes)
  }

  /**
   * Whether the token is granted `ability`. The wildcard `'*'` ability grants everything; any
   * other ability must match an entry exactly. The Laravel Sanctum `tokenCan()` equivalent.
   */
  can(ability: string): boolean {
    return this.abilities.includes(WILDCARD_ABILITY) || this.abilities.includes(ability)
  }

  /** The negation of {@link can}. The Laravel Sanctum `tokenCant()` equivalent. */
  cant(ability: string): boolean {
    return !this.can(ability)
  }

  /** Whether the token has expired relative to `now` (epoch ms). Never-expiring tokens are false. */
  isExpired(now: number): boolean {
    return this.expiresAt !== undefined && this.expiresAt <= now
  }

  /** A plain snapshot of the record, omitting any unset optional fields. */
  toAttributes(): PersonalAccessTokenAttributes {
    const attributes: PersonalAccessTokenAttributes = {
      id: this.id,
      name: this.name,
      tokenHash: this.tokenHash,
      abilities: [...this.abilities],
      createdAt: this.createdAt,
    }
    if (this.tokenableId !== undefined) attributes.tokenableId = this.tokenableId
    if (this.tokenableType !== undefined) attributes.tokenableType = this.tokenableType
    if (this.lastUsedAt !== undefined) attributes.lastUsedAt = this.lastUsedAt
    if (this.expiresAt !== undefined) attributes.expiresAt = this.expiresAt
    return attributes
  }
}
