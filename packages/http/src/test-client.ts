/**
 * Open pages of an application in a test, without a server: {@link TestClient} sends requests to the
 * kernel and keeps cookies like a browser, and {@link TestResponse} checks what came back.
 */
import { escapeHtml } from './error-page'
import { Request } from './request'

import type { Response } from './response'

/** What a {@link TestClient} sends its requests to, such as an `HttpKernel`. */
export interface RequestHandler {
  handle(request: Request): Promise<Response>
}

type FormValue = string | number | boolean | null | undefined

/** The fields of a form. A list is sent as `name[]`; a field that is null or undefined is left out. */
export type TestForm = Readonly<Record<string, FormValue | readonly FormValue[]>>

/** Options for {@link TestClient}. */
export interface TestClientOptions {
  /** Headers of every request. */
  headers?: Readonly<Record<string, string>>
  /**
   * The CSRF token to send with a form, for an app that does not publish one in an `XSRF-TOKEN`
   * cookie. It is asked for before every request that can change something.
   */
  csrfToken?: (client: TestClient) => Promise<string | undefined>
}

/** Verbs that cannot change anything, so they need no CSRF token. */
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** How much of a page is shown when a check fails. */
const EXCERPT = 600

/**
 * @example
 * const client = new TestClient(kernel)
 * const page = await client.get('/login')
 * page.assertOk().assertSee('Log in')
 */
export class TestClient {
  private readonly headers: Record<string, string>
  private readonly cookies = new Map<string, string>()

  constructor(
    private readonly kernel: RequestHandler,
    private readonly options: TestClientOptions = {},
  ) {
    this.headers = lowerCased(options.headers ?? {})
  }

  /** Send a header with every request from now on. */
  withHeader(name: string, value: string): this {
    this.headers[name.toLowerCase()] = value
    return this
  }

  /** Send an access token with every request from now on. */
  withToken(token: string): this {
    return this.withHeader('authorization', `Bearer ${token}`)
  }

  /** Set a cookie, as if an earlier response had. */
  withCookie(name: string, value: string): this {
    this.cookies.set(name, value)
    return this
  }

  /** The value of a cookie the app has set. */
  cookie(name: string): string | undefined {
    return this.cookies.get(name)
  }

  get(url: string, headers: Record<string, string> = {}): Promise<TestResponse> {
    return this.send('GET', url, undefined, headers)
  }

  getJson(url: string, headers: Record<string, string> = {}): Promise<TestResponse> {
    return this.sendJson('GET', url, undefined, headers)
  }

  /** Send a form, as a browser does. */
  post(url: string, form: TestForm = {}): Promise<TestResponse> {
    return this.send('POST', url, encodeForm(form), {
      'content-type': 'application/x-www-form-urlencoded',
    })
  }

  postJson(url: string, data: unknown = {}): Promise<TestResponse> {
    return this.sendJson('POST', url, data)
  }

  putJson(url: string, data: unknown = {}): Promise<TestResponse> {
    return this.sendJson('PUT', url, data)
  }

  patchJson(url: string, data: unknown = {}): Promise<TestResponse> {
    return this.sendJson('PATCH', url, data)
  }

  deleteJson(url: string, data: unknown = {}): Promise<TestResponse> {
    return this.sendJson('DELETE', url, data)
  }

  /** Open the page a response redirects to. */
  follow(response: TestResponse): Promise<TestResponse> {
    const { location } = response
    if (location === undefined) throw new Error('Cannot follow the response: it is not a redirect.')
    const { pathname, search } = new URL(location, 'http://localhost')
    return this.get(pathname + search)
  }

  /** Send any request. The other methods are shortcuts for this one. */
  async send(
    method: string,
    url: string,
    body?: string,
    headers: Record<string, string> = {},
  ): Promise<TestResponse> {
    const sent: Record<string, string> = {
      host: 'localhost',
      accept: 'text/html',
      ...this.headers,
      ...lowerCased(headers),
    }
    if (!READ_METHODS.has(method.toUpperCase())) {
      const token =
        (await this.options.csrfToken?.(this)) ?? decoded(this.cookies.get('XSRF-TOKEN'))
      if (token !== undefined) sent['x-xsrf-token'] ??= token
    }
    if (this.cookies.size > 0) {
      sent['cookie'] ??= [...this.cookies]
        .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
        .join('; ')
    }
    const response = await this.kernel.handle(
      new Request({
        method,
        url,
        headers: sent,
        remoteAddress: '127.0.0.1',
        ...(body === undefined ? {} : { body }),
      }),
    )
    for (const line of response.cookies()) this.keep(line)
    return new TestResponse(response, `${method.toUpperCase()} ${url}`)
  }

  private sendJson(
    method: string,
    url: string,
    data?: unknown,
    headers: Record<string, string> = {},
  ): Promise<TestResponse> {
    return this.send(method, url, data === undefined ? undefined : JSON.stringify(data), {
      accept: 'application/json',
      ...(data === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    })
  }

  /** Remember a `Set-Cookie` line, or forget the cookie when the line deletes it. */
  private keep(line: string): void {
    const [pair = '', ...attributes] = line.split(';')
    const at = pair.indexOf('=')
    const name = pair.slice(0, at).trim()
    if (attributes.some((attribute) => /^\s*max-age=(?:0|-\d+)\s*$/i.test(attribute))) {
      this.cookies.delete(name)
    } else {
      this.cookies.set(name, decoded(pair.slice(at + 1).trim()) ?? '')
    }
  }
}

/** A response in a test. The checks throw when they fail, and return the response when they do not. */
export class TestResponse {
  constructor(
    /** The response itself. */
    readonly response: Response,
    private readonly request: string,
  ) {}

