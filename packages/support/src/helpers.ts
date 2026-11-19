/**
 * Global helper functions
 * framework (and user code) leans on.
 */

/** A value, or a thunk producing it. */
export type Thunkable<T, A extends unknown[] = []> = T | ((...args: A) => T)

/**
 * Resolve a value that may be a plain value or a thunk. Mirrors the conventional `value()` helper:
 * a closure is invoked (with the given args) and its result returned; anything else is
 * returned as-is.
 */
export function value<T, A extends unknown[]>(val: Thunkable<T, A>, ...args: A): T {
  return typeof val === 'function' ? (val as (...args: A) => T)(...args) : val
}

/**
 * Call the given side effect with `subject`, then return `subject`. Mirrors the conventional `tap()`:
 * useful for fluent chains where you want to act on a value without breaking the chain.
 */
export function tap<T>(subject: T, callback?: (subject: T) => void): T {
  callback?.(subject)
  return subject
}

/**
 * Determine whether a value is "blank" - `null`, `undefined`, an empty/whitespace string,
 * an empty array/Map/Set, or an empty plain object. Mirrors the conventional `blank()` helper.
 */
export function blank(val: unknown): boolean {
  if (val === null || val === undefined) return true
  if (typeof val === 'string') return val.trim().length === 0
  if (Array.isArray(val)) return val.length === 0
  if (val instanceof Map || val instanceof Set) return val.size === 0
  if (typeof val === 'object') return Object.keys(val).length === 0
  return false
}

/** The inverse of {@link blank}. Mirrors the conventional `filled()` helper. */
export function filled(val: unknown): boolean {
  return !blank(val)
}

/**
 * Return the default when `val` is blank, otherwise `val`. The default may be a thunk.
 * Roughly the conventional `Arr::wrap`-adjacent ergonomics for "use this unless empty".
 */
export function whenBlank<T, D>(val: T, fallback: Thunkable<D, [T]>): T | D {
  return blank(val) ? value(fallback, val) : val
}

/** True for plain objects (object literals / `Object.create(null)`), not arrays/class instances. */
export function isPlainObject(val: unknown): val is Record<PropertyKey, unknown> {
  if (val === null || typeof val !== 'object') return false
  const proto: unknown = Object.getPrototypeOf(val)
  return proto === null || proto === Object.prototype
}

/** Split a dot-path (`"a.b.0.c"`) into segments. A `*` segment is a wildcard. */
function segments(path: string | readonly string[]): string[] {
  return typeof path === 'string' ? path.split('.') : [...path]
}

function readKey(target: unknown, key: string): unknown {
  if (target == null) return undefined
  if (Array.isArray(target)) {
    if (key === '*') return target
    const idx = Number(key)
    return Number.isInteger(idx) ? target[idx] : undefined
  }
  if (target instanceof Map) return target.get(key)
  if (typeof target === 'object') return (target as Record<string, unknown>)[key]
  return undefined
}

/**
 * Read a nested value by dot-path, with optional `*` wildcards that fan out over arrays.
 * Mirrors the conventional `data_get()`. Returns `def` (resolved if a thunk) when the path is missing.
 */
export function dataGet<D = undefined>(
  target: unknown,
  path: string | readonly string[],
  def?: Thunkable<D>,
): unknown {
  const parts = segments(path)
  let current: unknown = target

  for (let i = 0; i < parts.length; i++) {
    const key = parts[i]!
    if (key === '*') {
      if (!Array.isArray(current)) return value(def as Thunkable<D>)
      const items = current as unknown[]
      const rest = parts.slice(i + 1)
      return items.map((item) => (rest.length > 0 ? dataGet(item, rest) : item))
    }
    const next = readKey(current, key)
    if (next === undefined) return value(def as Thunkable<D>)
    current = next
  }
  return current
}

/**
 * Set a nested value by dot-path, creating intermediate objects as needed. Mutates and returns
 * `target`. When `overwrite` is false, an existing value is preserved. Mirrors `data_set()`.
 */
export function dataSet(
  target: Record<string, unknown>,
  path: string | readonly string[],
  val: unknown,
  overwrite = true,
): Record<string, unknown> {
  setAt(target, segments(path), val, overwrite)
  return target
}

/**
 * Recursive worker for {@link dataSet}. A `*` segment fans out over every element of an array (or
 * every value of an object) at that level instead of creating a literal `*` key; with nothing to
 * fan over, it is a no-op.
 */
function setAt(
  current: Record<string, unknown> | unknown[],
  parts: readonly string[],
  val: unknown,
  overwrite: boolean,
): void {
  const [key, ...rest] = parts as [string, ...string[]]
  const holder = current as Record<string, unknown>

  if (key === '*') {
    const keys = Array.isArray(current) ? current.map((_, i) => String(i)) : Object.keys(current)
    for (const k of keys) {
      if (rest.length === 0) {
        if (overwrite || holder[k] === undefined) holder[k] = val
      } else {
        const child = holder[k]
        if (child !== null && typeof child === 'object') {
          setAt(child as Record<string, unknown>, rest, val, overwrite)
        }
      }
    }
    return
  }

  if (rest.length === 0) {
    if (overwrite || !(key in holder)) holder[key] = val
    return
  }

  const existing = holder[key]
  if (!isPlainObject(existing) && !Array.isArray(existing)) {
    holder[key] = {}
  }
  setAt(holder[key] as Record<string, unknown>, rest, val, overwrite)
}

let idCounter = 0
/** A monotonically increasing id, unique within this process. Useful for ephemeral keys. */
export function uniqueId(prefix = ''): string {
  idCounter += 1
  return `${prefix}${idCounter}`
}
