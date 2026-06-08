/**
 * Tokens and authorization codes — the Laravel Passport `Token`, `RefreshToken`, and `AuthCode`
 * model and repository equivalents.
 *
 * TOKEN SCHEME (deliberately OPAQUE, not JWT — to stay dependency-free): every issued credential is
 * a high-entropy random secret. Its PLAINTEXT is `${id}.${secret}` and is returned EXACTLY ONCE; at
 * rest only `sha256(secret)` is stored ({@link hashTokenSecret}). On presentation the id locates the
 * record and the secret is verified against the hash in constant time. This mirrors how Sanctum
 * stores personal access tokens, and unlike a JWT it requires no signing library — but it also means
 * tokens are only meaningful to THIS server (no offline verification), which is the documented
 * trade-off for zero dependencies.
 *
 * The `.` separator is used (not Sanctum's `|`) so values are URL-safe with no escaping. Access and
 * refresh tokens, and authorization codes, all use the same opaque scheme.
 */
import { createHash, randomBytes } from 'node:crypto'

/** The separator between the id and the secret in a plaintext token value. */
export const TOKEN_SEPARATOR = '.'

/** Number of random bytes in a token secret; 40 bytes → a high-entropy URL-safe value. */
const SECRET_BYTES = 40

/**
 * Hash a token/code secret with SHA-256, returning the lowercase hex digest stored at rest. The
 * canonical hashing rule, shared by issuance and verification so the two can never drift. The secret
 * is high-entropy random, so a fast hash (not a slow KDF) is correct here.
 */
export function hashTokenSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

/** Generate a fresh high-entropy secret as a URL-safe base64url string. */
export function generateTokenSecret(): string {
  return randomBytes(SECRET_BYTES).toString('base64url')
}

/**
 * Split a plaintext token value into its `{ id, secret }` parts, or `null` if it is not in the
 * `id.secret` form. The id is everything before the first `.`; the secret is everything after.
 * Empty id or empty secret yields `null`.
 */
export function parseTokenValue(value: string): { id: string; secret: string } | null {
  const index = value.indexOf(TOKEN_SEPARATOR)
  if (index <= 0) return null
  const id = value.slice(0, index)
  const secret = value.slice(index + 1)
  if (secret.length === 0) return null
  return { id, secret }
}

/** Assemble the one-time plaintext value for a record id and its secret. */
export function formatTokenValue(id: string, secret: string): string {
  return `${id}${TOKEN_SEPARATOR}${secret}`
}

// ── Access tokens ─────────────────────────────────────────────────────────────

/** The persisted shape of an access token — the columns of Passport's `oauth_access_tokens` table. */
export interface AccessTokenAttributes {
  /** The token id (the part before the `.` in the plaintext, used to look the record up). */
  id: string
  /** The SHA-256 hex digest of the token secret. */
  secretHash: string
  /** The owning client's id. */
  clientId: string
  /** The resource owner's user id, or omitted for a client-credentials token (no user). */
  userId?: string
  /** The scopes granted to the token; `['*']` grants every defined scope. */
  scopes: string[]
  /** Epoch milliseconds when the token expires. */
  expiresAt: number
  /** Whether the token has been revoked. */
  revoked?: boolean
  /** Epoch milliseconds when the token was created. */
  createdAt: number
}

/**
 * An access token record — bearer credential for a protected API. Behaviour
 * ({@link can}/{@link cant}/{@link isExpired}/{@link isActive}) lives here; persistence lives behind
 * a {@link TokenStore}.
 */
export class AccessToken implements AccessTokenAttributes {
  /** @see AccessTokenAttributes.id */
  readonly id: string
  /** @see AccessTokenAttributes.secretHash */
  readonly secretHash: string
  /** @see AccessTokenAttributes.clientId */
  readonly clientId: string
  /** @see AccessTokenAttributes.userId */
  readonly userId?: string
  /** @see AccessTokenAttributes.scopes */
  readonly scopes: string[]
  /** @see AccessTokenAttributes.expiresAt */
  readonly expiresAt: number
  /** @see AccessTokenAttributes.revoked — mutable: set when the token is revoked. */
  revoked: boolean
  /** @see AccessTokenAttributes.createdAt */
  readonly createdAt: number

