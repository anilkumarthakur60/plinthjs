/**
 * Authentication guards — the Laravel `SessionGuard` (stateful, web) and `TokenGuard` (stateless,
 * API). A {@link SessionGuard} persists the authenticated user's id in the session and lazily
 * resolves the user through a {@link UserProvider}; a {@link TokenGuard} authenticates each request
 * from a bearer/query/input token with no server-side state. Both cache the resolved user per
 * instance so repeated `user()` calls hit the provider once.
 */
import { randomBytes } from 'node:crypto'

import type { Authenticatable, Credentials, Guard, StatefulGuard, UserProvider } from './contracts'
import type { Request } from '@mason/http'
import type { Session } from '@mason/session'

/** Default session key holding the authenticated user's identifier. */
const SESSION_KEY = 'auth.id'

/** Default request field/query key holding an API token. */
const TOKEN_KEY = 'api_token'

/** Session-backed, stateful guard. The Laravel `SessionGuard` equivalent. */
export class SessionGuard implements StatefulGuard {
  private cachedUser: Authenticatable | null = null
  private resolved = false

  constructor(
    private readonly provider: UserProvider,
    private readonly session: Session,
    private readonly key: string = SESSION_KEY,
  ) {}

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
    if (user === null) return false
    return this.provider.validateCredentials(user, credentials)
  }

  async attempt(credentials: Credentials): Promise<boolean> {
    const user = await this.provider.retrieveByCredentials(credentials)
    if (user === null) return false
    if (await this.provider.validateCredentials(user, credentials)) {
      this.login(user)
      return true
    }
    return false
  }

  async once(credentials: Credentials): Promise<boolean> {
    const user = await this.provider.retrieveByCredentials(credentials)
    if (user === null) return false
    if (await this.provider.validateCredentials(user, credentials)) {
      this.setUser(user)
      return true
    }
    return false
  }

  login(user: Authenticatable): void {
    this.session.put(this.key, user.getAuthIdentifier())
    this.setUser(user)
  }

  async loginUsingId(id: string | number): Promise<Authenticatable | null> {
    const user = await this.provider.retrieveById(id)
    if (user !== null) this.login(user)
    return user
  }

  logout(): void {
    this.session.forget(this.key)
    this.cachedUser = null
    this.resolved = true
  }

  setUser(user: Authenticatable): void {
    this.cachedUser = user
    this.resolved = true
  }

  /**
   * Issue a fresh remember-me token for `user`, persist it through the provider, and return the
   * recaller value (`id|token`) to store in a long-lived cookie. The Laravel "remember me" persist.
   */
  async remember(user: Authenticatable): Promise<string> {
    const token = randomBytes(20).toString('hex')
    await this.provider.updateRememberToken(user, token)
    return recallerValue(user.getAuthIdentifier(), token)
  }

  /**
   * Authenticate from a recaller cookie value (`id|token`), logging the user in for the session on a
   * constant-time token match (the Laravel `viaRemember` path). Returns the user, or `null`.
   */
  async loginUsingRecaller(value: string): Promise<Authenticatable | null> {
    const recaller = parseRecaller(value)
    if (recaller === null) return null
    const user = await this.provider.retrieveByToken(recaller.id, recaller.token)
    if (user !== null) this.login(user)
    return user
  }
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

/** Stateless token guard. The Laravel `TokenGuard` equivalent. */
export class TokenGuard implements Guard {
  private cachedUser: Authenticatable | null = null
  private resolved = false

  constructor(
    private readonly provider: UserProvider,
    private readonly request: Request,
    private readonly inputKey: string = TOKEN_KEY,
  ) {}

  async user(): Promise<Authenticatable | null> {
    if (this.resolved) return this.cachedUser
    const token = this.tokenForRequest()
    this.cachedUser =
      token === undefined
        ? null
        : await this.provider.retrieveByCredentials({ [this.inputKey]: token })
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
    if (user === null) return false
    return this.provider.validateCredentials(user, credentials)
  }

  setUser(user: Authenticatable): void {
    this.cachedUser = user
    this.resolved = true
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
