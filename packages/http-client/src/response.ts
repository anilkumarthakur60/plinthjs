/**
 * `HttpResponse` - a thin, decoded wrapper around the global `Response`.
 * The conventional equivalent: fluent status predicates
 * (`ok`/`successful`/`failed`/`clientError`/`serverError`), body decoders (`json`/`text`),
 * header access, and `throw()` to convert a non-2xx response into an exception.
 */
import { Collection, collect } from '@plinthjs/support'

/**
 * Error thrown by {@link HttpResponse.throw} when a response is not successful.
 * The - carries the offending
 * {@link HttpResponse} so callers can inspect the status/body after catching.
 */
export class HttpRequestError extends Error {
  /** Always `'HttpRequestError'` so the type survives transpilation/minification. */
  override readonly name = 'HttpRequestError'

  constructor(
    /** The failed response that triggered the error. */
    readonly response: HttpResponse,
    message?: string,
  ) {
    super(message ?? `HTTP request returned status code ${response.status()}.`)
  }
}

/**
 * Wraps a fetch {@link Response}, eagerly reading its body once into a string so the
 * synchronous predicate/decoder helpers don't have to re-await a stream.
 */
export class HttpResponse {
  private constructor(
    private readonly raw: Response,
    private readonly rawBody: string,
  ) {}

  /**
   * Build a {@link HttpResponse} from a fetch {@link Response}, draining its body to text.
   * Mirrors how the conventional materialises the Guzzle response into its own wrapper.
   */
  static async fromResponse(raw: Response): Promise<HttpResponse> {
    // `Response` bodies can only be consumed once; read it here so every helper is sync.
    const body = await raw.text()
    return new HttpResponse(raw, body)
  }

  /** The underlying fetch {@link Response}. */
  toResponse(): Response {
    return this.raw
  }

  /** The numeric HTTP status code. */
  status(): number {
    return this.raw.status
  }

  /** Whether the status is in the 2xx range. */
  ok(): boolean {
    return this.raw.ok
  }

  /** Whether the status is in the 2xx range. */
  successful(): boolean {
    return this.raw.ok
  }

  /** Whether the response failed (client or server error). */
  failed(): boolean {
    return this.clientError() || this.serverError()
  }

  /** Whether the status is in the 4xx range. */
  clientError(): boolean {
    return this.raw.status >= 400 && this.raw.status < 500
  }

  /** Whether the status is in the 5xx range. */
  serverError(): boolean {
    return this.raw.status >= 500 && this.raw.status < 600
  }

  /**
   * Decode the body as JSON. The generic `T`
   * lets callers assert the shape; an empty body decodes to `undefined`.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T is a caller-side type assertion, removing it would break `res.json<MyType>()` usage
  json<T = unknown>(): T {
    if (this.rawBody.length === 0) {
      return undefined as T
    }
    return JSON.parse(this.rawBody) as T
  }

  /** The raw body as text. */
  text(): string {
    return this.rawBody
  }

  /** The raw response body as a string. */
  body(): string {
    return this.rawBody
  }

  /**
   * A single response header value (case-insensitive), or `null` if absent.
   *
   */
  header(name: string): string | null {
    return this.raw.headers.get(name)
  }

  /** All response headers as a plain object. */
  headers(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [key, value] of this.raw.headers.entries()) {
      out[key] = value
    }
    return out
  }

  /**
   * Decode the body as a plain JSON object
   * a plain record rather than a `stdClass`). Returns an empty object when the body is empty,
   * invalid JSON, or decodes to a non-object (array/scalar).
   */
  object(): Record<string, unknown> {
    if (this.rawBody.length === 0) {
      return {}
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(this.rawBody)
    } catch {
      return {}
    }
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return {}
  }

  /**
   * Wrap the decoded JSON body in a `@plinthjs/support` {@link Collection}. A JSON array collects its items; an object collects its
   * values; a scalar collects as a one-element collection; an empty or invalid body collects empty.
   */
  collect(): Collection<unknown> {
    let data: unknown
    try {
      data = this.json()
    } catch {
      return collect<unknown>([])
    }
    if (Array.isArray(data)) {
      return collect<unknown>(data)
    }
    if (data !== null && typeof data === 'object') {
      return collect<unknown>(Object.values(data))
    }
    return data === undefined ? collect<unknown>([]) : collect<unknown>([data])
  }

  /**
   * Return this response when successful, otherwise throw a {@link HttpRequestError}.
   *
   */
  throw(): this {
    if (this.failed()) {
      throw new HttpRequestError(this)
    }
    return this
  }

  /**
   * {@link HttpResponse.throw} only when `condition` is `true` (or its callback, given this
   * response, returns `true`) - so a failed response still passes through when the condition is
   * `false`. Chains.
   */
  throwIf(condition: boolean | ((response: HttpResponse) => boolean)): this {
    const met = typeof condition === 'function' ? condition(this) : condition
    return met ? this.throw() : this
  }

  /** The inverse of {@link HttpResponse.throwIf}. */
  throwUnless(condition: boolean | ((response: HttpResponse) => boolean)): this {
    const met = typeof condition === 'function' ? condition(this) : condition
    return met ? this : this.throw()
  }

  /**
   * Throw a {@link HttpRequestError} when the response status matches `status` (a code or a
   * predicate over the code). Chains.
   */
  throwIfStatus(status: number | ((status: number) => boolean)): this {
    const matched = typeof status === 'function' ? status(this.status()) : this.status() === status
    if (matched) {
      throw new HttpRequestError(this)
    }
    return this
  }

  /**
   * Throw a {@link HttpRequestError} unless the response status matches `status`. Chains.
   */
  throwUnlessStatus(status: number | ((status: number) => boolean)): this {
    const matched = typeof status === 'function' ? status(this.status()) : this.status() === status
    if (!matched) {
      throw new HttpRequestError(this)
    }
    return this
  }
}
