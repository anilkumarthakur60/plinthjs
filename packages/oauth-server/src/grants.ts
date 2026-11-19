/**
 * Grants - the four OAuth2 flows, each a standard grant type. A grant validates a token request and issues the resulting tokens:
 *
 * - {@link AuthorizationCodeGrant} (with mandatory-capable PKCE S256): a two-step flow. The
 *   authorize step ({@link AuthorizationCodeGrant.issueAuthCode}) binds a single-use code to the
 *   client, redirect URI, scopes, PKCE challenge, and user. The token step
 *   ({@link AuthorizationCodeGrant.exchangeAuthCode}) re-validates all of those plus the
 *   `code_verifier`, then issues an access+refresh pair and CONSUMES the code.
 * - {@link ClientCredentialsGrant}: client-only; issues an access token with no user and no refresh.
 * - {@link RefreshTokenGrant}: validates a refresh token and ROTATES it - the old access+refresh are
 *   revoked and a fresh pair is issued.
 * - {@link PasswordGrant}: validates the client and a `(username, password) => userId | null` seam.
 *
 * All time math uses an injected clock; all id/secret generation uses injected seams; all
 * persistence is via the token/code/client stores. Errors are thrown as {@link OAuthError}.
 */
import { createHash, timingSafeEqual } from 'node:crypto'

import { findClient } from './client'
import { OAuthError, resolveScopes } from './scopes'
import {
  AccessToken,
  AuthCode,
  RefreshToken,
  findAccessToken,
  findAuthCode,
  findRefreshToken,
  formatTokenValue,
  generateTokenSecret,
  hashTokenSecret,
  parseTokenValue,
} from './tokens'

import type { Client, ClientStore } from './client'
import type { ScopeRegistry } from './scopes'
import type {
  AccessTokenAttributes,
  AuthCodeAttributes,
  AuthCodeStore,
  RefreshTokenStore,
  TokenStore,
} from './tokens'

/** Grant type identifiers, matching the OAuth2 `grant_type` parameter values. */
export const GRANT_AUTHORIZATION_CODE = 'authorization_code'
/** @see GRANT_AUTHORIZATION_CODE */
export const GRANT_CLIENT_CREDENTIALS = 'client_credentials'
/** @see GRANT_AUTHORIZATION_CODE */
export const GRANT_REFRESH_TOKEN = 'refresh_token'
/** @see GRANT_AUTHORIZATION_CODE */
export const GRANT_PASSWORD = 'password'

/** One second in milliseconds - the unit TTL config is expressed in. */
const SECOND_MS = 1000

/** Default access-token lifetime: one hour. */
const DEFAULT_ACCESS_TTL_SECONDS = 60 * 60
/** Default refresh-token lifetime: 30 days. */
const DEFAULT_REFRESH_TTL_SECONDS = 60 * 60 * 24 * 30
/** Default authorization-code lifetime: 10 minutes (codes are short-lived). */
const DEFAULT_AUTH_CODE_TTL_SECONDS = 60 * 10

/**
 * Constant-time equality of two strings. Returns `false` immediately on a length mismatch (so
 * `timingSafeEqual`, which throws on unequal lengths, is never reached) and otherwise compares bytes
 * without short-circuiting. Used for PKCE challenge comparison.
 */
function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

/**
 * The PKCE S256 transform (RFC 7636 §4.2): `base64url(sha256(verifier))`. The single definition of
 * the rule, used to derive a challenge from a verifier when validating the token step.
 */
export function deriveCodeChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

/** Lifetimes (in SECONDS) for the credentials a grant issues; all optional. */
export interface GrantTtlConfig {
  /** Access-token lifetime in seconds. Defaults to one hour. */
  accessTokenTtlSeconds?: number
  /** Refresh-token lifetime in seconds. Defaults to 30 days. */
  refreshTokenTtlSeconds?: number
  /** Authorization-code lifetime in seconds. Defaults to 10 minutes. */
  authCodeTtlSeconds?: number
}

