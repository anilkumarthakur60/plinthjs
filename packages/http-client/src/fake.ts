/**
 * Testing helpers — a fake `fetch` implementation that records requests and returns canned
 * responses. The Laravel `Http::fake([...])` / `Http::assertSent(...)` equivalent. Lets tests
 * drive {@link HttpClient} without touching the network: `Http({ fetch: fake.fetch })`.
 */

/** The first argument accepted by `fetch` — derived from its signature so no DOM lib is required. */
type FetchInput = Parameters<typeof fetch>[0]

/** A captured outgoing request, normalised for assertions. */
export interface RecordedRequest {
  /** The uppercased HTTP method. */
  method: string
  /** The fully-resolved request URL (base + path + query). */
  url: string
  /** The request headers as a plain, lower-cased-key object. */
  headers: Record<string, string>
  /** The request body as text, or `undefined` when none was sent. */
  body: string | undefined
}

/** A canned response spec. Anything not provided falls back to sensible defaults (200, empty body). */
export interface FakeResponseSpec {
  /** HTTP status code. Defaults to `200`. */
  status?: number
  /** Response body — an object is JSON-encoded; a string is sent verbatim. */
  body?: unknown
  /** Response headers. A JSON body auto-sets `Content-Type` unless overridden here. */
  headers?: Record<string, string>
}

/**
 * A handler deciding how to respond to a recorded request. Returning a {@link FakeResponseSpec}
 * sends a canned response; returning `undefined` falls through to the next handler. A handler may
 * also `throw` to simulate a network error.
 */
export type FakeHandler = (request: RecordedRequest) => FakeResponseSpec | undefined

/** Build a fetch `Response` from a {@link FakeResponseSpec}. */
function toResponse(spec: FakeResponseSpec): Response {
  const headers = new Headers(spec.headers ?? {})
  let body: string | null = null

  if (typeof spec.body === 'string') {
    body = spec.body
  } else if (spec.body !== undefined) {
    body = JSON.stringify(spec.body)
    if (!headers.has('content-type')) {
      headers.set('Content-Type', 'application/json')
    }
  }

  return new Response(body, { status: spec.status ?? 200, headers })
}

/** Normalise a `fetch` call's arguments into a {@link RecordedRequest}. */
async function record(input: FetchInput, init?: RequestInit): Promise<RecordedRequest> {
  const url =
    typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  const method = (init?.method ?? 'GET').toUpperCase()

  const headers: Record<string, string> = {}
  for (const [key, value] of new Headers(init?.headers).entries()) {
    headers[key.toLowerCase()] = value
  }

  let body: string | undefined
  if (typeof init?.body === 'string') {
    body = init.body
  } else if (init?.body instanceof URLSearchParams) {
    body = init.body.toString()
  } else if (init?.body instanceof Uint8Array) {
    // Byte bodies (e.g. multipart) decode latin1 so every byte round-trips into the recorded
    // string — boundary/shape assertions can parse it without corruption. Decoded by hand:
    // TextDecoder('latin1') is actually windows-1252 per the WHATWG spec and corrupts 0x80–0x9F.
    let decoded = ''
    for (const byte of init.body) decoded += String.fromCodePoint(byte)
    body = decoded
  } else if (init?.body !== undefined && init.body !== null) {
    body = '[non-string body]'
  }

  return { method, url, headers, body }
}

/**
 * A fake HTTP backend: records every request and resolves them through registered handlers.
 * The Laravel `Http::fake()` recorder equivalent. Pass {@link FakeHttp.fetch} to an
 * {@link HttpClient} as its `fetch` option.
 */
export class FakeHttp {
  /** Every request seen so far, in order. The Laravel recorded-requests array equivalent. */
  readonly requests: RecordedRequest[] = []

  private readonly handlers: FakeHandler[] = []

