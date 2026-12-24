/**
 * Password reset - the conventional API layer. A {@link PasswordBroker} drives the
 * "forgot password" flow: find the user, throttle re-sends, mint a single-use time-limited token,
 * hand it to a sender callback, and later verify it before letting a callback persist the new
 * password. Tokens live behind a {@link TokenRepository} seam; {@link ArrayTokenRepository} is the
 * in-memory implementation (token hashes only, an injected clock for expiry/throttle, the
 * `@plinthjs/encryption` {@link Hasher} for hashing). The broker is transport-agnostic - the caller
 * supplies how the link is delivered and how the password is saved.
 */
import { randomBytes } from 'node:crypto'

import { PasswordReset } from './events'

import type { AuthEvents, Authenticatable, Credentials, UserProvider } from './contracts'
import type { Hasher } from '@plinthjs/encryption'

/** The outcome of a broker operation - the `Password::*` status constants. */
export const PasswordStatus = {
  ResetLinkSent: 'passwords.sent',
  PasswordReset: 'passwords.reset',
  InvalidUser: 'passwords.user',
  InvalidToken: 'passwords.token',
  InvalidPassword: 'passwords.password',
  ResetThrottled: 'passwords.throttled',
} as const

/** A password-broker status value. */
export type PasswordStatus = (typeof PasswordStatus)[keyof typeof PasswordStatus]

/** Stores, verifies, and expires password-reset tokens. */
export interface TokenRepository {
  /** Mint, store, and return a fresh plaintext token for `user` (only its hash is kept). */
  create(user: Authenticatable): Promise<string>
  /** Whether `token` matches a stored, non-expired token for `user`. */
  exists(user: Authenticatable, token: string): Promise<boolean>
  /**
   * Use up `token`: forget it, and return whether it was valid. When the same token is used several
   * times at once, only one call may return `true`.
   */
  consume(user: Authenticatable, token: string): Promise<boolean>
  /** Whether `user` was issued a token within the throttle window (for re-send throttling). */
  recentlyCreatedToken(user: Authenticatable): Promise<boolean>
  /** Forget `user`'s token. */
  delete(user: Authenticatable): Promise<void>
  /** Purge every expired token. */
  deleteExpired(): Promise<void>
}

interface StoredToken {
  hashed: string
  createdAt: number
}

/** Options for {@link ArrayTokenRepository}. */
export interface ArrayTokenRepositoryOptions {
  /** Hasher used to store token hashes (never the plaintext). */
  hasher: Hasher
  /** Token lifetime in minutes. Default `60`. */
  expireMinutes?: number
  /** Re-send throttle window in seconds. Default `60`. */
  throttleSeconds?: number
  /** Injected clock for deterministic expiry/throttle. Default `() => new Date()`. */
  now?: () => Date
  /** Plaintext token generator. Default 40 random hex chars; tests may inject a fixed value. */
  createToken?: () => string
}

/** In-memory {@link TokenRepository}, keyed by the user's auth identifier - ideal for tests/small apps. */
export class ArrayTokenRepository implements TokenRepository {
  private readonly store = new Map<string | number, StoredToken>()
  private readonly hasher: Hasher
  private readonly expireMinutes: number
  private readonly throttleSeconds: number
  private readonly now: () => Date
  private readonly makeToken: () => string

  constructor(options: ArrayTokenRepositoryOptions) {
    this.hasher = options.hasher
    this.expireMinutes = options.expireMinutes ?? 60
    this.throttleSeconds = options.throttleSeconds ?? 60
    this.now = options.now ?? ((): Date => new Date())
    this.makeToken = options.createToken ?? ((): string => randomBytes(20).toString('hex'))
  }

  async create(user: Authenticatable): Promise<string> {
    const token = this.makeToken()
    this.store.set(user.getAuthIdentifier(), {
      hashed: this.hasher.make(token),
      createdAt: this.now().getTime(),
    })
    return token
  }

  async exists(user: Authenticatable, token: string): Promise<boolean> {
    const record = this.store.get(user.getAuthIdentifier())
    if (record === undefined || this.expired(record)) return false
    return this.hasher.check(token, record.hashed)
  }