/** Deterministic seams shared by every grant - a clock and id/secret generators. */
export interface GrantSeams {
  /** Returns the current time in epoch ms; defaults to `Date.now`. Injectable for tests. */
  now?: () => number
  /** Id generator for token/code records; defaults to a random id. Injectable for tests. */
  generateId?: () => string
  /** Secret generator for token/code values; defaults to 40 random bytes. Injectable for tests. */
  generateSecret?: () => string
}

/** Everything a grant needs to operate: stores, the scope registry, TTLs, and seams. */
export interface GrantDependencies {
  /** The client repository. */
  clients: ClientStore
  /** The access-token repository. */
  tokens: TokenStore
  /** The refresh-token repository. */
  refreshTokens: RefreshTokenStore
  /** The authorization-code repository. */
  authCodes: AuthCodeStore
  /** The server-wide scope catalogue. */
  scopes: ScopeRegistry
  /** Token/code lifetimes; omitted fields fall back to the defaults. */
  ttl?: GrantTtlConfig
  /** Deterministic clock/id/secret seams; omitted fields fall back to runtime defaults. */
  seams?: GrantSeams
}

/**
 * The result of issuing tokens - the RFC 6749 §5.1 token response, plus the persisted record. The
 * plaintext {@link accessToken} (and {@link refreshToken}, when present) are returned EXACTLY ONCE;
 * they are not recoverable from the stored records, which hold only hashes.
 */
export interface IssuedTokens {
  /** Always `Bearer`. */
  tokenType: 'Bearer'
  /** The one-time plaintext access-token value (`id.secret`). */
  accessToken: string
  /** The one-time plaintext refresh-token value, omitted for grants that issue none. */
  refreshToken?: string
  /** Seconds until the access token expires, from the moment of issue. */
  expiresIn: number
  /** The scopes granted, space-delimited (RFC 6749 `scope`). */
  scope: string
  /** The persisted access-token record (hash only). */
  accessTokenRecord: AccessToken
}

/** A plaintext credential value paired with the secret used to build it. */
interface MintedSecret {
  id: string
  secret: string
  value: string
}

/**
 * The base for all grants: holds the shared dependencies and the resolved seams/TTLs, and provides
 * the common minting helpers. Each concrete grant adds its own `validate`/issue method(s).
 */
abstract class Grant {
  protected readonly clients: ClientStore
  protected readonly tokens: TokenStore
  protected readonly refreshTokens: RefreshTokenStore
  protected readonly authCodes: AuthCodeStore
  protected readonly scopes: ScopeRegistry
  protected readonly accessTtlSeconds: number
  protected readonly refreshTtlSeconds: number
  protected readonly authCodeTtlSeconds: number

  private readonly now: () => number
  private readonly generateId: () => string
  private readonly generateSecret: () => string

  constructor(deps: GrantDependencies) {
    this.clients = deps.clients
    this.tokens = deps.tokens
    this.refreshTokens = deps.refreshTokens
    this.authCodes = deps.authCodes
    this.scopes = deps.scopes
    this.accessTtlSeconds = deps.ttl?.accessTokenTtlSeconds ?? DEFAULT_ACCESS_TTL_SECONDS
    this.refreshTtlSeconds = deps.ttl?.refreshTokenTtlSeconds ?? DEFAULT_REFRESH_TTL_SECONDS
    this.authCodeTtlSeconds = deps.ttl?.authCodeTtlSeconds ?? DEFAULT_AUTH_CODE_TTL_SECONDS
    this.now = deps.seams?.now ?? Date.now
    this.generateId = deps.seams?.generateId ?? generateTokenSecret
    this.generateSecret = deps.seams?.generateSecret ?? generateTokenSecret
  }

  /** The current time in epoch ms, from the injected clock. */
  protected clock(): number {
    return this.now()
  }