  constructor(attributes: AccessTokenAttributes) {
    this.id = attributes.id
    this.secretHash = attributes.secretHash
    this.clientId = attributes.clientId
    if (attributes.userId !== undefined) this.userId = attributes.userId
    this.scopes = [...attributes.scopes]
    this.expiresAt = attributes.expiresAt
    this.revoked = attributes.revoked ?? false
    this.createdAt = attributes.createdAt
  }

  /** Build an access token from a plain attributes object. */
  static from(attributes: AccessTokenAttributes): AccessToken {
    return new AccessToken(attributes)
  }

  /**
   * Whether the token is granted `scope`. The wildcard `'*'` grants every scope; any other scope
   * must match an entry exactly. The Passport `tokenCan()` equivalent.
   */
  can(scope: string): boolean {
    return this.scopes.includes('*') || this.scopes.includes(scope)
  }

  /** The negation of {@link can}. */
  cant(scope: string): boolean {
    return !this.can(scope)
  }

  /** Whether the token has expired relative to `now` (epoch ms). */
  isExpired(now: number): boolean {
    return this.expiresAt <= now
  }

  /** Whether the token is neither revoked nor expired at `now` (epoch ms). */
  isActive(now: number): boolean {
    return !this.revoked && !this.isExpired(now)
  }

  /** A plain snapshot of the record, omitting any unset optional fields. */
  toAttributes(): AccessTokenAttributes {
    const attributes: AccessTokenAttributes = {
      id: this.id,
      secretHash: this.secretHash,
      clientId: this.clientId,
      scopes: [...this.scopes],
      expiresAt: this.expiresAt,
      revoked: this.revoked,
      createdAt: this.createdAt,
    }
    if (this.userId !== undefined) attributes.userId = this.userId
    return attributes
  }
}

// ── Refresh tokens ────────────────────────────────────────────────────────────

/** The persisted shape of a refresh token — the columns of Passport's `oauth_refresh_tokens`. */
export interface RefreshTokenAttributes {
  /** The refresh token id (the part before the `.` in the plaintext). */
  id: string
  /** The SHA-256 hex digest of the refresh token secret. */
  secretHash: string
  /** The id of the access token this refresh token is paired with. */
  accessTokenId: string
  /** Epoch milliseconds when the refresh token expires. */
  expiresAt: number
  /** Whether the refresh token has been revoked (e.g. after rotation). */
  revoked?: boolean
  /** Epoch milliseconds when the refresh token was created. */
  createdAt: number
}

/**
 * A refresh token record — exchanged for a fresh access/refresh pair. Persistence lives behind a
 * {@link RefreshTokenStore}.
 */
export class RefreshToken implements RefreshTokenAttributes {
  /** @see RefreshTokenAttributes.id */
  readonly id: string
  /** @see RefreshTokenAttributes.secretHash */
  readonly secretHash: string
  /** @see RefreshTokenAttributes.accessTokenId */
  readonly accessTokenId: string
  /** @see RefreshTokenAttributes.expiresAt */
  readonly expiresAt: number
  /** @see RefreshTokenAttributes.revoked — mutable: set when rotated or revoked. */
  revoked: boolean
  /** @see RefreshTokenAttributes.createdAt */
  readonly createdAt: number

  constructor(attributes: RefreshTokenAttributes) {
    this.id = attributes.id
    this.secretHash = attributes.secretHash
    this.accessTokenId = attributes.accessTokenId
    this.expiresAt = attributes.expiresAt
    this.revoked = attributes.revoked ?? false
    this.createdAt = attributes.createdAt
  }

  /** Build a refresh token from a plain attributes object. */
  static from(attributes: RefreshTokenAttributes): RefreshToken {
    return new RefreshToken(attributes)
  }

  /** Whether the refresh token has expired relative to `now` (epoch ms). */
  isExpired(now: number): boolean {
    return this.expiresAt <= now
  }

  /** Whether the refresh token is neither revoked nor expired at `now` (epoch ms). */
  isActive(now: number): boolean {
    return !this.revoked && !this.isExpired(now)
  }

  /** A plain snapshot of the record. */
  toAttributes(): RefreshTokenAttributes {
    return {
      id: this.id,
      secretHash: this.secretHash,
      accessTokenId: this.accessTokenId,
      expiresAt: this.expiresAt,
      revoked: this.revoked,
      createdAt: this.createdAt,
    }
  }
}

// ── Authorization codes ───────────────────────────────────────────────────────

