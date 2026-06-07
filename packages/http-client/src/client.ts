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
  /** Per-request timeout in milliseconds (via `AbortController`). 0 disables the timeout. */
  timeout?: number
  /** How many times to retry on a network error or 5xx response. */
  retries?: number
  /** Delay in milliseconds between retries. */
  retryDelay?: number
  /** Sleep function used between retries. Inject a no-op/instant version in tests. */
  sleep?: (ms: number) => Promise<void>
  /** Initial body encoding. Defaults to `'json'`. */
  bodyFormat?: BodyFormat
}

/** The default real-timer sleep used between retries. */
function realSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/**
 * Internal, fully-resolved client state. Kept separate from {@link HttpClientOptions} so the
 * fluent mutators always operate on concrete values.
 */
interface ClientState {
  fetch: typeof fetch
  baseUrl: string
  headers: HeaderBag
  timeout: number
  retries: number
  retryDelay: number
  sleep: (ms: number) => Promise<void>
  bodyFormat: BodyFormat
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
      timeout: options.timeout ?? 0,
      retries: options.retries ?? 0,
      retryDelay: options.retryDelay ?? 0,
      sleep: options.sleep ?? realSleep,
      bodyFormat: options.bodyFormat ?? 'json',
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
   * Configure retries: `times` attempts beyond the first, with an optional `delayMs` between
   * each. The Laravel `retry($times, $sleepMilliseconds)` equivalent.
   */
  retry(times: number, delayMs = 0): this {
    this.state.retries = times
    this.state.retryDelay = delayMs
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
    const resolvedUrl = this.resolveUrl(url, options.query)
    const init = this.buildInit(method, options)

    const attempts = this.state.retries + 1
    let lastError: unknown

    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0 && this.state.retryDelay > 0) {
        await this.state.sleep(this.state.retryDelay)
      }

      try {
        const response = await this.dispatch(resolvedUrl, init)
        const wrapped = await HttpResponse.fromResponse(response)

        // Retry on 5xx (server error) only — 4xx is the caller's problem and won't change.
        if (wrapped.serverError() && attempt < attempts - 1) {
          lastError = undefined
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

    // Only reachable when the final attempt was a retryable 5xx; re-dispatch once to surface it.
    if (lastError !== undefined) {
      throw lastError instanceof Error
        ? lastError
        : new Error(
            typeof lastError === 'string' || typeof lastError === 'number'
              ? String(lastError)
              : 'Unknown error',
          )
    }
    const response = await this.dispatch(resolvedUrl, init)
    return HttpResponse.fromResponse(response)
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
    if (!query) {
      return joined
    }

    const search = this.buildQueryString(query)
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

  /** Build the `RequestInit` — method, merged headers, and the encoded body. */
  private buildInit(method: string, options: SendOptions): RequestInit {
    const headers: HeaderBag = { ...this.state.headers, ...options.headers }
    const init: RequestInit = { method: method.toUpperCase() }

    if (options.body !== undefined && !this.isBodylessMethod(method)) {
      const { body, contentType } = this.encodeBody(options.body)
      init.body = body
      // Respect an explicit Content-Type the caller already set.
      if (contentType !== undefined && this.findHeader(headers, 'content-type') === undefined) {
        headers['Content-Type'] = contentType
      }
    }

    init.headers = headers
    return init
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
