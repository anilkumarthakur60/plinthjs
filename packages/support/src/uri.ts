/**
 * `Uri` - a fluent, immutable URL builder, following the conventional design (which
 * wraps League\Uri; here the components are parsed and re-assembled directly so relative
 * references work too). Every `with*` method returns a new instance.
 *
 * Query strings follow common conventions: `key[]=a&key[]=b` round-trips as an array, bare
 * repeated keys keep the last value, and default ports (http:80, https:443) are elided.
 */
import { Collection } from './collection'

/** A value accepted by {@link Uri.withQuery}: scalars stringify, arrays become `key[]` lists. */
export type UriQueryValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly (string | number | boolean)[]

/** The parsed components of a URI reference. */
interface UriParts {
  scheme: string | null
  user: string | null
  password: string | null
  host: string | null
  port: number | null
  path: string
  query: string
  fragment: string | null
}

/** RFC 3986 appendix-B reference parser (never fails; everything is optional). */
const URI_PATTERN =
  /^(?:([A-Za-z][A-Za-z\d+.-]*):)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/

/** Authority splitter: `user:pass@host:port`. */
const AUTHORITY_PATTERN = /^(?:([^@]*)@)?([^:]*)(?::(\d+))?$/

/** Default ports elided from the string form. */
const DEFAULT_PORTS: Record<string, number> = { http: 80, https: 443, ftp: 21, ws: 80, wss: 443 }

/** Parse a URI reference string into its components. */
function parse(uri: string): UriParts {
  const match = URI_PATTERN.exec(uri)!
  const [, scheme, authority, path = '', query = '', fragment] = match

  const parts: UriParts = {
    scheme: scheme?.toLowerCase() ?? null,
    user: null,
    password: null,
    host: null,
    port: null,
    path,
    query,
    fragment: fragment ?? null,
  }

  if (authority !== undefined) {
    const authorityMatch = AUTHORITY_PATTERN.exec(authority)
    if (authorityMatch) {
      const [, userInfo, host = '', port] = authorityMatch
      parts.host = host
      if (port !== undefined) parts.port = Number.parseInt(port, 10)
      if (userInfo !== undefined) {
        const separator = userInfo.indexOf(':')
        parts.user = separator === -1 ? userInfo : userInfo.slice(0, separator)
        parts.password = separator === -1 ? null : userInfo.slice(separator + 1)
      }
    } else {
      parts.host = authority
    }
  }

  return parts
}

/** Decode one query component (`+` → space; malformed sequences are passed through). */
function decodeComponent(component: string): string {
  try {
    return decodeURIComponent(component.replaceAll('+', ' '))
  } catch {
    return component
  }
}

/** Parse a raw query string into a record (`key[]` pairs collect into arrays; bare repeats keep the last). */
function parseQueryString(query: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  if (query === '') return out

  for (const pair of query.split('&')) {
    if (pair === '') continue
    const separator = pair.indexOf('=')
    const rawKey = separator === -1 ? pair : pair.slice(0, separator)
    const rawValue = separator === -1 ? '' : pair.slice(separator + 1)
    const key = decodeComponent(rawKey)
    const val = decodeComponent(rawValue)

    // A repeated key (`a=1&a=2`) or `a[]` form accumulates into an array; a single plain key stays a string.
    const name = key.endsWith('[]') ? key.slice(0, -2) : key
    const existing = Object.hasOwn(out, name) ? out[name] : undefined
    if (Array.isArray(existing)) existing.push(val)
    else if (existing === undefined) {
      out[name] = key.endsWith('[]') ? [val] : val
    } else {
      out[name] = [existing, val]
    }
  }

  return out
}

