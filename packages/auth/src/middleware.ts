/**
 * Authentication middleware bridging `@mason/auth` to `@mason/http` — the Laravel `Authenticate`
 * (`auth`) middleware. {@link authenticateSession} resolves the user from the session (requires the
 * session middleware) and {@link authenticateToken} from a request token; both attach the user to
 * the request (readable via {@link getUser}) or render a `401` via {@link AuthenticationError}.
 */
import { HttpException } from '@mason/http'
import { getSession } from '@mason/session'

import { SessionGuard, TokenGuard } from './guards'

import type { Authenticatable, UserProvider } from './contracts'
import type { Middleware, Request } from '@mason/http'

/** Request-attribute key under which the authenticated user is stored. */
const USER_ATTRIBUTE = 'mason.user'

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
 */
export function authenticateSession(provider: UserProvider): Middleware {
  return async (req, next) => {
    const session = getSession(req)
    if (session === undefined) {
      throw new HttpException(
        500,
        'Session authentication requires the session middleware to run first.',
      )
    }
    const user = await new SessionGuard(provider, session).user()
    if (user === null) throw new AuthenticationError()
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
