/**
 * `Response` - a fluent, serializable HTTP response, the conventional API
 * equivalent. It is a plain data object ({@link Response.status status}, {@link Response.headers
 * headers}, {@link Response.body body}) with a chainable builder and a {@link Response.writeTo}
 * that flushes it to a Node {@link ServerResponse}. Builder methods mutate and return `this` for
 * framework-style chaining.
 *
 * It also carries the redirect helpers, the file/download builders ({@link Response.file}, {@link Response.download} -
 * the `BinaryFileResponse`), and the macro registry ({@link Response.macro} - the
 * `Response::macro()` extension point).
 */
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import type { Request } from './request'
import type { ServerResponse } from 'node:http'

/** A registered response macro: an arbitrary builder invoked through {@link Response.callMacro}. */
export type ResponseMacro = (...args: never[]) => Response

/**
 * A bag of flash data queued onto a {@link Response} by {@link Response.with}. The session layer
 * reads {@link Response.flashes} after the response is built and flashes each key for the next
 * request; this keeps `@plinthjs/http` free of any session dependency.
 */
export type FlashBag = Record<string, unknown>

/** A minimal `Content-Type` lookup keyed by lower-case file extension (no leading dot). */
const MIME_TYPES: Readonly<Record<string, string>> = {
  txt: 'text/plain; charset=utf-8',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  pdf: 'application/pdf',
  zip: 'application/zip',
  gz: 'application/gzip',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  bin: 'application/octet-stream',
}

/** The `Content-Type` for a file path, derived from its extension, defaulting to a binary stream. */
function mimeTypeFor(filePath: string): string {
  const ext = path.extname(filePath).slice(1).toLowerCase()
  return MIME_TYPES[ext] ?? 'application/octet-stream'
}

/**
 * Build a `Content-Disposition: attachment` header value for `filename`, escaping it for the quoted
 * `filename=` form and adding RFC 5987 `filename*` for any non-ASCII characters (the way Symfony's
 * `BinaryFileResponse` does it).
 */
