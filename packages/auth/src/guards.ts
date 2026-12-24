/**
 * Authentication guards - the `SessionGuard` (stateful, web), `TokenGuard` (stateless,
 * API), and `RequestGuard` (closure-driven). A {@link SessionGuard} persists the authenticated
 * user's id in the session and lazily resolves the user through a {@link UserProvider}; a
 * {@link TokenGuard} authenticates each request from a bearer/query/input token with no server-side
 * state; a {@link RequestGuard} delegates to a callback over the request (the `Auth::viaRequest`
 * driver). All cache the resolved user per instance so repeated `user()` calls hit the provider
 * once, and all accept an optional {@link AuthEvents} dispatcher that fires the auth events
 * at the equivalent moments (zero overhead when unset).
 */
import { randomBytes } from 'node:crypto'

import { Request, Response as HttpResponse } from '@plinthjs/http'

import {
  Attempting,
  Authenticated,
  CurrentDeviceLogout,
  Failed,
  Login,
  Logout,
  OtherDeviceLogout,
  Validated,
} from './events'

import type {
  AuthEvents,
  Authenticatable,
  Credentials,
  Guard,
  Rememberable,
  StatefulGuard,
  UserProvider,
} from './contracts'
import type { Session } from '@plinthjs/session'

/** Default session key holding the authenticated user's identifier. */
const SESSION_KEY = 'auth.id'

/** Default request field/query key holding an API token. */
const TOKEN_KEY = 'api_token'

/**
 * Session key holding the hash of the authenticated user's password - the conventional
 * `AuthenticateSession` mechanism. The session middleware compares it against the user's current
 * hash each request, so {@link SessionGuard.logoutOtherDevices} (which re-hashes the password)
 * invalidates every other session while this one is kept in step.
 */
export const PASSWORD_HASH_SESSION_KEY = 'auth.password_hash'

/** Default "remember me" cookie lifetime in minutes (400 days) - the conventional `$rememberDuration`. */
const DEFAULT_REMEMBER_DURATION = 576_000

/** An `attemptWhen` callback - runs after credential validation; all must return `true` to log in. */
export type AttemptCallback = (
  user: Authenticatable,
  guard: SessionGuard,
) => boolean | Promise<boolean>

/** Options for {@link SessionGuard}. */
export interface SessionGuardOptions {
  /** Guard name carried on dispatched events. Default `'web'`. */
  name?: string
  /** The current request - required only for the HTTP Basic helpers. */
  request?: Request
  /** Optional event dispatcher; when unset no events are dispatched. */
  events?: AuthEvents
  /**
   * Rotates the session id on login, the defence against session fixation. Defaults to calling
   * `session.regenerate()` with a fresh random id (which also destroys the old store entry when the
   * session is saved by the `SessionManager`). Pass `false` to opt out (not recommended) or a
   * function to rotate in your own way.
   */
  regenerateSession?: false | (() => void)
}

/** Session-backed, stateful guard. */
export class SessionGuard implements StatefulGuard {
  private cachedUser: Authenticatable | null = null
  private resolved = false
  private lastAttempted: Authenticatable | null = null
  private viaRememberFlag = false
  private rememberDuration = DEFAULT_REMEMBER_DURATION
  private request: Request | undefined
  private readonly name: string
  private readonly events: AuthEvents | undefined
  private readonly regenerateSession: false | (() => void)
  private pendingRecaller: string | null = null

  constructor(
    private readonly provider: UserProvider,
    private readonly session: Session,
    private readonly key: string = SESSION_KEY,
    options: SessionGuardOptions = {},
  ) {
    this.name = options.name ?? 'web'
    this.request = options.request
    this.events = options.events
    this.regenerateSession =
      options.regenerateSession ??
      ((): void => {
        this.session.regenerate(randomBytes(20).toString('hex'))
      })
  }

  async user(): Promise<Authenticatable | null> {
    if (this.resolved) return this.cachedUser
    const id = this.session.get<string | number>(this.key)
    this.cachedUser = id === null ? null : await this.provider.retrieveById(id)
    this.resolved = true
    return this.cachedUser
  }

