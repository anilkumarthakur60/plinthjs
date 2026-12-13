/**
 * `Request` - an immutable wrapper around an inbound HTTP request, the conventional
 *. It normalizes the method, URL, headers, cookies, and a
 * parsed body, and exposes the familiar accessor surface (`input`, `only`, `query`, `bearerToken`,
 * `wantsJson`, …). Instances are immutable: {@link Request.withParams} returns a fresh copy with
 * route parameters attached rather than mutating in place.
 */
import { Collection, collect, dataGet, filled as isFilledValue, Str } from '@plinthjs/support'

import { HttpException } from './exceptions'
import { boundaryFromContentType, parseMultipart } from './multipart'
import { UploadedFile } from './uploaded-file'

import type { MultipartParseResult } from './multipart'
import type { IncomingMessage } from 'node:http'

/** A JSON-ish value the body parser may produce. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/**
 * Which peers are trusted to set forwarding headers (`X-Forwarded-For`, `X-Real-IP`,
 * `X-Forwarded-Proto`, `X-Forwarded-Host`). `true` trusts every peer (only safe when the app is
 * reachable solely through your proxy), a list trusts those exact socket addresses, and a
 * predicate receives the socket address and decides. Omitted or `false` trusts nobody, so the
 * headers are ignored and {@link Request.ip} is the socket address.
 */
export type TrustedProxies =
  boolean | readonly string[] | ((address: string | undefined) => boolean)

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
   * The raw request body as bytes, used for binary-safe `multipart/form-data` parsing. When omitted
   * it is derived from {@link RequestInit.body} as utf8, so a string-only construction still yields a
   * usable buffer. The Node adapter supplies the original {@link Buffer} here so file bytes survive.
   */
  bodyBuffer?: Buffer
  /**
   * The request host (e.g. `acme.myapp.com`), used by host/subdomain routing. When omitted it is
   * derived from the `Host` header. An explicit value here takes precedence over the header.
   */
  host?: string
  /** The socket's remote address (what {@link Request.ip} returns unless proxies are trusted). */
  remoteAddress?: string | undefined
  /** Which peers may set forwarding headers; see {@link TrustedProxies}. Defaults to nobody. */
  trustedProxies?: TrustedProxies | undefined
}

/** Options for {@link Request.fromNode}. */
export interface FromNodeOptions {
  /** Which peers may set forwarding headers; see {@link TrustedProxies}. Defaults to nobody. */
  trustedProxies?: TrustedProxies | undefined
  /**
   * The largest request body, in bytes, {@link Request.fromNode} will buffer before rejecting with
   * a {@link PayloadTooLargeHttpException}. Defaults to 1 MiB. An oversized `Content-Length` is
   * refused before a single byte is read; a chunked body is aborted as soon as the accumulated
   * size crosses the cap, so an attacker can never make the process hold more than the limit.
   */
  maxBodyBytes?: number
}

/** The default {@link FromNodeOptions.maxBodyBytes}: 1 MiB. */
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024

/**
 * A `413 Payload Too Large`, thrown by {@link Request.fromNode} when an inbound body exceeds the
 * configured cap - either declared up front by `Content-Length` or discovered while accumulating
 * chunks. The server adapter answers it with a `413` and closes the connection (the unread
 * remainder of the body would poison keep-alive reuse).
 */
export class PayloadTooLargeHttpException extends HttpException {
  constructor(message = 'Payload Too Large') {
    super(413, message)
    this.name = 'PayloadTooLargeHttpException'
  }
}

/** Lower-case a header map and drop undefined values. */
function normalizeHeaders(
  headers: Record<string, string | string[] | undefined> | undefined,
): Map<string, string> {
  const map = new Map<string, string>()
  if (!headers) return map
  for (const key of Object.keys(headers)) {
    const raw = headers[key]
    if (raw === undefined) continue
    map.set(key.toLowerCase(), Array.isArray(raw) ? raw.join(', ') : raw)
  }
  return map
}

/** Segments that would let a crafted key reach `Object.prototype`. */
const UNSAFE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])

/** Split `a[b][]` into `['a', 'b', '']`, or `undefined` for a key with no (well-formed) brackets. */
function bracketPath(key: string): string[] | undefined {
  const match = /^([^[\]]+)((?:\[[^[\]]*\])+)$/.exec(key)
  if (match === null) return undefined
  const path = [match[1]!]
  for (const part of match[2]!.matchAll(/\[([^[\]]*)\]/g)) path.push(part[1]!)
  return path
}

/** Whether `value` is a container the nested parser can descend into. */
function isContainer(value: unknown): value is Record<string, unknown> | unknown[] {
  return typeof value === 'object' && value !== null
}

