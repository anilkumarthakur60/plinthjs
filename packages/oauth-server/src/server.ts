/**
 * The authorization and resource servers - tying the clients, scopes, grants, and stores together.
 *
 * {@link AuthorizationServer} drives the OAuth2 endpoints: it validates an authorize request, turns
 * an approval/denial into a redirect URL carrying the `code` (or an `error`), dispatches a token
 * request to the right grant, and revokes tokens. {@link ResourceServer} sits in front of protected
 * APIs and resolves a bearer token to its live {@link AccessToken} record (hash lookup + expiry +
 * revocation checks).
 *
 * Every error is an {@link OAuthError}; all time math flows through the same injected clock as the
 * grants.
 */
import { timingSafeEqual } from 'node:crypto'

import { findClient } from './client'
import {
  AuthorizationCodeGrant,
  ClientCredentialsGrant,
  GRANT_AUTHORIZATION_CODE,
  GRANT_CLIENT_CREDENTIALS,
  GRANT_PASSWORD,
  GRANT_REFRESH_TOKEN,
  PasswordGrant,
  RefreshTokenGrant,
} from './grants'
import { OAuthError, resolveScopes } from './scopes'
import { findAccessToken, findRefreshToken, hashTokenSecret, parseTokenValue } from './tokens'

import type { Client, ClientStore } from './client'
import type {
  ClientCredentialsParams,
  CredentialVerifier,
  ExchangeAuthCodeParams,
  GrantDependencies,
  GrantSeams,
  GrantTtlConfig,
  IssuedTokens,
  PasswordParams,
  RefreshTokenParams,
} from './grants'
import type { ScopeRegistry } from './scopes'
import type { AccessToken, AuthCodeStore, RefreshTokenStore, TokenStore } from './tokens'

/** A space/`,`-delimited scope string parsed into a scope list, dropping empties. */
function splitScopes(scope: string | undefined): string[] {
  if (scope === undefined || scope.trim().length === 0) return []
  return scope.split(/[\s,]+/).filter((s) => s.length > 0)
}

/** Read an optional string field from an OAuth params record (bracket access for the index sig). */
function readParam(params: Readonly<Record<string, string>>, key: string): string | undefined {
  return params[key]
}

/**
 * Constant-time string equality, length-guarded so unequal lengths neither throw nor leak timing.
 * Used to compare token secret hashes during revocation.
 */
function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

/** The configuration the {@link AuthorizationServer} is constructed with. */
export interface AuthorizationServerConfig {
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
  /**
   * The resource-owner credential verifier enabling the password grant. Omit to disable the password
   * grant (requesting it then yields `unsupported_grant_type`).
   */
  verifyCredentials?: CredentialVerifier
  /** Token/code lifetimes; omitted fields fall back to the defaults. */
  ttl?: GrantTtlConfig
  /** Deterministic clock/id/secret seams; omitted fields fall back to runtime defaults. */
  seams?: GrantSeams
}

/** A validated authorize request, ready to present to the user for consent. */
export interface ValidatedAuthorizationRequest {
  /** The authenticated client making the request. */
  client: Client
  /** The redirect URI that was validated (defaulted from the client when the request omitted one). */
  redirectUri: string
  /** The resolved scopes that would be granted on approval. */
  scopes: string[]
  /** The opaque `state` to echo back to the client, if one was supplied. */
  state?: string
  /** The PKCE code challenge carried by the request, if any (S256). */
  codeChallenge?: string
}

/** Parameters for completing an authorize request once the user has decided. */
export interface CompleteAuthorizationParams {
  /** The validated request from {@link AuthorizationServer.validateAuthorizationRequest}. */
  request: ValidatedAuthorizationRequest
  /** The id of the user who was asked to approve. */
  userId: string
  /** Whether the user approved (`true`) or denied (`false`) the request. */
  approved: boolean
}

/**
 * The OAuth2 authorization server. Holds the grants and exposes the four operations a transport
 * layer needs: validate an authorize request, complete it into a redirect, issue tokens, and revoke.
 */
export class AuthorizationServer {
  private readonly clients: ClientStore
  private readonly tokens: TokenStore
  private readonly refreshTokens: RefreshTokenStore
  private readonly scopes: ScopeRegistry

  private readonly authorizationCodeGrant: AuthorizationCodeGrant
  private readonly clientCredentialsGrant: ClientCredentialsGrant
  private readonly refreshTokenGrant: RefreshTokenGrant
  private readonly passwordGrant: PasswordGrant | undefined

