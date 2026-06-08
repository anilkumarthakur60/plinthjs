/**
 * Configuration: the `Config` repository (dot-path access, the `config()` equivalent) plus
 * `.env` parsing and the `env()` helper.
 */
// `dataGet`/`dataSet` from @mason/support return `unknown` / `Record<string, unknown>` in source,
// but ESLint's projectService resolves @mason/core via `packages/core/tsconfig.json` (which has no
// `@mason/*` path mapping) and @mason/support ships no built declarations yet, so these imports
// surface to the type-aware rules as `any`. tsc (using `tsconfig.typecheck.json`, which DOES map
// `@mason/*` to source) sees the real types and accepts everything below unchanged.
import { dataGet, dataSet } from '@mason/support'

type ConfigData = Record<string, unknown>

/**
 * A serialisable snapshot of a {@link Config} repository — the in-memory form of Laravel's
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
    // A cached snapshot wins over the passed-in items (mirrors Laravel loading the cached
    // config in place of re-reading every `config/*` file). The snapshot is deep-cloned so the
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
   * Read many values at once, returning a record keyed by the requested dot-paths (the Laravel
   * `Config::getMany`). Missing keys resolve to `undefined`.
   */
  getMany(keys: string[]): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const key of keys) {
      out[key] = this.get(key)
    }
    return out
  }

  /**
   * Prepend a value to an array config value (the Laravel `Config::prepend`). A missing key is
   * treated as an empty array; a present non-array value is wrapped before prepending.
   */
  prepend(key: string, value: unknown): this {
    const array = this.asArray(key)
    array.unshift(value)
    return this.set(key, array)
  }

  /**
   * Append a value to an array config value (the Laravel `Config::push`). A missing key is treated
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
   * Produce a serialisable, deep-cloned snapshot of the repository — the cached-config artifact
   * (`config:cache`). Restore it with {@link Config.loadCached} or the `cached` constructor option.
   */
  cache(): CachedConfig {
    return { items: structuredClone(this.items) }
  }
}

/**
 * Parse `.env`-style content into a flat record. Supports `KEY=value`, `export KEY=value`,
 * `#` comments, blank lines, single/double quoting, and `\n`/`\t` escapes inside double quotes.
 */
export function parseDotenv(content: string): Record<string, string> {
  const out: Record<string, string> = {}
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
    } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1)
    } else {
      // strip trailing inline comment on unquoted values
      const hash = value.indexOf(' #')
      if (hash !== -1) value = value.slice(0, hash).trim()
    }
    out[key] = value
  }
  return out
}

/** A loose environment source (defaults to `process.env` when available). */
export type EnvSource = Record<string, string | undefined>

function defaultSource(): EnvSource {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive runtime guard: `process.env` is absent in non-Node runtimes (browser/edge) where `process` may be a partial shim
  return typeof process !== 'undefined' && process.env ? process.env : {}
}

/**
 * Read an environment variable with Laravel-style coercion: `true`/`false` → boolean,
 * `null`/`(null)` → null, `empty`/`(empty)` → '', numeric strings → number. Returns `def`
 * (resolved if a thunk) when unset.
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

  if (raw !== '' && !Number.isNaN(Number(raw)) && /^-?\d+(\.\d+)?$/.test(raw)) {
    return Number(raw)
  }
  return raw
}
