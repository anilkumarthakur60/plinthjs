/**
 * `Response` — a fluent, serializable HTTP response, the Laravel `Illuminate\Http\Response`
 * equivalent. It is a plain data object ({@link Response.status status}, {@link Response.headers
 * headers}, {@link Response.body body}) with a chainable builder and a {@link Response.writeTo}
 * that flushes it to a Node {@link ServerResponse}. Builder methods mutate and return `this` for
 * Laravel-style chaining.
 */
import type { ServerResponse } from 'node:http'

/** Options for {@link Response.cookie} — the common `Set-Cookie` attributes. */
export interface CookieOptions {
  /** `Max-Age` in seconds. */
  maxAge?: number
  /** `Expires` date. */
  expires?: Date
  /** `Path` attribute. Defaults to `/`. */
  path?: string
  /** `Domain` attribute. */
  domain?: string
  /** `Secure` flag. */
  secure?: boolean
  /** `HttpOnly` flag. */
  httpOnly?: boolean
  /** `SameSite` policy. */
  sameSite?: 'Strict' | 'Lax' | 'None'
}

/** Build a single `Set-Cookie` header value from a name/value and options. */
function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  const parts = [`${name}=${encodeURIComponent(value)}`]
  parts.push(`Path=${options.path ?? '/'}`)
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(options.maxAge)}`)
  if (options.expires) parts.push(`Expires=${options.expires.toUTCString()}`)
  if (options.domain) parts.push(`Domain=${options.domain}`)
  if (options.secure) parts.push('Secure')
  if (options.httpOnly) parts.push('HttpOnly')
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`)
  return parts.join('; ')
}

export class Response {
  /** The HTTP status code. */
  status: number
  /** The response headers (canonical-ish casing as set). */
  headers: Record<string, string>
  /** The response body, already serialized to a string (or `null` for no body). */
  body: string | null

  /** Any `Set-Cookie` header values, kept separate so multiple cookies survive serialization. */
  private setCookies: string[] = []

  private constructor(body: string | null, status: number) {
    this.status = status
    this.headers = {}
    this.body = body
  }

  /** Begin building a response with an optional body and status. The `response()` helper equivalent. */
  static make(body: string | null = null, status = 200): Response {
    return new Response(body, status)
  }

  /** Build a JSON response, serializing `data` and setting `Content-Type`. The `response()->json()` equivalent. */
  static json(data: unknown, status = 200): Response {
    return new Response(null, status).json(data, status)
  }

  /** Build a plain-text response. */
  static text(body: string, status = 200): Response {
    return new Response(null, status).text(body)
  }

  /** Build an HTML response. */
  static html(body: string, status = 200): Response {
    return new Response(null, status).html(body)
  }

  /** Build an empty `204 No Content` response. The `response()->noContent()` equivalent. */
  static noContent(status = 204): Response {
    return new Response(null, status).noContent(status)
  }

  /** Build a redirect to `url`. The `redirect()` helper equivalent. */
  static redirect(url: string, status = 302): Response {
    return new Response(null, status).redirect(url, status)
  }

  // --- Fluent builders -----------------------------------------------------

  /** Set the status code. */
  setStatus(code: number): this {
    this.status = code
    return this
  }

  /** Set a single header. The `->header()` equivalent. */
  header(name: string, value: string): this {
    this.headers[name] = value
    return this
  }

  /** Merge a header map onto the response. The `->withHeaders()` equivalent. */
  withHeaders(headers: Record<string, string>): this {
    Object.assign(this.headers, headers)
    return this
  }

  /** Serialize `data` to JSON, set the body and `Content-Type`, and (optionally) the status. */
  json(data: unknown, status?: number): this {
    if (status !== undefined) this.status = status
    this.headers['Content-Type'] = 'application/json; charset=utf-8'
    this.body = JSON.stringify(data)
    return this
  }

  /** Set a plain-text body and `Content-Type`. */
  text(body: string): this {
    this.headers['Content-Type'] = 'text/plain; charset=utf-8'
    this.body = body
    return this
  }

  /** Set an HTML body and `Content-Type`. */
  html(body: string): this {
    this.headers['Content-Type'] = 'text/html; charset=utf-8'
    this.body = body
    return this
  }

  /** Clear the body and set a no-content status. */
  noContent(status = 204): this {
    this.status = status
    this.body = null
    return this
  }

  /** Turn this into a redirect to `url` with a `Location` header. */
  redirect(url: string, status = 302): this {
    this.status = status
    this.headers.Location = url
    this.body = null
    return this
  }

  /** Queue a `Set-Cookie` header. Multiple calls accumulate distinct cookies. */
  cookie(name: string, value: string, options?: CookieOptions): this {
    this.setCookies.push(serializeCookie(name, value, options))
    return this
  }

  /** The queued `Set-Cookie` header values (a copy). */
  cookies(): string[] {
    return [...this.setCookies]
  }

  // --- Output --------------------------------------------------------------

  /** Flush this response to a Node {@link ServerResponse}: status, headers, cookies, then body. */
  writeTo(res: ServerResponse): void {
    for (const [name, value] of Object.entries(this.headers)) res.setHeader(name, value)
    if (this.setCookies.length > 0) res.setHeader('Set-Cookie', this.setCookies)
    res.statusCode = this.status
    if (this.body === null) {
      res.end()
    } else {
      res.end(this.body)
    }
  }
}