  constructor(config: AuthorizationServerConfig) {
    this.clients = config.clients
    this.tokens = config.tokens
    this.refreshTokens = config.refreshTokens
    this.scopes = config.scopes

    const deps: GrantDependencies = {
      clients: config.clients,
      tokens: config.tokens,
      refreshTokens: config.refreshTokens,
      authCodes: config.authCodes,
      scopes: config.scopes,
    }
    if (config.ttl !== undefined) deps.ttl = config.ttl
    if (config.seams !== undefined) deps.seams = config.seams

    this.authorizationCodeGrant = new AuthorizationCodeGrant(deps)
    this.clientCredentialsGrant = new ClientCredentialsGrant(deps)
    this.refreshTokenGrant = new RefreshTokenGrant(deps)
    this.passwordGrant =
      config.verifyCredentials === undefined
        ? undefined
        : new PasswordGrant(deps, config.verifyCredentials)
  }

  /** The underlying authorization code grant, for direct access if needed. */
  get authorizationCode(): AuthorizationCodeGrant {
    return this.authorizationCodeGrant
  }

  /**
   * Validate an incoming authorize request (RFC 6749 §4.1.1). Checks that the client exists, the
   * `response_type` is `code`, the redirect URI is registered (or defaults to the client's only
   * one), and the requested scopes are valid for the client. Returns a {@link ValidatedAuthorizationRequest}
   * to drive the consent screen. Throws {@link OAuthError} on any failure.
   *
   * @param params The authorize query parameters (`client_id`, `redirect_uri`, `response_type`,
   *   `scope`, `state`, `code_challenge`, `code_challenge_method`).
   */
  async validateAuthorizationRequest(
    params: Readonly<Record<string, string>>,
  ): Promise<ValidatedAuthorizationRequest> {
    const responseType = readParam(params, 'response_type')
    if (responseType !== 'code') {
      throw OAuthError.unsupportedResponseType('Only the "code" response type is supported.')
    }

    const clientId = readParam(params, 'client_id')
    if (clientId === undefined) {
      throw OAuthError.invalidRequest('The "client_id" parameter is required.')
    }
    const client = await findClient(this.clients, clientId)
    if (client === undefined || client.revoked) {
      throw OAuthError.invalidClient('Unknown client.')
    }
    if (!client.allowsGrant(GRANT_AUTHORIZATION_CODE)) {
      throw OAuthError.unauthorizedClient('This client may not use the authorization_code grant.')
    }

    const redirectUri = this.resolveRedirectUri(client, readParam(params, 'redirect_uri'))
    const scopes = resolveScopes(
      splitScopes(readParam(params, 'scope')),
      client.scopes,
      this.scopes,
    )

    this.assertPkceMethod(readParam(params, 'code_challenge_method'))
    const codeChallenge = readParam(params, 'code_challenge')
    if (!client.confidential && codeChallenge === undefined) {
      throw OAuthError.invalidRequest('PKCE (code_challenge) is required for public clients.')
    }

    const result: ValidatedAuthorizationRequest = { client, redirectUri, scopes }
    const state = readParam(params, 'state')
    if (state !== undefined) result.state = state
    if (codeChallenge !== undefined) result.codeChallenge = codeChallenge
    return result
  }

  /**
   * Complete a validated authorize request once the user has decided. On approval, issues an auth
   * code and returns the redirect URL with `code` (and `state` if present). On denial, returns the
   * redirect URL with `error=access_denied` (and `state`).
   */
  async completeAuthorizationRequest(
    params: CompleteAuthorizationParams,
  ): Promise<{ redirectTo: string }> {
    const { request } = params
    if (!params.approved) {
      return {
        redirectTo: buildRedirect(request.redirectUri, {
          error: 'access_denied',
          error_description: 'The resource owner denied the request.',
          ...(request.state === undefined ? {} : { state: request.state }),
        }),
      }
    }

    const issued = await this.authorizationCodeGrant.issueAuthCode({
      clientId: request.client.id,
      redirectUri: request.redirectUri,
      userId: params.userId,
      scopes: request.scopes,
      ...(request.codeChallenge === undefined ? {} : { codeChallenge: request.codeChallenge }),
    })

    return {
      redirectTo: buildRedirect(request.redirectUri, {
        code: issued.code,
        ...(request.state === undefined ? {} : { state: request.state }),
      }),
    }
  }

