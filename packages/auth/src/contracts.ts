/**
 * Authentication contracts — the Laravel `Illuminate\Contracts\Auth` interfaces. {@link Authenticatable}
 * is a user that can be authenticated; {@link UserProvider} retrieves and validates users from
 * storage; {@link Guard} reads who the current user is; {@link StatefulGuard} also logs them in/out.
 */

/** A user that can be authenticated. The Laravel `Authenticatable` contract. */
export interface Authenticatable {
  /** The unique identifier (primary key) for the user. */
  getAuthIdentifier(): string | number
  /** The name of the identifier field (e.g. `id`). */
  getAuthIdentifierName(): string
  /** The hashed password used to validate credentials. */
  getAuthPassword(): string
}

/** Login credentials — typically `{ email, password }`. */
export type Credentials = Record<string, unknown>

/** A user that supports "remember me" persistence (the Laravel remember-token methods). */
export interface Rememberable {
  /** The persisted remember-me token, or `null` if none. */
  getRememberToken(): string | null
  /** Persist (in memory) a new remember-me token. */
  setRememberToken(token: string): void
}

/**
 * A user whose password hash can be replaced — the persist seam used by
 * {@link UserProvider.rehashPasswordIfRequired} (mirrors how remember tokens are persisted).
 */
export interface PasswordUpdatable {
  /** Persist (in memory) a new password hash. */
  setAuthPassword(hashed: string): void
}

/**
 * A structural event-dispatcher seam — the `Illuminate\Contracts\Events\Dispatcher` shape the auth
 * layer needs. Any object with a `dispatch(event)` method satisfies it (e.g. `@plinthjs/events`),
 * without this package importing an event implementation. When no dispatcher is provided the guards
 * and brokers dispatch nothing, at zero overhead.
 */
export interface AuthEvents {
  /** Dispatch an auth event object to its listeners. */
  dispatch(event: object): void
}

/** Retrieves and validates users from storage. The Laravel `UserProvider` contract. */
export interface UserProvider {
  /** Find a user by primary key, or `null`. */
  retrieveById(identifier: string | number): Promise<Authenticatable | null>
  /** Find a user by primary key whose remember-me token matches, or `null` (constant-time). */
  retrieveByToken(identifier: string | number, token: string): Promise<Authenticatable | null>
  /** Persist a new remember-me token for `user`. */
  updateRememberToken(user: Authenticatable, token: string): Promise<void>
  /** Find a user matching the non-password credentials, or `null`. */
  retrieveByCredentials(credentials: Credentials): Promise<Authenticatable | null>
  /** Whether `credentials` validate against `user` (constant-time password check). */
  validateCredentials(user: Authenticatable, credentials: Credentials): Promise<boolean>
  /**
   * Re-hash and persist the user's password when the hash's cost parameters are stale (or always,
   * when `force` is set) — the Laravel 11+ `rehashPasswordIfRequired` provider method. Optional so
   * existing providers keep compiling; guards call it through optional chaining.
   */
  rehashPasswordIfRequired?(
    user: Authenticatable,
    credentials: Credentials,
    force?: boolean,
  ): Promise<void>
}

/** A read-only authentication guard. The Laravel `Guard` contract. */
export interface Guard {
  /** Whether a user is authenticated. */
  check(): Promise<boolean>
  /** Whether no user is authenticated. */
  guest(): Promise<boolean>
  /** The authenticated user, or `null`. */
  user(): Promise<Authenticatable | null>
  /** The authenticated user's identifier, or `null`. */
  id(): Promise<string | number | null>
  /** Whether the credentials are valid, without logging anyone in. */
  validate(credentials: Credentials): Promise<boolean>
  /** Set the current user explicitly (e.g. after registration). */
  setUser(user: Authenticatable): void
}

/** A guard that can also log users in and out across requests. The Laravel `StatefulGuard`. */
export interface StatefulGuard extends Guard {
  /** Validate credentials and, on success, log the user in. */
  attempt(credentials: Credentials): Promise<boolean>
  /** Validate credentials and set the user for this request only (no persistence). */
  once(credentials: Credentials): Promise<boolean>
  /** Log a user in (persist their id). */
  login(user: Authenticatable): void
  /** Log in by identifier, returning the user (or `null` if unknown). */
  loginUsingId(id: string | number): Promise<Authenticatable | null>
  /**
   * Log the current user out. Session storage is cleared synchronously; implementations may return
   * a promise for asynchronous teardown (e.g. cycling the remember token through the provider).
   */
  logout(): void | Promise<void>
}