  /** Mint a fresh `{ id, secret, value }`, where `value` is the one-time `id.secret` plaintext. */
  protected mint(): MintedSecret {
    const id = this.generateId()
    const secret = this.generateSecret()
    return { id, secret, value: formatTokenValue(id, secret) }
  }

  /**
   * Authenticate a client from the request: look it up, reject if unknown or revoked, verify the
   * grant is permitted, and (for confidential clients) verify the secret in constant time. Public
   * clients must NOT present a secret. Throws {@link OAuthError} on any failure.
   */
  protected async authenticateClient(
    clientId: string,
    secret: string | undefined,
    grant: string,
  ): Promise<Client> {
    const client = await findClient(this.clients, clientId)
    if (client === undefined || client.revoked) {
      throw OAuthError.invalidClient('Client authentication failed.')
    }
    if (!client.allowsGrant(grant)) {
      throw OAuthError.unauthorizedClient(`This client may not use the "${grant}" grant.`)
    }
    if (client.confidential) {
      if (secret === undefined || !client.verifySecret(secret)) {
        throw OAuthError.invalidClient('Client authentication failed.')
      }
    } else if (secret !== undefined && secret.length > 0) {
      throw OAuthError.invalidClient('A public client must not present a secret.')
    }
    return client
  }

  /**
   * Persist a fresh access token and return both the record and its one-time plaintext. `userId` is
   * omitted for client-credentials tokens.
   */
  protected async issueAccessToken(
    client: Client,
    scopes: string[],
    userId?: string,
  ): Promise<{ record: AccessToken; value: string }> {
    const issuedAt = this.clock()
    const minted = this.mint()
    const attributes: AccessTokenAttributes = {
      id: minted.id,
      secretHash: hashTokenSecret(minted.secret),
      clientId: client.id,
      scopes,
      expiresAt: issuedAt + this.accessTtlSeconds * SECOND_MS,
      createdAt: issuedAt,
    }
    if (userId !== undefined) attributes.userId = userId
    const record = new AccessToken(attributes)
    await this.tokens.save(record)
    return { record, value: minted.value }
  }

  /** Persist a fresh refresh token paired with `accessTokenId`, returning record and plaintext. */
  protected async issueRefreshToken(
    accessTokenId: string,
  ): Promise<{ record: RefreshToken; value: string }> {
    const issuedAt = this.clock()
    const minted = this.mint()
    const record = new RefreshToken({
      id: minted.id,
      secretHash: hashTokenSecret(minted.secret),
      accessTokenId,
      expiresAt: issuedAt + this.refreshTtlSeconds * SECOND_MS,
      createdAt: issuedAt,
    })
    await this.refreshTokens.save(record)
    return { record, value: minted.value }
  }

  /** Build an {@link IssuedTokens} response from an access record (+ optional refresh plaintext). */
  protected respond(record: AccessToken, accessValue: string, refreshValue?: string): IssuedTokens {
    const response: IssuedTokens = {
      tokenType: 'Bearer',
      accessToken: accessValue,
      expiresIn: Math.max(0, Math.floor((record.expiresAt - record.createdAt) / SECOND_MS)),
      scope: record.scopes.join(' '),
      accessTokenRecord: record,
    }
    if (refreshValue !== undefined) response.refreshToken = refreshValue
    return response
  }

  /** Issue an access+refresh pair for a user-bound grant and assemble the response. */
  protected async issueAccessAndRefresh(
    client: Client,
    scopes: string[],
    userId: string | undefined,
  ): Promise<IssuedTokens> {
    const access = await this.issueAccessToken(client, scopes, userId)
    const refresh = await this.issueRefreshToken(access.record.id)
    return this.respond(access.record, access.value, refresh.value)
  }
}

