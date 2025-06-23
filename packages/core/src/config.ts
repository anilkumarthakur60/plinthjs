/**
 * Configuration: the `Config` repository (dot-path access, the `config()` equivalent) plus
 * `.env` parsing and the `env()` helper.
 */
import { dataGet, dataSet } from '@mason/support'

type ConfigData = Record<string, unknown>

export class Config {
  constructor(private items: ConfigData = {}) {}

  /** Read a value by dot-path, returning `def` when absent. */
  get<T = unknown>(key: string, def?: T): T {
    return dataGet(this.items, key, def as T) as T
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

  /** Merge a set of values at the top level (shallow). */
  merge(values: ConfigData): this {
    this.items = { ...this.items, ...values }
    return this
  }

  /** The entire config tree. */
  all(): ConfigData {
    return this.items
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

    if (value.length >= 2 && value[0] === '"' && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"')
    } else if (value.length >= 2 && value[0] === "'" && value.endsWith("'")) {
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
    case 'true':
      return true
    case 'false':
      return false
    case 'null':
    case '(null)':
      return null
    case 'empty':
    case '(empty)':
      return ''
  }

  if (raw !== '' && !Number.isNaN(Number(raw)) && /^-?\d+(\.\d+)?$/.test(raw)) {
    return Number(raw)
  }
  return raw
}
