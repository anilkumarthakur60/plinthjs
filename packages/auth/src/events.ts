/**
 * Authentication events — the Laravel `Illuminate\Auth\Events` classes. Guards and brokers dispatch
 * these through the optional {@link AuthEvents} seam at the same moments Laravel fires them:
 * {@link Attempting} before a credential attempt, {@link Validated} once credentials check out,
 * {@link Login} + {@link Authenticated} when a user is logged in / set on the guard, {@link Failed}
 * on a bad attempt, {@link Logout} / {@link CurrentDeviceLogout} / {@link OtherDeviceLogout} on the
 * logout variants, and {@link Registered} / {@link Verified} / {@link PasswordReset} /
 * {@link Lockout} around the account lifecycle. Plain classes with readonly data — dispatchable
 * through any dispatcher that takes an object.
 */
import type { Authenticatable, Credentials } from './contracts'

/** Fired before every credential attempt — the Laravel `Attempting` event. */
export class Attempting {
  constructor(
    /** The guard name the attempt runs on. */
    readonly guard: string,
    /** The credentials being attempted (includes the plaintext password — handle with care). */
    readonly credentials: Credentials,
    /** Whether the attempt asked for "remember me" persistence. */
    readonly remember = false,
  ) {}
}

/** Fired when credentials validate against a user — the Laravel `Validated` event. */
export class Validated {
  constructor(
    /** The guard name the validation ran on. */
    readonly guard: string,
    /** The user the credentials validated against. */
    readonly user: Authenticatable,
  ) {}
}

/** Fired when a user is logged in for the session — the Laravel `Login` event. */
export class Login {
  constructor(
    /** The guard name the login happened on. */
    readonly guard: string,
    /** The user that logged in. */
    readonly user: Authenticatable,
    /** Whether the login came from a remember-me recaller. */
    readonly remember: boolean,
  ) {}
}

/** Fired whenever a user is set on a guard — the Laravel `Authenticated` event. */
export class Authenticated {
  constructor(
    /** The guard name the user was set on. */
    readonly guard: string,
    /** The user that is now authenticated. */
    readonly user: Authenticatable,
  ) {}
}

/** Fired when a credential attempt fails — the Laravel `Failed` event. */
export class Failed {
  constructor(
    /** The guard name the attempt ran on. */
    readonly guard: string,
    /** The user the credentials matched, or `null` when no user was found. */
    readonly user: Authenticatable | null,
    /** The credentials that failed. */
    readonly credentials: Credentials,
  ) {}
}

/** Fired when the user logs out (remember token cycled) — the Laravel `Logout` event. */
export class Logout {
  constructor(
    /** The guard name the logout happened on. */
    readonly guard: string,
    /** The user that logged out. */
    readonly user: Authenticatable,
  ) {}
}

/** Fired on a current-device-only logout — the Laravel `CurrentDeviceLogout` event. */
export class CurrentDeviceLogout {
  constructor(
    /** The guard name the logout happened on. */
    readonly guard: string,
    /** The user that logged out on this device. */
    readonly user: Authenticatable,
  ) {}
}

/** Fired when the user's other devices are logged out — the Laravel `OtherDeviceLogout` event. */
export class OtherDeviceLogout {
  constructor(
    /** The guard name the logout happened on. */
    readonly guard: string,
    /** The user whose other sessions were invalidated. */
    readonly user: Authenticatable,
  ) {}
}

/** Fired when a new account is registered (dispatched by application code) — the Laravel `Registered` event. */
export class Registered {
  constructor(
    /** The freshly registered user. */
    readonly user: Authenticatable,
  ) {}
}

/** Fired when a user's email address is verified — the Laravel `Verified` event. */
export class Verified {
  constructor(
    /** The user whose email was just verified. */
    readonly user: Authenticatable,
  ) {}
}

/** Fired when a password is reset through the broker — the Laravel `PasswordReset` event. */
export class PasswordReset {
  constructor(
    /** The user whose password was reset. */
    readonly user: Authenticatable,
  ) {}
}

/**
 * Fired when login attempts are rate-limited — the Laravel `Lockout` event. Laravel carries the
 * HTTP request; Plinth carries the credentials that triggered the lockout (dispatched by whatever
 * rate-limiting layer the application wires up).
 */
export class Lockout {
  constructor(
    /** The credentials whose attempts were locked out. */
    readonly credentials: Credentials,
  ) {}
}
