/**
 * `Request` — an immutable wrapper around an inbound HTTP request, the Laravel
 * `Illuminate\Http\Request` equivalent. It normalizes the method, URL, headers, cookies, and a
 * parsed body, and exposes the familiar accessor surface (`input`, `only`, `query`, `bearerToken`,
 * `wantsJson`, …). Instances are immutable: {@link Request.withParams} returns a fresh copy with
 * route parameters attached rather than mutating in place.
 */
import { Collection, collect, filled as isFilledValue, Str } from '@mason/support'

import { boundaryFromContentType, parseMultipart } from './multipart'
import { UploadedFile } from './uploaded-file'

import type { MultipartParseResult } from './multipart'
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

/** The string spellings (case-insensitive, trimmed) {@link Request.boolean} reads as `true`. */
const TRUTHY_STRINGS: ReadonlySet<string> = new Set(['1', 'true', 'on', 'yes'])

/**
 * Coerce an arbitrary input value to a boolean the Laravel `boolean()` way: `true`/`1`/`'1'`/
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
  private readonly _method: string
  private readonly _url: URL
  private readonly _host: string | undefined
  /** The host as received (port included, if any) — backs {@link Request.httpHost}. */
  private readonly _httpHost: string | undefined
  /** The matched route's name, attached by the kernel after a successful match (for `routeIs`). */
  private _routeName: string | undefined
  private readonly _headers: Map<string, string>
  private readonly _rawBody: string
  private readonly _rawBuffer: Buffer
  private readonly _parsedBody: Record<string, unknown>
  /** Memoized result of parsing a `multipart/form-data` body; `undefined` until first accessed. */
  private _multipart: MultipartParseResult | undefined
  private readonly _routeParams: Record<string, string>
  private readonly _attributes: Map<string, unknown>
  private readonly _boundModels: Map<string, unknown>
  private readonly _mergedInput: Record<string, unknown>

  /**
   * Construct from already-resolved primitives. Prefer {@link Request.fromNode} for a live
   * {@link IncomingMessage}; this constructor is what synthetic tests use directly.
   */
  constructor(init: RequestInit = {}) {
    this._method = (init.method ?? 'GET').toUpperCase()
    this._headers = normalizeHeaders(init.headers)
    const rawHost = init.host ?? this._headers.get('host')
    this._httpHost = rawHost === undefined || rawHost.length === 0 ? undefined : rawHost
    this._host = stripPort(rawHost)
    this._url = new URL(init.url ?? '/', DUMMY_HOST)
    this._rawBody = init.body ?? ''
    this._rawBuffer = init.bodyBuffer ?? Buffer.from(init.body ?? '', 'utf8')
    this._parsedBody = this.parseBody()
    this._routeParams = {}
    this._attributes = new Map()
    this._boundModels = new Map()
    this._mergedInput = {}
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
    const buffer = Buffer.concat(chunks)
    return new Request({
      method: req.method ?? 'GET',
      url: req.url ?? '/',
      headers: req.headers,
      body: buffer.toString('utf8'),
      bodyBuffer: buffer,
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

  /** The multipart TEXT fields as a plain object, last value winning for a repeated name. */
  private multipartFields(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const field of this.multipart().fields) out[field.name] = field.value
    return out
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

  /**
   * The request host **including** any port (e.g. `acme.myapp.com:8080`), as received from the
   * constructor `host` or the `Host` header. The `$request->httpHost()` equivalent; `undefined`
   * when no host is known (a synthetic request without a `Host` header).
   */
  httpHost(): string | undefined {
    return this._httpHost
  }

  /**
   * The scheme plus host (e.g. `https://acme.myapp.com:8080`) — the `$request->schemeAndHttpHost()`
   * equivalent. The scheme is read from the first `X-Forwarded-Proto` hop, defaulting to `http`
   * (Mason's adapter sits on plain `node:http`; a TLS-terminating proxy sets the header).
   * `undefined` when no host is known.
   */
  schemeAndHttpHost(): string | undefined {
    if (this._httpHost === undefined) return undefined
    return `${this.scheme()}://${this._httpHost}`
  }

  /** The request scheme: the first `X-Forwarded-Proto` hop, defaulting to `http`. */
  private scheme(): string {
    const forwarded = this._headers.get('x-forwarded-proto')
    if (forwarded !== undefined) {
      const first = forwarded.split(',')[0]?.trim().toLowerCase()
      if (first === 'http' || first === 'https') return first
    }
    return 'http'
  }

  /**
   * The full URL including the query string — `scheme://host/path?query` when the host is known,
   * otherwise just `/path?query` (matching {@link Request.url} for host-less synthetic requests).
   * The `$request->fullUrl()` equivalent.
   */
  fullUrl(): string {
    const base = this.schemeAndHttpHost()
    return base === undefined ? this.url() : `${base}${this._url.pathname}${this._url.search}`
  }

  /**
   * The {@link Request.fullUrl} with `query` merged into the current query string (existing keys
   * are overridden). The `$request->fullUrlWithQuery()` equivalent.
   */
  fullUrlWithQuery(query: Record<string, string | number>): string {
    const params = new URLSearchParams(this._url.searchParams)
    for (const [key, value] of Object.entries(query)) params.set(key, String(value))
    return this.rebuildFullUrl(params)
  }

  /**
   * The {@link Request.fullUrl} with the given query `keys` removed. The
   * `$request->fullUrlWithoutQuery()` equivalent.
   */
  fullUrlWithoutQuery(keys: string[]): string {
    const params = new URLSearchParams(this._url.searchParams)
    for (const key of keys) params.delete(key)
    return this.rebuildFullUrl(params)
  }

  /** Reassemble the full URL from the current scheme/host/path plus an edited query bag. */
  private rebuildFullUrl(params: URLSearchParams): string {
    const search = params.toString()
    const base = this.schemeAndHttpHost() ?? ''
    return `${base}${this._url.pathname}${search.length > 0 ? `?${search}` : ''}`
  }

  // --- Path / route matching (the `is()` family, `*` wildcards) --------------

  /**
   * Whether the request path matches any of the wildcard `patterns` — `*` matches any run of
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

  /**
   * The merged input bag: query parameters overlaid with the parsed body (body wins), then with any
   * values supplied via {@link Request.merge}/{@link Request.mergeIfMissing} (merged values win).
   */
  all(): Record<string, unknown> {
    return {
      ...this.queryAll(),
      ...this.multipartFields(),
      ...this._parsedBody,
      ...this._mergedInput,
    }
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

  // --- Typed input (the `InteractsWithInput` coercion family) ---------------

  /** Every merged-input key. The `$request->keys()` equivalent. */
  keys(): string[] {
    return Object.keys(this.all())
  }

  /**
   * Read an input value coerced to a boolean — `true`/`1`/`'1'`/`'true'`/`'on'`/`'yes'` (strings
   * case-insensitive) are `true`, anything else `false`. When the key is absent, `def` (default
   * `false`) is returned. The `$request->boolean()` equivalent.
   */
  boolean(key: string, def?: boolean): boolean {
    const all = this.all()
    if (!(key in all)) return def ?? false
    return coerceBoolean(all[key])
  }

  /**
   * Read an input value coerced to an integer (a finite number, truncated toward zero). When the key
   * is absent or its value has no numeric reading, `def` (default `0`) is returned. The
   * `$request->integer()` equivalent.
   */
  integer(key: string, def?: number): number {
    const all = this.all()
    if (!(key in all)) return def ?? 0
    const num = coerceNumber(all[key])
    return num === undefined ? (def ?? 0) : Math.trunc(num)
  }

  /**
   * Read an input value coerced to a floating-point number. When the key is absent or its value has
   * no numeric reading, `def` (default `0`) is returned. The `$request->float()` equivalent.
   */
  float(key: string, def?: number): number {
    const all = this.all()
    if (!(key in all)) return def ?? 0
    const num = coerceNumber(all[key])
    return num ?? def ?? 0
  }

  /**
   * Read an input value coerced to a primitive string. When the key is absent, `def` (default `''`)
   * is returned. The Laravel `$request->string()` equivalent — note this returns a primitive
   * `string` rather than a `Stringable`; wrap it with `@mason/support`'s `Str.of()` for fluent
   * helpers if needed.
   */
  string(key: string, def?: string): string {
    const all = this.all()
    if (!(key in all)) return def ?? ''
    return String(all[key])
  }

  /**
   * Read an input value if (and only if) it is one of `values`, else `undefined`. Generic over the
   * union of allowed values. The Laravel `$request->enum()` equivalent (returning the value, not a
   * native enum case). Comparison is by strict equality against the supplied members.
   */
  enum<T>(key: string, values: readonly T[]): T | undefined {
    const value = this.input(key)
    return values.includes(value as T) ? (value as T) : undefined
  }

  /**
   * Wrap the input in a `@mason/support` {@link Collection}: the value at `key` when given (an array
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
    const all = this.all()
    return key in all && isFilledValue(all[key])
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
    const all = this.all()
    return keys.some((key) => key in all)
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
    const all = this.all()
    if (key in all) return cb(all[key])
    return def
  }

  /**
   * Run `cb` with the input value when `key` is present AND not blank, returning its result;
   * otherwise return `def`. The `$request->whenFilled()` equivalent.
   */
  whenFilled<R>(key: string, cb: (value: unknown) => R, def?: R): R | undefined {
    const all = this.all()
    if (key in all && isFilledValue(all[key])) return cb(all[key])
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

  /** A structural copy carrying route parameters and attributes forward (kept immutable). */
  private cloneRequest(): Request {
    const clone = new Request({
      method: this._method,
      url: this.url(),
      headers: this.headers(),
      body: this._rawBody,
      bodyBuffer: this._rawBuffer,
      ...(this._httpHost === undefined ? {} : { host: this._httpHost }),
    })
    Object.assign(clone._routeParams, this._routeParams)
    Object.assign(clone._mergedInput, this._mergedInput)
    clone._routeName = this._routeName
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