  get status(): number {
    return this.response.status
  }

  /** The body as text. Empty for a streamed response. */
  get body(): string {
    return this.response.body ?? ''
  }

  /** Where the response redirects to. */
  get location(): string | undefined {
    return this.header('location')
  }

  header(name: string): string | undefined {
    const wanted = name.toLowerCase()
    return Object.entries(this.response.headers).find(([key]) => key.toLowerCase() === wanted)?.[1]
  }

  /** The body, read as JSON. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- names the shape a test expects
  json<T = Record<string, unknown>>(): T {
    try {
      return JSON.parse(this.body) as T
    } catch {
      return this.fail('to answer with JSON')
    }
  }

  assertStatus(status: number): this {
    return this.status === status ? this : this.fail(`to answer ${String(status)}`)
  }

  assertOk(): this {
    return this.assertStatus(200)
  }

  assertNotFound(): this {
    return this.assertStatus(404)
  }

  assertForbidden(): this {
    return this.assertStatus(403)
  }

  /** The response redirects, to `url` when given. */
  assertRedirect(url?: string): this {
    const redirects = this.status >= 300 && this.status < 400 && this.location !== undefined
    if (redirects && (url === undefined || this.location === url)) return this
    return this.fail(url === undefined ? 'to redirect' : `to redirect to ${url}`)
  }

  assertHeader(name: string, value?: string): this {
    const actual = this.header(name)
    if (actual !== undefined && (value === undefined || actual === value)) return this
    return this.fail(`to have the header ${name}${value === undefined ? '' : `: ${value}`}`)
  }

  /** The page contains `text`, written as a visitor reads it: `Ada & Bob`, not `Ada &amp; Bob`. */
  assertSee(text: string): this {
    return this.contains(text) ? this : this.fail(`to contain "${text}"`)
  }

  assertDontSee(text: string): this {
    return this.contains(text) ? this.fail(`not to contain "${text}"`) : this
  }

  /** The JSON has these values. It may have others too. */
  assertJson(expected: unknown): this {
    if (includes(this.json<unknown>(), expected)) return this
    return this.fail(`to contain the JSON ${JSON.stringify(expected)}`)
  }

  /** The input was refused, because of these fields when any are named. */
  assertInvalid(...fields: string[]): this {
    const errors = this.errors()
    if (errors === undefined) return this.fail('to refuse the input')
    const missing = fields.filter((field) => !Object.hasOwn(errors, field))
    if (missing.length === 0) return this
    return this.fail(
      `to refuse ${missing.join(', ')}. It refused ${Object.keys(errors).join(', ') || 'nothing'}`,
    )
  }

  /** The validation errors: in the JSON of an API, or kept for the next page after a form. */
  private errors(): Record<string, unknown> | undefined {
    const flashed = this.response.flashes()['errors']
    if (isRecord(flashed)) return flashed
    if (this.status !== 422) return undefined
    const { errors } = this.json()
    return isRecord(errors) ? errors : undefined
  }

  private contains(text: string): boolean {
    return this.body.includes(text) || this.body.includes(escapeHtml(text))
  }

  private fail(expected: string): never {
    const target = this.location === undefined ? '' : `, redirecting to ${this.location}`
    const body = readable(this.body)
    throw new Error(
      `Expected ${this.request} ${expected}. It answered ${String(this.status)}${target}.${body === '' ? '' : `\n\n${body}`}`,
    )
  }
}

function lowerCased(headers: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  )
}

function decoded(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function encodeForm(form: TestForm): string {
  const encoded = new URLSearchParams()
  for (const [name, value] of Object.entries(form)) {
    if (value === null || value === undefined) continue
    if (typeof value === 'object') {
      for (const item of value) encoded.append(`${name}[]`, String(item))
    } else {
      encoded.append(name, String(value))
    }
  }
  return encoded.toString()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Whether `actual` has everything in `expected`. Lists must match item by item. */
function includes(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, index) => includes(actual[index], item))
    )
  }
  if (isRecord(expected)) {
    return (
      isRecord(actual) &&
      Object.entries(expected).every(
        ([key, value]) => Object.hasOwn(actual, key) && includes(actual[key], value),
      )
    )
  }
  return Object.is(actual, expected)
}

/** The start of a body, without markup, for a message in the terminal. */
function readable(body: string): string {
  const text = body
    .replaceAll(/<(style|script|title)\b[^>]*>[^]*?<\/\1>/gi, '')
    .replaceAll(/<[^>]*>/g, ' ')
    .replaceAll(/\s*\n\s*/g, '\n')
    .replaceAll(/[ \t]+/g, ' ')
    .trim()
  return text.length > EXCERPT ? `${text.slice(0, EXCERPT)}…` : text
}
