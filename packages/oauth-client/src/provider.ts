/**
 * `AbstractProvider` - the generic OAuth2 authorization-code client, the conventional
 *. Configure it with a provider's endpoints and
 * credentials, then drive the conventional flow: {@link AbstractProvider.redirect} builds the authorize
 * URL (with an anti-forgery `state` and optional PKCE challenge), and {@link AbstractProvider.user}
 * exchanges the returned `code` for an access token at the token endpoint, fetches the profile from
 * the user endpoint, and maps it to a {@link OAuthUser}.
 *
 * All HTTP goes through an injected {@link HttpClient} from `@plinthjs/http-client` (a real one by
 * default; tests pass one wired to {@link FakeHttp}), and all randomness comes from `node:crypto`, so
 * the package stays dependency-free and fully testable offline. Concrete drivers subclass this to
 * preset the endpoints and override {@link AbstractProvider.mapUserToObject} for their profile shape.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import { HttpClient } from '@plinthjs/http-client'

import { OAuthUser } from './user'

import type { OAuthUserAttributes } from './user'

/** How the token-exchange request body is encoded. OAuth2 mandates form; some providers accept JSON. */
export type TokenRequestFormat = 'form' | 'json'

/**
 * Configuration for an {@link AbstractProvider} - the credentials, endpoints, and scope settings that
 * Conventional implementations read from application config plus the provider's hard-coded endpoint constants.
 */
export interface ProviderConfig {
  /** The OAuth client id. */
  clientId: string
  /** The OAuth client secret. */
  clientSecret: string
  /** The redirect/callback URL registered with the provider. */
  redirectUrl: string
  /** The provider's authorization endpoint (where the user is sent to approve). */
  authUrl: string
  /** The provider's token endpoint (where `code` is exchanged for an access token). */
  tokenUrl: string
  /** The provider's user-info endpoint (where the profile is fetched with the access token). */
  userUrl: string
  /** Requested OAuth scopes. Defaults to the provider's own (empty here). */
  scopes?: readonly string[]
  /** Separator joining scopes in the authorize URL. Defaults to `' '`. */
  scopeSeparator?: string
  /** Token-exchange body encoding. Defaults to `'form'` (OAuth2 standard), matching OAuthClient. */
  tokenRequestFormat?: TokenRequestFormat
  /** The {@link HttpClient} used for token/profile requests. Defaults to a real one; inject a fake in tests. */
  http?: HttpClient
}

/** The decoded fields of an OAuth token-exchange response. */
export interface TokenResponse {
  /** The OAuth access token. */
  accessToken: string
  /** The OAuth refresh token, when present. */
  refreshToken?: string
  /** Seconds until the access token expires, when present. */
  expiresIn?: number
}

/** A `code_verifier`/`code_challenge` pair for the PKCE (S256) extension (RFC 7636). */
export interface PkcePair {
  /** The high-entropy verifier kept by the client and sent at token exchange. */
  verifier: string
  /** The SHA-256 (base64url) challenge sent on the authorize URL. */
  challenge: string
}

/** What {@link AbstractProvider.redirect} returns: the URL plus the per-flow secrets to persist. */
export interface AuthorizationRequest {
  /** The authorize URL to send the user to. */
  url: string
  /** The anti-forgery `state` in the URL; absent in stateless mode. Store it, pass it back as `expectedState`. */
  state?: string
  /** The PKCE `code_verifier`; absent unless PKCE is enabled. Store it, pass it back as `codeVerifier`. */
  codeVerifier?: string
}

/** What the callback hands to {@link AbstractProvider.user}. */
export interface CallbackInput {
  /** The authorization `code` from the callback query. */
  code: string
  /** The `state` returned on the callback query. */
  state?: string
  /** The `state` your app stored at redirect time. Required unless the provider is stateless. */
  expectedState?: string
  /** The PKCE verifier stored at redirect time. Required when PKCE is enabled. */
  codeVerifier?: string
}