function contentDisposition(filename: string): string {
  // The quoted form only safely carries ASCII; replace non-ASCII and escape quotes/backslashes.
  const ascii = filename.replaceAll(/[^ -~]/g, '_').replaceAll(/["\\]/g, String.raw`\$&`)
  let header = `attachment; filename="${ascii}"`
  if (/[^ -~]/.test(filename)) {
    header += `; filename*=UTF-8''${encodeURIComponent(filename)}`
  }
  return header
}

/** A chunk a streaming response may yield: text or raw bytes. */
export type StreamChunk = string | Uint8Array

/**
 * The body source accepted by {@link Response.stream}: an iterable / async iterable of chunks, or a
 * factory (e.g. a generator function) returning one. A factory is invoked lazily, once, when the
 * response is flushed.
 */
export type StreamSource =
  | Iterable<StreamChunk>
  | AsyncIterable<StreamChunk>
  | (() => Iterable<StreamChunk> | AsyncIterable<StreamChunk>)

/** A JSON streaming source: rows to stream as one array, or an object whose values may be iterables. */
export type JsonStreamData = Iterable<unknown> | AsyncIterable<unknown> | Record<string, unknown>

/** Is `value` something we can `for await` over (excluding strings, which iterate per-char)? */
function isIterableValue(value: unknown): value is Iterable<unknown> | AsyncIterable<unknown> {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { [Symbol.iterator]?: unknown; [Symbol.asyncIterator]?: unknown }
  return (
    typeof candidate[Symbol.iterator] === 'function' ||
    typeof candidate[Symbol.asyncIterator] === 'function'
  )
}

/** `JSON.stringify` typed with its real runtime contract: `undefined` for unserialisable values. */
function stringifyJson(value: unknown): string | undefined {
  return JSON.stringify(value)
}

/** Stream `items` as a JSON array - `[` … comma-joined `JSON.stringify` rows … `]`. */
async function* jsonArrayChunks(
  items: Iterable<unknown> | AsyncIterable<unknown>,
): AsyncGenerator<string> {
  yield '['
  let first = true
  for await (const item of items) {
    yield `${first ? '' : ','}${stringifyJson(item) ?? 'null'}`
    first = false
  }
  yield ']'
}

/**
 * Stream `data` as JSON: an iterable becomes a top-level array; an object is emitted key by key,
 * with iterable values streamed as arrays and plain values `JSON.stringify`'d in place.
 */
async function* jsonChunks(data: JsonStreamData): AsyncGenerator<string> {
  if (isIterableValue(data)) {
    yield* jsonArrayChunks(data)
    return
  }
  yield '{'
  let first = true
  for (const [key, value] of Object.entries(data)) {
    yield `${first ? '' : ','}${JSON.stringify(key)}:`
    first = false
    if (isIterableValue(value)) yield* jsonArrayChunks(value)
    else yield stringifyJson(value) ?? 'null'
  }
  yield '}'
}

/** Options for {@link Response.cookie} - the common `Set-Cookie` attributes. */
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
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${options.path ?? '/'}`]
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(options.maxAge)}`)
  if (options.expires) parts.push(`Expires=${options.expires.toUTCString()}`)
  if (options.domain) parts.push(`Domain=${options.domain}`)
  if (options.secure) parts.push('Secure')
  if (options.httpOnly) parts.push('HttpOnly')
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`)
  return parts.join('; ')
}

/**
 * The path-and-query of the request's `Referer`, only when it points at the same host as the
 * request itself. A foreign or malformed referer yields `undefined`, so `back()` can never be
 * turned into an open redirect by a forged header.
 */
function refererTarget(request: Request): string | undefined {
  const referer = request.header('referer')
  if (referer === undefined) return undefined
  // A local path is same-origin by construction (but `//host` and `/\host` are not local).
  if (/^\/(?![/\\])/.test(referer)) return referer
  const origin = request.schemeAndHttpHost()
  if (origin === undefined) return undefined
  try {
    const host = new URL(origin).host
    const url = new URL(referer)
    if (url.host.toLowerCase() !== host.toLowerCase()) return undefined
    return `${url.pathname}${url.search}`
  } catch {
    return undefined
  }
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

  /**
   * The encoding used to flush {@link Response.body}. Text bodies are UTF-8; binary file bodies are
   * read and written as `'binary'` (latin1) so every byte survives the string round-trip intact and
   * matches the `Content-Length` set by {@link Response.file}/{@link Response.download}.
   */
  private bodyEncoding: BufferEncoding = 'utf8'

  /** Flash intent queued by {@link Response.with}; drained by the session layer. */
  private flashData: FlashBag = {}

  /** The streaming body source, when this is a streamed response (see {@link Response.stream}). */
  private streamSource: StreamSource | undefined

  /** The registered response macros, shared across all instances (the `Response::macro` registry). */
  private static readonly macros = new Map<string, ResponseMacro>()

  private constructor(body: string | null, status: number) {
    this.status = status
    this.headers = {}
    this.body = body
  }

  /**
   * Begin building a response with an optional body, status and headers. A string body defaults to
   * `Content-Type: text/html; charset=utf-8` (the same as a string returned from a handler) and an
   * object body is serialized as JSON with `application/json; charset=utf-8`. A `Content-Type`
   * passed in `headers` (any casing) wins, and a `null` body sets none.
   */
  static make(
    body: string | object | null = null,
    status = 200,
    headers: Record<string, string> = {},
  ): Response {
    const response = new Response(null, status)
    if (typeof body === 'string') {
      response.body = body
      response.headers['Content-Type'] = 'text/html; charset=utf-8'
    } else if (body !== null) {
      response.json(body, status)
    }
    const explicit = Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')
    if (explicit) delete response.headers['Content-Type']
    Object.assign(response.headers, headers)
    return response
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

  /** Build a redirect to `url`. The `redirect()->to()` / `Redirect::to()` equivalent. */
  static redirectTo(url: string, status = 302): Response {
    return new Response(null, status).redirect(url, status)
  }

  /**
   * Build a redirect back to the previous URL, falling back to `fallback` (default `/`) when no
   * referer is known. The `back()` / `redirect()->back()` equivalent.
   *
   * Without a request in scope this can only use `fallback`. Pass the request
   * (`Response.back(request, fallback)`) to follow its `Referer` header when that is same-host.
   */
  static back(fallback?: string, status?: number): Response
  static back(request: Request, fallback?: string, status?: number): Response
  static back(first: Request | string = '/', second: string | number = '/', third = 302): Response {
    if (typeof first === 'string') {
      const status = typeof second === 'number' ? second : 302
      return new Response(null, status).redirect(first, status)
    }
    const fallback = typeof second === 'string' ? second : '/'
    return new Response(null, third).redirect(refererTarget(first) ?? fallback, third)
  }

  // --- File responses ------------------------------------------------------

  /**
   * Build a response that serves the file at `path` inline (no download prompt), inferring
   * `Content-Type` from the extension and setting `Content-Length`. The `response()->file()`
   * equivalent. The file is read synchronously into the body.
   */
  static file(filePath: string, headers: Record<string, string> = {}): Response {
    const buffer = readFileSync(filePath)
    const response = new Response(buffer.toString('binary'), 200)
    response.bodyEncoding = 'binary'
    response.headers['Content-Type'] = mimeTypeFor(filePath)
    response.headers['Content-Length'] = String(buffer.byteLength)
    Object.assign(response.headers, headers)
    return response
  }

  /**
   * Build a download response (`Content-Disposition: attachment`) for the file at `path`, using
   * `name` as the download filename (defaulting to the path's basename). The `response()->download()`
   * equivalent. The file is read synchronously into the body.
   */
  static download(filePath: string, name?: string, headers: Record<string, string> = {}): Response {
    const buffer = readFileSync(filePath)
    const filename = name ?? path.basename(filePath)
    const response = new Response(buffer.toString('binary'), 200)
    response.bodyEncoding = 'binary'
    response.headers['Content-Type'] = mimeTypeFor(filePath)
    response.headers['Content-Length'] = String(buffer.byteLength)
    response.headers['Content-Disposition'] = contentDisposition(filename)
    Object.assign(response.headers, headers)
    return response
  }

  // --- Streaming responses (the `response()->stream*()` family) -------------

  /**
   * Build a streamed response: `source` (an iterable, async iterable, or a generator/factory
   * returning one) is consumed chunk by chunk as the response is flushed, each chunk written to the
   * client as it yields - the `response()->stream()` equivalent. No `Content-Length` is set, so
   * Node serves it with chunked transfer encoding. The kernel/server adapter flushes streamed
   * responses via {@link Response.writeStreamTo}.
   */
  static stream(
    source: StreamSource,
    status = 200,
    headers: Record<string, string> = {},
  ): Response {
    const response = new Response(null, status)
    response.streamSource = source
    Object.assign(response.headers, headers)
    return response
  }

  /**
   * Build a streamed download: like {@link Response.stream} but with
   * `Content-Disposition: attachment` for `filename` and a default `application/octet-stream`
   * content type (override via `headers`). The `response()->streamDownload()` equivalent.
   */
  static streamDownload(
    source: StreamSource,
    filename: string,
    headers: Record<string, string> = {},
  ): Response {
    return Response.stream(source, 200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': contentDisposition(filename),
      ...headers,
    })
  }

  /**
   * Build a streamed JSON response - the `response()->streamJson()` equivalent. An iterable (or
   * async iterable) of rows is streamed as one JSON array, each row serialized as it yields; an
   * object is emitted key by key with iterable values streamed as arrays and plain values encoded
   * in place. Useful for serializing large result sets without buffering them.
   */
  static streamJson(data: JsonStreamData, status = 200): Response {
    return Response.stream(jsonChunks(data), status, {
      'Content-Type': 'application/json; charset=utf-8',
    })
  }

  /** Whether this is a streamed response (flush it with {@link Response.writeStreamTo}). */
  isStream(): boolean {
    return this.streamSource !== undefined
  }

  // --- Macros (the `Response::macro` extension point) -----------------------

  /**
   * Register a reusable response builder under `name`. The `Response::macro()` equivalent -
   * application code installs a named factory once and invokes it via {@link Response.callMacro}
   * (`Response.callMacro('caps', text)`). Re-registering a name overwrites the previous macro.
   */
  static macro(name: string, fn: ResponseMacro): void {
    Response.macros.set(name, fn)
  }

  /** Whether a macro named `name` has been registered. The `Response::hasMacro()` equivalent. */
  static hasMacro(name: string): boolean {
    return Response.macros.has(name)
  }

  /** Install many macros at once from a plain object of builders. The `Macroable::mixin()` analog. */
  static mixin(macros: Record<string, ResponseMacro>): void {
    for (const [name, fn] of Object.entries(macros)) Response.macros.set(name, fn)
  }

  /**
   * Invoke a previously {@link Response.macro registered} macro by name, forwarding `args` and
   * returning the {@link Response} it builds. Throws when no macro is registered under `name`. Typed pragmatically: callers cast
   * `args` to the macro's expected parameters.
   */
  static callMacro(name: string, ...args: never[]): Response {
    const fn = Response.macros.get(name)
    if (fn === undefined) throw new Error(`Response macro [${name}] is not defined.`)
    return fn(...args)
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
    this.headers['Location'] = url
    this.body = null
    return this
  }

  /** Alias of {@link Response.redirect} reading as `redirect()->to()`. */
  redirectTo(url: string, status = 302): this {
    return this.redirect(url, status)
  }

  /** Retarget this redirect at `fallback` (the previous-URL fallback when no referer is known). */
  back(fallback = '/', status = 302): this {
    return this.redirect(fallback, status)
  }

  // --- Flash intent (the `RedirectResponse->with()` chain) ------------------

  /**
   * Queue a flash value (or a whole bag) to survive to the next request. The conventional
   * `redirect()->with('status', 'Saved!')` equivalent: a single `key`/`value` flashes that pair,
   * while passing an object as the sole argument merges every entry. Returns `this` to chain.
   *
   * `@plinthjs/http` has no session, so the data is held as response state ({@link Response.flashes});
   * the session middleware reads and flashes it after the response is built.
   */
  with(key: string, value: unknown): this
  with(data: FlashBag): this
  with(keyOrData: string | FlashBag, value?: unknown): this {
    if (typeof keyOrData === 'string') {
      this.flashData[keyOrData] = value
    } else {
      Object.assign(this.flashData, keyOrData)
    }
    return this
  }

  /**
   * Flash an `input` bag for repopulating a form after a redirect. The `redirect()->withInput()`
   * equivalent: the bag is stored under the `input` flash key.
   */
  withInput(input: Record<string, unknown>): this {
    this.flashData['input'] = input
    return this
  }

  /**
   * Flash a validation `errors` bag. The `redirect()->withErrors()` equivalent: the bag is stored
   * under the `errors` flash key for the next request's view.
   */
  withErrors(errors: Record<string, unknown>): this {
    this.flashData['errors'] = errors
    return this
  }

  /** The queued flash intent (a copy) for the session layer to consume. */
  flashes(): FlashBag {
    return { ...this.flashData }
  }

  /** Read a single queued flash value by key, or `undefined` when absent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T is a caller-supplied cast for the stored flash value
  getFlash<T = unknown>(key: string): T | undefined {
    return (key in this.flashData ? this.flashData[key] : undefined) as T | undefined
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

  /** Write the status, headers, and cookies (everything before the body) to `res`. */
  private writeHead(res: ServerResponse): void {
    const headers = this.headers
    for (const name of Object.keys(headers)) res.setHeader(name, headers[name]!)
    if (this.setCookies.length > 0) res.setHeader('Set-Cookie', this.setCookies)
    res.statusCode = this.status
  }

  /**
   * Flush this response to a Node {@link ServerResponse}: status, headers, cookies, then body.
   * Streamed responses ({@link Response.stream}) must be flushed with the async
   * {@link Response.writeStreamTo} instead - calling `writeTo` on one throws so a stream is never
   * silently dropped.
   */
  writeTo(res: ServerResponse): void {
    if (this.streamSource !== undefined) {
      throw new Error('This is a streamed response; flush it with writeStreamTo() instead.')
    }
    this.writeHead(res)
    if (this.body === null) {
      res.end()
    } else {
      // Binary file bodies were read as latin1; flush them with the same encoding so every byte is
      // preserved and the wire length matches the `Content-Length` header.
      res.end(this.body, this.bodyEncoding)
    }
  }

  /**
   * Flush a streamed response to a Node {@link ServerResponse}: status, headers, and cookies first,
   * then each chunk the {@link StreamSource} yields is written as it arrives (respecting
   * backpressure via `drain`), and the response is ended when the source completes. Falls back to
   * {@link Response.writeTo} semantics when this response has no stream.
   */
  async writeStreamTo(res: ServerResponse): Promise<void> {
    const source = this.streamSource
    if (source === undefined) {
      this.writeTo(res)
      return
    }
    this.writeHead(res)
    const iterable = typeof source === 'function' ? source() : source
    for await (const chunk of iterable) {
      if (!res.write(chunk)) await once(res, 'drain')
    }
    res.end()
  }
}