/** Split a space-delimited scope string into a scope list, dropping empties. */
function parseScopeString(scope: string | undefined): string[] {
  if (scope === undefined || scope.trim().length === 0) return []
  return scope.split(/\s+/).filter((s) => s.length > 0)
}

// ── Authorization code grant (with PKCE S256) ─────────────────────────────────

/** Parameters for the authorize step - issuing an auth code once the user has approved. */
export interface IssueAuthCodeParams {
  /** The requesting client's id. */
  clientId: string
  /** The redirect URI the code is bound to; must be one the client registered. */
  redirectUri: string
  /** The id of the user who approved the request. */
  userId: string
  /** The scopes the user approved (already resolved/validated). */
  scopes: string[]
  /** The PKCE code challenge (S256). Omit only for confidential clients not using PKCE. */
  codeChallenge?: string
}

/** Parameters for the token step - exchanging an auth code for tokens. */
export interface ExchangeAuthCodeParams {
  /** The plaintext authorization code returned to the client. */
  code: string
  /** The client id presenting the code. */
  clientId: string
  /** The client secret, for confidential clients. */
  clientSecret?: string
  /** The redirect URI; must exactly match the one the code was bound to. */
  redirectUri: string
  /** The PKCE code verifier; required when the code carries a challenge. */
  codeVerifier?: string
}

/**
 * The authorization code grant with PKCE (S256). The most common interactive flow: a code is issued
 * after user consent and exchanged for tokens, with PKCE protecting public clients against code
 * interception.
 */
export class AuthorizationCodeGrant extends Grant {
  /** The `grant_type` value this grant handles. */
  readonly grantType: string = GRANT_AUTHORIZATION_CODE

  /**
   * Issue a single-use authorization code bound to the client, redirect URI, scopes, PKCE challenge,
   * and user. Called by the authorize endpoint after the user approves. Returns the one-time
   * plaintext code (the stored record holds only its hash) and the record itself.
   */
  async issueAuthCode(params: IssueAuthCodeParams): Promise<{ code: string; record: AuthCode }> {
    const client = await findClient(this.clients, params.clientId)
    if (client === undefined || client.revoked) {
      throw OAuthError.invalidClient('Unknown client.')
    }
    if (!client.allowsRedirectUri(params.redirectUri)) {
      throw OAuthError.invalidRequest('The redirect URI is not registered for this client.')
    }

    const issuedAt = this.clock()
    const minted = this.mint()
    const attributes: AuthCodeAttributes = {
      id: minted.id,
      secretHash: hashTokenSecret(minted.secret),
      clientId: client.id,
      userId: params.userId,
      redirectUri: params.redirectUri,
      scopes: params.scopes,
      expiresAt: issuedAt + this.authCodeTtlSeconds * SECOND_MS,
      createdAt: issuedAt,
    }
    if (params.codeChallenge !== undefined) attributes.codeChallenge = params.codeChallenge
    const record = new AuthCode(attributes)
    await this.authCodes.save(record)
    return { code: minted.value, record }
  }

  /**
   * Exchange an authorization code for an access+refresh pair. Validates the code's secret
   * (constant-time), its client, redirect URI, expiry, and single-use state; enforces PKCE (S256)
   * when the code carries a challenge; then issues tokens and CONSUMES the code (marks it revoked).
   */
  async exchangeAuthCode(params: ExchangeAuthCodeParams): Promise<IssuedTokens> {
    const client = await this.authenticateClient(
      params.clientId,
      params.clientSecret,
      this.grantType,
    )

    const parsed = parseTokenValue(params.code)
    if (parsed === null) {
      throw OAuthError.invalidGrant('The authorization code is malformed.')
    }
    const code = await findAuthCode(this.authCodes, parsed.id)
    if (
      code === undefined ||
      !constantTimeEquals(hashTokenSecret(parsed.secret), code.secretHash)
    ) {
      throw OAuthError.invalidGrant('The authorization code is invalid.')
    }
    if (code.revoked) {
      throw OAuthError.invalidGrant('The authorization code has already been used.')
    }
    if (code.isExpired(this.clock())) {
      throw OAuthError.invalidGrant('The authorization code has expired.')
    }
    if (code.clientId !== client.id) {
      throw OAuthError.invalidGrant('The authorization code was issued to another client.')
    }
    if (code.redirectUri !== params.redirectUri) {
      throw OAuthError.invalidGrant('The redirect URI does not match the authorization request.')
    }

    this.verifyPkce(code.codeChallenge, params.codeVerifier)

    // Consume the code BEFORE issuing tokens so it can never be replayed.
    code.revoked = true
    await this.authCodes.save(code)

    return await this.issueAccessAndRefresh(client, code.scopes, code.userId)
  }

