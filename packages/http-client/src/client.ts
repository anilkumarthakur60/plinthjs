/**
 * `HttpClient` — a fluent, immutable-ish "pending request" builder over the global `fetch`.
 * The Laravel `Illuminate\Http\Client\PendingRequest` equivalent: configure headers/auth/body
 * encoding/timeout/retries fluently, then dispatch with `get`/`post`/`put`/`patch`/`delete`/`head`
 * or the generic `send`. The `fetch` implementation is injectable so tests never hit the network.
 */
import { HttpResponse } from './response'

/** A plain header bag. The Laravel array-of-headers equivalent. */
export type HeaderBag = Record<string, string>

/** A query string source — values are coerced to strings; arrays repeat the key. */
export type QueryParams = Record<
  string,
  string | number | boolean | null | undefined | readonly (string | number | boolean)[]
>

/** How the request body should be encoded. Mirrors Laravel's `asJson()` / `asForm()` toggles. */
export type BodyFormat = 'json' | 'form'

/** A request body — an object (encoded per {@link BodyFormat}) or a raw string. */
export type RequestBody = Record<string, unknown> | readonly unknown[] | string

/**
 * The mutable, normalised view of an outgoing request handed to a {@link RequestMiddleware}.
 * Mirrors the Laravel `beforeSending` callback receiving the `Request` so a hook can inspect or
 * tweak the method/URL/headers/body before dispatch.
 */
export interface OutgoingRequest {
  /** The uppercased HTTP method. */
  readonly method: string
  /** The fully-resolved request URL (base + path + query). Reassign to redirect the request. */
  url: string
  /** The request headers (mutate in place to add/remove headers for this request). */
  readonly headers: HeaderBag
  /** The encoded request body, or `undefined` for bodyless requests. */
  body: string | undefined
}

/**
 * A request hook run just before dispatch (and before each retry attempt). The Laravel
 * `PendingRequest::beforeSending($callback)` equivalent — mutate {@link OutgoingRequest} in place.
 */
export type RequestMiddleware = (request: OutgoingRequest) => void

/**
 * Backoff strategy between retry attempts. A number is a fixed delay in milliseconds; a function
 * computes the delay from the 1-based attempt number (e.g. `(n) => n * 100` for linear, or
 * `(n) => 2 ** (n - 1) * 100` for exponential). The Laravel `retry($times, $sleepMilliseconds)`
 * backoff-closure equivalent.
 */
export type Backoff = number | ((attempt: number) => number)

/** Per-send overrides accepted by {@link HttpClient.send}. */
export interface SendOptions {
  /** Query parameters merged into the URL. */
  query?: QueryParams
  /** The request body (encoded per the configured {@link BodyFormat}). */
  body?: RequestBody
  /** Extra headers for this request only. */
  headers?: HeaderBag
}

/** Constructor options for {@link HttpClient}. The Laravel `Http::withOptions(...)` equivalent. */
export interface HttpClientOptions {
  /** The `fetch` implementation to use. Defaults to the global `fetch`. Inject a fake in tests. */
  fetch?: typeof fetch
  /** Base URL prepended to relative request paths. The Laravel `baseUrl()` equivalent. */
  baseUrl?: string
  /** Default headers sent with every request. */
  headers?: HeaderBag
  /** Default query parameters merged into every request. The Laravel `withQueryParameters()` equivalent. */
  query?: QueryParams
  /** Per-request timeout in milliseconds (via `AbortController`). 0 disables the timeout. */
  timeout?: number
  /** How many times to retry on a network error or 5xx response. */
  retries?: number
  /** Delay in milliseconds between retries, or a function of the 1-based attempt number. */
  retryDelay?: Backoff
  /** Sleep function used between retries. Inject a no-op/instant version in tests. */
  sleep?: (ms: number) => Promise<void>
  /** Initial body encoding. Defaults to `'json'`. */
  bodyFormat?: BodyFormat
  /** Request hooks run before each dispatch. The Laravel `beforeSending()` equivalent. */
  beforeSending?: readonly RequestMiddleware[]
}

/** The default real-timer sleep used between retries. */
function realSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/** Base64-encode a UTF-8 string for the `Basic` auth header, preferring Node's `Buffer`. */
function base64Encode(value: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(value, 'utf8').toString('base64')
  }
  // Fallback for non-Node runtimes exposing the WHATWG `btoa`.
  return btoa(value)
}

