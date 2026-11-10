/**
 * `AbstractProvider` — the generic OAuth2 authorization-code client, the Laravel
 * `Laravel\Socialite\Two\AbstractProvider` equivalent. Configure it with a provider's endpoints and
 * credentials, then drive the standard flow: {@link AbstractProvider.redirect} builds the authorize
 * URL (with an anti-forgery `state` and optional PKCE challenge), and {@link AbstractProvider.user}
 * exchanges the returned `code` for an access token at the token endpoint, fetches the profile from
 * the user endpoint, and maps it to a {@link SocialiteUser}.
 *
 * All HTTP goes through an injected {@link HttpClient} from `@plinthjs/http-client` (a real one by
 * default; tests pass one wired to {@link FakeHttp}), and all randomness comes from `node:crypto`, so
 * the package stays dependency-free and fully testable offline. Concrete drivers subclass this to
 * preset the endpoints and override {@link AbstractProvider.mapUserToObject} for their profile shape.
 */

import { createHash, randomBytes } from 'node:crypto'

import { HttpClient } from '@plinthjs/http-client'

import { SocialiteUser } from './user'

import type { SocialiteUserAttributes } from './user'

/** How the token-exchange request body is encoded. OAuth2 mandates form; some providers accept JSON. */
export type TokenRequestFormat = 'form' | 'json'

/**
 * Configuration for an {@link AbstractProvider} — the credentials, endpoints, and scope settings that
 * Laravel reads from `config/services.php` plus the provider's hard-coded endpoint constants.
 */
export interface ProviderConfig {
  /** The OAuth client id. The Laravel `services.*.client_id`. */
  clientId: string
  /** The OAuth client secret. The Laravel `services.*.client_secret`. */
  clientSecret: string
  /** The redirect/callback URL registered with the provider. The Laravel `services.*.redirect`. */
  redirectUrl: string
  /** The provider's authorization endpoint (where the user is sent to approve). */
  authUrl: string
  /** The provider's token endpoint (where `code` is exchanged for an access token). */
  tokenUrl: string
  /** The provider's user-info endpoint (where the profile is fetched with the access token). */
  userUrl: string
  /** Requested OAuth scopes. The Laravel `$scopes`. Defaults to the provider's own (empty here). */
  scopes?: readonly string[]
  /** Separator joining scopes in the authorize URL. The Laravel `$scopeSeparator`. Defaults to `' '`. */
  scopeSeparator?: string
  /** Token-exchange body encoding. Defaults to `'form'` (OAuth2 standard), matching Socialite. */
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

/** Number of random bytes behind the `state` token (hex-encoded → 40 chars). */
const STATE_BYTES = 20

/** Number of random bytes behind the PKCE `code_verifier` (base64url-encoded → 43 chars). */
const VERIFIER_BYTES = 32

/**
 * `AbstractProvider` — the generic OAuth2 authorization-code provider. Subclass it to preset a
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
  /** Whether the flow skips the `state` parameter (the Laravel `$stateless`). */
  protected isStateless = false
  /** Whether PKCE is enabled (the Laravel `usesPKCE`). */
  protected usesPkce = false
  /** The `state` generated for the in-flight authorize URL, exposed via `getState()`. */
  protected lastState?: string
  /** The PKCE pair generated for the in-flight authorize URL. */
  protected lastPkce?: PkcePair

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
   * Merge additional scopes onto the requested set (de-duplicated) — the Laravel
   * `Provider::scopes($scopes)` equivalent. Chainable.
   */
  scopes(...names: string[]): this {
    this.scopeList = [...new Set([...this.scopeList, ...names])]
    return this
  }

  /** Replace the requested scopes outright — the Laravel `Provider::setScopes($scopes)`. Chainable. */
  setScopes(names: readonly string[]): this {
    this.scopeList = [...new Set(names)]
    return this
  }

  /** The currently requested scopes — the Laravel `Provider::getScopes()`. */
  getScopes(): string[] {
    return [...this.scopeList]
  }

  /**
   * Merge extra parameters into the authorize URL (e.g. `prompt`, `access_type`) — the Laravel
   * `Provider::with($parameters)` equivalent. Later calls merge over earlier ones. Chainable.
   */
  with(parameters: Record<string, string>): this {
    this.customParameters = { ...this.customParameters, ...parameters }
    return this
  }

  /** Run the flow without a `state` parameter — the Laravel `Provider::stateless()`. Chainable. */
  stateless(): this {
    this.isStateless = true
    return this
  }

  /** Enable the PKCE (S256) extension on the authorize URL and token exchange. Chainable. */
  enablePkce(): this {
    this.usesPkce = true
    return this
  }

  /**
   * The anti-forgery `state` generated for the most recent {@link AbstractProvider.redirect}, or
   * `undefined` in stateless mode / before `redirect()` is called. The Laravel session `state` value —
   * the caller persists it and compares it against the `state` returned to the callback.
   */
  getState(): string | undefined {
    return this.lastState
  }

  /**
   * The PKCE pair generated for the most recent {@link AbstractProvider.redirect}, or `undefined` when
   * PKCE is disabled / before `redirect()` is called. The caller persists `verifier` to pass to
   * {@link AbstractProvider.user}.
   */
  getPkce(): PkcePair | undefined {
    return this.lastPkce
  }

  // --- Step 1: redirect ----------------------------------------------------

