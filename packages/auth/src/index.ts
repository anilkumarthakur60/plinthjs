/**
 * @mason/auth — authentication, the Laravel `Illuminate\Auth` equivalent.
 *
 * The {@link Authenticatable} / {@link UserProvider} / {@link Guard} contracts, an in-memory
 * {@link ArrayUserProvider} over {@link GenericUser}s (passwords verified through `@mason/encryption`),
 * the {@link SessionGuard} (stateful, web) and {@link TokenGuard} (stateless, API), an
 * {@link AuthManager} that resolves named guards, and the {@link authenticateSession} /
 * {@link authenticateToken} HTTP middleware (with {@link getUser} to read the user off the request).
 */

/** The Mason version this build of `auth` ships with. */
export const VERSION = '0.1.0'

export type {
  Authenticatable,
  Credentials,
  Guard,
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
export { SessionGuard, TokenGuard } from './guards'
export { AuthManager, type GuardFactory } from './manager'
export { AuthenticationError, authenticateSession, authenticateToken, getUser } from './middleware'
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
export { ArrayUserProvider, GenericUser } from './providers'
