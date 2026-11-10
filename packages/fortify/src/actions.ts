/**
 * The headless authentication actions — the Laravel Fortify `Actions\*` classes (`CreateNewUser`,
 * `AttemptToAuthenticate`, `UpdateUserPassword`, …). Each is a small single-method class
 * (`handle`/`run`) that operates over the {@link UserRepository} and {@link Hasher} seams (and, for
 * password resets, the `@plinthjs/auth` `PasswordBroker`), so an app wires them to HTTP however it likes.
 *
 * VALIDATION: these actions do only minimal *required-field* checks (throwing {@link ValidationError}
 * for missing inputs). Full validation — formats, uniqueness, password policy, confirmation matching —
 * is the application's responsibility via `@plinthjs/validation`, exactly as Laravel Fortify delegates to
 * Form Requests / validators. Inputs are plain objects so any validation layer can pre-process them.
 */
import type { FortifyUser, Hasher, UserAttributes, UserRepository } from './repository'
import type {
  Authenticatable,
  PasswordBroker,
  PasswordResetCallback,
  PasswordStatus,
  StatefulGuard,
} from '@plinthjs/auth'

/** A minimal validation failure — a map of field name to the messages for that field. */
export class ValidationError extends Error {
  override readonly name = 'ValidationError'

  constructor(readonly errors: Record<string, string[]>) {
    super(`Validation failed for: ${Object.keys(errors).join(', ')}`)
  }
}

/** Throw a {@link ValidationError} unless every `field` in `required` is a non-empty string in `input`. */
function requireFields(input: Record<string, unknown>, required: string[]): void {
  const errors: Record<string, string[]> = {}
  for (const field of required) {
    const value = input[field]
    if (typeof value !== 'string' || value === '') {
      errors[field] = [`The ${field} field is required.`]
    }
  }
  if (Object.keys(errors).length > 0) throw new ValidationError(errors)
}

/** Read a required string field, asserting its presence was already validated. */
function str(input: Record<string, unknown>, field: string): string {
  return input[field] as string
}

/** Input for {@link CreateNewUser}. Extra keys are persisted as-is onto the new user. */
export type CreateNewUserInput = UserAttributes & {
  name?: unknown
  email?: unknown
  password?: unknown
}

/**
 * Register a new user — the Laravel Fortify `CreateNewUser` action. Requires `name`, `email`, and
 * `password`; hashes the password (the plaintext is never persisted) and stores the user. Any other
 * supplied attributes are carried through.
 */
export class CreateNewUser {
  constructor(
    private readonly repository: UserRepository,
    private readonly hasher: Hasher,
  ) {}

  async handle(input: CreateNewUserInput): Promise<FortifyUser> {
    requireFields(input, ['name', 'email', 'password'])
    const attributes: UserAttributes = {
      ...input,
      password: this.hasher.make(str(input, 'password')),
    }
    return this.repository.create(attributes)
  }
}

/** Credentials for {@link AttemptToAuthenticate} — the lookup `email` and plaintext `password`. */
export type LoginInput = Record<string, unknown> & {
  email?: unknown
  password?: unknown
}

/**
 * Attempt to authenticate a login — the Laravel Fortify `AttemptToAuthenticate` action. Looks the
 * user up by email and verifies the password in constant time, returning the user on success or
 * `null` on an unknown email or wrong password (callers map `null` to a 422, mirroring Fortify's
 * failed-login response). Returning a value rather than throwing keeps it composable.
 */
export class AttemptToAuthenticate {
  constructor(
    private readonly repository: UserRepository,
    private readonly hasher: Hasher,
  ) {}

  async handle(input: LoginInput): Promise<FortifyUser | null> {
    requireFields(input, ['email', 'password'])
    const user = await this.repository.findByEmail(str(input, 'email'))
    if (user === null) return null
    return this.hasher.check(str(input, 'password'), user.getAuthPassword()) ? user : null
  }
}

/**
 * Log the current user out — the Laravel Fortify `LogoutUser`. Delegates to a `@plinthjs/auth`
 * `StatefulGuard` (the auth package owns session/token teardown).
 */