  /**
   * `fetch`-compatible function to inject into an {@link HttpClient}. Records the request, finds
   * the first handler that returns a spec, and resolves the corresponding `Response`. Honours an
   * abort `signal` so timeout tests can fire. Bound so it can be passed by reference.
   */
  readonly fetch: typeof fetch = async (
    input: FetchInput,
    init?: RequestInit,
  ): Promise<Response> => {
    if (init?.signal?.aborted) {
      throw asAbortError(init.signal.reason)
    }

    const request = await record(input, init)
    this.requests.push(request)

    for (const handler of this.handlers) {
      const spec = handler(request)
      if (spec !== undefined) {
        return toResponse(spec)
      }
    }

    // No handler matched — behave like Laravel's fake default and return an empty 200.
    return toResponse({ status: 200 })
  }

  /**
   * Register a handler. Handlers run in registration order; the first to return a spec wins.
   * The Laravel `Http::fake(Closure)` equivalent.
   */
  handle(handler: FakeHandler): this {
    this.handlers.push(handler)
    return this
  }

  /**
   * Register a handler that responds to every request matching `method` (and optional URL
   * substring) with `spec`. The Laravel `Http::fake(['url' => Http::response(...)])` equivalent.
   */
  respond(spec: FakeResponseSpec, match?: { method?: string; urlContains?: string }): this {
    return this.handle((request) => {
      if (match?.method !== undefined && request.method !== match.method.toUpperCase()) {
        return
      }
      if (match?.urlContains !== undefined && !request.url.includes(match.urlContains)) {
        return
      }
      return spec
    })
  }

  /**
   * Register a sequence of specs returned one per matching call, in order. Useful for testing
   * retries (e.g. 503 then 200). The Laravel `Http::fakeSequence()` equivalent.
   */
  sequence(specs: readonly FakeResponseSpec[]): this {
    let index = 0
    return this.handle(() => {
      const spec = specs[Math.min(index, specs.length - 1)]
      index++
      return spec
    })
  }

  /** The number of requests recorded. The Laravel `Http::recorded()` count equivalent. */
  count(): number {
    return this.requests.length
  }

  /** The last recorded request, or `undefined` if none. */
  lastRequest(): RecordedRequest | undefined {
    return this.requests.at(-1)
  }

  // --- Assertions (the `Http::assertSent` family) ----------------------------

  /**
   * Assert at least one recorded request satisfies `cb`, throwing otherwise. Framework-agnostic
   * (a plain `Error`), so it works under any test runner. The Laravel `Http::assertSent()`
   * equivalent.
   */
  assertSent(cb: (request: RecordedRequest) => boolean): void {
    if (!this.requests.some((request) => cb(request))) {
      throw new Error(
        'Expected at least one recorded request to match the given callback, but none did ' +
          `(${this.requests.length} recorded).`,
      )
    }
  }

  /** Assert no recorded request satisfies `cb`. The Laravel `Http::assertNotSent()` equivalent. */
  assertNotSent(cb: (request: RecordedRequest) => boolean): void {
    if (this.requests.some((request) => cb(request))) {
      throw new Error('Expected no recorded request to match the given callback, but one did.')
    }
  }

  /** Assert exactly `count` requests were recorded. The Laravel `Http::assertSentCount()` equivalent. */
  assertSentCount(count: number): void {
    if (this.requests.length !== count) {
      throw new Error(
        `Expected ${count} request(s) to have been sent, but ${this.requests.length} were recorded.`,
      )
    }
  }

  /** Assert no requests were recorded at all. The Laravel `Http::assertNothingSent()` equivalent. */
  assertNothingSent(): void {
    if (this.requests.length > 0) {
      throw new Error(
        `Expected no requests to have been sent, but ${this.requests.length} were recorded.`,
      )
    }
  }
}

/** Coerce an abort reason into an `AbortError`-shaped `Error`. */
function asAbortError(reason: unknown): Error {
  if (reason instanceof Error) {
    return reason
  }
  const error = new Error(typeof reason === 'string' ? reason : 'The operation was aborted.')
  error.name = 'AbortError'
  return error
}

/**
 * Build a standalone fake `fetch` from a list of handlers — a lightweight alternative to
 * {@link FakeHttp} when recording isn't needed. The Laravel `Http::fake([...])` equivalent.
 */
export function fakeFetch(...handlers: FakeHandler[]): typeof fetch {
  const fake = new FakeHttp()
  for (const handler of handlers) {
    fake.handle(handler)
  }
  return fake.fetch
}