  /**
   * Build the provider's authorize URL — the Laravel `Provider::redirect()` target. Generates (and
   * stores) a fresh `state` unless {@link AbstractProvider.stateless}, adds a PKCE challenge when
   * enabled, and appends `response_type=code`, the client id, redirect URI, space-joined scopes, and
   * any {@link AbstractProvider.with} parameters.
   */
  redirect(): string {
    const url = new URL(this.config.authUrl)
    const params = url.searchParams
    params.set('client_id', this.config.clientId)
    params.set('redirect_uri', this.config.redirectUrl)
    params.set('scope', this.formatScopes())
    params.set('response_type', 'code')

    if (!this.isStateless) {
      const state = this.generateState()
      this.lastState = state
      params.set('state', state)
    }

    if (this.usesPkce) {
      const pkce = this.generatePkce()
      this.lastPkce = pkce
      params.set('code_challenge', pkce.challenge)
      params.set('code_challenge_method', 'S256')
    }

    for (const [key, value] of Object.entries(this.customParameters)) {
      params.set(key, value)
    }

    return url.toString()
  }

  // --- Step 2: exchange code → user ----------------------------------------

  /**
   * Complete the flow — the Laravel `Provider::user()`. POSTs the authorization `code` to the token
   * endpoint (form-encoded with `Accept: application/json` by default), then fetches and maps the
   * profile. The optional `state` is the value returned to the callback; it is forwarded to
   * {@link AbstractProvider.validateState} (a no-op seam by default — the caller owns the comparison).
   */
  async user(code: string, state?: string): Promise<SocialiteUser> {
    this.validateState(state)
    const token = await this.getAccessToken(code)
    return this.userFromTokenResponse(token)
  }

  /**
   * Fetch and map a user from an existing access `token`, skipping the code exchange — the Laravel
   * `Provider::userFromToken($token)` equivalent.
   */
  userFromToken(token: string): Promise<SocialiteUser> {
    return this.userFromTokenResponse({ accessToken: token })
  }

  /**
   * Exchange an authorization `code` for a {@link TokenResponse} at the token endpoint — the Laravel
   * `Provider::getAccessTokenResponse($code)` equivalent. Sends the standard
   * `authorization_code` grant body (plus the PKCE `code_verifier` when enabled), as form data with
   * `Accept: application/json` by default, and decodes the JSON response.
   */
  async getAccessToken(code: string): Promise<TokenResponse> {
    const fields = this.tokenFields(code)
    const request = this.http.acceptJson()
    const response = await (this.tokenRequestFormat === 'form'
      ? request.asForm().post(this.config.tokenUrl, fields)
      : request.asJson().post(this.config.tokenUrl, fields))
    return this.parseTokenResponse(asRecord(response.json()))
  }

  /**
   * Map a raw provider profile to a {@link SocialiteUserAttributes}. The Laravel
   * `Provider::mapUserToObject($user)` equivalent — overridden by each concrete driver for its shape.
   * The generic base pulls the conventional OpenID-ish fields (`id`/`sub`, `name`, `email`,
   * `picture`/`avatar_url`/`avatar`) so the bare `oauth2` driver still yields a usable user.
   */
  mapUserToObject(raw: Record<string, unknown>): SocialiteUserAttributes {
    const attributes: SocialiteUserAttributes = {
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
   * {@link SocialiteUser} (mapped attributes + token fields + raw payload). The shared tail of
   * {@link AbstractProvider.user} and {@link AbstractProvider.userFromToken}.
   */
  protected async userFromTokenResponse(token: TokenResponse): Promise<SocialiteUser> {
    const raw = await this.getUserByToken(token.accessToken)
    const attributes = this.mapUserToObject(raw)
    return new SocialiteUser(attributes, this.tokenFor(token), raw)
  }

  /**
   * GET the raw user profile from the user endpoint with a Bearer access token — the Laravel
   * `Provider::getUserByToken($token)` equivalent. Returns the decoded JSON payload untouched.
   */
  protected async getUserByToken(accessToken: string): Promise<Record<string, unknown>> {
    const response = await this.http.withToken(accessToken).acceptJson().get(this.config.userUrl)
    return asRecord(response.json())
  }

  /** Build the token-exchange request body (the `authorization_code` grant + PKCE verifier). */
  protected tokenFields(code: string): Record<string, string> {
    const fields: Record<string, string> = {
      grant_type: 'authorization_code',
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      code,
      redirect_uri: this.config.redirectUrl,
    }
    if (this.usesPkce && this.lastPkce !== undefined) {
      fields['code_verifier'] = this.lastPkce.verifier
    }
    return fields
  }

  /** Decode the standard OAuth2 token-response fields from the JSON body. */
  protected parseTokenResponse(body: Record<string, unknown>): TokenResponse {
    const result: TokenResponse = { accessToken: stringField(body, 'access_token') ?? '' }
    const refreshToken = stringField(body, 'refresh_token')
    const expiresIn = numberField(body, 'expires_in')
    if (refreshToken !== undefined) result.refreshToken = refreshToken
    if (expiresIn !== undefined) result.expiresIn = expiresIn
    return result
  }

  /** Narrow a {@link TokenResponse} into the {@link SocialiteUser} token fields, dropping absent ones. */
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
   * Validate the `state` returned to the callback. A seam (no-op by default) — applications that keep
   * `state` in the session override this to compare it. Stateless mode skips it entirely.
   */
  protected validateState(_state?: string): void {
    // Intentionally empty: the caller owns persisting and comparing `state`. Overridable.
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