/**
 * Internal, fully-resolved client state. Kept separate from {@link HttpClientOptions} so the
 * fluent mutators always operate on concrete values.
 */
interface ClientState {
  fetch: typeof fetch
  baseUrl: string
  headers: HeaderBag
  query: QueryParams
  timeout: number
  retries: number
  retryDelay: Backoff
  sleep: (ms: number) => Promise<void>
  bodyFormat: BodyFormat
  beforeSending: RequestMiddleware[]
}

/**
 * Fluent HTTP client. Each mutator records configuration on the instance and returns `this`, so
 * calls chain (`Http().withToken(t).asJson().post(...)`). The Laravel `PendingRequest` equivalent.
 */
export class HttpClient {
  private readonly state: ClientState

  constructor(options: HttpClientOptions = {}) {
    this.state = {
      fetch: options.fetch ?? globalThis.fetch,
      baseUrl: options.baseUrl ?? '',
      headers: { ...options.headers },
      query: { ...options.query },
      timeout: options.timeout ?? 0,
      retries: options.retries ?? 0,
      retryDelay: options.retryDelay ?? 0,
      sleep: options.sleep ?? realSleep,
      bodyFormat: options.bodyFormat ?? 'json',
      beforeSending: [...(options.beforeSending ?? [])],
    }
  }

  // --- Fluent configuration ------------------------------------------------

  /** Merge additional default headers. The Laravel `withHeaders($headers)` equivalent. */
  withHeaders(headers: HeaderBag): this {
    Object.assign(this.state.headers, headers)
    return this
  }

  /**
   * Set a Bearer `Authorization` header. The Laravel `withToken($token, $type = 'Bearer')`
   * equivalent.
   */
  withToken(token: string, type = 'Bearer'): this {
    this.state.headers['Authorization'] = `${type} ${token}`
    return this
  }

  /**
   * Set a Basic `Authorization` header from a username/password pair. The Laravel
   * `withBasicAuth($username, $password)` equivalent — the credentials are base64-encoded.
   */
  withBasicAuth(username: string, password: string): this {
    const encoded = base64Encode(`${username}:${password}`)
    this.state.headers['Authorization'] = `Basic ${encoded}`
    return this
  }

  /**
   * Merge default query parameters sent with every request. The Laravel
   * `withQueryParameters($params)` equivalent — per-call query values take precedence.
   */
  withQuery(query: QueryParams): this {
    Object.assign(this.state.query, query)
    return this
  }

  /** Register a hook run before each dispatch. The Laravel `beforeSending($callback)` equivalent. */
  beforeSending(middleware: RequestMiddleware): this {
    this.state.beforeSending.push(middleware)
    return this
  }

  /** Set the base URL prepended to relative paths. The Laravel `baseUrl($url)` equivalent. */
  baseUrl(url: string): this {
    this.state.baseUrl = url
    return this
  }

  /** Set the per-request timeout in milliseconds. The Laravel `timeout($seconds)` equivalent. */
  timeout(ms: number): this {
    this.state.timeout = ms
    return this
  }

  /**
   * Configure retries: `times` attempts beyond the first, with an optional backoff between each.
   * `backoff` is either a fixed delay in milliseconds or a function of the 1-based attempt number
   * (e.g. `(n) => 2 ** (n - 1) * 100` for exponential backoff). The Laravel
   * `retry($times, $sleepMilliseconds)` equivalent (the function form mirrors its backoff closure).
   */
  retry(times: number, backoff: Backoff = 0): this {
    this.state.retries = times
    this.state.retryDelay = backoff
    return this
  }

  /** Send the body as JSON. The Laravel `asJson()` equivalent (also the default). */
  asJson(): this {
    this.state.bodyFormat = 'json'
    return this
  }

  /** Send the body as `application/x-www-form-urlencoded`. The Laravel `asForm()` equivalent. */
  asForm(): this {
    this.state.bodyFormat = 'form'
    return this
  }

  /** Set the `Accept` header. The Laravel `accept($contentType)` equivalent. */
  accept(type: string): this {
    this.state.headers['Accept'] = type
    return this
  }

  /** Set the `Accept` header to `application/json`. The Laravel `acceptJson()` equivalent. */
  acceptJson(): this {
    this.state.headers['Accept'] = 'application/json'
    return this
  }

  // --- Verb helpers --------------------------------------------------------

