/**
 * `HttpResponse` — a thin, decoded wrapper around the global `Response`.
 * The Laravel `Illuminate\Http\Client\Response` equivalent: fluent status predicates
 * (`ok`/`successful`/`failed`/`clientError`/`serverError`), body decoders (`json`/`text`),
 * header access, and `throw()` to convert a non-2xx response into an exception.
 */

/**
 * Error thrown by {@link HttpResponse.throw} when a response is not successful.
 * The Laravel `Illuminate\Http\Client\RequestException` equivalent — carries the offending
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
 * synchronous predicate/decoder helpers don't have to re-await a stream. The Laravel
 * `Illuminate\Http\Client\Response` equivalent.
 */
export class HttpResponse {
  private constructor(
    private readonly raw: Response,
    private readonly rawBody: string,
  ) {}

  /**
   * Build a {@link HttpResponse} from a fetch {@link Response}, draining its body to text.
   * Mirrors how Laravel materialises the Guzzle response into its own wrapper.
   */
  static async fromResponse(raw: Response): Promise<HttpResponse> {
    // `Response` bodies can only be consumed once; read it here so every helper is sync.
    const body = await raw.text()
    return new HttpResponse(raw, body)
  }

  /** The underlying fetch {@link Response}. The Laravel `Response::toPsrResponse()` equivalent. */
  toResponse(): Response {
    return this.raw
  }

  /** The numeric HTTP status code. The Laravel `Response::status()` equivalent. */
  status(): number {
    return this.raw.status
  }

  /** Whether the status is in the 2xx range. The Laravel `Response::ok()`/`successful()` shared check. */
  ok(): boolean {
    return this.raw.ok
  }

  /** Whether the status is in the 2xx range. The Laravel `Response::successful()` equivalent. */
  successful(): boolean {
    return this.raw.ok
  }

  /** Whether the response failed (client or server error). The Laravel `Response::failed()` equivalent. */
  failed(): boolean {
    return this.clientError() || this.serverError()
  }

  /** Whether the status is in the 4xx range. The Laravel `Response::clientError()` equivalent. */
  clientError(): boolean {
    return this.raw.status >= 400 && this.raw.status < 500
  }

  /** Whether the status is in the 5xx range. The Laravel `Response::serverError()` equivalent. */
  serverError(): boolean {
    return this.raw.status >= 500 && this.raw.status < 600
  }

  /**
   * Decode the body as JSON. The Laravel `Response::json()` equivalent. The generic `T`
   * lets callers assert the shape; an empty body decodes to `undefined`.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T is a caller-side type assertion, removing it would break `res.json<MyType>()` usage
  json<T = unknown>(): T {
    if (this.rawBody.length === 0) {
      return undefined as T
    }
    return JSON.parse(this.rawBody) as T
  }

  /** The raw body as text. The Laravel `Response::body()` equivalent (alias of {@link body}). */
  text(): string {
    return this.rawBody
  }

  /** The raw response body as a string. The Laravel `Response::body()` equivalent. */
  body(): string {
    return this.rawBody
  }

  /**
   * A single response header value (case-insensitive), or `null` if absent.
   * The Laravel `Response::header($header)` equivalent.
   */
  header(name: string): string | null {
    return this.raw.headers.get(name)
  }

  /** All response headers as a plain object. The Laravel `Response::headers()` equivalent. */
  headers(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [key, value] of this.raw.headers.entries()) {
      out[key] = value
    }
    return out
  }

  /**
   * Return this response when successful, otherwise throw a {@link HttpRequestError}.
   * The Laravel `Response::throw()` equivalent — chainable on the happy path.
   */
  throw(): this {
    if (this.failed()) {
      throw new HttpRequestError(this)
    }
    return this
  }
}