/** Assign `value` at `path` inside `root`, creating objects (or arrays for `[]`) on the way. */
function assignPath(root: Record<string, unknown>, path: string[], value: string): void {
  let node: Record<string, unknown> | unknown[] = root
  for (let i = 0; i < path.length; i++) {
    const segment = path[i]!
    if (UNSAFE_KEYS.has(segment)) return
    const last = i === path.length - 1
    if (Array.isArray(node)) {
      if (segment !== '') return
      if (last) node.push(value)
      else {
        const child: Record<string, unknown> | unknown[] = path[i + 1] === '' ? [] : {}
        node.push(child)
        node = child
      }
      continue
    }
    if (last) {
      node[segment] = value
      return
    }
    let child = node[segment]
    if (!isContainer(child) || !Object.hasOwn(node, segment)) {
      child = path[i + 1] === '' ? [] : {}
      node[segment] = child
    }
    node = child as Record<string, unknown> | unknown[]
  }
}

/**
 * Parse a `application/x-www-form-urlencoded` body (or query string) into a plain object.
 * Bracket keys nest: `a[b]=1` becomes `{ a: { b: '1' } }` and `c[]=3&c[]=4` becomes
 * `{ c: ['3', '4'] }`. A repeated plain key keeps its last value.
 */
function parseUrlEncoded(input: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, val] of new URLSearchParams(input).entries()) {
    const path = bracketPath(key)
    if (path === undefined) {
      if (!UNSAFE_KEYS.has(key)) out[key] = val
    } else assignPath(out, path, val)
  }
  return out
}

/** Normalize a socket address: strip the IPv4-mapped IPv6 prefix (`::ffff:1.2.3.4`). */
function normalizeAddress(address: string | undefined): string | undefined {
  if (address === undefined || address.length === 0) return undefined
  return address.toLowerCase().startsWith('::ffff:') ? address.slice(7) : address
}

/** Compile a {@link TrustedProxies} option into a socket-address matcher. */
function compileTrust(
  trusted: TrustedProxies | undefined,
): (address: string | undefined) => boolean {
  if (trusted === undefined || trusted === false) return () => false
  if (trusted === true) return () => true
  if (typeof trusted === 'function') return (address) => trusted(normalizeAddress(address))
  const list = new Set(trusted.map((entry) => normalizeAddress(entry)))
  return (address) => {
    const normalized = normalizeAddress(address)
    return normalized !== undefined && list.has(normalized)
  }
}

/** Read the `host` for resolving relative URLs; a placeholder host keeps `URL` parsing happy. */
const DUMMY_HOST = 'http://localhost'

/** Strip a `:port` suffix from a host value, returning `undefined` for an absent host. */
function stripPort(host: string | undefined): string | undefined {
  if (host === undefined || host.length === 0) return undefined
  const colon = host.lastIndexOf(':')
  return colon === -1 ? host : host.slice(0, colon)
}

/** A shared empty body buffer, so body-less requests skip a per-request allocation. */
const EMPTY_BUFFER = Buffer.alloc(0)

/**
 * Whether `target` is a request path the WHATWG `URL` parser would return byte-for-byte unchanged:
 * it must start with `/`, carry no query/fragment, contain only printable ASCII outside the path
 * percent-encode set (`"` `<` `>` `\` `^` `` ` `` `{` `|` `}` are rewritten or encoded), and have
 * no `/.` sequence (dot segments collapse). Such targets - the overwhelming hot path - skip
 * `new URL()` entirely; anything unusual falls back to the real parser for identical output.
 */
function isPlainPath(target: string): boolean {
  if (target.length === 0 || target.codePointAt(0) !== 0x2f) return false
  let prev = 0x2f
  for (let i = 1; i < target.length; i++) {
    // A surrogate half reads as >= 0xd800, so multi-unit code points fail the printable-ASCII test.
    const code = target.codePointAt(i) ?? 0
    if (code <= 0x20 || code >= 0x7f) return false
    if (
      code === 0x22 || // "
      code === 0x23 || // #
      code === 0x3c || // <
      code === 0x3e || // >
      code === 0x3f || // ?
      code === 0x5c || // \
      code === 0x5e || // ^
      code === 0x60 || // `
      code === 0x7b || // {
      code === 0x7c || // |
      code === 0x7d // }
    ) {
      return false
    }
    if (code === 0x2e && prev === 0x2f) return false
    prev = code
  }
  return true
}

/** The string spellings (case-insensitive, trimmed) {@link Request.boolean} reads as `true`. */
const TRUTHY_STRINGS: ReadonlySet<string> = new Set(['1', 'true', 'on', 'yes'])

/**
 * Coerce an arbitrary input value to a boolean the `boolean()` way: `true`/`1`/`'1'`/
 * `'true'`/`'on'`/`'yes'` (strings case-insensitive) are `true`; everything else is `false`.
 */
function coerceBoolean(val: unknown): boolean {
  if (typeof val === 'boolean') return val
  if (typeof val === 'number') return val === 1
  if (typeof val === 'string') return TRUTHY_STRINGS.has(val.trim().toLowerCase())
  return false
}