/** Thrown when the callback `state` is missing or does not match the one stored at redirect time. */
export class InvalidStateError extends Error {
  override readonly name: string = 'InvalidStateError'

  constructor(message = 'Invalid OAuth state.') {
    super(message)
  }
}

/** Number of random bytes behind the `state` token (hex-encoded → 40 chars). */
const STATE_BYTES = 20

/** Number of random bytes behind the PKCE `code_verifier` (base64url-encoded → 43 chars). */
const VERIFIER_BYTES = 32

/**
 * `AbstractProvider` - the generic OAuth2 authorization-code provider. Subclass it to preset a
 * concrete provider's endpoints and profile mapping; use it directly (the manager's `oauth2` driver)
 * when every endpoint is supplied via {@link ProviderConfig}.
 */
export class AbstractProvider {
  /** The resolved provider configuration (endpoints + credentials). */
  protected readonly config: ProviderConfig
  /** The {@link HttpClient} every request flows through (real by default, faked in tests). */
  protected readonly http: HttpClient
  /** The currently requested scopes; mutated by {@link AbstractProvider.scopes}/`setScopes`. */
  protected scopeList: string[]
  /** The separator joining scopes in the authorize URL. */
  protected readonly scopeSeparator: string
  /** Token-exchange body encoding. */
  protected readonly tokenRequestFormat: TokenRequestFormat
  /** Extra authorize-URL parameters merged in by {@link AbstractProvider.with}. */
  protected customParameters: Record<string, string> = {}
  /** Whether the flow skips the `state` parameter. */
  protected isStateless = false
  /** Whether PKCE is enabled. */
  protected usesPkce = false

  /**
   * Build a provider from `config`. The {@link HttpClient} is taken from `config.http` when supplied
   * (tests pass one wired to a fake `fetch`) and otherwise constructed fresh, so production code needs
   * no wiring. Scopes/separator/token-format fall back to OAuth2-standard defaults.
   */
  constructor(config: ProviderConfig) {
    this.config = config
    this.http = config.http ?? new HttpClient()
    this.scopeList = [...(config.scopes ?? [])]
    this.scopeSeparator = config.scopeSeparator ?? ' '
    this.tokenRequestFormat = config.tokenRequestFormat ?? 'form'
  }

  // --- Authorize-URL configuration -----------------------------------------

  /**
   * Merge additional scopes onto the requested set (de-duplicated). Chainable.
   */
  scopes(...names: string[]): this {
    this.scopeList = [...new Set([...this.scopeList, ...names])]
    return this
  }

  /** Replace the requested scopes outright - the `Provider::setScopes($scopes)`. Chainable. */
  setScopes(names: readonly string[]): this {
    this.scopeList = [...new Set(names)]
    return this
  }

  /** The currently requested scopes - the `Provider::getScopes()`. */
  getScopes(): string[] {
    return [...this.scopeList]
  }

  /**
   * Merge extra parameters into the authorize URL (e.g. `prompt`, `access_type`). Later calls merge over earlier ones. Chainable.
   */
  with(parameters: Record<string, string>): this {
    this.customParameters = { ...this.customParameters, ...parameters }
    return this
  }

  /** Run the flow without a `state` parameter - the `Provider::stateless()`. Chainable. */
  stateless(): this {
    this.isStateless = true
    return this
  }

  /** Enable the PKCE (S256) extension on the authorize URL and token exchange. Chainable. */
  enablePkce(): this {
    this.usesPkce = true
    return this
  }

  // --- Step 1: redirect ----------------------------------------------------

