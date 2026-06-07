/**
 * HTTP middleware bridging `@mason/session` to `@mason/http`, the Laravel `StartSession` +
 * `VerifyCsrfToken` equivalents. {@link startSession} loads a {@link Session} from the request
 * cookie, attaches it to the request (readable via {@link getSession}), and saves it plus refreshes
 * the cookie once the response exists. {@link verifyCsrfToken} requires a valid token on
 * state-changing requests and (optionally) publishes a readable `XSRF-TOKEN` cookie for SPA clients.
 */
import { HttpException } from '@mason/http'

import { verifyToken } from './csrf'

import type { SessionManager } from './manager'
import type { Session } from './session'
import type { Middleware, Request } from '@mason/http'

/** Request-attribute key under which the active session is stored. */
const SESSION_ATTRIBUTE = 'mason.session'

/** Verbs that do not mutate state and therefore skip CSRF verification. */
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** The active session attached by {@link startSession}, or `undefined` if it has not run. */
export function getSession(req: Request): Session | undefined {
  return req.attribute<Session>(SESSION_ATTRIBUTE)
}

/** Options for {@link startSession}. */
export interface StartSessionOptions {
  /** Session cookie name. Defaults to `mason_session`. */
  cookie?: string
  /** Cookie `Max-Age` in seconds. Defaults to 7200 (two hours). */
  lifetime?: number
  /** Mark the cookie `Secure`. Defaults to `false`. */
  secure?: boolean
  /** Cookie `SameSite` policy. Defaults to `Lax`. */
  sameSite?: 'Strict' | 'Lax' | 'None'
}

/**
 * Start the session for each request: load it from the cookie (or mint a fresh one), expose it to
 * downstream handlers via {@link getSession}, then persist it and refresh the cookie afterwards.
 * Persistence runs in a `finally` so the session is saved even when a downstream layer throws.
 */
export function startSession(
  manager: SessionManager,
  options: StartSessionOptions = {},
): Middleware {
  const cookieName = options.cookie ?? 'mason_session'
  const lifetime = options.lifetime ?? 7200
  const sameSite = options.sameSite ?? 'Lax'
  const secure = options.secure ?? false
  return async (req, next) => {
    const session = await manager.start(req.cookie(cookieName))
    try {
      const res = await next(req.withAttribute(SESSION_ATTRIBUTE, session))
      res.cookie(cookieName, session.getId(), {
        maxAge: lifetime,
        path: '/',
        httpOnly: true,
        sameSite,
        secure,
      })
      return res
    } finally {
      await manager.save(session)
    }
  }
}

/** Options for {@link verifyCsrfToken}. */
export interface CsrfOptions {
  /** Publish the token in a readable `XSRF-TOKEN` cookie for SPA clients. Defaults to `true`. */
  cookie?: boolean
  /** The readable-cookie name. Defaults to `XSRF-TOKEN`. */
  cookieName?: string
}

/**
 * Verify the CSRF token on state-changing requests (anything but GET/HEAD/OPTIONS). The token is
 * read from the `_token` input or the `X-CSRF-TOKEN` / `X-XSRF-TOKEN` header and compared in
 * constant time against the session token; a mismatch renders a `419`. Requires {@link startSession}
 * to have run first.
 */
export function verifyCsrfToken(options: CsrfOptions = {}): Middleware {
  const publishCookie = options.cookie ?? true
  const cookieName = options.cookieName ?? 'XSRF-TOKEN'
  return async (req, next) => {
    const session = getSession(req)
    if (session === undefined) {
      throw new HttpException(
        500,
        'The CSRF middleware requires the session middleware to run first.',
      )
    }
    const token = session.token()
    if (!READ_METHODS.has(req.method())) {
      const provided = tokenFromRequest(req)
      if (provided === undefined || !verifyToken(token, provided)) {
        throw new HttpException(419, 'CSRF token mismatch.')
      }
    }
    const res = await next(req)
    if (publishCookie) {
      res.cookie(cookieName, token, { path: '/', sameSite: 'Lax' })
    }
    return res
  }
}

/** Extract a client-supplied CSRF token from the request body field or header. */
function tokenFromRequest(req: Request): string | undefined {
  const field = req.input<string>('_token')
  if (typeof field === 'string' && field.length > 0) return field
  const header = req.header('x-csrf-token') ?? req.header('x-xsrf-token')
  return header !== undefined && header.length > 0 ? header : undefined
}
