/**
 * `Request` — an immutable wrapper around an inbound HTTP request, the Laravel
 * `Illuminate\Http\Request` equivalent. It normalizes the method, URL, headers, cookies, and a
 * parsed body, and exposes the familiar accessor surface (`input`, `only`, `query`, `bearerToken`,
 * `wantsJson`, …). Instances are immutable: {@link Request.withParams} returns a fresh copy with
 * route parameters attached rather than mutating in place.
 */
import type { IncomingMessage } from 'node:http'

/** A JSON-ish value the body parser may produce. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue }

/** The shape used to construct a {@link Request} synthetically (tests build these directly). */
export interface RequestInit {
  /** HTTP verb; normalized to upper-case. Defaults to `GET`. */
  method?: string
  /** The full request target, e.g. `/users?page=2`. Defaults to `/`. */
  url?: string
  /** Header map; names are lower-cased on the way in. */
  headers?: Record<string, string | string[] | undefined>
  /** The raw request body (already-read string), if any. */
  body?: string
  /**
   * The request host (e.g. `acme.myapp.com`), used by host/subdomain routing. When omitted it is
   * derived from the `Host` header. An explicit value here takes precedence over the header.
   */
  host?: string
}

/** Lower-case a header map and drop undefined values. */
function normalizeHeaders(
  headers: Record<string, string | string[] | undefined> | undefined,
): Map<string, string> {
  const map = new Map<string, string>()
  if (!headers) return map
  for (const [key, raw] of Object.entries(headers)) {
    if (raw === undefined) continue
    map.set(key.toLowerCase(), Array.isArray(raw) ? raw.join(', ') : raw)
  }
  return map
}

/** Parse a `application/x-www-form-urlencoded` body (or query string) into a plain object. */
function parseUrlEncoded(input: string): Record<string, string> {
  const out: Record<string, string> = {}
  const params = new URLSearchParams(input)
  for (const [key, val] of params.entries()) out[key] = val
  return out
}

/** Read the `host` for resolving relative URLs; a placeholder host keeps `URL` parsing happy. */
const DUMMY_HOST = 'http://localhost'

/** Strip a `:port` suffix from a host value, returning `undefined` for an absent host. */
function stripPort(host: string | undefined): string | undefined {
  if (host === undefined || host.length === 0) return undefined
  const colon = host.lastIndexOf(':')
  return colon === -1 ? host : host.slice(0, colon)
}

export class Request {
  private readonly _method: string
  private readonly _url: URL
  private readonly _host: string | undefined
  private readonly _headers: Map<string, string>
  private readonly _rawBody: string
  private readonly _parsedBody: Record<string, unknown>
  private readonly _routeParams: Record<string, string>
  private readonly _attributes: Map<string, unknown>
  private readonly _boundModels: Map<string, unknown>

  /**
   * Construct from already-resolved primitives. Prefer {@link Request.fromNode} for a live
   * {@link IncomingMessage}; this constructor is what synthetic tests use directly.
   */
  constructor(init: RequestInit = {}) {
    this._method = (init.method ?? 'GET').toUpperCase()
    this._headers = normalizeHeaders(init.headers)
    this._host = stripPort(init.host ?? this._headers.get('host'))
    this._url = new URL(init.url ?? '/', DUMMY_HOST)
    this._rawBody = init.body ?? ''
    this._parsedBody = this.parseBody()
    this._routeParams = {}
    this._attributes = new Map()
    this._boundModels = new Map()
  }