/** Coerce a value to a finite number, or `undefined` when it has no numeric reading. */
function coerceNumber(val: unknown): number | undefined {
  if (typeof val === 'number') return Number.isFinite(val) ? val : undefined
  if (typeof val === 'boolean') return val ? 1 : 0
  if (typeof val === 'string') {
    const trimmed = val.trim()
    if (trimmed.length === 0) return undefined
    const num = Number(trimmed)
    return Number.isFinite(num) ? num : undefined
  }
  return undefined
}

export class Request {
  private _method: string
  /** The verb the client actually sent, before any `_method` override. */
  private _realMethod: string | undefined
  /** The raw request target as received (`/users?page=2`); URL work happens lazily off it. */
  private _target: string
  /** Memoized WHATWG parse of {@link Request._target}; built only when normalization is needed. */
  private _url: URL | undefined
  /** Memoized pathname; a {@link isPlainPath plain} target resolves by slicing, sparing `new URL`. */
  private _pathname: string | undefined
  private _host: string | undefined
  /** The host as received (port included, if any) - backs {@link Request.httpHost}. */
  private _httpHost: string | undefined
  /** The matched route's name, attached by the kernel after a successful match (for `routeIs`). */
  private _routeName: string | undefined
  /** The socket's remote address (IPv4-mapped prefix stripped), when known. */
  private _remoteAddress: string | undefined
  /** Decides whether an address may set forwarding headers (see {@link TrustedProxies}). */
  private _isTrusted: (address: string | undefined) => boolean
  /** Whether the direct peer is a trusted proxy, so forwarding headers are honoured. */
  private _trustForwarded: boolean
  /** Whether every peer is trusted (`trustedProxies: true`): `X-Forwarded-For` is read leftmost. */
  private _trustAll: boolean
  private _headers: Map<string, string>
  /** Lazily-decoded utf8 view of {@link Request._rawBuffer} (eager when constructed from a string). */
  private _rawBody: string | undefined
  private _rawBuffer: Buffer
  /** Memoized parsed body; `undefined` until the first input access forces the parse. */
  private _parsedBody: Record<string, unknown> | undefined
  /** Memoized result of parsing a `multipart/form-data` body; `undefined` until first accessed. */
  private _multipart: MultipartParseResult | undefined
  private _routeParams: Record<string, string>
  private _attributes: Map<string, unknown>
  private _boundModels: Map<string, unknown>
  private _mergedInput: Record<string, unknown>

  /**
   * Construct from already-resolved primitives. Prefer {@link Request.fromNode} for a live
   * {@link IncomingMessage}; this constructor is what synthetic tests use directly.
   */
  constructor(init: RequestInit = {}) {
    this._method = init.method === undefined ? 'GET' : init.method.toUpperCase()
    this._target = init.url ?? '/'
    this._url = undefined
    this._pathname = undefined
    this._headers = normalizeHeaders(init.headers)
    const rawHost = init.host ?? this._headers.get('host')
    this._httpHost = rawHost === undefined || rawHost.length === 0 ? undefined : rawHost
    this._host = stripPort(rawHost)
    this._routeName = undefined
    this._remoteAddress = normalizeAddress(init.remoteAddress)
    this._isTrusted = compileTrust(init.trustedProxies)
    this._trustAll = init.trustedProxies === true
    this._trustForwarded = this._isTrusted(this._remoteAddress)
    this._rawBody = init.body
    this._rawBuffer =
      init.bodyBuffer ??
      (init.body === undefined || init.body.length === 0
        ? EMPTY_BUFFER
        : Buffer.from(init.body, 'utf8'))
    this._parsedBody = undefined
    this._multipart = undefined
    this._routeParams = {}
    this._attributes = new Map()
    this._boundModels = new Map()
    this._mergedInput = {}
  }