/** The persisted shape of an authorization code — the columns of Passport's `oauth_auth_codes`. */
export interface AuthCodeAttributes {
  /** The auth code id (the part before the `.` in the plaintext). */
  id: string
  /** The SHA-256 hex digest of the auth code secret. */
  secretHash: string
  /** The owning client's id. */
  clientId: string
  /** The resource owner's user id who approved the request. */
  userId: string
  /** The redirect URI the code was bound to; the token request must present the same one. */
  redirectUri: string
  /** The scopes the user approved. */
  scopes: string[]
  /**
   * The PKCE code challenge (RFC 7636), or omitted when the request used no PKCE. Always the S256
   * transform — the base64url SHA-256 of the verifier.
   */
  codeChallenge?: string
  /** Epoch milliseconds when the code expires (codes are short-lived). */
  expiresAt: number
  /** Whether the code has been consumed/revoked (codes are single-use). */
  revoked?: boolean
  /** Epoch milliseconds when the code was created. */
  createdAt: number
}

/**
 * An authorization code record — the single-use, short-lived code issued by the authorize step and
 * exchanged for tokens by the `authorization_code` grant. Persistence lives behind an
 * {@link AuthCodeStore}.
 */
export class AuthCode implements AuthCodeAttributes {
  /** @see AuthCodeAttributes.id */
  readonly id: string
  /** @see AuthCodeAttributes.secretHash */
  readonly secretHash: string
  /** @see AuthCodeAttributes.clientId */
  readonly clientId: string
  /** @see AuthCodeAttributes.userId */
  readonly userId: string
  /** @see AuthCodeAttributes.redirectUri */
  readonly redirectUri: string
  /** @see AuthCodeAttributes.scopes */
  readonly scopes: string[]
  /** @see AuthCodeAttributes.codeChallenge */
  readonly codeChallenge?: string
  /** @see AuthCodeAttributes.expiresAt */
  readonly expiresAt: number
  /** @see AuthCodeAttributes.revoked — mutable: set when the code is consumed. */
  revoked: boolean
  /** @see AuthCodeAttributes.createdAt */
  readonly createdAt: number

  constructor(attributes: AuthCodeAttributes) {
    this.id = attributes.id
    this.secretHash = attributes.secretHash
    this.clientId = attributes.clientId
    this.userId = attributes.userId
    this.redirectUri = attributes.redirectUri
    this.scopes = [...attributes.scopes]
    if (attributes.codeChallenge !== undefined) this.codeChallenge = attributes.codeChallenge
    this.expiresAt = attributes.expiresAt
    this.revoked = attributes.revoked ?? false
    this.createdAt = attributes.createdAt
  }

  /** Build an auth code from a plain attributes object. */
  static from(attributes: AuthCodeAttributes): AuthCode {
    return new AuthCode(attributes)
  }

  /** Whether the code has expired relative to `now` (epoch ms). */
  isExpired(now: number): boolean {
    return this.expiresAt <= now
  }

  /** Whether the code is neither consumed nor expired at `now` (epoch ms). */
  isActive(now: number): boolean {
    return !this.revoked && !this.isExpired(now)
  }

  /** A plain snapshot of the record, omitting any unset optional fields. */
  toAttributes(): AuthCodeAttributes {
    const attributes: AuthCodeAttributes = {
      id: this.id,
      secretHash: this.secretHash,
      clientId: this.clientId,
      userId: this.userId,
      redirectUri: this.redirectUri,
      scopes: [...this.scopes],
      expiresAt: this.expiresAt,
      revoked: this.revoked,
      createdAt: this.createdAt,
    }
    if (this.codeChallenge !== undefined) attributes.codeChallenge = this.codeChallenge
    return attributes
  }
}

// ── Stores ────────────────────────────────────────────────────────────────────

/** The persistence seam for access tokens — the Passport `TokenRepository` equivalent. */
export interface TokenStore {
  /** Find an access token by id, or `undefined`. */
  find(id: string): AccessToken | undefined
  /** Persist (insert or replace) an access token. */
  save(token: AccessToken): void
  /** Delete the access token with the given id, if present. */
  delete(id: string): void
  /** Every stored access token. */
  all(): AccessToken[]
}

/** The persistence seam for refresh tokens. */
export interface RefreshTokenStore {
  /** Find a refresh token by id, or `undefined`. */
  find(id: string): RefreshToken | undefined
  /** Persist (insert or replace) a refresh token. */
  save(token: RefreshToken): void
  /** Delete the refresh token with the given id, if present. */
  delete(id: string): void
  /** Every stored refresh token. */
  all(): RefreshToken[]
}