  /** Issue a GET request with optional query parameters. The Laravel `get($url, $query)` equivalent. */
  get(url: string, query?: QueryParams): Promise<HttpResponse> {
    return this.send('GET', url, query === undefined ? {} : { query })
  }

  /** Issue a POST request. The Laravel `post($url, $data)` equivalent. */
  post(url: string, body?: RequestBody): Promise<HttpResponse> {
    return this.send('POST', url, body === undefined ? {} : { body })
  }

  /** Issue a PUT request. The Laravel `put($url, $data)` equivalent. */
  put(url: string, body?: RequestBody): Promise<HttpResponse> {
    return this.send('PUT', url, body === undefined ? {} : { body })
  }

  /** Issue a PATCH request. The Laravel `patch($url, $data)` equivalent. */
  patch(url: string, body?: RequestBody): Promise<HttpResponse> {
    return this.send('PATCH', url, body === undefined ? {} : { body })
  }

  /** Issue a DELETE request. The Laravel `delete($url, $data)` equivalent. */
  delete(url: string, body?: RequestBody): Promise<HttpResponse> {
    return this.send('DELETE', url, body === undefined ? {} : { body })
  }

  /** Issue a HEAD request with optional query parameters. The Laravel `head($url, $query)` equivalent. */
  head(url: string, query?: QueryParams): Promise<HttpResponse> {
    return this.send('HEAD', url, query === undefined ? {} : { query })
  }

  // --- Core dispatch -------------------------------------------------------

  /**
   * The generic dispatch method backing every verb helper. Resolves the URL (base + path +
   * query), encodes the body, sets headers, applies a timeout via `AbortController`, and retries
   * on network error or 5xx up to the configured count. The Laravel `PendingRequest::send()`
   * equivalent.
   */
  async send(method: string, url: string, options: SendOptions = {}): Promise<HttpResponse> {
    const upperMethod = method.toUpperCase()
    const resolvedUrl = this.resolveUrl(url, options.query)
    const { headers, body } = this.buildRequest(upperMethod, options)

    const attempts = this.state.retries + 1
    let lastError: unknown
    let lastResponse: HttpResponse | undefined

    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) {
        const delay = this.backoffFor(attempt)
        if (delay > 0) {
          await this.state.sleep(delay)
        }
      }

      // Run the request hooks each attempt against a fresh, mutable copy so a hook can rewrite
      // the URL/headers/body without leaking state between retries. Laravel's `beforeSending`.
      const request = this.applyMiddleware(upperMethod, resolvedUrl, headers, body)
      const init = this.toInit(upperMethod, request)

