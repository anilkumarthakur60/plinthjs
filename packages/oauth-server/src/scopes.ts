/**
 * Scopes and OAuth error shapes - the scope registry and OAuth error types.
 *
 * A {@link ScopeRegistry} is the server-wide catalogue of scopes an application understands (the
 * defined scopes). Requested scopes are validated against BOTH this
 * registry (the scope must exist) and the client's own allowance ({@link Client.scopes}) before any
 * token is issued. The wildcard `'*'` means "every scope" and is always permitted.
 *
 * {@link OAuthError} is the single error type thrown across the package. It carries the
 * machine-readable `error` code and human `error_description` of RFC 6749 §5.2 so a transport layer
 * can serialise it straight to the spec's JSON body.
 */

/** The wildcard scope: grants every defined scope. */
export const WILDCARD_SCOPE = '*'

/**
 * The RFC 6749 / RFC 7636 error codes this server emits. A subset of the spec - the codes the
 * implemented grants can actually produce - kept as a union so callers can switch on them
 * exhaustively.
 */
export type OAuthErrorCode =
  | 'invalid_request'
  | 'invalid_client'
  | 'invalid_grant'
  | 'unauthorized_client'
  | 'unsupported_grant_type'
  | 'unsupported_response_type'
  | 'invalid_scope'
  | 'access_denied'
  | 'server_error'

/**
 * The HTTP status each error code maps to (RFC 6749 section 5.2 for the token endpoint):
 * `invalid_client` is 401, `access_denied` is 403, `server_error` is 500, the rest are 400.
 */
export const OAUTH_ERROR_STATUS: Readonly<Record<OAuthErrorCode, number>> = {
  invalid_request: 400,
  invalid_client: 401,
  invalid_grant: 400,
  unauthorized_client: 400,
  unsupported_grant_type: 400,
  unsupported_response_type: 400,
  invalid_scope: 400,
  access_denied: 403,
  server_error: 500,
}

/** The serialised shape of an {@link OAuthError} - the RFC 6749 §5.2 error response body. */
export interface OAuthErrorBody {
  /** The machine-readable error code. */
  error: OAuthErrorCode
  /** A human-readable description of what went wrong. */
  error_description: string
}

/**
 * The single error type thrown throughout the package. It is OAuth-shaped: {@link code} is the
 * RFC 6749 `error` field and the conventional `Error.message` doubles as `error_description`. Call
 * {@link toResponseBody} to get the exact `{ error, error_description }` JSON the spec mandates.
 */
export class OAuthError extends Error {
  /** The RFC 6749 `error` code. */
  readonly code: OAuthErrorCode
  /** The HTTP status to answer with (see {@link OAUTH_ERROR_STATUS}). */
  readonly status: number

  /**
   * @param code The RFC 6749 error code.
   * @param description The human-readable `error_description`; also used as the `Error.message`.
   */
  constructor(code: OAuthErrorCode, description: string) {
    super(description)
    this.name = 'OAuthError'
    this.code = code
    this.status = OAUTH_ERROR_STATUS[code]
  }

  /** The `error_description` field - an alias of {@link Error.message} for symmetry with the body. */
  get description(): string {
    return this.message
  }

  /** The RFC 6749 §5.2 JSON body for this error. */
  toResponseBody(): OAuthErrorBody {
    return { error: this.code, error_description: this.message }
  }

  /** `invalid_request` - the request is malformed or missing a required parameter. */
  static invalidRequest(description: string): OAuthError {
    return new OAuthError('invalid_request', description)
  }

  /** `invalid_client` - client authentication failed (unknown client or bad secret). */
  static invalidClient(description: string): OAuthError {
    return new OAuthError('invalid_client', description)
  }

  /** `invalid_grant` - the auth code / refresh token / credentials are invalid or expired. */
  static invalidGrant(description: string): OAuthError {
    return new OAuthError('invalid_grant', description)
  }

  /** `unauthorized_client` - the client may not use this grant type. */
  static unauthorizedClient(description: string): OAuthError {
    return new OAuthError('unauthorized_client', description)
  }

  /** `unsupported_grant_type` - the server does not implement the requested grant. */
  static unsupportedGrantType(description: string): OAuthError {
    return new OAuthError('unsupported_grant_type', description)
  }