  /**
   * Build the provider's authorize URL and return it with the per-flow secrets. Generates a fresh
   * `state` unless {@link AbstractProvider.stateless}, adds a PKCE challenge when enabled, and appends
   * `response_type=code`, the client id, redirect URI, scopes, and any {@link AbstractProvider.with}
   * parameters. Nothing about the flow is kept on this instance: persist `state` and `codeVerifier`
   * (for example in the session) and hand them back to {@link AbstractProvider.user} on the callback.
   */
  redirect(): AuthorizationRequest {
    const url = new URL(this.config.authUrl)
    const params = url.searchParams
    params.set('client_id', this.config.clientId)
    params.set('redirect_uri', this.config.redirectUrl)
    params.set('scope', this.formatScopes())
    params.set('response_type', 'code')

    const request: AuthorizationRequest = { url: '' }

    if (!this.isStateless) {
      const state = this.generateState()
      request.state = state
      params.set('state', state)
    }

    if (this.usesPkce) {
      const pkce = this.generatePkce()
      request.codeVerifier = pkce.verifier
      params.set('code_challenge', pkce.challenge)
      params.set('code_challenge_method', 'S256')
    }

    for (const [key, value] of Object.entries(this.customParameters)) {
      params.set(key, value)
    }

    request.url = url.toString()
    return request
  }

  // --- Step 2: exchange code → user ----------------------------------------

  /**
   * Complete the flow. Verifies the callback `state` against `expectedState` (throwing
   * {@link InvalidStateError} on a mismatch or when either is missing) unless the provider is
   * stateless, POSTs the authorization `code` to the token endpoint (with the PKCE `codeVerifier`
   * when enabled), then fetches and maps the profile. A bare `code` string is accepted only by
   * stateless providers without PKCE.
   */
  async user(input: CallbackInput | string): Promise<OAuthUser> {
    const callback: CallbackInput = typeof input === 'string' ? { code: input } : input
    this.validateState(callback.state, callback.expectedState)
    if (this.usesPkce && callback.codeVerifier === undefined) {
      throw new Error('OAuth PKCE is enabled: pass the stored codeVerifier to user().')
    }
    const token = await this.getAccessToken(callback.code, callback.codeVerifier)
    return this.userFromTokenResponse(token)
  }

  /**
   * Fetch and map a user from an existing access `token`, skipping the code exchange.
   */
  userFromToken(token: string): Promise<OAuthUser> {
    return this.userFromTokenResponse({ accessToken: token })
  }

  /**
   * Exchange an authorization `code` for a {@link TokenResponse} at the token endpoint. Sends the conventional
   * `authorization_code` grant body (plus the PKCE `codeVerifier` when given), as form data with
   * `Accept: application/json` by default, and decodes the JSON response.
   */
  async getAccessToken(code: string, codeVerifier?: string): Promise<TokenResponse> {
    const fields = this.tokenFields(code, codeVerifier)
    const request = this.http.acceptJson()
    const response = await (this.tokenRequestFormat === 'form'
      ? request.asForm().post(this.config.tokenUrl, fields)
      : request.asJson().post(this.config.tokenUrl, fields))
    return this.parseTokenResponse(asRecord(response.json()))
  }

  /**
   * Map a raw provider profile to a {@link OAuthUserAttributes}.
   * The generic base pulls the conventional OpenID-ish fields (`id`/`sub`, `name`, `email`,
   * `picture`/`avatar_url`/`avatar`) so the bare `oauth2` driver still yields a usable user.
   */
  mapUserToObject(raw: Record<string, unknown>): OAuthUserAttributes {
    const attributes: OAuthUserAttributes = {
      id: stringField(raw, 'id') ?? stringField(raw, 'sub') ?? '',
    }
    const nickname = stringField(raw, 'nickname') ?? stringField(raw, 'login')
    const name = stringField(raw, 'name')
    const email = stringField(raw, 'email')
    const avatar =
      stringField(raw, 'picture') ?? stringField(raw, 'avatar_url') ?? stringField(raw, 'avatar')
    if (nickname !== undefined) attributes.nickname = nickname
    if (name !== undefined) attributes.name = name
    if (email !== undefined) attributes.email = email
    if (avatar !== undefined) attributes.avatar = avatar
    return attributes
  }

  // --- Internals -----------------------------------------------------------

