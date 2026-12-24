/**
 * HTTP middleware bridging `@plinthjs/session` to `@plinthjs/http`, the `StartSession` +
 * `VerifyCsrfToken` equivalents. {@link startSession} loads a {@link Session} from the request
 * cookie, attaches it to the request (readable via {@link getSession}), and saves it plus refreshes
 * the cookie once the response exists. {@link verifyCsrfToken} requires a valid token on
 * state-changing requests and (optionally) publishes a readable `XSRF-TOKEN` cookie for SPA clients.
 */
import { HttpException } from '@plinthjs/http'
import { Str } from '@plinthjs/support'

import { verifyToken } from './csrf'

import type { SessionManager } from './manager'
import type { Session } from './session'
import type { Middleware, Request } from '@plinthjs/http'

/** Request-attribute key under which the active session is stored. */
const SESSION_ATTRIBUTE = 'plinth.session'

/** Verbs that do not mutate state and therefore skip CSRF verification. */
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** The active session attached by {@link startSession}, or `undefined` if it has not run. */
export function getSession(req: Request): Session | undefined {
  return req.attribute<Session>(SESSION_ATTRIBUTE)
}

/**
 * The active session, or a thrown error when {@link startSession} did not run - the guaranteed-present
 * accessor for controllers behind the session middleware. Use
 * {@link getSession} when absence is a normal case.
 */
export function session(req: Request): Session {
  const active = getSession(req)
  if (active === undefined) {
    throw new HttpException(
      500,
      'No active session: add the startSession() middleware before using session(request).',
    )
  }
  return active
}

/** Options for {@link startSession}. */
export interface StartSessionOptions {
  /** Session cookie name. Defaults to `plinth_session`. */
  cookie?: string
  /** Cookie `Max-Age` in seconds. Defaults to 7200 (two hours). */
  lifetime?: number
  /** Leave out `Max-Age`, so the browser drops the cookie when it closes. Defaults to `false`. */
  expireOnClose?: boolean
  /** Hide the cookie from JavaScript. Defaults to `true`. */
  httpOnly?: boolean
  /** Mark the cookie `Secure`. Defaults to `false`. */
  secure?: boolean
  /** Cookie `SameSite` policy. Defaults to `Lax`. */
  sameSite?: 'Strict' | 'Lax' | 'None'
  /** Cookie `Path`. Defaults to `/`. */
  path?: string
  /** Cookie `Domain`. Omitted by default (host-only cookie). */
  domain?: string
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
  const cookieName = options.cookie ?? 'plinth_session'
  const lifetime = options.lifetime ?? 7200
  const sameSite = options.sameSite ?? 'Lax'
  const secure = options.secure ?? false
  const path = options.path ?? '/'
  const domain = options.domain
  return async (req, next) => {
    const session = await manager.start(req.cookie(cookieName))
    try {
      const res = await next(req.withAttribute(SESSION_ATTRIBUTE, session))
      // Drain any flash intent a RedirectResponse queued (with()/withInput()/withErrors()) into the
      // session, so controllers can `return back().withErrors(...)` instead of poking the session.
      for (const [key, value] of Object.entries(res.flashes())) {
        if (key === 'input') session.flashInput(value as Record<string, unknown>)
        else session.flash(key, value)
      }
      res.cookie(cookieName, session.getId(), {
        ...(options.expireOnClose === true ? {} : { maxAge: lifetime }),
        path,
        httpOnly: options.httpOnly ?? true,
        sameSite,
        secure,
        ...(domain === undefined ? {} : { domain }),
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
  /**
   * Request paths exempt from verification. Each entry is
   * matched against the request path with `*` wildcards; leading slashes are ignored, so both
   * `'webhooks/*'` and `'/webhooks/*'` work, as does `'*'` to exempt everything.
   */
  except?: string[]
  /** `Secure` flag for the published `XSRF-TOKEN` cookie. */
  secure?: boolean
  /** `SameSite` policy for the published cookie. Defaults to `'Lax'`. */
  sameSite?: 'Lax' | 'Strict' | 'None'
  /** `Path` for the published cookie. Defaults to `'/'`. */
  path?: string
  /** `Domain` for the published cookie. */
  domain?: string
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
  const except = options.except ?? []
  return async (req, next) => {
    const session = getSession(req)
    if (session === undefined) {
      throw new HttpException(
        500,
        'The CSRF middleware requires the session middleware to run first.',
      )
    }
    const token = session.token()
    if (!READ_METHODS.has(req.method()) && !isExcepted(req.path(), except)) {
      const provided = tokenFromRequest(req)
      if (provided === undefined || !verifyToken(token, provided)) {
        throw new HttpException(419, 'CSRF token mismatch.')
      }
    }
    const res = await next(req)
    if (publishCookie) {
      // Read again: logging in or out during the request gives the session a new token.
      res.cookie(cookieName, session.token(), {
        path: options.path ?? '/',
        sameSite: options.sameSite ?? 'Lax',
        ...(options.secure === undefined ? {} : { secure: options.secure }),
        ...(options.domain === undefined ? {} : { domain: options.domain }),
      })
    }
    return res
  }
}

/** Whether `path` is exempt from CSRF verification per the configured `*`-wildcard patterns. */
function isExcepted(path: string, patterns: readonly string[]): boolean {
  if (patterns.length === 0) return false
  const target = path.replace(/^\/+/, '')
  return Str.is(
    patterns.map((pattern) => pattern.replace(/^\/+/, '')),
    target,
  )
}

/** Extract a client-supplied CSRF token from the request body field or header. */
function tokenFromRequest(req: Request): string | undefined {
  const field = req.input<string>('_token')
  if (typeof field === 'string' && field.length > 0) return field
  const header = req.header('x-csrf-token') ?? req.header('x-xsrf-token')
  return header !== undefined && header.length > 0 ? header : undefined
}
