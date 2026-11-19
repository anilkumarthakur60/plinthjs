/**
 * Configuration: the `Config` repository (dot-path access, the `config()` equivalent) plus
 * `.env` parsing and the `env()` helper.
 */
// `dataGet`/`dataSet` from @plinthjs/support return `unknown` / `Record<string, unknown>` in source,
// but ESLint's projectService resolves @plinthjs/core via `packages/core/tsconfig.json` (which has no
// `@plinthjs/*` path mapping) and @plinthjs/support ships no built declarations yet, so these imports
// surface to the type-aware rules as `any`. tsc (using `tsconfig.typecheck.json`, which DOES map
// `@plinthjs/*` to source) sees the real types and accepts everything below unchanged.
import { dataGet, dataSet } from '@plinthjs/support'

type ConfigData = Record<string, unknown>

/**
 * A serialisable snapshot of a {@link Config} repository - the in-memory form of the reference framework's
 * `bootstrap/cache/config.php`. Produced by {@link Config.cache} and consumed by
 * {@link Config.loadCached} (or the `cached` constructor option).
 */
export interface CachedConfig {
  items: ConfigData
}

/** Options for hydrating a {@link Config} from a cached snapshot. */
export interface ConfigOptions {
  /** A snapshot previously produced by {@link Config.cache}. */
  cached?: CachedConfig
}

export class Config {
  private items: ConfigData

  constructor(items: ConfigData = {}, options: ConfigOptions = {}) {
    // A cached snapshot wins over the passed-in items. The snapshot is deep-cloned so the
    // live repository never shares structure with the (potentially reused) cache object.
    this.items = options.cached ? structuredClone(options.cached.items) : items
  }

  /** Hydrate a fresh repository from a cached snapshot (the cached-config bootstrap path). */
  static loadCached(snapshot: CachedConfig): Config {
    return new Config({}, { cached: snapshot })
  }

  /** Read a value by dot-path, returning `def` when absent. */
  get<T = unknown>(key: string, def?: T): T {
    return dataGet(this.items, key, def) as T
  }

  /** True if the dot-path resolves to a defined value. */
  has(key: string): boolean {
    const sentinel = Symbol('missing')

    return dataGet(this.items, key, () => sentinel) !== sentinel
  }

  /** Set a value by dot-path (creating intermediate objects). */
  set(key: string, value: unknown): this {
    dataSet(this.items, key, value)
    return this
  }

  /**
   * Read a value by dot-path, asserting it is a string. A missing
   * key takes `def` first, so a string default passes; the resolved value is then type-checked.
   *
   * @throws TypeError when the resolved value (including `undefined` for a missing key with no
   *         default) is not a string.
   */
  string(key: string, def?: string): string {
    return this.typed(key, def, 'a string', (value): value is string => typeof value === 'string')
  }

  /**
   * Read a value by dot-path, asserting it is an integer.
   *
   * @throws TypeError when the resolved value is not an integer number.
   */
  integer(key: string, def?: number): number {
    return this.typed(key, def, 'an integer', (value): value is number => Number.isInteger(value))
  }

  /**
   * Read a value by dot-path, asserting it is a number. JavaScript
   * has no int/float split, so - deviating from PHP's `is_float` - any finite number passes,
   * integers included.
   *
   * @throws TypeError when the resolved value is not a finite number.
   */
  float(key: string, def?: number): number {
    return this.typed(
      key,
      def,
      'a float',
      (value): value is number => typeof value === 'number' && Number.isFinite(value),
    )
  }

  /**
   * Read a value by dot-path, asserting it is a boolean.
   *
   * @throws TypeError when the resolved value is not a boolean.
   */
  boolean(key: string, def?: boolean): boolean {
    return this.typed(
      key,
      def,
      'a boolean',
      (value): value is boolean => typeof value === 'boolean',
    )
  }

  /**
   * Read a value by dot-path, asserting it is an array.
   *
   * @throws TypeError when the resolved value is not an array.
   */
  array(key: string, def?: unknown[]): unknown[] {
    return this.typed(key, def, 'an array', (value): value is unknown[] => Array.isArray(value))
  }

  /**
   * The shared body of the typed getters: resolve `key` (falling back to `def` when absent), then
   * either return the value or throw the conventional descriptive `TypeError` when the resolved
   * value fails the `check` guard.
   */
  private typed<T>(
    key: string,
    def: T | undefined,
    expected: string,
    check: (value: unknown) => value is T,
  ): T {
    const value = this.get(key, def)
    if (!check(value)) {
      throw new TypeError(
        `Configuration value for key [${key}] must be ${expected}, ${describeType(value)} given.`,
      )
    }
    return value
  }