  /**
   * Fetch the raw profile from the user endpoint with the access token and assemble a
   * {@link OAuthUser} (mapped attributes + token fields + raw payload). The shared tail of
   * {@link AbstractProvider.user} and {@link AbstractProvider.userFromToken}.
   */
  protected async userFromTokenResponse(token: TokenResponse): Promise<OAuthUser> {
    const raw = await this.getUserByToken(token.accessToken)
    const attributes = this.mapUserToObject(raw)
    return new OAuthUser(attributes, this.tokenFor(token), raw)
  }

  /**
   * GET the raw user profile from the user endpoint with a Bearer access token. Returns the decoded JSON payload untouched.
   */
  protected async getUserByToken(accessToken: string): Promise<Record<string, unknown>> {
    const response = await this.http.withToken(accessToken).acceptJson().get(this.config.userUrl)
    return asRecord(response.json())
  }

  /** Build the token-exchange request body (the `authorization_code` grant + PKCE verifier). */
  protected tokenFields(code: string, codeVerifier?: string): Record<string, string> {
    const fields: Record<string, string> = {
      grant_type: 'authorization_code',
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      code,
      redirect_uri: this.config.redirectUrl,
    }
    if (codeVerifier !== undefined) fields['code_verifier'] = codeVerifier
    return fields
  }

  /** Decode the conventional OAuth2 token-response fields from the JSON body. */
  protected parseTokenResponse(body: Record<string, unknown>): TokenResponse {
    const result: TokenResponse = { accessToken: stringField(body, 'access_token') ?? '' }
    const refreshToken = stringField(body, 'refresh_token')
    const expiresIn = numberField(body, 'expires_in')
    if (refreshToken !== undefined) result.refreshToken = refreshToken
    if (expiresIn !== undefined) result.expiresIn = expiresIn
    return result
  }

  /** Narrow a {@link TokenResponse} into the {@link OAuthUser} token fields, dropping absent ones. */
  protected tokenFor(token: TokenResponse): {
    token: string
    refreshToken?: string
    expiresIn?: number
  } {
    const result: { token: string; refreshToken?: string; expiresIn?: number } = {
      token: token.accessToken,
    }
    if (token.refreshToken !== undefined) result.refreshToken = token.refreshToken
    if (token.expiresIn !== undefined) result.expiresIn = token.expiresIn
    return result
  }

  /**
   * Compare the callback `state` with the one stored at redirect time (constant time). Stateless
   * providers skip the check; otherwise a missing or different value throws {@link InvalidStateError}.
   */
  protected validateState(state: string | undefined, expected: string | undefined): void {
    if (this.isStateless) return
    if (state === undefined || expected === undefined || state === '' || expected === '') {
      throw new InvalidStateError('Missing OAuth state.')
    }
    const a = Buffer.from(state)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new InvalidStateError()
  }

  /** Join the requested scopes with the configured separator for the authorize URL. */
  protected formatScopes(): string {
    return this.scopeList.join(this.scopeSeparator)
  }

  /** Generate a fresh anti-forgery `state` token. Overridable for deterministic tests. */
  protected generateState(): string {
    return randomBytes(STATE_BYTES).toString('hex')
  }

  /** Generate a fresh PKCE (S256) `verifier`/`challenge` pair. Overridable for deterministic tests. */
  protected generatePkce(): PkcePair {
    const verifier = randomBytes(VERIFIER_BYTES).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    return { verifier, challenge }
  }
}

/** Coerce a decoded JSON body to a Record, falling back to an empty object for non-object payloads. */
function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

/** Read a string-coercible field from a raw profile/token Record, or `undefined` when absent/null. */
export function stringField(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key]
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return undefined
}

/** Read a numeric field from a raw token Record, or `undefined` when absent/non-numeric. */
export function numberField(source: Record<string, unknown>, key: string): number | undefined {
  const value = source[key]
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value)
    return Number.isNaN(parsed) ? undefined : parsed
  }
  return undefined
}