export class LogoutUser {
  async handle(guard: StatefulGuard): Promise<void> {
    await guard.logout()
  }
}

/** Input for {@link ResetUserPassword} — the lookup `email`, the reset `token`, and new `password`. */
export type ResetPasswordInput = Record<string, unknown> & {
  email?: unknown
  token?: unknown
  password?: unknown
}

/**
 * Reset a password from a reset token — the Laravel Fortify `ResetUserPassword`. Delegates the whole
 * token-verification flow to the `@plinthjs/auth` `PasswordBroker`; the persist callback hashes the new
 * password and writes it through the {@link UserRepository}. Returns the broker's `PasswordStatus`.
 */
export class ResetUserPassword {
  constructor(
    private readonly broker: PasswordBroker,
    private readonly repository: UserRepository,
    private readonly hasher: Hasher,
  ) {}

  async handle(input: ResetPasswordInput): Promise<PasswordStatus> {
    requireFields(input, ['email', 'token', 'password'])
    const persist: PasswordResetCallback = async (user, password) => {
      await this.repository.update(user.getAuthIdentifier(), {
        password: this.hasher.make(password),
      })
    }
    return this.broker.reset(
      { email: str(input, 'email'), token: str(input, 'token'), password: str(input, 'password') },
      persist,
    )
  }
}

/** Input for {@link UpdateUserPassword} — the authenticated user's `current_password` and `password`. */
export type UpdatePasswordInput = Record<string, unknown> & {
  current_password?: unknown
  password?: unknown
}

/**
 * Update the authenticated user's password — the Laravel Fortify `UpdateUserPassword`. Verifies the
 * `current_password` against the stored hash before hashing and persisting the new `password`. Throws
 * {@link ValidationError} (`current_password`) if the current password is wrong.
 */
export class UpdateUserPassword {
  constructor(
    private readonly repository: UserRepository,
    private readonly hasher: Hasher,
  ) {}

  async handle(user: FortifyUser, input: UpdatePasswordInput): Promise<FortifyUser> {
    requireFields(input, ['current_password', 'password'])
    if (!this.hasher.check(str(input, 'current_password'), user.getAuthPassword())) {
      throw new ValidationError({ current_password: ['The provided password does not match.'] })
    }
    const updated = await this.repository.update(user.getAuthIdentifier(), {
      password: this.hasher.make(str(input, 'password')),
    })
    return updated ?? user
  }
}

/** Input for {@link UpdateUserProfileInformation} — typically `name` and `email`. */
export type UpdateProfileInput = UserAttributes & { name?: unknown; email?: unknown }

/**
 * Update the authenticated user's profile — the Laravel Fortify `UpdateUserProfileInformation`.
 * Requires `name` and `email` and merges all supplied attributes onto the user. (Password fields, if
 * any slip in, are not hashed here — use {@link UpdateUserPassword} for credentials.)
 */
export class UpdateUserProfileInformation {
  constructor(private readonly repository: UserRepository) {}

  async handle(user: FortifyUser, input: UpdateProfileInput): Promise<FortifyUser> {
    requireFields(input, ['name', 'email'])
    const updated = await this.repository.update(user.getAuthIdentifier(), input)
    return updated ?? user
  }
}

/** Input for {@link ConfirmPassword} — the `password` to re-confirm. */
export type ConfirmPasswordInput = Record<string, unknown> & {
  password?: unknown
}

/**
 * Confirm a user's password for the password-confirmation timeout flow — the Laravel Fortify
 * `ConfirmPassword` / `RedirectIfTwoFactorAuthenticatable` re-auth gate. Returns whether the supplied
 * `password` matches the user's stored hash; the caller records the confirmation timestamp (e.g. in
 * the session) on `true`.
 */
export class ConfirmPassword {
  constructor(private readonly hasher: Hasher) {}

  handle(user: Authenticatable, input: ConfirmPasswordInput): boolean {
    requireFields(input, ['password'])
    return this.hasher.check(str(input, 'password'), user.getAuthPassword())
  }
}