  async check(): Promise<boolean> {
    return (await this.user()) !== null
  }

  async guest(): Promise<boolean> {
    return !(await this.check())
  }

  async id(): Promise<string | number | null> {
    const user = await this.user()
    return user === null ? null : user.getAuthIdentifier()
  }

  async validate(credentials: Credentials): Promise<boolean> {
    const user = await this.provider.retrieveByCredentials(credentials)
    this.lastAttempted = user
    if (user === null) return false
    return this.hasValidCredentials(user, credentials)
  }

  /**
   * Validate credentials and log the user in. With `remember` set, a remember-me token is issued
   * through the provider (as {@link SessionGuard.remember} does) and the recaller cookie value is
   * held for {@link SessionGuard.pullRecaller}; the `Login` event carries `remember: true`.
   */
  async attempt(credentials: Credentials, remember = false): Promise<boolean> {
    return this.attemptWhen(credentials, [], remember)
  }

  /**
   * The recaller cookie value (`id|token`) issued by the last remembered {@link SessionGuard.attempt},
   * returned once and then cleared. Write it to a long-lived cookie (see
   * {@link SessionGuard.getRememberDuration}); `null` when no remember-me login just happened.
   */
  pullRecaller(): string | null {
    const value = this.pendingRecaller
    this.pendingRecaller = null
    return value
  }

  /**
   * Attempt to authenticate with additional callbacks - the `attemptWhen`. The callbacks
   * run after the credentials validate, receiving the user and this guard; every one must return
   * `true` (a falsy result fails the attempt without logging the user in).
   */
  async attemptWhen(
    credentials: Credentials,
    callbacks: AttemptCallback | readonly AttemptCallback[] = [],
    remember = false,
  ): Promise<boolean> {
    this.events?.dispatch(new Attempting(this.name, credentials))
    const user = await this.provider.retrieveByCredentials(credentials)
    this.lastAttempted = user
    if (
      user !== null &&
      (await this.hasValidCredentials(user, credentials)) &&
      (await this.shouldLogin(callbacks, user))
    ) {
      await this.provider.rehashPasswordIfRequired?.(user, credentials)
      if (remember) this.pendingRecaller = await this.remember(user)
      this.login(user, remember)
      return true
    }
    this.events?.dispatch(new Failed(this.name, user, credentials))
    return false
  }

  async once(credentials: Credentials): Promise<boolean> {
    this.events?.dispatch(new Attempting(this.name, credentials))
    const user = await this.provider.retrieveByCredentials(credentials)
    this.lastAttempted = user
    if (user !== null && (await this.hasValidCredentials(user, credentials))) {
      this.setUser(user)
      return true
    }
    return false
  }

  login(user: Authenticatable, remember = false): void {
    this.updateSession(user)
    this.events?.dispatch(new Login(this.name, user, remember))
    this.setUser(user)
  }

  async loginUsingId(id: string | number): Promise<Authenticatable | null> {
    const user = await this.provider.retrieveById(id)
    if (user !== null) this.login(user)
    return user
  }

  /**
   * Log the current user out, cycling the remember token so every recaller dies - the conventional
   * `logout`. The session keys are cleared synchronously; the returned promise resolves once the
   * token has been cycled through the provider and the `Logout` event dispatched.
   */
  logout(): Promise<void> {
    return this.performLogout(true)
  }

  /**
   * Log the current user out on this device only - the `logoutCurrentDevice`. Unlike
   * {@link SessionGuard.logout} the remember token is *not* cycled, so other remembered devices
   * stay logged in. Dispatches `CurrentDeviceLogout`.
   */
  logoutCurrentDevice(): Promise<void> {
    return this.performLogout(false)
  }