  /**
   * Build a {@link Request} from a live Node {@link IncomingMessage}, draining and parsing the body.
   * The Laravel `Request::capture()` equivalent for the `node:http` runtime.
   */
  static async fromNode(req: IncomingMessage): Promise<Request> {
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array))
    }
    const body = Buffer.concat(chunks).toString('utf8')
    return new Request({
      method: req.method ?? 'GET',
      url: req.url ?? '/',
      headers: req.headers,
      body,
    })
  }

  /** Parse the raw body according to the `Content-Type`, falling back to an empty object. */
  private parseBody(): Record<string, unknown> {
    if (this._rawBody.length === 0) return {}
    const type = (this._headers.get('content-type') ?? '').toLowerCase()
    if (type.includes('application/json')) {
      try {
        const parsed: unknown = JSON.parse(this._rawBody)
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>
        }
        // Non-object JSON (array/scalar) is still retrievable via `json()`; expose nothing as input.
        return {}
      } catch {
        return {}
      }
    }
    if (type.includes('application/x-www-form-urlencoded')) {
      return parseUrlEncoded(this._rawBody)
    }
    return {}
  }

  // --- Method / URL --------------------------------------------------------

  /** The HTTP verb (upper-case). The `$request->method()` equivalent. */
  method(): string {
    return this._method
  }

  /** Whether the request uses the given verb (case-insensitive). The `$request->isMethod()` equivalent. */
  isMethod(method: string): boolean {
    return this._method === method.toUpperCase()
  }

  /** The path with no query string, e.g. `/users`. The `$request->path()` equivalent. */
  path(): string {
    const pathname = this._url.pathname
    if (pathname.length > 1 && pathname.endsWith('/')) return pathname.replace(/\/+$/, '')
    return pathname
  }

  /** The full request target including any query string. The `$request->fullUrl()` equivalent. */
  url(): string {
    return `${this._url.pathname}${this._url.search}`
  }

  /**
   * The request host without any port (e.g. `acme.myapp.com`), from the constructor `host` or the
   * `Host` header, or `undefined` when neither is present. The `$request->host()` equivalent, used
   * by the {@link import('./router').Router}'s subdomain/domain routing.
   */
  host(): string | undefined {
    return this._host
  }

  // --- Query ---------------------------------------------------------------

  /**
   * Read a query parameter, or every parameter when `key` is omitted. The `$request->query()`
   * equivalent.
   */
  query(): Record<string, string>
  query(key: string, def?: string): string | undefined
  query(key?: string, def?: string): Record<string, string> | string | undefined {
    if (key === undefined) return this.queryAll()
    const val = this._url.searchParams.get(key)
    return val ?? def
  }

  /** Every query parameter as a plain object. The `$request->query()` (no-arg) equivalent. */
  queryAll(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [key, val] of this._url.searchParams.entries()) out[key] = val
    return out
  }

  // --- Headers -------------------------------------------------------------

  /** Read a single header (case-insensitive), or `def` when absent. The `$request->header()` equivalent. */
  header(name: string, def?: string): string | undefined {
    return this._headers.get(name.toLowerCase()) ?? def
  }

  /** Every header as a plain object (lower-cased names). The `$request->headers->all()` equivalent. */
  headers(): Record<string, string> {
    return Object.fromEntries(this._headers.entries())
  }

  // --- Input (query + body merged) -----------------------------------------

  /** The merged input bag: query parameters overlaid with the parsed body (body wins). */
  all(): Record<string, unknown> {
    return { ...this.queryAll(), ...this._parsedBody }
  }

  /** Read a merged input value by key, or `def` when absent. The `$request->input()` equivalent. */
  input<T = unknown>(key: string, def?: T): T | undefined {
    const all = this.all()
    return key in all ? (all[key] as T) : def
  }

  /** Only the named keys from the merged input. The `$request->only()` equivalent. */
  only(keys: string[]): Record<string, unknown> {
    const all = this.all()
    const out: Record<string, unknown> = {}
    for (const key of keys) if (key in all) out[key] = all[key]
    return out
  }

  /** Every merged input value except the named keys. The `$request->except()` equivalent. */
  except(keys: string[]): Record<string, unknown> {
    const all = this.all()
    const drop = new Set(keys)
    const out: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(all)) if (!drop.has(key)) out[key] = val
    return out
  }

  /** Whether the merged input contains the key. The `$request->has()` equivalent. */
  has(key: string): boolean {
    return key in this.all()
  }

  // --- Body / content negotiation ------------------------------------------

  /** The raw, unparsed request body. */
  body(): string {
    return this._rawBody
  }

  /**
   * Parse and return the JSON body, or `def` when the body is absent/invalid. Unlike {@link all},
   * this returns the decoded value verbatim (arrays and scalars included). The `$request->json()`
   * equivalent.
   */
  json<T = JsonValue>(def?: T): T | undefined {
    if (this._rawBody.length === 0) return def
    try {
      return JSON.parse(this._rawBody) as T
    } catch {
      return def
    }
  }

  /** Whether the `Content-Type` declares a JSON body. The `$request->isJson()` equivalent. */
  isJson(): boolean {
    return (this._headers.get('content-type') ?? '').toLowerCase().includes('/json')
  }

  /** Whether the client prefers a JSON response (Accept / XHR). The `$request->wantsJson()` equivalent. */
  wantsJson(): boolean {
    const accept = (this._headers.get('accept') ?? '').toLowerCase()
    if (accept.includes('/json') || accept.includes('+json')) return true
    return (this._headers.get('x-requested-with') ?? '').toLowerCase() === 'xmlhttprequest'
  }

  // --- Auth / cookies ------------------------------------------------------

  /** The bearer token from `Authorization: Bearer …`, or `undefined`. The `$request->bearerToken()` equivalent. */
  bearerToken(): string | undefined {
    const auth = this._headers.get('authorization')
    if (!auth) return undefined
    const match = /^Bearer\s+(.+)$/i.exec(auth)
    return match ? match[1] : undefined
  }

  /** Read a cookie by name from the `Cookie` header, or `undefined`. The `$request->cookie()` equivalent. */
  cookie(name: string): string | undefined {
    return this.cookies()[name]
  }

  /** Every cookie parsed from the `Cookie` header. */
  cookies(): Record<string, string> {
    const raw = this._headers.get('cookie')
    const out: Record<string, string> = {}
    if (!raw) return out
    for (const pair of raw.split(';')) {
      const eq = pair.indexOf('=')
      if (eq === -1) continue
      const key = pair.slice(0, eq).trim()
      if (key.length === 0) continue
      const val = pair.slice(eq + 1).trim()
      out[key] = decodeURIComponent(val)
    }
    return out
  }

  /** The client IP, read from `X-Forwarded-For` (first hop) then `X-Real-IP`. The `$request->ip()` equivalent. */
  ip(): string | undefined {
    const forwarded = this._headers.get('x-forwarded-for')
    if (forwarded) {
      const first = forwarded.split(',')[0]
      if (first) return first.trim()
    }
    return this._headers.get('x-real-ip') ?? undefined
  }

  // --- Route parameters ----------------------------------------------------

  /** A structural copy carrying route parameters and attributes forward (kept immutable). */
  private cloneRequest(): Request {
    const clone = new Request({
      method: this._method,
      url: this.url(),
      headers: this.headers(),
      body: this._rawBody,
      ...(this._host === undefined ? {} : { host: this._host }),
    })
    Object.assign(clone._routeParams, this._routeParams)
    for (const [key, value] of this._attributes) clone._attributes.set(key, value)
    for (const [key, value] of this._boundModels) clone._boundModels.set(key, value)
    return clone
  }

  /**
   * Return a copy of this request with route parameters attached. Immutable: the original is
   * unchanged. The router calls this after a successful match.
   */
  withParams(params: Record<string, string>): Request {
    const clone = this.cloneRequest()
    Object.assign(clone._routeParams, params)
    return clone
  }

  /**
   * Return a copy of this request with an arbitrary attribute attached — the `$request->attributes`
   * bag equivalent. Middleware use this to hand request-scoped values (the session, the
   * authenticated user, …) to downstream handlers without mutating the original.
   */
  withAttribute(key: string, value: unknown): Request {
    const clone = this.cloneRequest()
    clone._attributes.set(key, value)
    return clone
  }

  /** Read a middleware-attached attribute, or `undefined` when absent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T is a caller-supplied cast for the stored value; removing it forces a cast at every call site
  attribute<T = unknown>(key: string): T | undefined {
    return this._attributes.get(key) as T | undefined
  }

  /**
   * Return a copy with resolved route-model bindings attached. The {@link HttpKernel} calls this
   * after resolving the {@link import('./router').Router}'s bindings for a matched route; handlers
   * read the resolved model with {@link route}.
   */
  withBoundModels(models: Record<string, unknown>): Request {
    const clone = this.cloneRequest()
    for (const [key, value] of Object.entries(models)) clone._boundModels.set(key, value)
    return clone
  }

  /**
   * The route value for `key`: the resolved bound model when route-model binding applied, otherwise
   * the raw route parameter (the Laravel `$request->route('user')`). `undefined` when neither exists.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- caller-supplied cast for the resolved bound model
  route<T = unknown>(key: string): T | undefined {
    if (this._boundModels.has(key)) return this._boundModels.get(key) as T
    return (key in this._routeParams ? this._routeParams[key] : undefined) as T | undefined
  }

  /** Read a single route parameter, or `def` when absent. The `$request->route('id')` equivalent. */
  param(name: string, def?: string): string | undefined {
    return name in this._routeParams ? this._routeParams[name] : def
  }

  /** Every route parameter as a plain object. */
  params(): Record<string, string> {
    return { ...this._routeParams }
  }
}