  /**
   * Read many values at once, returning a record keyed by the requested dot-paths. Missing keys resolve to `undefined`.
   */
  getMany(keys: string[]): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const key of keys) {
      out[key] = this.get(key)
    }
    return out
  }

  /**
   * Prepend a value to an array config value. A missing key is
   * treated as an empty array; a present non-array value is wrapped before prepending.
   */
  prepend(key: string, value: unknown): this {
    const array = this.asArray(key)
    array.unshift(value)
    return this.set(key, array)
  }

  /**
   * Append a value to an array config value. A missing key is treated
   * as an empty array; a present non-array value is wrapped before appending.
   */
  push(key: string, value: unknown): this {
    const array = this.asArray(key)
    array.push(value)
    return this.set(key, array)
  }

  /** Read `key` as a mutable array: `[]` when absent, a one-element wrap when not already an array. */
  private asArray(key: string): unknown[] {
    const current = this.get(key)
    if (Array.isArray(current)) return [...(current as unknown[])]
    return current === undefined ? [] : [current]
  }

  /** Merge a set of values at the top level (shallow). */
  merge(values: ConfigData): this {
    this.items = { ...this.items, ...values }
    return this
  }

  /** The entire config tree. */
  all(): ConfigData {
    return this.items
  }

  /**
   * Produce a serialisable, deep-cloned snapshot of the repository - the cached-config artifact
   * (`config:cache`). Restore it with {@link Config.loadCached} or the `cached` constructor option.
   */
  cache(): CachedConfig {
    return { items: structuredClone(this.items) }
  }
}

/** Describe a value's runtime type for the typed-getter error messages (`null`/`array` made explicit). */
function describeType(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

/** The result of {@link parseDotenvDetailed}: the values plus which keys were written in quotes. */
export interface ParsedDotenv {
  values: Record<string, string>
  /** Keys whose value was wrapped in single or double quotes in the file. */
  quoted: Set<string>
}

/**
 * Parse `.env`-style content into a flat record plus the set of quoted keys. Supports `KEY=value`,
 * `export KEY=value`, `#` comments, blank lines, single/double quoting, and `\n`/`\t` escapes inside
 * double quotes.
 */
export function parseDotenvDetailed(content: string): ParsedDotenv {
  const values: Record<string, string> = {}
  const quoted = new Set<string>()
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue

    const withoutExport = line.startsWith('export ') ? line.slice(7).trim() : line
    const eq = withoutExport.indexOf('=')
    if (eq === -1) continue

    const key = withoutExport.slice(0, eq).trim()
    if (!key) continue
    let value = withoutExport.slice(eq + 1).trim()

    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value
        .slice(1, -1)
        .replaceAll(String.raw`\n`, '\n')
        .replaceAll(String.raw`\t`, '\t')
        .replaceAll(String.raw`\"`, '"')
      quoted.add(key)
    } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1)
      quoted.add(key)
    } else {
      // strip trailing inline comment on unquoted values
      const hash = value.indexOf(' #')
      if (hash !== -1) value = value.slice(0, hash).trim()
    }
    values[key] = value
  }
  return { values, quoted }
}

/** Parse `.env`-style content into a flat record (see {@link parseDotenvDetailed}). */
export function parseDotenv(content: string): Record<string, string> {
  return parseDotenvDetailed(content).values
}

/** Keys loaded from quoted `.env` values; {@link env} returns these verbatim as strings. */
const quotedEnvKeys = new Set<string>()

/**
 * Load `.env` content into `target` (default `process.env`) without overriding variables that are
 * already set, and remember which keys were quoted so {@link env} keeps them as strings
 * (`ZIP="00123"` stays `"00123"`). Returns the keys that were applied.
 */
export function loadDotenv(content: string, target: EnvSource = defaultSource()): string[] {
  const { values, quoted } = parseDotenvDetailed(content)
  const applied: string[] = []
  for (const [key, value] of Object.entries(values)) {
    if (target[key] !== undefined) continue
    target[key] = value
    applied.push(key)
    if (quoted.has(key)) quotedEnvKeys.add(key)
  }
  return applied
}

/** A loose environment source (defaults to `process.env` when available). */
export type EnvSource = Record<string, string | undefined>

function defaultSource(): EnvSource {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive runtime guard: `process.env` is absent in non-Node runtimes (browser/edge) where `process` may be a partial shim
  return typeof process !== 'undefined' && process.env ? process.env : {}
}

/**
 * Read an environment variable with conventional coercion (case-insensitive): `true`/`false` to
 * boolean, `null`/`(null)` to null, `empty`/`(empty)` to `''`, and strings matching
 * `^-?\d+(\.\d+)?$` to number, except integers with a leading zero (`007`, `00123`), which stay
 * strings so zip codes and ids keep their digits. Values loaded from a quoted `.env` entry via
 * {@link loadDotenv} are never coerced. Returns `def` (resolved if a thunk) when unset.
 */
export function env<T = string>(
  key: string,
  def?: T | (() => T),
  source: EnvSource = defaultSource(),
): T | string | number | boolean | null | undefined {
  const raw = source[key]
  if (raw === undefined) {
    return typeof def === 'function' ? (def as () => T)() : def
  }

  if (quotedEnvKeys.has(key)) {
    return raw
  }

  switch (raw.toLowerCase()) {
    case 'true': {
      return true
    }
    case 'false': {
      return false
    }
    case 'null':
    case '(null)': {
      return null
    }
    case 'empty':
    case '(empty)': {
      return ''
    }
  }

  if (/^-?\d+(\.\d+)?$/.test(raw) && !/^-?0\d/.test(raw)) {
    return Number(raw)
  }
  return raw
}