  /**
   * Invalidate the user's sessions on every other device - the `logoutOtherDevices`.
   * Validates `password` against the current user (throwing when it does not match), then:
   *
   * - force re-hashes the password through {@link UserProvider.rehashPasswordIfRequired} (when the
   *   provider supports it) and refreshes this session's stored password hash, so any session
   *   checked by `authenticateSession` whose stored hash is now stale is logged out - the same
   *   session-password-hash mechanism the conventional `AuthenticateSession` middleware uses; and
   * - cycles the remember token, killing every previously issued recaller cookie.
   *
   * Returns the fresh recaller value for *this* device, or `null` when nobody is authenticated.
   */
  async logoutOtherDevices(password: string): Promise<string | null> {
    const user = await this.user()
    if (user === null) return null
    if (!(await this.provider.validateCredentials(user, { password }))) {
      throw new Error('The given password does not match the current password.')
    }
    await this.provider.rehashPasswordIfRequired?.(user, { password }, true)
    this.session.put(PASSWORD_HASH_SESSION_KEY, user.getAuthPassword())
    const recaller = await this.remember(user, true)
    this.events?.dispatch(new OtherDeviceLogout(this.name, user))
    return recaller
  }

  setUser(user: Authenticatable): void {
    this.cachedUser = user
    this.resolved = true
    this.events?.dispatch(new Authenticated(this.name, user))
  }

  /** Set the current request (used by the HTTP Basic helpers). */
  setRequest(request: Request): this {
    this.request = request
    return this
  }

  /** The last user a credential attempt resolved, or `null`. */
  getLastAttempted(): Authenticatable | null {
    return this.lastAttempted
  }

  /** Whether the current user was authenticated via a remember-me recaller. */
  viaRemember(): boolean {
    return this.viaRememberFlag
  }

  /**
   * Set how long (in minutes) issued recaller cookies should live. The guard does not write cookies itself; read it back via
   * {@link SessionGuard.getRememberDuration} when turning a recaller value into a cookie.
   */
  setRememberDuration(minutes: number): this {
    this.rememberDuration = minutes
    return this
  }

  /** The "remember me" cookie lifetime in minutes. */
  getRememberDuration(): number {
    return this.rememberDuration
  }

  /**
   * Attempt HTTP Basic authentication, logging the user in for the session - the `basic`.
   * Resolves to `undefined` when already authenticated or when the `Authorization: Basic` header
   * validates; otherwise resolves to a `401` challenge response (`WWW-Authenticate: Basic`).
   * Requires the request (constructor option or {@link SessionGuard.setRequest}).
   */
  async basic(field = 'email'): Promise<HttpResponse | undefined> {
    if (await this.check()) return undefined
    const credentials = this.basicCredentialsFromRequest(field)
    if (credentials !== null && (await this.attempt(credentials))) return undefined
    return failedBasicResponse()
  }

  /**
   * Perform a stateless HTTP Basic attempt (no session persistence) - the `onceBasic`.
   * Resolves to `undefined` on success, or the `401` challenge response on failure.
   */
  async onceBasic(field = 'email'): Promise<HttpResponse | undefined> {
    const credentials = this.basicCredentialsFromRequest(field)
    if (credentials !== null && (await this.once(credentials))) return undefined
    return failedBasicResponse()
  }

  /**
   * The recaller value (`id|token`) to store in a long-lived cookie. A user has one token, shared by
   * their devices, so an existing one is reused: logging in on a phone must not log out a laptop.
   * Pass `fresh` to replace it, which forgets every other device.
   */
  async remember(user: Authenticatable, fresh = false): Promise<string> {
    if (!fresh && hasRememberToken(user)) {
      return recallerValue(user.getAuthIdentifier(), user.getRememberToken())
    }
    const token = randomBytes(20).toString('hex')
    await this.provider.updateRememberToken(user, token)
    return recallerValue(user.getAuthIdentifier(), token)
  }

  /**
   * Authenticate from a recaller cookie value (`id|token`), logging the user in for the session on a
   * constant-time token match. Returns the user, or `null`.
   */
  async loginUsingRecaller(value: string): Promise<Authenticatable | null> {
    const recaller = parseRecaller(value)
    if (recaller === null) return null
    const user = await this.provider.retrieveByToken(recaller.id, recaller.token)
    if (user !== null) {
      this.viaRememberFlag = true
      this.updateSession(user)
      this.events?.dispatch(new Login(this.name, user, true))
      this.setUser(user)
    }
    return user
  }

