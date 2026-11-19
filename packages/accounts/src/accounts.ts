/**
 * `Accounts` - the registry that wires the headless auth actions and the two-factor manager to a single
 * set of injected seams (a {@link UserRepository}, a {@link Hasher}, an optional `@plinthjs/auth`
 * `PasswordBroker`, and a clock). The Accounts service-provider equivalent: build it once, then
 * resolve ready-to-run actions ({@link Accounts.createNewUser | createNewUser},
 * {@link Accounts.attemptToAuthenticate | attemptToAuthenticate}, …) and the shared
 * {@link Accounts.twoFactor | twoFactor} manager from it. Every action is constructed fresh per call so
 * nothing leaks state between requests.
 */
import {
  AttemptToAuthenticate,
  ConfirmPassword,
  CreateNewUser,
  LogoutUser,
  ResetUserPassword,
  UpdateUserPassword,
  UpdateUserProfileInformation,
} from './actions'
import { TwoFactorAuthenticationProvider, TwoFactorManager } from './two-factor'

import type { Hasher, UserRepository } from './repository'
import type { PasswordBroker } from '@plinthjs/auth'

/** Construction options for {@link Accounts}. */
export interface AccountsOptions {
  /** The storage seam every action reads and writes through. */
  repository: UserRepository
  /** The password-hashing seam (structurally the `@plinthjs/encryption` `Hasher`). */
  hasher: Hasher
  /** The `@plinthjs/auth` password-reset broker; required only for {@link Accounts.resetUserPassword}. */
  passwordBroker?: PasswordBroker
  /** The TOTP engine. Default a fresh {@link TwoFactorAuthenticationProvider}. */
  twoFactorProvider?: TwoFactorAuthenticationProvider
  /** Injected clock (epoch ms) for the two-factor manager. Default `() => Date.now()`. */
  now?: () => number
  /** How many recovery codes to issue when two-factor is confirmed. Default `8`. */
  recoveryCodeCount?: number
}

/** Wires Accounts's actions and two-factor manager to one set of injected seams. */
export class Accounts {
  private readonly repository: UserRepository
  private readonly hasher: Hasher
  private readonly passwordBroker: PasswordBroker | undefined
  private readonly twoFactorManager: TwoFactorManager

  constructor(options: AccountsOptions) {
    this.repository = options.repository
    this.hasher = options.hasher
    this.passwordBroker = options.passwordBroker
    this.twoFactorManager = new TwoFactorManager({
      repository: options.repository,
      hasher: options.hasher,
      provider: options.twoFactorProvider ?? new TwoFactorAuthenticationProvider(),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.recoveryCodeCount === undefined
        ? {}
        : { recoveryCodeCount: options.recoveryCodeCount }),
    })
  }

  /** The registration action. */
  createNewUser(): CreateNewUser {
    return new CreateNewUser(this.repository, this.hasher)
  }

  /** The login action. */
  attemptToAuthenticate(): AttemptToAuthenticate {
    return new AttemptToAuthenticate(this.repository, this.hasher)
  }

  /** The logout action. */
  logoutUser(): LogoutUser {
    return new LogoutUser()
  }

  /** The "change my password" action. */
  updateUserPassword(): UpdateUserPassword {
    return new UpdateUserPassword(this.repository, this.hasher)
  }

  /** The "edit my profile" action. */
  updateUserProfileInformation(): UpdateUserProfileInformation {
    return new UpdateUserProfileInformation(this.repository)
  }

  /** The password-confirmation (re-auth) action. */
  confirmPassword(): ConfirmPassword {
    return new ConfirmPassword(this.hasher)
  }

  /**
   * The "reset my password from a token" action. Requires a `passwordBroker` to have been supplied;
   * throws otherwise.
   */
  resetUserPassword(): ResetUserPassword {
    if (this.passwordBroker === undefined) {
      throw new Error('Accounts: a passwordBroker is required to reset passwords.')
    }
    return new ResetUserPassword(this.passwordBroker, this.repository, this.hasher)
  }

  /** The shared two-factor authentication manager. */
  twoFactor(): TwoFactorManager {
    return this.twoFactorManager
  }
}