  async consume(user: Authenticatable, token: string): Promise<boolean> {
    const record = this.store.get(user.getAuthIdentifier())
    if (record === undefined || this.expired(record)) return false
    if (!this.hasher.check(token, record.hashed)) return false
    return this.store.delete(user.getAuthIdentifier())
  }

  async recentlyCreatedToken(user: Authenticatable): Promise<boolean> {
    const record = this.store.get(user.getAuthIdentifier())
    if (record === undefined) return false
    return (this.now().getTime() - record.createdAt) / 1000 < this.throttleSeconds
  }

  async delete(user: Authenticatable): Promise<void> {
    this.store.delete(user.getAuthIdentifier())
  }

  async deleteExpired(): Promise<void> {
    for (const [key, record] of this.store) {
      if (this.expired(record)) this.store.delete(key)
    }
  }

  private expired(record: StoredToken): boolean {
    return (this.now().getTime() - record.createdAt) / 60_000 >= this.expireMinutes
  }
}

/** Credentials for a reset: the lookup fields plus the `token` and new `password`. */
export type ResetCredentials = Credentials & { token: string; password: string }

/** A callback that delivers the reset link/token to the user (email, SMS, …). */
export type ResetLinkSender = (user: Authenticatable, token: string) => void | Promise<void>

/** A callback that persists the user's new password. */
export type PasswordResetCallback = (
  user: Authenticatable,
  password: string,
) => void | Promise<void>

/** Drives the password-reset flow over a {@link UserProvider} and {@link TokenRepository}. */
export class PasswordBroker {
  private readonly events: AuthEvents | undefined

  constructor(
    private readonly users: UserProvider,
    private readonly tokens: TokenRepository,
    events?: AuthEvents,
  ) {
    this.events = events
  }

  /**
   * Send a reset link: resolve the user from `credentials`, throttle repeat requests, mint a token,
   * and hand it to `send`. Returns {@link PasswordStatus.ResetLinkSent} on success.
   */
  async sendResetLink(credentials: Credentials, send: ResetLinkSender): Promise<PasswordStatus> {
    const user = await this.users.retrieveByCredentials(credentials)
    if (user === null) return PasswordStatus.InvalidUser
    if (await this.tokens.recentlyCreatedToken(user)) return PasswordStatus.ResetThrottled
    const token = await this.tokens.create(user)
    try {
      await send(user, token)
    } catch (error) {
      // Nobody received this token: forget it, so the throttle does not block a retry.
      await this.tokens.delete(user)
      throw error
    }
    return PasswordStatus.ResetLinkSent
  }

  /**
   * Whether `token` would still reset the password of the user that `credentials` finds. Use it to
   * decide whether to show the form; {@link PasswordBroker.reset} checks again.
   */
  async tokenIsValid(credentials: Credentials, token: string): Promise<boolean> {
    const user = await this.users.retrieveByCredentials(credentials)
    return user !== null && (await this.tokens.exists(user, token))
  }

  /**
   * Reset a password: resolve the user, require a non-empty password, use up the token, then run
   * `reset` to persist. Returns {@link PasswordStatus.PasswordReset} on success. The token is gone
   * even if `reset` throws, so the user then needs a new link.
   */
  async reset(
    credentials: ResetCredentials,
    reset: PasswordResetCallback,
  ): Promise<PasswordStatus> {
    const user = await this.users.retrieveByCredentials(this.lookupOnly(credentials))
    if (user === null) return PasswordStatus.InvalidUser
    if (typeof credentials.password !== 'string' || credentials.password === '') {
      return PasswordStatus.InvalidPassword
    }
    if (!(await this.tokens.consume(user, credentials.token))) return PasswordStatus.InvalidToken
    await reset(user, credentials.password)
    this.events?.dispatch(new PasswordReset(user))
    return PasswordStatus.PasswordReset
  }

  /** The user-lookup credentials, with `token`/`password` removed so they don't act as match fields. */
  private lookupOnly(credentials: Credentials): Credentials {
    const lookup: Credentials = {}
    for (const [key, value] of Object.entries(credentials)) {
      if (key !== 'token' && key !== 'password') lookup[key] = value
    }
    return lookup
  }
}