  /**
   * Build a {@link Request} from a live Node {@link IncomingMessage}, draining and parsing the body.
   * The body is buffered
   * up to {@link FromNodeOptions.maxBodyBytes} (default 1 MiB); anything larger rejects with a
   * {@link PayloadTooLargeHttpException} without buffering past the cap.
   */
  static fromNode(req: IncomingMessage, options: FromNodeOptions = {}): Promise<Request> {
    const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES
    const headers = req.headers
    const method = req.method ?? 'GET'
    const url = req.url ?? '/'
    const remoteAddress = req.socket.remoteAddress
    const trustedProxies = options.trustedProxies

    const declared = headers['content-length']
    if (declared !== undefined && Number(declared) > maxBodyBytes) {
      // The declared size alone is disqualifying: refuse before reading a single body byte.
      return Promise.reject(new PayloadTooLargeHttpException())
    }
    if (
      (declared === undefined || declared === '0') &&
      headers['transfer-encoding'] === undefined
    ) {
      // No declared length and no chunked framing means no body (every GET/HEAD in practice):
      // skip stream consumption entirely. Node completes the message itself, keep-alive intact.
      return Promise.resolve(new Request({ method, url, headers, remoteAddress, trustedProxies }))
    }

    return new Promise((resolve, reject) => {
      let single: Buffer | undefined
      let chunks: Buffer[] | undefined
      let total = 0
      let settled = false
      const onData = (chunk: Buffer | string): void => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        total += buf.length
        if (total > maxBodyBytes) {
          // Stop accumulating the moment the cap is crossed; the adapter answers 413 and closes.
          settled = true
          req.removeListener('data', onData)
          req.pause()
          reject(new PayloadTooLargeHttpException())
          return
        }
        if (chunks === undefined) {
          if (single === undefined) single = buf
          else {
            chunks = [single, buf]
            single = undefined
          }
        } else {
          chunks.push(buf)
        }
      }
      req.on('data', onData)
      req.once('end', () => {
        if (settled) return
        settled = true
        // A one-chunk body (the common case for small POSTs) is used as-is - no concat copy.
        const bodyBuffer =
          chunks === undefined ? (single ?? EMPTY_BUFFER) : Buffer.concat(chunks, total)
        resolve(new Request({ method, url, headers, bodyBuffer, remoteAddress, trustedProxies }))
      })
      req.once('error', (error) => {
        if (settled) return
        settled = true
        reject(error)
      })
    })
  }

  /** The memoized WHATWG parse of the request target, for the paths that need normalization. */
  private urlObject(): URL {
    this._url ??= new URL(this._target, DUMMY_HOST)
    return this._url
  }

  /** The URL-normalized pathname (untrimmed), via the plain-target fast path when possible. */
  private pathname(): string {
    let pathname = this._pathname
    if (pathname === undefined) {
      pathname = isPlainPath(this._target) ? this._target : this.urlObject().pathname
      this._pathname = pathname
    }
    return pathname
  }

  /** The URL-normalized search component (`?…` or the empty string). */
  private searchString(): string {
    // Resolving the pathname may satisfy the fast path, which only matches query-less targets.
    if (this._pathname === undefined) this.pathname()
    const url = this._url
    return url === undefined ? '' : url.search
  }

  /** The raw body as utf8 text, decoded from the byte buffer on first use and memoized. */
  private rawBody(): string {
    let raw = this._rawBody
    if (raw === undefined) {
      raw = this._rawBuffer.length === 0 ? '' : this._rawBuffer.toString('utf8')
      this._rawBody = raw
    }
    return raw
  }

  /** Parse the body on first access and memoize; clones share the memo (the body is immutable). */
  private parsedBody(): Record<string, unknown> {
    this._parsedBody ??= this.parseBody()
    return this._parsedBody
  }

  /** Parse the raw body according to the `Content-Type`, falling back to an empty object. */
  private parseBody(): Record<string, unknown> {
    const type = (this._headers.get('content-type') ?? '').toLowerCase()
    if (type.includes('application/json')) {
      const raw = this.rawBody()
      if (raw.length === 0) return {}
      try {
        const parsed: unknown = JSON.parse(raw)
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
      const raw = this.rawBody()
      if (raw.length === 0) return {}
      return parseUrlEncoded(raw)
    }
    return {}
  }

  /** Whether the `Content-Type` declares a `multipart/form-data` body. */
  private isMultipart(): boolean {
    return (this._headers.get('content-type') ?? '').toLowerCase().includes('multipart/form-data')
  }

  /**
   * Parse the `multipart/form-data` body once and memoize it. Returns an empty result for any
   * non-multipart request (so json/urlencoded handling is never disturbed) and is best-effort on a
   * malformed body. The parse reads the binary-safe {@link Request._rawBuffer}, not the utf8 string.
   */
  private multipart(): MultipartParseResult {
    if (this._multipart !== undefined) return this._multipart
    let result: MultipartParseResult = { fields: [], files: [] }
    if (this.isMultipart()) {
      const boundary = boundaryFromContentType(this._headers.get('content-type'))
      if (boundary !== undefined) result = parseMultipart(this._rawBuffer, boundary)
    }
    this._multipart = result
    return result
  }

  // --- Method / URL --------------------------------------------------------

  /** The HTTP verb (upper-case). The `$request->method()` equivalent. */
  method(): string {
    return this._method
  }

  /**
   * The verb the client actually sent, ignoring a `_method` form override. The
   * `$request->getRealMethod()` equivalent.
   */
  realMethod(): string {
    return this._realMethod ?? this._method
  }

  /**
   * A copy of this request answering `method()` with `method` (upper-cased) while
   * {@link Request.realMethod} keeps the original verb - how the kernel applies an HTML form's
   * `_method` override.
   */
  withMethod(method: string): Request {
    const clone = this.cloneRequest()
    clone._realMethod = this.realMethod()
    clone._method = method.toUpperCase()
    return clone
  }

  /** Whether the request uses the given verb (case-insensitive). The `$request->isMethod()` equivalent. */
  isMethod(method: string): boolean {
    return this._method === method.toUpperCase()
  }

  /** The path with no query string, e.g. `/users`. The `$request->path()` equivalent. */
  path(): string {
    const pathname = this.pathname()
    if (pathname.length > 1 && pathname.endsWith('/')) return pathname.replace(/\/+$/, '')
    return pathname
  }

  /** The full request target including any query string. The `$request->fullUrl()` equivalent. */
  url(): string {
    return `${this.pathname()}${this.searchString()}`
  }

  /**
   * The request host without any port (e.g. `acme.myapp.com`), from the constructor `host` or the
   * `Host` header, or `undefined` when neither is present. The `$request->host()` equivalent, used
   * by the {@link import('./router').Router}'s subdomain/domain routing.
   */
  host(): string | undefined {
    return this._host
  }

  /**
   * The request host **including** any port (e.g. `acme.myapp.com:8080`), as received from the
   * constructor `host` or the `Host` header. The `$request->httpHost()` equivalent; `undefined`
   * when no host is known (a synthetic request without a `Host` header).
   */
  httpHost(): string | undefined {
    return this._httpHost
  }

  /**
   * The scheme plus host (e.g. `https://acme.myapp.com:8080`). The scheme and host come from the
   * first `X-Forwarded-Proto` / `X-Forwarded-Host` hop only when the direct peer is a trusted proxy
   * (see {@link TrustedProxies}); otherwise the scheme is `http` and the host is the `Host` header.
   * `undefined` when no host is known.
   */
  schemeAndHttpHost(): string | undefined {
    const host = this.effectiveHost()
    if (host === undefined) return undefined
    return `${this.scheme()}://${host}`
  }

  /** The host for building URLs: the trusted `X-Forwarded-Host`, else {@link Request.httpHost}. */
  private effectiveHost(): string | undefined {
    if (this._trustForwarded) {
      const first = this._headers.get('x-forwarded-host')?.split(',')[0]?.trim()
      if (first !== undefined && first.length > 0) return first
    }
    return this._httpHost
  }

  /** The request scheme: the trusted first `X-Forwarded-Proto` hop, else `http`. */
  private scheme(): string {
    if (this._trustForwarded) {
      const forwarded = this._headers.get('x-forwarded-proto')
      if (forwarded !== undefined) {
        const first = forwarded.split(',')[0]?.trim().toLowerCase()
        if (first === 'http' || first === 'https') return first
      }
    }
    return 'http'
  }

  /**
   * Whether the request arrived over HTTPS. `X-Forwarded-Proto` is honoured only from a trusted
   * proxy (see {@link TrustedProxies}), so an untrusted client cannot claim TLS.
   */
  isSecure(): boolean {
    return this.scheme() === 'https'
  }

  /**
   * The full URL including the query string - `scheme://host/path?query` when the host is known,
   * otherwise just `/path?query` (matching {@link Request.url} for host-less synthetic requests).
   * The `$request->fullUrl()` equivalent.
   */
  fullUrl(): string {
    const base = this.schemeAndHttpHost()
    return base === undefined ? this.url() : `${base}${this.pathname()}${this.searchString()}`
  }

  /**
   * The {@link Request.fullUrl} with `query` merged into the current query string (existing keys
   * are overridden). The `$request->fullUrlWithQuery()` equivalent.
   */
  fullUrlWithQuery(query: Record<string, string | number>): string {
    const params = new URLSearchParams(this.urlObject().searchParams)
    for (const [key, value] of Object.entries(query)) params.set(key, String(value))
    return this.rebuildFullUrl(params)
  }

  /**
   * The {@link Request.fullUrl} with the given query `keys` removed. The
   * `$request->fullUrlWithoutQuery()` equivalent.
   */
  fullUrlWithoutQuery(keys: string[]): string {
    const params = new URLSearchParams(this.urlObject().searchParams)
    for (const key of keys) params.delete(key)
    return this.rebuildFullUrl(params)
  }

  /** Reassemble the full URL from the current scheme/host/path plus an edited query bag. */
  private rebuildFullUrl(params: URLSearchParams): string {
    const search = params.toString()
    const base = this.schemeAndHttpHost() ?? ''
    return `${base}${this.pathname()}${search.length > 0 ? `?${search}` : ''}`
  }

  // --- Path / route matching (the `is()` family, `*` wildcards) --------------

  /**
   * Whether the request path matches any of the wildcard `patterns` - `*` matches any run of
   * characters. Patterns are matched against the path **without** its leading slash (so
   * `req.is('admin/*')` matches `/admin/users`), mirroring `$request->is()`.
   */
  is(...patterns: string[]): boolean {
    const path = this.path().replace(/^\//, '')
    return patterns.some((pattern) => Str.is(pattern, path))
  }

  /**
   * Whether the matched route's name matches any of the wildcard `patterns` (e.g.
   * `req.routeIs('users.*')`). The kernel attaches the name after a successful match via
   * {@link Request.withRouteName}; `false` for an unnamed or unmatched route. The
   * `$request->routeIs()` equivalent.
   */
  routeIs(...patterns: string[]): boolean {
    if (this._routeName === undefined) return false
    const name = this._routeName
    return patterns.some((pattern) => Str.is(pattern, name))
  }

  /**
   * Whether {@link Request.fullUrl} matches any of the wildcard `patterns`. The
   * `$request->fullUrlIs()` equivalent.
   */
  fullUrlIs(...patterns: string[]): boolean {
    const url = this.fullUrl()
    return patterns.some((pattern) => Str.is(pattern, url))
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
    if (this.searchString().length === 0) return def
    const val = this.urlObject().searchParams.get(key)
    return val ?? def
  }

  /** Every query parameter as a plain object. The `$request->query()` (no-arg) equivalent. */
  queryAll(): Record<string, string> {
    const out: Record<string, string> = {}
    if (this.searchString().length === 0) return out
    for (const [key, val] of this.urlObject().searchParams.entries()) out[key] = val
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

  /**
   * The merged input bag: query parameters overlaid with the parsed body (body wins), then with any
   * values supplied via {@link Request.merge}/{@link Request.mergeIfMissing} (merged values win).
   */
  all(): Record<string, unknown> {
    const out: Record<string, unknown> = parseUrlEncoded(this.searchString().slice(1))
    if (this.isMultipart()) {
      for (const field of this.multipart().fields) out[field.name] = field.value
    }
    return Object.assign(out, this.parsedBody(), this._mergedInput)
  }

  /** Read a merged input value by key, or `def` when absent. The `$request->input()` equivalent. */
  input<T = unknown>(key: string, def?: T): T | undefined {
    const hit = Request.lookup(this.all(), key)
    return hit.found ? (hit.value as T) : def
  }

  /**
   * Find `key` in an input bag: a literal key (dots included) wins, otherwise a dotted key such as
   * `user.address.city` is read as a path into nested JSON/query data (the `dataGet` semantics, so
   * `items.0.name` indexes arrays). Prototype-reaching segments never resolve.
   */
  private static lookup(
    all: Record<string, unknown>,
    key: string,
  ): { found: boolean; value: unknown } {
    if (key in all) return { found: true, value: all[key] }
    if (key.includes('.') && !key.split('.').some((part) => UNSAFE_KEYS.has(part))) {
      const value = dataGet(all, key)
      if (value !== undefined) return { found: true, value }
    }
    return { found: false, value: undefined }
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
    return Request.lookup(this.all(), key).found
  }

  // --- Typed input (the `InteractsWithInput` coercion family) ---------------

  /** Every merged-input key. The `$request->keys()` equivalent. */
  keys(): string[] {
    return Object.keys(this.all())
  }

  /**
   * Read an input value coerced to a boolean - `true`/`1`/`'1'`/`'true'`/`'on'`/`'yes'` (strings
   * case-insensitive) are `true`, anything else `false`. When the key is absent, `def` (default
   * `false`) is returned. The `$request->boolean()` equivalent.
   */
  boolean(key: string, def?: boolean): boolean {
    const hit = Request.lookup(this.all(), key)
    if (!hit.found) return def ?? false
    return coerceBoolean(hit.value)
  }

  /**
   * Read an input value coerced to an integer (a finite number, truncated toward zero). When the key
   * is absent or its value has no numeric reading, `def` (default `0`) is returned. The
   * `$request->integer()` equivalent.
   */
  integer(key: string, def?: number): number {
    const hit = Request.lookup(this.all(), key)
    if (!hit.found) return def ?? 0
    const num = coerceNumber(hit.value)
    return num === undefined ? (def ?? 0) : Math.trunc(num)
  }

  /**
   * Read an input value coerced to a floating-point number. When the key is absent or its value has
   * no numeric reading, `def` (default `0`) is returned. The `$request->float()` equivalent.
   */
  float(key: string, def?: number): number {
    const hit = Request.lookup(this.all(), key)
    if (!hit.found) return def ?? 0
    const num = coerceNumber(hit.value)
    return num ?? def ?? 0
  }

  /**
   * Read an input value coerced to a primitive string. When the key is absent, `def` (default `''`)
   * is returned. The `$request->string()` equivalent - note this returns a primitive
   * `string` rather than a `Stringable`; wrap it with `@plinthjs/support`'s `Str.of()` for fluent
   * helpers if needed.
   */
  string(key: string, def?: string): string {
    const hit = Request.lookup(this.all(), key)
    if (!hit.found) return def ?? ''
    return String(hit.value)
  }

  /**
   * Read an input value if (and only if) it is one of `values`, else `undefined`. Generic over the
   * union of allowed values. The `$request->enum()` equivalent (returning the value, not a
   * native enum case). Comparison is by strict equality against the supplied members.
   */
  enum<T>(key: string, values: readonly T[]): T | undefined {
    const value = this.input(key)
    return values.includes(value as T) ? (value as T) : undefined
  }

  /**
   * Wrap the input in a `@plinthjs/support` {@link Collection}: the value at `key` when given (an array
   * value is collected as-is; any other single value is wrapped as a one-element collection), or all
   * input values when omitted. The `$request->collect()` equivalent.
   */
  collect(key?: string): Collection<unknown> {
    if (key === undefined) return collect(Object.values(this.all()))
    const value = this.input(key)
    if (Array.isArray(value)) return collect(value as unknown[])
    return value === undefined ? collect<unknown>([]) : collect<unknown>([value])
  }

  /**
   * Whether the key is present AND its value is not "blank" (empty string/array/object, or nullish).
   * The `$request->filled()` equivalent.
   */
  filled(key: string): boolean {
    const hit = Request.lookup(this.all(), key)
    return hit.found && isFilledValue(hit.value)
  }

  /** Whether the key is absent OR its value is blank. The inverse of {@link Request.filled}. */
  isNotFilled(key: string): boolean {
    return !this.filled(key)
  }

  /** Whether the key is absent from the merged input. The `$request->missing()` equivalent. */
  missing(key: string): boolean {
    return !this.has(key)
  }

  /** Whether any of the given keys is present in the merged input. The `$request->hasAny()` equivalent. */
  hasAny(keys: string[]): boolean {
    return keys.some((key) => this.has(key))
  }

  /**
   * Whether any of the given keys is present AND not blank. The `$request->anyFilled()` equivalent.
   */
  anyFilled(keys: string[]): boolean {
    return keys.some((key) => this.filled(key))
  }

  /**
   * Run `cb` when `key` is **absent** from the merged input, returning its result; otherwise return
   * `def`. The `$request->whenMissing()` equivalent.
   */
  whenMissing<R>(key: string, cb: () => R, def?: R): R | undefined {
    if (this.missing(key)) return cb()
    return def
  }

  /**
   * Run `cb` with the input value when `key` is present, returning its result; otherwise return
   * `def`. The `$request->whenHas()` equivalent.
   */
  whenHas<R>(key: string, cb: (value: unknown) => R, def?: R): R | undefined {
    const hit = Request.lookup(this.all(), key)
    if (hit.found) return cb(hit.value)
    return def
  }

  /**
   * Run `cb` with the input value when `key` is present AND not blank, returning its result;
   * otherwise return `def`. The `$request->whenFilled()` equivalent.
   */
  whenFilled<R>(key: string, cb: (value: unknown) => R, def?: R): R | undefined {
    const hit = Request.lookup(this.all(), key)
    if (hit.found && isFilledValue(hit.value)) return cb(hit.value)
    return def
  }

  /**
   * Return a copy of this request with `input` merged into its input bag, overriding any existing
   * keys. Immutable: the original is unchanged. The `$request->merge()` equivalent.
   */
  merge(input: Record<string, unknown>): Request {
    const clone = this.cloneRequest()
    Object.assign(clone._mergedInput, input)
    return clone
  }

  /**
   * Return a copy of this request with only the keys of `input` that are not already present in the
   * merged input added. Immutable: the original is unchanged. The `$request->mergeIfMissing()`
   * equivalent.
   */
  mergeIfMissing(input: Record<string, unknown>): Request {
    const all = this.all()
    const additions: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(input)) {
      if (!(key in all)) additions[key] = val
    }
    const clone = this.cloneRequest()
    Object.assign(clone._mergedInput, additions)
    return clone
  }

  // --- Body / content negotiation ------------------------------------------

  /** The raw, unparsed request body. */
  body(): string {
    return this.rawBody()
  }

  /**
   * Parse and return the JSON body, or `def` when the body is absent/invalid. Unlike {@link all},
   * this returns the decoded value verbatim (arrays and scalars included). The `$request->json()`
   * equivalent.
   */
  json<T = JsonValue>(def?: T): T | undefined {
    const raw = this.rawBody()
    if (raw.length === 0) return def
    try {
      return JSON.parse(raw) as T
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

  /**
   * The client IP. By default this is the socket's remote address, which a client cannot forge.
   * `X-Forwarded-For` (then `X-Real-IP`) is honoured only when the direct peer is a trusted proxy
   * (see {@link TrustedProxies}); with a list or predicate the chain is walked from the right,
   * skipping trusted hops, so a client-supplied prefix is never believed. `undefined` for a
   * synthetic request with no socket address.
   */
  ip(): string | undefined {
    if (this._trustForwarded) {
      const forwarded = this._headers.get('x-forwarded-for')
      if (forwarded !== undefined && forwarded.trim().length > 0) {
        const hops = forwarded
          .split(',')
          .map((hop) => hop.trim())
          .filter((hop) => hop.length > 0)
        if (this._trustAll) return hops[0]
        for (let i = hops.length - 1; i >= 0; i--) {
          if (!this._isTrusted(hops[i])) return hops[i]
        }
        return hops[0]
      }
      const real = this._headers.get('x-real-ip')
      if (real !== undefined && real.length > 0) return real
    }
    return this._remoteAddress
  }

  // --- Files (the `multipart/form-data` upload accessors) -------------------

  /**
   * The uploaded file(s) for `key`: a single {@link UploadedFile} when one part used the name, an
   * array when several did, or `undefined` when none did. The `$request->file('avatar')` equivalent.
   */
  file(key: string): UploadedFile | UploadedFile[] | undefined {
    const matches = this.files(key)
    if (matches.length === 0) return undefined
    if (matches.length === 1) return matches[0]
    return matches
  }

  /** Every uploaded file submitted under `key`, as an array (empty when none). */
  files(key: string): UploadedFile[] {
    const out: UploadedFile[] = []
    for (const part of this.multipart().files) {
      if (part.name === key) {
        out.push(
          new UploadedFile({
            clientOriginalName: part.filename,
            mimeType: part.contentType,
            content: part.content,
          }),
        )
      }
    }
    return out
  }

  /** Whether a file was uploaded under `key`. The `$request->hasFile('avatar')` equivalent. */
  hasFile(key: string): boolean {
    return this.multipart().files.some((part) => part.name === key)
  }

  /**
   * Every uploaded file keyed by its form field name. A field with multiple files yields an array; a
   * single-file field yields one {@link UploadedFile}. The `$request->allFiles()` equivalent.
   */
  allFiles(): Record<string, UploadedFile | UploadedFile[]> {
    const grouped = new Map<string, UploadedFile[]>()
    for (const part of this.multipart().files) {
      const file = new UploadedFile({
        clientOriginalName: part.filename,
        mimeType: part.contentType,
        content: part.content,
      })
      const existing = grouped.get(part.name)
      if (existing === undefined) grouped.set(part.name, [file])
      else existing.push(file)
    }
    const out: Record<string, UploadedFile | UploadedFile[]> = {}
    for (const [name, list] of grouped) out[name] = list.length === 1 ? list[0]! : list
    return out
  }

  // --- Route parameters ----------------------------------------------------

  /**
   * A structural copy carrying route parameters and attributes forward (kept immutable). Every
   * parsed artifact - headers, URL memos, body buffer, parsed/multipart memos - is immutable once
   * built, so clones share it by reference; only the per-clone bags (route params, attributes,
   * bound models, merged input) are copied.
   */
  private cloneRequest(): Request {
    const clone = new Request()
    clone._method = this._method
    clone._realMethod = this._realMethod
    clone._target = this._target
    clone._url = this._url
    clone._pathname = this._pathname
    clone._host = this._host
    clone._httpHost = this._httpHost
    clone._routeName = this._routeName
    clone._remoteAddress = this._remoteAddress
    clone._isTrusted = this._isTrusted
    clone._trustAll = this._trustAll
    clone._trustForwarded = this._trustForwarded
    clone._headers = this._headers
    clone._rawBody = this._rawBody
    clone._rawBuffer = this._rawBuffer
    clone._parsedBody = this._parsedBody
    clone._multipart = this._multipart
    Object.assign(clone._routeParams, this._routeParams)
    Object.assign(clone._mergedInput, this._mergedInput)
    for (const [key, value] of this._attributes) clone._attributes.set(key, value)
    for (const [key, value] of this._boundModels) clone._boundModels.set(key, value)
    return clone
  }

  /**
   * Return a copy of this request with the matched route's name attached (read by
   * {@link Request.routeIs}). Immutable: the original is unchanged. The kernel calls this after a
   * successful match on a named route.
   */
  withRouteName(name: string): Request {
    const clone = this.cloneRequest()
    clone._routeName = name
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
   * Return a copy of this request with an arbitrary attribute attached - the `$request->attributes`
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
   * Return a copy of this request with `name` set to `value` (case-insensitive) - e.g. a `forceJson`
   * middleware setting `Accept: application/json`. The header map is copied (clones normally share it
   * by reference), so the original request is untouched.
   */
  withHeader(name: string, value: string): Request {
    const clone = this.cloneRequest()
    clone._headers = new Map(this._headers)
    clone._headers.set(name.toLowerCase(), value)
    return clone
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
   * the raw route parameter. `undefined` when neither exists.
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