  /** Rotate the session id, then persist the user's id and current password hash into the session. */
  private updateSession(user: Authenticatable): void {
    // Rotate first so nothing a pre-login id holder knows about survives into the logged-in session.
    if (this.regenerateSession !== false) this.regenerateSession()
    this.session.put(this.key, user.getAuthIdentifier())
    this.session.put(PASSWORD_HASH_SESSION_KEY, user.getAuthPassword())
  }

  /** Whether `credentials` validate against `user`, dispatching `Validated` when they do. */
  private async hasValidCredentials(
    user: Authenticatable,
    credentials: Credentials,
  ): Promise<boolean> {
    const valid = await this.provider.validateCredentials(user, credentials)
    if (valid) this.events?.dispatch(new Validated(this.name, user))
    return valid
  }

  /** Run the `attemptWhen` callbacks; every one must return `true` for the login to proceed. */
  private async shouldLogin(
    callbacks: AttemptCallback | readonly AttemptCallback[],
    user: Authenticatable,
  ): Promise<boolean> {
    const list = typeof callbacks === 'function' ? [callbacks] : callbacks
    for (const callback of list) {
      if (!(await callback(user, this))) return false
    }
    return true
  }

  /** Clear the session synchronously, then finish teardown (token cycling + event) async. */
  private performLogout(cycleToken: boolean): Promise<void> {
    const known = this.resolved ? this.cachedUser : null
    const id = this.session.get<string | number>(this.key)
    this.session.forget(this.key)
    this.session.forget(PASSWORD_HASH_SESSION_KEY)
    this.cachedUser = null
    this.resolved = true
    this.viaRememberFlag = false
    return this.finishLogout(known, id, cycleToken)
  }

  /** Resolve the user that was logged out, cycle their remember token, and dispatch the event. */
  private async finishLogout(
    known: Authenticatable | null,
    id: string | number | null,
    cycleToken: boolean,
  ): Promise<void> {
    const user = known ?? (id === null ? null : await this.provider.retrieveById(id))
    if (user === null) return
    if (cycleToken && hasRememberToken(user)) {
      await this.provider.updateRememberToken(user, randomBytes(20).toString('hex'))
    }
    this.events?.dispatch(
      cycleToken ? new Logout(this.name, user) : new CurrentDeviceLogout(this.name, user),
    )
  }

  /** Parse `Authorization: Basic …` from the request into `{ [field], password }`, or `null`. */
  private basicCredentialsFromRequest(field: string): Credentials | null {
    if (this.request === undefined) return null
    const header = this.request.header('authorization')
    if (!header?.toLowerCase().startsWith('basic ')) return null
    const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8')
    const separator = decoded.indexOf(':')
    if (separator === -1) return null
    return { [field]: decoded.slice(0, separator), password: decoded.slice(separator + 1) }
  }
}

/** The `401` challenge sent when HTTP Basic authentication fails. */
function failedBasicResponse(): HttpResponse {
  return HttpResponse.make('Invalid Basic credentials.', 401).withHeaders({
    'WWW-Authenticate': 'Basic',
  })
}

/** Whether `user` exposes a non-empty remember-me token. */
function hasRememberToken(
  user: Authenticatable,
): user is Authenticatable & { getRememberToken(): string } {
  if (!('getRememberToken' in user)) return false
  const token = (user as Authenticatable & Rememberable).getRememberToken()
  return typeof token === 'string' && token.length > 0
}

/** Encode a recaller cookie value from a user id and remember-me token. */
function recallerValue(id: string | number, token: string): string {
  return `${String(id)}|${token}`
}

/** Parse a recaller cookie value (`id|token`) into its parts, or `null` if malformed. */
function parseRecaller(value: string): { id: string; token: string } | null {
  const separator = value.indexOf('|')
  if (separator <= 0) return null
  const token = value.slice(separator + 1)
  if (token.length === 0) return null
  return { id: value.slice(0, separator), token }
}

/** Options for {@link TokenGuard}. */
export interface TokenGuardOptions {
  /** Guard name carried on dispatched events. Default `'api'`. */
  name?: string
  /** Optional event dispatcher; when unset no events are dispatched. */
  events?: AuthEvents
}