  /**
   * Enforce PKCE: if the code carries an S256 challenge, a verifier is required and its S256
   * transform must match (constant-time). If the code carries no challenge, no verifier may be sent.
   */
  private verifyPkce(challenge: string | undefined, verifier: string | undefined): void {
    if (challenge === undefined) {
      if (verifier !== undefined) {
        throw OAuthError.invalidRequest('No PKCE was requested, so no code_verifier is expected.')
      }
      return
    }
    if (verifier === undefined || verifier.length === 0) {
      throw OAuthError.invalidRequest('A code_verifier is required for this authorization code.')
    }
    if (!constantTimeEquals(deriveCodeChallenge(verifier), challenge)) {
      throw OAuthError.invalidGrant('The PKCE code_verifier is invalid.')
    }
  }
}

// ── Client credentials grant ──────────────────────────────────────────────────

/** Parameters for the client credentials grant. */
export interface ClientCredentialsParams {
  /** The client id. */
  clientId: string
  /** The client secret (client-credentials clients are confidential). */
  clientSecret?: string
  /** The requested scopes, space-delimited; defaults to the client's full allowance. */
  scope?: string
}

/**
 * The client credentials grant - machine-to-machine. Authenticates the client and issues an access
 * token bound to no user and with NO refresh token (a client can simply request another).
 */
export class ClientCredentialsGrant extends Grant {
  /** The `grant_type` value this grant handles. */
  readonly grantType: string = GRANT_CLIENT_CREDENTIALS

  /** Validate the client and issue a user-less access token. */
  async issue(params: ClientCredentialsParams): Promise<IssuedTokens> {
    const client = await this.authenticateClient(
      params.clientId,
      params.clientSecret,
      this.grantType,
    )
    const scopes = resolveScopes(parseScopeString(params.scope), client.scopes, this.scopes)
    const access = await this.issueAccessToken(client, scopes)
    return this.respond(access.record, access.value)
  }
}

// ── Refresh token grant ───────────────────────────────────────────────────────

/** Parameters for the refresh token grant. */
export interface RefreshTokenParams {
  /** The plaintext refresh token previously issued. */
  refreshToken: string
  /** The client id. */
  clientId: string
  /** The client secret, for confidential clients. */
  clientSecret?: string
  /** Optionally narrow the granted scopes; must be a subset of the original. Defaults to original. */
  scope?: string
}

/**
 * The refresh token grant. Validates a refresh token and ROTATES it: the presented refresh token and
 * its paired access token are revoked, and a brand-new access+refresh pair is issued.. Scopes default to the original token's; a narrower subset may be
 * requested but never a broader one.
 */
export class RefreshTokenGrant extends Grant {
  /** The `grant_type` value this grant handles. */
  readonly grantType: string = GRANT_REFRESH_TOKEN