      try {
        const response = await this.dispatch(request.url, init)
        const wrapped = await HttpResponse.fromResponse(response)

        // Retry on 5xx (server error) only — 4xx is the caller's problem and won't change.
        if (wrapped.serverError() && attempt < attempts - 1) {
          lastError = undefined
          lastResponse = wrapped
          continue
        }
        return wrapped
      } catch (error) {
        // Network/timeout failure — retry if attempts remain, otherwise rethrow.
        lastError = error
        if (attempt < attempts - 1) {
          continue
        }
        throw error
      }
    }

    // Reachable only when every attempt was a retryable 5xx; surface the last response/error.
    if (lastResponse !== undefined) {
      return lastResponse
    }
    throw lastError instanceof Error
      ? lastError
      : new Error(
          typeof lastError === 'string' || typeof lastError === 'number'
            ? String(lastError)
            : 'Unknown error',
        )
  }

  // --- Internals -----------------------------------------------------------

  /** Run a single fetch, wiring up the optional timeout `AbortController`. */
  private async dispatch(url: string, init: RequestInit): Promise<Response> {
    if (this.state.timeout <= 0) {
      return this.state.fetch(url, init)
    }

    const controller = new AbortController()
    const timer = setTimeout(() => {
      controller.abort(new Error(`HTTP request to ${url} timed out after ${this.state.timeout}ms.`))
    }, this.state.timeout)

    try {
      return await this.state.fetch(url, { ...init, signal: controller.signal })
    } finally {
      clearTimeout(timer)
    }
  }

  /** Join the base URL with a path and serialize query parameters into the final URL string. */
  private resolveUrl(url: string, query?: QueryParams): string {
    const joined = this.joinBaseUrl(url)
    // Merge default query parameters with the per-call ones; per-call values win on key clash.
    const merged: QueryParams = { ...this.state.query, ...query }
    if (Object.keys(merged).length === 0) {
      return joined
    }

    const search = this.buildQueryString(merged)
    if (search.length === 0) {
      return joined
    }
    const separator = joined.includes('?') ? '&' : '?'
    return `${joined}${separator}${search}`
  }

  /** Join the configured base URL with a (possibly absolute) request path. */
  private joinBaseUrl(url: string): string {
    if (this.state.baseUrl.length === 0) {
      return url
    }
    // An absolute URL ignores the configured base, matching Guzzle/Laravel behaviour.
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
      return url
    }
    const base = this.state.baseUrl.replace(/\/+$/, '')
    const path = url.replace(/^\/+/, '')
    return path.length === 0 ? base : `${base}/${path}`
  }

  /** Serialize query parameters, repeating the key for array values and skipping nullish ones. */
  private buildQueryString(query: QueryParams): string {
    const params = new URLSearchParams()
    for (const [key, raw] of Object.entries(query)) {
      if (raw === null || raw === undefined) {
        continue
      }
      if (Array.isArray(raw)) {
        for (const item of raw) {
          params.append(key, String(item))
        }
      } else {
        params.append(key, String(raw))
      }
    }
    return params.toString()
  }

  /** Resolve the merged headers and encoded body for a request (the per-attempt baseline). */
  private buildRequest(
    method: string,
    options: SendOptions,
  ): { headers: HeaderBag; body: string | undefined } {
    const headers: HeaderBag = { ...this.state.headers, ...options.headers }
    let body: string | undefined

    if (options.body !== undefined && !this.isBodylessMethod(method)) {
      const encoded = this.encodeBody(options.body)
      body = encoded.body
      // Respect an explicit Content-Type the caller already set.
      if (
        encoded.contentType !== undefined &&
        this.findHeader(headers, 'content-type') === undefined
      ) {
        headers['Content-Type'] = encoded.contentType
      }
    }

    return { headers, body }
  }

  /** Build a fresh {@link OutgoingRequest} and run every registered hook against it. */
  private applyMiddleware(
    method: string,
    url: string,
    headers: HeaderBag,
    body: string | undefined,
  ): OutgoingRequest {
    const request: OutgoingRequest = { method, url, headers: { ...headers }, body }
    for (const middleware of this.state.beforeSending) {
      middleware(request)
    }
    return request
  }

  /** Convert a (post-middleware) {@link OutgoingRequest} into a `fetch` `RequestInit`. */
  private toInit(method: string, request: OutgoingRequest): RequestInit {
    const init: RequestInit = { method, headers: request.headers }
    if (request.body !== undefined) {
      init.body = request.body
    }
    return init
  }

  /** Compute the backoff delay (ms) before a given 1-based attempt number. */
  private backoffFor(attempt: number): number {
    const backoff = this.state.retryDelay
    return typeof backoff === 'function' ? backoff(attempt) : backoff
  }

  /** Encode a body per the configured {@link BodyFormat}, returning the matching Content-Type. */
  private encodeBody(body: RequestBody): { body: string; contentType?: string } {
    if (typeof body === 'string') {
      return { body }
    }
    if (this.state.bodyFormat === 'form') {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(body)) {
        if (value === null || value === undefined) {
          continue
        }
        const strValue =
          typeof value === 'string' ||
          typeof value === 'number' ||
          typeof value === 'boolean' ||
          typeof value === 'bigint'
            ? String(value)
            : JSON.stringify(value)
        params.append(key, strValue)
      }
      return { body: params.toString(), contentType: 'application/x-www-form-urlencoded' }
    }
    return { body: JSON.stringify(body), contentType: 'application/json' }
  }

  /** Whether a method must not carry a body. */
  private isBodylessMethod(method: string): boolean {
    const upper = method.toUpperCase()
    return upper === 'GET' || upper === 'HEAD'
  }

  /** Case-insensitive header lookup, returning the matched value or `undefined`. */
  private findHeader(headers: HeaderBag, name: string): string | undefined {
    const lower = name.toLowerCase()
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === lower) {
        return value
      }
    }
    return undefined
  }
}

/**
 * Convenience factory returning a fresh {@link HttpClient}. The Laravel `Http` facade entry point
 * (`Http::withToken(...)->get(...)`) equivalent.
 */
export function Http(options: HttpClientOptions = {}): HttpClient {
  return new HttpClient(options)
}