  /**
   * Issue tokens for a `grant_type`, dispatching to the matching grant. Unknown or disabled grants
   * throw `unsupported_grant_type`. Each grant validates the request and may throw other
   * {@link OAuthError}s.
   *
   * @param grantType One of `authorization_code`, `client_credentials`, `refresh_token`, `password`.
   * @param params The token request parameters for that grant.
   * @param authorization The raw `Authorization` header, when present. A `Basic` header carries the
   *   client credentials (RFC 6749 section 2.3.1); it may be combined with body parameters only when
   *   both name the same client.
   */
  async issueToken(
    grantType: string,
    bodyParams: Readonly<Record<string, string>>,
    authorization?: string,
  ): Promise<IssuedTokens> {
    const params = applyBasicAuth(bodyParams, authorization)
    switch (grantType) {
      case GRANT_AUTHORIZATION_CODE: {
        const args: ExchangeAuthCodeParams = {
          code: requireParam(params, 'code'),
          clientId: requireParam(params, 'client_id'),
          redirectUri: requireParam(params, 'redirect_uri'),
        }
        const clientSecret = readParam(params, 'client_secret')
        if (clientSecret !== undefined) args.clientSecret = clientSecret
        const codeVerifier = readParam(params, 'code_verifier')
        if (codeVerifier !== undefined) args.codeVerifier = codeVerifier
        return await this.authorizationCodeGrant.exchangeAuthCode(args)
      }
      case GRANT_CLIENT_CREDENTIALS: {
        const args: ClientCredentialsParams = { clientId: requireParam(params, 'client_id') }
        const clientSecret = readParam(params, 'client_secret')
        if (clientSecret !== undefined) args.clientSecret = clientSecret
        const scope = readParam(params, 'scope')
        if (scope !== undefined) args.scope = scope
        return await this.clientCredentialsGrant.issue(args)
      }
      case GRANT_REFRESH_TOKEN: {
        const args: RefreshTokenParams = {
          refreshToken: requireParam(params, 'refresh_token'),
          clientId: requireParam(params, 'client_id'),
        }
        const clientSecret = readParam(params, 'client_secret')
        if (clientSecret !== undefined) args.clientSecret = clientSecret
        const scope = readParam(params, 'scope')
        if (scope !== undefined) args.scope = scope
        return await this.refreshTokenGrant.issue(args)
      }
      case GRANT_PASSWORD: {
        if (this.passwordGrant === undefined) {
          throw OAuthError.unsupportedGrantType('The password grant is not enabled.')
        }
        const args: PasswordParams = {
          clientId: requireParam(params, 'client_id'),
          username: requireParam(params, 'username'),
          password: requireParam(params, 'password'),
        }
        const clientSecret = readParam(params, 'client_secret')
        if (clientSecret !== undefined) args.clientSecret = clientSecret
        const scope = readParam(params, 'scope')
        if (scope !== undefined) args.scope = scope
        return await this.passwordGrant.issue(args)
      }
      default: {
        throw OAuthError.unsupportedGrantType(`The "${grantType}" grant type is not supported.`)
      }
    }
  }

  /**
   * Revoke a token by its plaintext value. Accepts either an access token or a refresh token: the
   * matching record is marked revoked, and revoking a refresh token also revokes its paired access
   * token (and vice versa). Returns whether anything was revoked. Per RFC 7009, an unknown token is
   * not an error - this returns `false` rather than throwing.
   *
   * @param token The plaintext access- or refresh-token value.
   * @param hint Optional `token_type_hint` (`access_token` | `refresh_token`) to check first.
   */
  async revokeToken(token: string, hint?: 'access_token' | 'refresh_token'): Promise<boolean> {
    const parsed = parseTokenValue(token)
    if (parsed === null) return false

    const tryAccess = (): Promise<boolean> => this.revokeAccessToken(parsed.id, parsed.secret)
    const tryRefresh = (): Promise<boolean> => this.revokeRefreshToken(parsed.id, parsed.secret)

    if (hint === 'refresh_token') return (await tryRefresh()) || (await tryAccess())
    return (await tryAccess()) || (await tryRefresh())
  }