  /** Validate the refresh token, revoke the old pair, and issue a fresh one. */
  async issue(params: RefreshTokenParams): Promise<IssuedTokens> {
    const client = await this.authenticateClient(
      params.clientId,
      params.clientSecret,
      this.grantType,
    )

    const parsed = parseTokenValue(params.refreshToken)
    if (parsed === null) {
      throw OAuthError.invalidGrant('The refresh token is malformed.')
    }
    const refresh = await findRefreshToken(this.refreshTokens, parsed.id)
    if (
      refresh === undefined ||
      !constantTimeEquals(hashTokenSecret(parsed.secret), refresh.secretHash)
    ) {
      throw OAuthError.invalidGrant('The refresh token is invalid.')
    }
    if (!refresh.isActive(this.clock())) {
      throw OAuthError.invalidGrant('The refresh token has expired or been revoked.')
    }

    const oldAccess = await findAccessToken(this.tokens, refresh.accessTokenId)
    if (oldAccess?.clientId !== client.id) {
      throw OAuthError.invalidGrant('The refresh token does not belong to this client.')
    }

    const scopes = this.resolveRefreshScopes(params.scope, oldAccess.scopes)

    // Rotate: revoke the presented refresh token and its access token first.
    refresh.revoked = true
    await this.refreshTokens.save(refresh)
    oldAccess.revoked = true
    await this.tokens.save(oldAccess)

    return await this.issueAccessAndRefresh(client, scopes, oldAccess.userId)
  }

  /**
   * Resolve the scopes for the rotated tokens: default to the original scopes; if narrower scopes
   * are requested, every one must be present in the original (no scope escalation on refresh).
   */
  private resolveRefreshScopes(requested: string | undefined, original: string[]): string[] {
    const wanted = parseScopeString(requested)
    if (wanted.length === 0) return [...original]
    const allowsAll = original.includes('*')
    for (const scope of wanted) {
      if (!allowsAll && !original.includes(scope)) {
        throw OAuthError.invalidScope(
          `Cannot grant scope "${scope}" not present on the original token.`,
        )
      }
    }
    return wanted
  }
}

// ── Password grant ────────────────────────────────────────────────────────────

/**
 * The resource-owner credential seam: resolves a `(username, password)` pair to a user id, or `null`
 * if the credentials are wrong. The application implements this against its user store; it may be
 * synchronous or return a promise.
 */
export type CredentialVerifier = (
  username: string,
  password: string,
) => string | null | Promise<string | null>

/** Parameters for the password grant. */
export interface PasswordParams {
  /** The client id (password-grant clients are confidential first-party apps). */
  clientId: string
  /** The client secret. */
  clientSecret?: string
  /** The resource owner's username. */
  username: string
  /** The resource owner's password. */
  password: string
  /** The requested scopes, space-delimited; defaults to the client's full allowance. */
  scope?: string
}

/**
 * The password grant - first-party username/password exchange. Authenticates the client, then
 * verifies the user's credentials via an injected {@link CredentialVerifier} seam, and issues an
 * access+refresh pair. Deprecated in OAuth 2.1, included for completeness.
 */
export class PasswordGrant extends Grant {
  /** The `grant_type` value this grant handles. */
  readonly grantType: string = GRANT_PASSWORD

  private readonly verifyCredentials: CredentialVerifier

  /**
   * @param deps The shared grant dependencies.
   * @param verifyCredentials Resolves `(username, password)` to a user id or `null`.
   */
  constructor(deps: GrantDependencies, verifyCredentials: CredentialVerifier) {
    super(deps)
    this.verifyCredentials = verifyCredentials
  }

  /** Validate the client and user credentials, then issue tokens. */
  async issue(params: PasswordParams): Promise<IssuedTokens> {
    const client = await this.authenticateClient(
      params.clientId,
      params.clientSecret,
      this.grantType,
    )
    const userId = await this.verifyCredentials(params.username, params.password)
    if (userId === null) {
      throw OAuthError.invalidGrant('The user credentials are invalid.')
    }
    const scopes = resolveScopes(parseScopeString(params.scope), client.scopes, this.scopes)
    return await this.issueAccessAndRefresh(client, scopes, userId)
  }
}
