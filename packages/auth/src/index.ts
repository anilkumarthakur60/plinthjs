/**
 * @plinthjs/auth - authentication.
 *
 * The {@link Authenticatable} / {@link UserProvider} / {@link Guard} contracts, an in-memory
 * {@link ArrayUserProvider} over {@link GenericUser}s (passwords verified through `@plinthjs/encryption`,
 * re-hashed on login via {@link UserProvider.rehashPasswordIfRequired}), the {@link SessionGuard}
 * (stateful, web - with `attemptWhen`, HTTP Basic, remember-me, and the logout variants), the
 * {@link TokenGuard} (stateless, API), the {@link RequestGuard} behind
 * {@link AuthManager.viaRequest}, an {@link AuthManager} that resolves named guards, the conventional
 * auth event classes dispatched through the structural {@link AuthEvents} seam, and the
 * {@link authenticateSession} / {@link authenticateToken} / {@link redirectIfAuthenticated} /
 * {@link requirePassword} HTTP middleware (with {@link getUser} to read the user off the request).
 */

/** The Plinth version this build of `auth` ships with. */
export const VERSION = '0.1.0'

export type {
  Authenticatable,
  AuthEvents,
  Credentials,
  Guard,
  PasswordUpdatable,
  Rememberable,
  StatefulGuard,
  UserProvider,
} from './contracts'
export {
  EmailVerifier,
  type EmailVerifierOptions,
  type MustVerifyEmail,
  type VerifiableUser,
  type VerificationSignature,
} from './email-verification'
export {
  Attempting,
  Authenticated,
  CurrentDeviceLogout,
  Failed,
  Lockout,
  Login,
  Logout,
  OtherDeviceLogout,
  PasswordReset,
  Registered,
  Validated,
  Verified,
} from './events'
export {
  type AttemptCallback,
  PASSWORD_HASH_SESSION_KEY,
  RequestGuard,
  type RequestUserResolver,
  SessionGuard,
  type SessionGuardOptions,
  TokenGuard,
  type TokenGuardOptions,
} from './guards'
export { AuthManager, type GuardFactory } from './manager'
export {
  AuthenticationError,
  authenticateSession,
  authenticateToken,
  confirmPassword,
  getUser,
  PASSWORD_CONFIRMED_AT_SESSION_KEY,
  redirectIfAuthenticated,
  requirePassword,
} from './middleware'
export {
  ArrayTokenRepository,
  type ArrayTokenRepositoryOptions,
  PasswordBroker,
  type PasswordResetCallback,
  PasswordStatus,
  type ResetCredentials,
  type ResetLinkSender,
  type TokenRepository,
} from './passwords'
export {
  DatabaseTokenRepository,
  type DatabaseTokenRepositoryOptions,
  type TokenDatabase,
} from './database-tokens'
export { ArrayUserProvider, GenericUser } from './providers'