  /** `unsupported_response_type` - the authorize endpoint does not support this response type. */
  static unsupportedResponseType(description: string): OAuthError {
    return new OAuthError('unsupported_response_type', description)
  }

  /** `invalid_scope` - a requested scope is unknown or not allowed for the client. */
  static invalidScope(description: string): OAuthError {
    return new OAuthError('invalid_scope', description)
  }

  /** `access_denied` - the resource owner refused the authorization request. */
  static accessDenied(description: string): OAuthError {
    return new OAuthError('access_denied', description)
  }
}

/** A single scope definition - its id and a human-readable description. */
export interface ScopeDefinition {
  /** The scope identifier requested by clients (e.g. `users:read`). */
  id: string
  /** A human-readable description shown on consent screens. */
  description: string
}

/**
 * The catalogue of scopes the server understands -
 * store. Scopes are registered with {@link define}, listed with {@link all}, and checked with
 * {@link has}. The wildcard `'*'` is implicitly known and need not be defined.
 */
export class ScopeRegistry {
  private readonly scopes = new Map<string, ScopeDefinition>()

  /** Seed the registry with an optional initial set of definitions. */
  constructor(initial?: Iterable<ScopeDefinition>) {
    if (initial !== undefined) {
      for (const scope of initial) this.scopes.set(scope.id, scope)
    }
  }

  /**
   * Register a scope (insert or replace by id) and return `this` for chaining. `description`
   * defaults to the id when omitted.
   */
  define(id: string, description?: string): this {
    this.scopes.set(id, { id, description: description ?? id })
    return this
  }

  /** Whether `scope` is known - always true for the wildcard `'*'`. */
  has(scope: string): boolean {
    return scope === WILDCARD_SCOPE || this.scopes.has(scope)
  }

  /** Look a scope definition up by id, or `undefined` if it is not defined. */
  get(id: string): ScopeDefinition | undefined {
    return this.scopes.get(id)
  }

  /** Every defined scope, in insertion order. The wildcard is not included. */
  all(): ScopeDefinition[] {
    return [...this.scopes.values()]
  }

  /** The ids of every defined scope. */
  ids(): string[] {
    return [...this.scopes.keys()]
  }

  /** The number of defined scopes. */
  get size(): number {
    return this.scopes.size
  }
}

/**
 * Validate a set of requested scopes against the registry and a client's allowance, returning the
 * resolved scope list to grant. Throws {@link OAuthError} `invalid_scope` if any requested scope is
 * unknown to `registry` or not permitted for `allowed`.
 *
 * Resolution rules :
 * - No requested scopes → grant the client's full allowance ({@link allowed}).
 * - The wildcard `'*'` may only be requested if the client itself is allowed `'*'`; it resolves to
 *   the wildcard.
 * - Otherwise every requested scope must be (a) defined in `registry` and (b) either in `allowed`
 *   or covered by a `'*'` in `allowed`.
 *
 * @param requested The scopes the client asked for (may be empty).
 * @param allowed The scopes the client is permitted ({@link Client.scopes}); `['*']` allows all.
 * @param registry The server-wide scope catalogue.
 */
export function resolveScopes(
  requested: readonly string[],
  allowed: readonly string[],
  registry: ScopeRegistry,
): string[] {
  const clientAllowsAll = allowed.includes(WILDCARD_SCOPE)

  if (requested.length === 0) {
    return [...allowed]
  }

  if (requested.includes(WILDCARD_SCOPE)) {
    if (requested.length !== 1) {
      throw OAuthError.invalidScope('The wildcard scope cannot be combined with other scopes.')
    }
    if (!clientAllowsAll) {
      throw OAuthError.invalidScope('The client is not permitted the wildcard scope.')
    }
    return [WILDCARD_SCOPE]
  }

  for (const scope of requested) {
    if (!registry.has(scope)) {
      throw OAuthError.invalidScope(`The requested scope "${scope}" is invalid.`)
    }
    if (!clientAllowsAll && !allowed.includes(scope)) {
      throw OAuthError.invalidScope(
        `The requested scope "${scope}" is not permitted for this client.`,
      )
    }
  }

  return [...requested]
}