/** Stateless token guard. */
export class TokenGuard implements Guard {
  private cachedUser: Authenticatable | null = null
  private resolved = false
  private readonly name: string
  private readonly events: AuthEvents | undefined

  constructor(
    private readonly provider: UserProvider,
    private readonly request: Request,
    private readonly inputKey: string = TOKEN_KEY,
    options: TokenGuardOptions = {},
  ) {
    this.name = options.name ?? 'api'
    this.events = options.events
  }

  async user(): Promise<Authenticatable | null> {
    if (this.resolved) return this.cachedUser
    const token = this.tokenForRequest()
    this.cachedUser =
      token === undefined
        ? null
        : await this.provider.retrieveByCredentials({ [this.inputKey]: token })
    this.resolved = true
    if (this.cachedUser !== null) {
      this.events?.dispatch(new Authenticated(this.name, this.cachedUser))
    }
    return this.cachedUser
  }

  async check(): Promise<boolean> {
    return (await this.user()) !== null
  }

  async guest(): Promise<boolean> {
    return !(await this.check())
  }

  async id(): Promise<string | number | null> {
    const user = await this.user()
    return user === null ? null : user.getAuthIdentifier()
  }

  async validate(credentials: Credentials): Promise<boolean> {
    const user = await this.provider.retrieveByCredentials(credentials)
    if (user === null) return false
    return this.provider.validateCredentials(user, credentials)
  }

  setUser(user: Authenticatable): void {
    this.cachedUser = user
    this.resolved = true
    this.events?.dispatch(new Authenticated(this.name, user))
  }

  /** Read the API token from the bearer header, then the query string, then the input bag. */
  private tokenForRequest(): string | undefined {
    const bearer = this.request.bearerToken()
    if (bearer !== undefined) return bearer
    const query = this.request.query(this.inputKey)
    if (typeof query === 'string' && query.length > 0) return query
    const input = this.request.input<string>(this.inputKey)
    return typeof input === 'string' && input.length > 0 ? input : undefined
  }
}

/**
 * The user-resolver callback behind a {@link RequestGuard} - the closure passed to
 * `Auth::viaRequest`. Receives the request (and the provider, when one was registered) and returns
 * the authenticated user, or `null`/`undefined` for a guest.
 */
export type RequestUserResolver = (
  request: Request,
  provider?: UserProvider,
) => Authenticatable | null | undefined | Promise<Authenticatable | null | undefined>

/**
 * Closure-driven guard over the current request - the `RequestGuard` (the engine behind
 * `Auth::viaRequest`). Resolves the user once per instance through the callback.
 */
export class RequestGuard implements Guard {
  private cachedUser: Authenticatable | null = null
  private resolved = false
  private request: Request | undefined

  constructor(
    private readonly callback: RequestUserResolver,
    request?: Request,
    private readonly provider?: UserProvider | undefined,
  ) {
    this.request = request
  }

  async user(): Promise<Authenticatable | null> {
    if (this.resolved) return this.cachedUser
    this.cachedUser =
      this.request === undefined
        ? null
        : ((await this.callback(this.request, this.provider)) ?? null)
    this.resolved = true
    return this.cachedUser
  }

  async check(): Promise<boolean> {
    return (await this.user()) !== null
  }

  async guest(): Promise<boolean> {
    return !(await this.check())
  }

  async id(): Promise<string | number | null> {
    const user = await this.user()
    return user === null ? null : user.getAuthIdentifier()
  }

  /**
   * Whether the callback resolves a user for `credentials['request']` - the conventional
   * `RequestGuard::validate`, which runs the resolver against the given request.
   */
  async validate(credentials: Credentials): Promise<boolean> {
    const request = credentials['request']
    if (!(request instanceof Request)) return false
    return ((await this.callback(request, this.provider)) ?? null) !== null
  }

  setUser(user: Authenticatable): void {
    this.cachedUser = user
    this.resolved = true
  }

  /** Swap the request and reset the cached user. */
  setRequest(request: Request): this {
    this.request = request
    this.cachedUser = null
    this.resolved = false
    return this
  }
}
