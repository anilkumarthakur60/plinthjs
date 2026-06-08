/**
 * OAuth clients — the Laravel Passport `Client` model and repository equivalents.
 *
 * A {@link Client} is a registered consumer of the authorization server: a first-party SPA, a
 * mobile app, a third-party integration, or a machine. Confidential clients ({@link Client.confidential})
 * hold a secret and must authenticate it; public clients (e.g. SPAs/native apps using PKCE) do not.
 *
 * SECRET STORAGE: the plaintext secret is NEVER stored — only its SHA-256 hash
 * ({@link Client.secretHash}). {@link Client.verifySecret} compares a presented secret against that
 * hash in CONSTANT TIME ({@link timingSafeEqual}, length-guarded so unequal lengths neither throw
 * nor leak timing). SHA-256 (not a slow KDF) is appropriate because client secrets are issued as
 * high-entropy random strings, not user-chosen passwords.
 */
import { createHash, timingSafeEqual } from 'node:crypto'

/** Hash a client secret with SHA-256, returning the lowercase hex digest stored at rest. */
export function hashClientSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

/**
 * Constant-time equality of two hex digest strings. Returns `false` immediately when the lengths
 * differ (so `timingSafeEqual`, which throws on unequal-length buffers, is never reached) and
 * otherwise compares the bytes without short-circuiting.
 */
export function hashesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

/** The persisted shape of an OAuth client — the columns of Passport's `oauth_clients` table. */
export interface ClientAttributes {
  /** The client id (the public `client_id`). */
  id: string
  /** A human-readable name shown on consent screens. */
  name: string
  /**
   * The SHA-256 hex digest of the client secret, or `null` for a public (secret-less) client.
   * Omitted entirely when absent so the record round-trips under `exactOptionalPropertyTypes`.
   */
  secretHash?: string | null
  /** The whitelist of redirect URIs the client may use; exact-match required at authorize time. */
  redirectUris: string[]
  /** The grant types the client is permitted to use (e.g. `authorization_code`, `refresh_token`). */
  grantTypes: string[]
  /** The scopes the client may request; `['*']` allows every defined scope. */
  scopes: string[]
  /** Whether the client is confidential (holds and must present a secret). */
  confidential: boolean
  /** Whether the client has been revoked; a revoked client may not obtain tokens. */
  revoked?: boolean
}

/**
 * A registered OAuth client. Behaviour ({@link verifySecret}, {@link allowsGrant},
 * {@link allowsRedirectUri}) lives here; persistence lives behind a {@link ClientStore}.
 */
export class Client implements ClientAttributes {
  /** @see ClientAttributes.id */
  readonly id: string
  /** @see ClientAttributes.name */
  readonly name: string
  /** @see ClientAttributes.secretHash */
  readonly secretHash: string | null
  /** @see ClientAttributes.redirectUris */
  readonly redirectUris: string[]
  /** @see ClientAttributes.grantTypes */
  readonly grantTypes: string[]
  /** @see ClientAttributes.scopes */
  readonly scopes: string[]
  /** @see ClientAttributes.confidential */
  readonly confidential: boolean
  /** @see ClientAttributes.revoked */
  readonly revoked: boolean

  constructor(attributes: ClientAttributes) {
    this.id = attributes.id
    this.name = attributes.name
    this.secretHash = attributes.secretHash ?? null
    this.redirectUris = [...attributes.redirectUris]
    this.grantTypes = [...attributes.grantTypes]
    this.scopes = [...attributes.scopes]
    this.confidential = attributes.confidential
    this.revoked = attributes.revoked ?? false
  }

  /** Build a client from a plain attributes object. The `Client::make()` equivalent. */
  static from(attributes: ClientAttributes): Client {
    return new Client(attributes)
  }

  /**
   * Whether `secret` matches this client's stored hash, compared in CONSTANT TIME. Always `false`
   * for a public client (one with no stored secret) — such a client authenticates via PKCE, not a
   * secret. The Passport secret-verification equivalent.
   */
  verifySecret(secret: string): boolean {
    if (this.secretHash === null) return false
    return hashesMatch(hashClientSecret(secret), this.secretHash)
  }

  /** Whether the client is permitted to use `grantType`. */
  allowsGrant(grantType: string): boolean {
    return this.grantTypes.includes(grantType)
  }

  /** Whether `redirectUri` is in the client's whitelist (exact string match, as Passport requires). */
  allowsRedirectUri(redirectUri: string): boolean {
    return this.redirectUris.includes(redirectUri)
  }

  /**
   * The redirect URI to use when the request omits one: the client's sole registered URI, or
   * `undefined` if it has zero or more than one (in which case the request must specify one).
   */
  defaultRedirectUri(): string | undefined {
    return this.redirectUris.length === 1 ? this.redirectUris[0] : undefined
  }

  /** A plain snapshot of the record, omitting any unset optional fields. */
  toAttributes(): ClientAttributes {
    const attributes: ClientAttributes = {
      id: this.id,
      name: this.name,
      redirectUris: [...this.redirectUris],
      grantTypes: [...this.grantTypes],
      scopes: [...this.scopes],
      confidential: this.confidential,
      revoked: this.revoked,
    }
    if (this.secretHash !== null) attributes.secretHash = this.secretHash
    return attributes
  }
}

/**
 * The persistence seam for clients — the Passport `ClientRepository` equivalent. Lookups are by
 * `client_id`. {@link ArrayClientStore} ships an in-memory implementation.
 */
export interface ClientStore {
  /** Find a client by id, or `undefined` if none is stored. */
  find(id: string): Client | undefined
  /** Persist (insert or replace) a client, keyed by its id. */
  save(client: Client): void
  /** Delete the client with the given id, if present. */
  delete(id: string): void
  /** Every stored client. */
  all(): Client[]
}

/**
 * Free-function form of {@link ClientStore.find}: look a client up by id, or `undefined`. Exists so
 * callers can read a store without tripping `unicorn/no-array-callback-reference`, which cannot tell
 * a repository's `.find(id)` apart from `Array.prototype.find` (the collision is resolved here once).
 */
export function findClient(store: ClientStore, id: string): Client | undefined {
  // eslint-disable-next-line unicorn/no-array-callback-reference -- repository lookup, not Array#find
  return store.find(id)
}

/**
 * An in-memory {@link ClientStore} backed by a `Map`. Not persistent across processes — intended for
 * tests, fixtures, and short-lived use. Real persistence is implemented by the application.
 */
export class ArrayClientStore implements ClientStore {
  private readonly clients = new Map<string, Client>()

  /** Seed the store with an optional initial set of clients. */
  constructor(initial?: Iterable<Client>) {
    if (initial !== undefined) {
      for (const client of initial) this.clients.set(client.id, client)
    }
  }

  find(id: string): Client | undefined {
    return this.clients.get(id)
  }

  save(client: Client): void {
    this.clients.set(client.id, client)
  }

  delete(id: string): void {
    this.clients.delete(id)
  }

  all(): Client[] {
    return [...this.clients.values()]
  }

  /** Remove every stored client. Convenience for resetting between tests. */
  flush(): void {
    this.clients.clear()
  }

  /** The number of stored clients. */
  get size(): number {
    return this.clients.size
  }
}