/** Serialize a query record back to an encoded query string. */
function buildQueryString(params: Record<string, string | string[]>): string {
  const pairs: string[] = []
  for (const [key, val] of Object.entries(params)) {
    if (Array.isArray(val)) {
      for (const item of val) pairs.push(`${encodeURIComponent(key)}[]=${encodeURIComponent(item)}`)
    } else {
      pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(val)}`)
    }
  }
  return pairs.join('&')
}

/** Stringify one incoming query scalar (`http_build_query` style: booleans become 1/0). */
function normalizeScalar(val: string | number | boolean): string {
  if (typeof val === 'boolean') return val ? '1' : '0'
  if (typeof val === 'number') return String(val)
  return val
}

/**
 * The query-string helper returned by {@link Uri.query} - the conventional `UriQueryString`, with typed
 * accessors over the decoded parameters.
 */
export class UriQueryString {
  /** The raw (encoded) query string, without the leading `?`. */
  private readonly raw: string

  constructor(query: string) {
    this.raw = query
  }

  /** The decoded parameters (`key[]` pairs as arrays). */
  all(): Record<string, string | string[]> {
    return parseQueryString(this.raw)
  }

  /** The decoded parameter at `key`, or `fallback` when absent. */
  get(key: string, fallback?: string): string | string[] | undefined {
    return this.all()[key] ?? fallback
  }

  /** Determine whether the parameter is present. */
  has(key: string): boolean {
    return Object.hasOwn(this.all(), key)
  }

  /** Determine whether the parameter is absent. */
  missing(key: string): boolean {
    return !this.has(key)
  }

  /** The parameter as a truncated integer (`fallback` when absent or non-numeric). */
  integer(key: string, fallback = 0): number {
    const val = this.get(key)
    if (typeof val !== 'string') return fallback
    const parsed = Number.parseInt(val, 10)
    return Number.isNaN(parsed) ? fallback : parsed
  }

  /** The parameter as a boolean (`1`/`true`/`on`/`yes` → true; `0`/`false`/`off`/`no`/`''` → false). */
  boolean(key: string, fallback = false): boolean {
    const val = this.get(key)
    if (typeof val !== 'string') return fallback
    const normalized = val.trim().toLowerCase()
    if (['1', 'true', 'on', 'yes'].includes(normalized)) return true
    if (['0', 'false', 'off', 'no', ''].includes(normalized)) return false
    return fallback
  }

  /** The raw (encoded) query string. */
  value(): string {
    return this.raw
  }

  /** The raw (encoded) query string. */
  toString(): string {
    return this.raw
  }

  /** The decoded query string. */
  decode(): string {
    return decodeComponent(this.raw)
  }
}

export class Uri {
  /** The parsed components. */
  private readonly parts: UriParts

  private constructor(parts: UriParts) {
    this.parts = parts
  }

  /** Create a new URI instance from a string (absolute or relative). */
  static of(uri = ''): Uri {
    return new Uri(parse(uri))
  }

  /** The URI's scheme (lowercased), or `null` for scheme-less references. */
  scheme(): string | null {
    return this.parts.scheme
  }

  /** The user component - with `:password` appended when `withPassword` is true. */
  user(withPassword = false): string | null {
    const { user, password } = this.parts
    if (user === null) return null
    return withPassword && password !== null ? `${user}:${password}` : user
  }

  /** The password component. */
  password(): string | null {
    return this.parts.password
  }

  /** The URI's host, or `null` when the reference has no authority. */
  host(): string | null {
    return this.parts.host
  }

  /** The explicit port, with the scheme's default elided to `null` (League-style). */
  port(): number | null {
    const { scheme, port } = this.parts
    if (port === null) return null
    return scheme !== null && DEFAULT_PORTS[scheme] === port ? null : port
  }

  /** The path with surrounding slashes trimmed; empty paths come back as `'/'`. */
  path(): string {
    const trimmed = this.parts.path.replaceAll(/^\/+|\/+$/g, '')
    return trimmed === '' ? '/' : trimmed
  }

  /** The path split into segments (empty paths → an empty collection). */
  pathSegments(): Collection<string> {
    const path = this.path()
    return path === '/' ? new Collection<string>() : new Collection(path.split('/'))
  }

  /** The query-string helper. */
  query(): UriQueryString {
    return new UriQueryString(this.parts.query)
  }

  /** The URI's fragment (without `#`), or `null` when absent. */
  fragment(): string | null {
    return this.parts.fragment
  }

  /** A new instance with the given scheme. */
  withScheme(scheme: string): Uri {
    return new Uri({ ...this.parts, scheme: scheme.toLowerCase() })
  }

  /** A new instance with the given user (and optional password); `null` clears the user info. */
  withUser(user: string | null, password: string | null = null): Uri {
    return new Uri({ ...this.parts, user, password: user === null ? null : password })
  }

  /** A new instance with the given host. */
  withHost(host: string): Uri {
    return new Uri({ ...this.parts, host })
  }

  /** A new instance with the given port (`null` removes it). */
  withPort(port: number | null): Uri {
    return new Uri({ ...this.parts, port })
  }

  /** A new instance with the given path (a leading `/` is ensured). */
  withPath(path: string): Uri {
    return new Uri({ ...this.parts, path: path.startsWith('/') ? path : `/${path}` })
  }

  /**
   * A new instance with `query` merged into the existing parameters (pass `merge: false` - or use
   * {@link replaceQuery} - to start from scratch). `null`/`undefined` values remove the key.
   */
  withQuery(query: Record<string, UriQueryValue>, merge = true): Uri {
    const params: Record<string, string | string[]> = merge ? this.query().all() : {}

    let next: Record<string, string | string[]> = params
    for (const [key, val] of Object.entries(query)) {
      if (val === null || val === undefined) {
        next = Object.fromEntries(Object.entries(next).filter(([existing]) => existing !== key))
      } else if (typeof val === 'object') {
        next[key] = val.map((item) => normalizeScalar(item))
      } else {
        next[key] = normalizeScalar(val)
      }
    }

    return new Uri({ ...this.parts, query: buildQueryString(next) })
  }

  /** A new instance whose query is exactly `query`. */
  replaceQuery(query: Record<string, UriQueryValue>): Uri {
    return this.withQuery(query, false)
  }

  /** A new instance with the given query parameters removed. */
  withoutQuery(keys: string | readonly string[]): Uri {
    const list = typeof keys === 'string' ? [keys] : keys
    const remaining = Object.fromEntries(
      Object.entries(this.query().all()).filter(([key]) => !list.includes(key)),
    )
    return new Uri({ ...this.parts, query: buildQueryString(remaining) })
  }

  /** A new instance with the given fragment (a leading `#` is stripped). */
  withFragment(fragment: string): Uri {
    return new Uri({ ...this.parts, fragment: fragment.replace(/^#/, '') })
  }

  /** A new instance without a fragment. */
  withoutFragment(): Uri {
    return new Uri({ ...this.parts, fragment: null })
  }

  /** Assemble the string form, optionally substituting a different query string. */
  private render(query: string): string {
    const { scheme, host, path, fragment } = this.parts
    let out = ''

    if (scheme !== null) out += `${scheme}:`

    if (host !== null) {
      out += '//'
      const userInfo = this.user(true)
      if (userInfo !== null && userInfo !== '') out += `${userInfo}@`
      out += host
      const port = this.port()
      if (port !== null) out += `:${port}`
      if (path !== '' && !path.startsWith('/')) out += '/'
    }

    out += path
    if (query !== '') out += `?${query}`
    if (fragment !== null && fragment !== '') out += `#${fragment}`

    return out
  }

  /** The string representation of the URI. */
  toString(): string {
    return this.render(this.parts.query)
  }

  /** Alias of {@link toString}. */
  value(): string {
    return this.toString()
  }

  /** The string representation with the query string decoded. */
  decode(): string {
    if (this.parts.query === '') return this.toString()
    return this.render(this.query().decode())
  }

  /** Determine whether the URI renders to an empty string. */
  isEmpty(): boolean {
    return this.toString().trim() === ''
  }

  /** Determine whether the URI renders to a non-empty string. */
  isNotEmpty(): boolean {
    return !this.isEmpty()
  }

  /** JSON representation - the string form (`JSON.stringify` calls this). */
  toJSON(): string {
    return this.toString()
  }
}
