/**
 * @plinthjs/accounts - headless authentication backend.
 *
 * A set of framework-agnostic auth *actions* - {@link CreateNewUser}, {@link AttemptToAuthenticate},
 * {@link LogoutUser}, {@link ResetUserPassword}, {@link UpdateUserPassword},
 * {@link UpdateUserProfileInformation}, {@link ConfirmPassword} - built on the `@plinthjs/auth` contracts
 * (guards, the `PasswordBroker`) and a small {@link UserRepository} / {@link Hasher} seam, plus an
 * RFC 6238 {@link TwoFactorAuthenticationProvider} (TOTP) and the {@link TwoFactorManager} enroll /
 * confirm / challenge / disable flow. {@link Accounts} ties them together over one set of injected
 * dependencies. Dependency-free beyond `@plinthjs/support`, `@plinthjs/auth`, and `node:crypto`.
 */

/** The Plinth version this build of `accounts` ships with. */
export const VERSION = '0.1.0'

export {
  AttemptToAuthenticate,
  ConfirmPassword,
  type ConfirmPasswordInput,
  CreateNewUser,
  type CreateNewUserInput,
  type LoginInput,
  LogoutUser,
  ResetUserPassword,
  type ResetPasswordInput,
  type UpdatePasswordInput,
  type UpdateProfileInput,
  UpdateUserPassword,
  UpdateUserProfileInformation,
  ValidationError,
} from './actions'
export { Accounts, type AccountsOptions } from './accounts'
export { qrModules, qrSvg, type QrSvgOptions } from './qr-code'
export {
  ArrayUserRepository,
  type ArrayUserRepositoryOptions,
  AccountUser,
  TWO_FACTOR_ATTRIBUTES,
  type Hasher,
  type TwoFactorState,
  type UserAttributes,
  type UserRepository,
} from './repository'
export {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  type RecoveryCodeOptions,
  replaceRecoveryCode,
  type TotpOptions,
  TwoFactorAuthenticationProvider,
  type TwoFactorConfirmation,
  TwoFactorManager,
  type TwoFactorManagerOptions,
} from './two-factor'