/** The persistence seam for authorization codes. */
export interface AuthCodeStore {
  /** Find an auth code by id, or `undefined`. */
  find(id: string): AuthCode | undefined
  /** Persist (insert or replace) an auth code. */
  save(code: AuthCode): void
  /** Delete the auth code with the given id, if present. */
  delete(id: string): void
  /** Every stored auth code. */
  all(): AuthCode[]
}

/**
 * Free-function form of {@link TokenStore.find}. Exists so callers can read a store without tripping
 * `unicorn/no-array-callback-reference` (a repository `.find(id)` is not `Array#find`).
 */
export function findAccessToken(store: TokenStore, id: string): AccessToken | undefined {
  // eslint-disable-next-line unicorn/no-array-callback-reference -- repository lookup, not Array#find
  return store.find(id)
}

/** Free-function form of {@link RefreshTokenStore.find}; see {@link findAccessToken}. */
export function findRefreshToken(store: RefreshTokenStore, id: string): RefreshToken | undefined {
  // eslint-disable-next-line unicorn/no-array-callback-reference -- repository lookup, not Array#find
  return store.find(id)
}

/** Free-function form of {@link AuthCodeStore.find}; see {@link findAccessToken}. */
export function findAuthCode(store: AuthCodeStore, id: string): AuthCode | undefined {
  // eslint-disable-next-line unicorn/no-array-callback-reference -- repository lookup, not Array#find
  return store.find(id)
}

/** An in-memory {@link TokenStore} backed by a `Map`. For tests, fixtures, and short-lived use. */
export class ArrayTokenStore implements TokenStore {
  private readonly tokens = new Map<string, AccessToken>()

  /** Seed the store with an optional initial set of access tokens. */
  constructor(initial?: Iterable<AccessToken>) {
    if (initial !== undefined) {
      for (const token of initial) this.tokens.set(token.id, token)
    }
  }

  find(id: string): AccessToken | undefined {
    return this.tokens.get(id)
  }

  save(token: AccessToken): void {
    this.tokens.set(token.id, token)
  }

  delete(id: string): void {
    this.tokens.delete(id)
  }

  all(): AccessToken[] {
    return [...this.tokens.values()]
  }

  /** Remove every stored token. */
  flush(): void {
    this.tokens.clear()
  }

  /** The number of stored tokens. */
  get size(): number {
    return this.tokens.size
  }
}

/** An in-memory {@link RefreshTokenStore} backed by a `Map`. */
export class ArrayRefreshTokenStore implements RefreshTokenStore {
  private readonly tokens = new Map<string, RefreshToken>()

  /** Seed the store with an optional initial set of refresh tokens. */
  constructor(initial?: Iterable<RefreshToken>) {
    if (initial !== undefined) {
      for (const token of initial) this.tokens.set(token.id, token)
    }
  }

  find(id: string): RefreshToken | undefined {
    return this.tokens.get(id)
  }

  save(token: RefreshToken): void {
    this.tokens.set(token.id, token)
  }

  delete(id: string): void {
    this.tokens.delete(id)
  }

  all(): RefreshToken[] {
    return [...this.tokens.values()]
  }

  /** Remove every stored refresh token. */
  flush(): void {
    this.tokens.clear()
  }

  /** The number of stored refresh tokens. */
  get size(): number {
    return this.tokens.size
  }
}

/** An in-memory {@link AuthCodeStore} backed by a `Map`. */
export class ArrayAuthCodeStore implements AuthCodeStore {
  private readonly codes = new Map<string, AuthCode>()

  /** Seed the store with an optional initial set of auth codes. */
  constructor(initial?: Iterable<AuthCode>) {
    if (initial !== undefined) {
      for (const code of initial) this.codes.set(code.id, code)
    }
  }

  find(id: string): AuthCode | undefined {
    return this.codes.get(id)
  }

  save(code: AuthCode): void {
    this.codes.set(code.id, code)
  }

  delete(id: string): void {
    this.codes.delete(id)
  }

  all(): AuthCode[] {
    return [...this.codes.values()]
  }

  /** Remove every stored auth code. */
  flush(): void {
    this.codes.clear()
  }

  /** The number of stored auth codes. */
  get size(): number {
    return this.codes.size
  }
}