  /** Revoke an access token (and any refresh tokens paired with it) given its id + secret. */
  private async revokeAccessToken(id: string, secret: string): Promise<boolean> {
    const access = await findAccessToken(this.tokens, id)
    if (access === undefined || !constantTimeEquals(hashTokenSecret(secret), access.secretHash)) {
      return false
    }
    access.revoked = true
    await this.tokens.save(access)
    for (const refresh of await this.refreshTokens.all()) {
      if (refresh.accessTokenId === access.id && !refresh.revoked) {
        refresh.revoked = true
        await this.refreshTokens.save(refresh)
      }
    }
    return true
  }

  /** Revoke a refresh token (and its paired access token) given its id + secret. */
  private async revokeRefreshToken(id: string, secret: string): Promise<boolean> {
    const refresh = await findRefreshToken(this.refreshTokens, id)
    if (refresh === undefined || !constantTimeEquals(hashTokenSecret(secret), refresh.secretHash)) {
      return false
    }
    refresh.revoked = true
    await this.refreshTokens.save(refresh)
    const access = await findAccessToken(this.tokens, refresh.accessTokenId)
    if (access !== undefined && !access.revoked) {
      access.revoked = true
      await this.tokens.save(access)
    }
    return true
  }

  /** Resolve and validate the redirect URI for an authorize request. */
  private resolveRedirectUri(client: Client, requested: string | undefined): string {
    if (requested === undefined) {
      const fallback = client.defaultRedirectUri()
      if (fallback === undefined) {
        throw OAuthError.invalidRequest('A "redirect_uri" is required for this client.')
      }
      return fallback
    }
    if (!client.allowsRedirectUri(requested)) {
      throw OAuthError.invalidRequest('The "redirect_uri" is not registered for this client.')
    }
    return requested
  }

  /** Assert the PKCE method is S256 (the only one supported); `plain` and anything else is rejected. */
  private assertPkceMethod(method: string | undefined): void {
    if (method !== undefined && method !== 'S256') {
      throw OAuthError.invalidRequest('Only the "S256" code_challenge_method is supported.')
    }
  }
}

/** The transport-agnostic request the token endpoint helper consumes. */
export interface TokenEndpointRequest {
  /** Request headers; names are matched case-insensitively. */
  headers?: Readonly<Record<string, string | undefined>>
  /** The parsed form body (`application/x-www-form-urlencoded` fields). */
  body: Readonly<Record<string, string>>
}

/** The transport-agnostic response the token endpoint helper produces. */
export interface TokenEndpointResponse {
  /** The HTTP status. */
  status: number
  /** Headers to send, always including `Cache-Control: no-store` (RFC 6749 section 5.1). */
  headers: Record<string, string>
  /** The JSON body: a token response, or the RFC 6749 section 5.2 error body. */
  body: Record<string, unknown>
}

/** Read a header value case-insensitively. */
function readHeader(
  headers: Readonly<Record<string, string | undefined>> | undefined,
  name: string,
): string | undefined {
  if (headers === undefined) return undefined
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name) return value
  }
  return undefined
}

/** Decode an `application/x-www-form-urlencoded` component (RFC 6749 section 2.3.1). */
function formDecode(value: string): string {
  try {
    return decodeURIComponent(value.replaceAll('+', ' '))
  } catch {
    throw OAuthError.invalidClient('Malformed Basic credentials.')
  }
}

/**
 * Merge HTTP Basic client credentials into the body parameters. Without an `Authorization: Basic`
 * header the body is returned as is. With one, `client_id`/`client_secret` come from the header;
 * body values for the same fields are allowed only when identical, otherwise the request is
 * `invalid_request` (a client must use one authentication method). A malformed header is
 * `invalid_client`.
 */
function applyBasicAuth(
  body: Readonly<Record<string, string>>,
  authorization: string | undefined,
): Readonly<Record<string, string>> {
  if (authorization === undefined) return body
  const match = /^basic\s+(\S+)$/i.exec(authorization.trim())
  if (match === null) return body

  const decoded = Buffer.from(match[1] ?? '', 'base64').toString('utf8')
  const separator = decoded.indexOf(':')
  if (separator === -1) throw OAuthError.invalidClient('Malformed Basic credentials.')
  const id = formDecode(decoded.slice(0, separator))
  const secret = formDecode(decoded.slice(separator + 1))
  if (id.length === 0) throw OAuthError.invalidClient('Malformed Basic credentials.')

  const bodyId = body['client_id']
  const bodySecret = body['client_secret']
  if (
    (bodyId !== undefined && bodyId !== id) ||
    (bodySecret !== undefined && bodySecret !== secret)
  ) {
    throw OAuthError.invalidRequest(
      'Client credentials were sent in both the Authorization header and the body, and they differ.',
    )
  }
  return { ...body, client_id: id, client_secret: secret }
}

