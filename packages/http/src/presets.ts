/**
 * Ready-made middleware every production app reaches for — security response headers, CORS, and a
 * rate-limit throttle — the equivalents of Laravel's `\Illuminate\Http\Middleware\*` and the `throttle`
 * alias. They are framework primitives so a scaffolded app does not hand-roll them; each is a plain
 * {@link Middleware} you add to a kernel or route stack.
 */
import { Response } from './response'

import type { Middleware } from './middleware'
import type { Request } from './request'

/** Options for {@link securityHeaders}. */
export interface SecurityHeadersOptions {
  /**
   * Send `Strict-Transport-Security` (only meaningful over HTTPS). `true` uses a one-year max-age;
   * pass `{ maxAge }` to override. Default `false` so local HTTP is not pinned to HTTPS.
   */
  hsts?: boolean | { maxAge?: number }
  /** `X-Frame-Options` value, or `false` to omit. Default `'SAMEORIGIN'` (clickjacking guard). */
  frameOptions?: 'DENY' | 'SAMEORIGIN' | false
  /** Send `X-Content-Type-Options: nosniff`. Default `true`. */
  noSniff?: boolean
  /** `Referrer-Policy` value, or `false` to omit. Default `'strict-origin-when-cross-origin'`. */
  referrerPolicy?: string | false
}

/**
 * Attach baseline security response headers — the helmet-style defaults a server-rendered app should
 * always set: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and optionally HSTS.
 * Existing headers are never overwritten, so a route can opt out per response.
 */
export function securityHeaders(options: SecurityHeadersOptions = {}): Middleware {
  const frameOptions = options.frameOptions ?? 'SAMEORIGIN'
  const referrerPolicy = options.referrerPolicy ?? 'strict-origin-when-cross-origin'
  const noSniff = options.noSniff ?? true
  const hstsValue =
    options.hsts === undefined || options.hsts === false
      ? undefined
      : `max-age=${String((options.hsts === true ? undefined : options.hsts.maxAge) ?? 31_536_000)}; includeSubDomains`

  return async (req, next) => {
    const res = await next(req)
    const set = (name: string, value: string): void => {
      res.headers[name] ??= value
    }
    if (noSniff) set('X-Content-Type-Options', 'nosniff')
    if (frameOptions !== false) set('X-Frame-Options', frameOptions)
    if (referrerPolicy !== false) set('Referrer-Policy', referrerPolicy)
    if (hstsValue !== undefined && req.isSecure()) set('Strict-Transport-Security', hstsValue)
    return res
  }
}

/** Options for {@link cors}. */
export interface CorsOptions {
  /** Allowed origin(s): `'*'`, an exact origin, a list, or a predicate. Default `'*'`. */
  origin?: string | readonly string[] | ((origin: string) => boolean)
  /** Allowed methods. Default the common verbs. */
  methods?: readonly string[]
  /** Allowed request headers. Default echoes the request's `Access-Control-Request-Headers`. */
  allowedHeaders?: readonly string[]
  /** Response headers exposed to the browser. */
  exposedHeaders?: readonly string[]
  /** Send `Access-Control-Allow-Credentials: true`. Default `false`. */
  credentials?: boolean
  /** Preflight cache lifetime in seconds. Default `86400`. */
  maxAge?: number
}

/** Resolve the `Access-Control-Allow-Origin` value for a request's `Origin`, or `undefined` to deny. */
function resolveOrigin(
  option: CorsOptions['origin'],
  origin: string | undefined,
): string | undefined {
  const setting = option ?? '*'
  if (setting === '*') return '*'
  if (origin === undefined) return undefined
  if (typeof setting === 'function') return setting(origin) ? origin : undefined
  if (typeof setting === 'string') return setting === origin ? origin : undefined
  return setting.includes(origin) ? origin : undefined
}

/**
 * Cross-Origin Resource Sharing — the `HandleCors` equivalent for API stacks. Answers preflight
 * `OPTIONS` with the negotiated headers and stamps actual responses with `Access-Control-Allow-*`.
 */
export function cors(options: CorsOptions = {}): Middleware {
  const methods = (options.methods ?? ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE']).join(', ')
  const maxAge = String(options.maxAge ?? 86_400)

  return async (req, next) => {
    const origin = req.header('origin')
    const allowOrigin = resolveOrigin(options.origin, origin)
    const headers: Record<string, string> = {}
    if (allowOrigin !== undefined) {
      headers['Access-Control-Allow-Origin'] = allowOrigin
      if (allowOrigin !== '*') headers['Vary'] = 'Origin'
      if (options.credentials === true) headers['Access-Control-Allow-Credentials'] = 'true'
      if (options.exposedHeaders !== undefined && options.exposedHeaders.length > 0) {
        headers['Access-Control-Expose-Headers'] = options.exposedHeaders.join(', ')
      }
    }

    if (req.method() === 'OPTIONS') {
      const allowHeaders =
        options.allowedHeaders === undefined
          ? req.header('access-control-request-headers')
          : options.allowedHeaders.join(', ')
      return Response.make('', 204).withHeaders({
        ...headers,
        'Access-Control-Allow-Methods': methods,
        'Access-Control-Max-Age': maxAge,
        ...(allowHeaders === undefined ? {} : { 'Access-Control-Allow-Headers': allowHeaders }),
      })
    }

    const res = await next(req)
    return res.withHeaders(headers)
  }
}

/** The rate-limiter surface {@link throttle} needs — `@plinthjs/rate-limiter`'s `RateLimiter` fits by shape. */
export interface RateLimiterSeam {
  /** Record one hit against `key`, expiring after `decaySeconds`; returns the new count. */
  hit(key: string, decaySeconds?: number): number
  /** Whether `key` has already been hit `maxAttempts` times within its window. */
  tooManyAttempts(key: string, maxAttempts: number): boolean
  /** Seconds until `key` may be attempted again (`0` when available now). */
  availableIn(key: string): number
}

/** Options for {@link throttle}. */
export interface ThrottleOptions {
  /** The shared limiter (inject `@plinthjs/rate-limiter`'s `RateLimiter`). */
  limiter: RateLimiterSeam
  /** Max requests allowed per window. Default `60`. */
  max?: number
  /** Window length in seconds. Default `60`. */
  decaySeconds?: number
  /** The throttle key for a request. Default the client ip + method + path. */
  key?: (req: Request) => string
}

/**
 * Rate-limit requests — the Laravel `throttle:max,minutes` middleware. Over the limit, responds
 * `429 Too Many Requests` with a `Retry-After` header; otherwise records a hit and continues. Key by
 * ip+route by default; pass `key` to scope it (e.g. by login email).
 */
export function throttle(options: ThrottleOptions): Middleware {
  const max = options.max ?? 60
  const decaySeconds = options.decaySeconds ?? 60
  const keyFor =
    options.key ??
    ((req: Request): string => `${req.ip() ?? 'unknown'}|${req.method()}|${req.path()}`)

  return async (req, next) => {
    const key = `plinth-throttle:${keyFor(req)}`
    if (options.limiter.tooManyAttempts(key, max)) {
      const retryAfter = options.limiter.availableIn(key)
      return Response.json({ message: 'Too Many Attempts.' }, 429).withHeaders({
        'Retry-After': String(retryAfter),
        'X-RateLimit-Limit': String(max),
        'X-RateLimit-Remaining': '0',
      })
    }
    options.limiter.hit(key, decaySeconds)
    return next(req)
  }
}
