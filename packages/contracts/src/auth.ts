/**
 * Authentication contracts — the Laravel `Illuminate\Contracts\Auth` interfaces.
 * {@link Authenticatable} is a user that can be authenticated; {@link UserProvider} retrieves and
 * validates users from storage; {@link Guard} reads who the current user is; {@link StatefulGuard}
 * also logs them in and out across requests; {@link Rememberable} adds "remember me" persistence.
 */

/** A user that can be authenticated — the `Illuminate\Contracts\Auth\Authenticatable` equivalent. */
export interface Authenticatable {
  /** The unique identifier (primary key) for the user. */
  getAuthIdentifier(): string | number
  /** The name of the identifier field (e.g. `id`). */
  getAuthIdentifierName(): string
  /** The hashed password used to validate credentials. */
  getAuthPassword(): string
}

/** Login credentials — typically `{ email, password }`. The Laravel credentials array equivalent. */
export type Credentials = Record<string, unknown>

/**
 * A user that supports "remember me" persistence — the Laravel remember-token methods on
 * `Authenticatable`. Kept separate so a user can opt into it independently.
 */
export interface Rememberable {
  /** The persisted remember-me token, or `null` if none. */
  getRememberToken(): string | null
  /** Persist (in memory) a new remember-me token. */
  setRememberToken(token: string): void
}

/**
 * Retrieves and validates users from storage — the `Illuminate\Contracts\Auth\UserProvider`
 * equivalent. The seam between a guard and however users are persisted.
 */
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
}

/** A read-only authentication guard — the `Illuminate\Contracts\Auth\Guard` equivalent. */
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

/**
 * A guard that can also log users in and out across requests — the
 * `Illuminate\Contracts\Auth\StatefulGuard` equivalent.
 */
export interface StatefulGuard extends Guard {
  /** Validate credentials and, on success, log the user in. */
  attempt(credentials: Credentials): Promise<boolean>
  /** Validate credentials and set the user for this request only (no persistence). */
  once(credentials: Credentials): Promise<boolean>
  /** Log a user in (persist their id). */
  login(user: Authenticatable): void
  /** Log in by identifier, returning the user (or `null` if unknown). */
  loginUsingId(id: string | number): Promise<Authenticatable | null>
  /** Log the current user out. */
  logout(): void
}