/** Serialise an {@link OAuthError} to the RFC 6749 section 5.2 response (status, no-store, JSON body). */
export function oauthErrorResponse(
  error: OAuthError,
  headers?: Readonly<Record<string, string | undefined>>,
): TokenEndpointResponse {
  const response: TokenEndpointResponse = {
    status: error.status,
    headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' },
    body: { ...error.toResponseBody() },
  }
  if (error.status === 401 && /^basic\s/i.test(readHeader(headers, 'authorization') ?? '')) {
    response.headers['WWW-Authenticate'] = 'Basic realm="oauth"'
  }
  return response
}

/**
 * Handle one token-endpoint request end to end: read `grant_type`, apply Basic client authentication,
 * issue tokens, and return the RFC 6749 JSON response. Any {@link OAuthError} becomes its error
 * response (with the right status and `Cache-Control: no-store`); other errors propagate. Wire it
 * into any transport by passing the headers and the parsed form body, and sending the result back.
 */
export async function handleTokenRequest(
  server: AuthorizationServer,
  request: TokenEndpointRequest,
): Promise<TokenEndpointResponse> {
  try {
    const grantType = request.body['grant_type']
    if (grantType === undefined) {
      throw OAuthError.invalidRequest('The "grant_type" parameter is required.')
    }
    const issued = await server.issueToken(
      grantType,
      request.body,
      readHeader(request.headers, 'authorization'),
    )
    return {
      status: 200,
      headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' },
      body: {
        token_type: issued.tokenType,
        access_token: issued.accessToken,
        expires_in: issued.expiresIn,
        scope: issued.scope,
        ...(issued.refreshToken === undefined ? {} : { refresh_token: issued.refreshToken }),
      },
    }
  } catch (error) {
    if (error instanceof OAuthError) return oauthErrorResponse(error, request.headers)
    throw error
  }
}

/** Build a redirect URL by appending query parameters to a base URI. */
function buildRedirect(base: string, params: Record<string, string>): string {
  const url = new URL(base)
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value)
  }
  return url.toString()
}

/** Read a required param, throwing `invalid_request` if it is absent. */
function requireParam(params: Readonly<Record<string, string>>, key: string): string {
  const value = params[key]
  if (value === undefined) {
    throw OAuthError.invalidRequest(`The "${key}" parameter is required.`)
  }
  return value
}

/** The configuration the {@link ResourceServer} is constructed with. */
export interface ResourceServerConfig {
  /** The access-token repository to resolve bearers against. */
  tokens: TokenStore
  /** Returns the current time in epoch ms; defaults to `Date.now`. Injectable for tests. */
  now?: () => number
}

/**
 * The resource server - protects APIs by resolving a bearer token to its live record. It parses the `id.secret` bearer, looks the record up by id, verifies the
 * secret against the stored hash in CONSTANT TIME, and rejects revoked or expired tokens.
 */
export class ResourceServer {
  private readonly tokens: TokenStore
  private readonly now: () => number

  constructor(config: ResourceServerConfig) {
    this.tokens = config.tokens
    this.now = config.now ?? Date.now
  }

  /**
   * Resolve a plaintext bearer token to its {@link AccessToken} record, or `null` if it is
   * malformed, unknown, the secret does not match (constant-time), revoked, or expired. The single
   * entry point for protecting an API.
   *
   * @param bearer The plaintext `id.secret` access-token value (without the `Bearer ` prefix).
   */
  async validate(bearer: string): Promise<AccessToken | null> {
    const parsed = parseTokenValue(bearer)
    if (parsed === null) return null

    const token = await findAccessToken(this.tokens, parsed.id)
    if (token === undefined) return null
    if (!constantTimeEquals(hashTokenSecret(parsed.secret), token.secretHash)) return null
    if (!token.isActive(this.now())) return null
    return token
  }

  /** Whether `bearer` resolves to a live token that is granted `scope`. */
  async validateForScope(bearer: string, scope: string): Promise<boolean> {
    const token = await this.validate(bearer)
    return token?.can(scope) ?? false
  }
}
