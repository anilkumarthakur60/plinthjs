/**
 * Authentication middleware bridging `@plinthjs/auth` to `@plinthjs/http` — the Laravel `Authenticate`
 * (`auth`) middleware family. {@link authenticateSession} resolves the user from the session
 * (requires the session middleware) and {@link authenticateToken} from a request token; both attach
 * the user to the request (readable via {@link getUser}) or render a `401` via
 * {@link AuthenticationError}. {@link authenticateSession} also keeps a hash of the user's password
 * in the session (the Laravel `AuthenticateSession` middleware) so sessions die when the password
 * changes — e.g. after `SessionGuard.logoutOtherDevices`. {@link redirectIfAuthenticated} is the
 * `guest` middleware, and {@link requirePassword} / {@link confirmPassword} implement the Laravel
 * `password.confirm` flow over an `auth.password_confirmed_at` session timestamp.
 */
import { HttpException, Response } from '@plinthjs/http'
import { getSession } from '@plinthjs/session'

import { PASSWORD_HASH_SESSION_KEY, SessionGuard, TokenGuard } from './guards'

import type { Authenticatable, Credentials, UserProvider } from './contracts'
import type { Middleware, Request } from '@plinthjs/http'
import type { Session } from '@plinthjs/session'

/** Request-attribute key under which the authenticated user is stored. */
const USER_ATTRIBUTE = 'plinth.user'

/** Session key holding the epoch-seconds timestamp of the last password confirmation. */
export const PASSWORD_CONFIRMED_AT_SESSION_KEY = 'auth.password_confirmed_at'

/** Default password-confirmation window in seconds — Laravel's `auth.password_timeout`. */
const DEFAULT_PASSWORD_TIMEOUT_SECONDS = 10_800

/** Raised when authentication is required but the request is unauthenticated (renders `401`). */
export class AuthenticationError extends HttpException {
  constructor(message = 'Unauthenticated.') {
    super(401, message)
    this.name = 'AuthenticationError'
  }
}

/** The authenticated user attached by an authenticate middleware, or `undefined`. */
export function getUser(req: Request): Authenticatable | undefined {
  return req.attribute<Authenticatable>(USER_ATTRIBUTE)
}

/**
 * Authenticate via the session — the web `auth` middleware. Requires the session middleware to have
 * run; resolves the user from the session id and attaches it, or throws {@link AuthenticationError}.
 * Also enforces the Laravel `AuthenticateSession` password-hash check: the user's password hash is
 * stored in the session on first sight and compared on every request, so a password change (e.g.
 * `SessionGuard.logoutOtherDevices`) logs every stale session out.
 */
export function authenticateSession(provider: UserProvider): Middleware {
  return async (req, next) => {
    const session = requireSession(req)
    const guard = new SessionGuard(provider, session)
    const user = await guard.user()
    if (user === null) throw new AuthenticationError()
    const storedHash = session.get<string>(PASSWORD_HASH_SESSION_KEY)
    if (storedHash !== null && storedHash !== user.getAuthPassword()) {
      // The password changed since this session authenticated — invalidate it (without cycling
      // the remember token, which the password-changing device already re-issued).
      await guard.logoutCurrentDevice()
      throw new AuthenticationError()
    }
    if (storedHash === null) session.put(PASSWORD_HASH_SESSION_KEY, user.getAuthPassword())
    return next(req.withAttribute(USER_ATTRIBUTE, user))
  }
}

/**
 * Authenticate via a request token — the stateless `auth:api` middleware. Resolves the user from a
 * bearer/query/input token and attaches it, or throws {@link AuthenticationError}.
 */
export function authenticateToken(provider: UserProvider, inputKey?: string): Middleware {
  return async (req, next) => {
    const guard =
      inputKey === undefined
        ? new TokenGuard(provider, req)
        : new TokenGuard(provider, req, inputKey)
    const user = await guard.user()
    if (user === null) throw new AuthenticationError()
    return next(req.withAttribute(USER_ATTRIBUTE, user))
  }
}

/**
 * Redirect authenticated users away (e.g. from login/register pages) — the Laravel
 * `RedirectIfAuthenticated` (`guest`) middleware. Guests (and requests without a session) pass
 * through; an authenticated session is redirected to `redirectTo`.
 */
export function redirectIfAuthenticated(provider: UserProvider, redirectTo = '/home'): Middleware {
  return async (req, next) => {
    const session = getSession(req)
    if (session === undefined) return next(req)
    const user = await new SessionGuard(provider, session).user()
    return user === null ? next(req) : Response.redirectTo(redirectTo)
  }
}

/**
 * Require a recent password confirmation — the Laravel `RequirePassword` (`password.confirm`)
 * middleware. Passes when the session's `auth.password_confirmed_at` timestamp is within
 * `passwordTimeoutSeconds`; otherwise redirects to `redirectTo` (or renders `423 Locked` for JSON
 * clients). Stamp the timestamp via {@link confirmPassword} after re-validating the password.
 */
export function requirePassword(
  redirectTo = '/confirm-password',
  passwordTimeoutSeconds: number = DEFAULT_PASSWORD_TIMEOUT_SECONDS,
  now: () => Date = (): Date => new Date(),
): Middleware {
  return async (req, next) => {
    const session = requireSession(req)
    const confirmedAt = session.get<number>(PASSWORD_CONFIRMED_AT_SESSION_KEY)
    const fresh =
      typeof confirmedAt === 'number' &&
      now().getTime() / 1000 - confirmedAt < passwordTimeoutSeconds
    if (fresh) return next(req)
    if (req.wantsJson()) {
      return Response.json({ message: 'Password confirmation required.' }, 423)
    }
    return Response.redirectTo(redirectTo)
  }
}

/**
 * Re-validate the user's password and stamp the session's confirmation timestamp — what Laravel's
 * `ConfirmablePasswordController` does for the `password.confirm` flow. Returns `false` (leaving
 * the session untouched) when the password does not match.
 */
export async function confirmPassword(
  provider: UserProvider,
  session: Session,
  user: Authenticatable,
  password: string,
  now: () => Date = (): Date => new Date(),
): Promise<boolean> {
  const credentials: Credentials = { password }
  if (!(await provider.validateCredentials(user, credentials))) return false
  session.put(PASSWORD_CONFIRMED_AT_SESSION_KEY, Math.floor(now().getTime() / 1000))
  return true
}

/** The request's session, or a `500` explaining that the session middleware must run first. */
function requireSession(req: Request): Session {
  const session = getSession(req)
  if (session === undefined) {
    throw new HttpException(
      500,
      'Session authentication requires the session middleware to run first.',
    )
  }
  return session
}
