/**
 * `Arr` — array & associative-object helpers, the Laravel `Illuminate\Support\Arr` equivalent.
 *
 * Where Laravel uses PHP associative arrays, Plinth splits the surface: list operations take JS
 * arrays; key/value ("associative") operations take plain objects. Dot-path access lives in
 * {@link dataGet}/{@link dataSet} (re-exported as `Arr.get`/`Arr.set`).
 */
import { dataGet, dataSet, isPlainObject, value } from './helpers'

import type { Thunkable } from './helpers'

type Dict<V = unknown> = Record<string, V>

export const Arr = {
  /** Wrap a value in an array (passing arrays through, treating `null`/`undefined` as empty). */
  wrap<T>(val: T | T[] | null | undefined): T[] {
    if (val === null || val === undefined) return []
    return Array.isArray(val) ? val : [val]
  },

  /** Get the first element (optionally the first matching a predicate), else `def`. */
  first<T, D = undefined>(
    arr: readonly T[],
    predicate?: (val: T, index: number) => boolean,
    def?: D,
  ): T | D {
    if (!predicate) return arr.length > 0 ? (arr[0] as T) : (value(def) as D)
    for (const [i, element] of arr.entries()) {
      if (predicate(element, i)) return element
    }
    return value(def) as D
  },

  /** Get the last element (optionally the last matching a predicate), else `def`. */
  last<T, D = undefined>(
    arr: readonly T[],
    predicate?: (val: T, index: number) => boolean,
    def?: D,
  ): T | D {
    if (!predicate) return arr.length > 0 ? (arr.at(-1) as T) : (value(def) as D)
    for (let i = arr.length - 1; i >= 0; i--) {
      if (predicate(arr[i] as T, i)) return arr[i] as T
    }
    return value(def) as D
  },

  /** Flatten a nested array up to `depth` levels (default: fully). */
  flatten<T>(arr: readonly unknown[], depth: number = Number.POSITIVE_INFINITY): T[] {
    const out: T[] = []
    for (const item of arr) {
      if (Array.isArray(item) && depth > 0) {
        out.push(...Arr.flatten<T>(item, depth - 1))
      } else {
        out.push(item as T)
      }
    }
    return out
  },

  /** Collapse an array of arrays into a single array (one level). */
  collapse<T>(arr: readonly T[][]): T[] {
    const out: T[] = []
    for (const inner of arr) out.push(...inner)
    return out
  },

  /** Pluck a column (and optionally key it) from an array of objects. Dot-paths supported. */
  pluck<T = unknown>(arr: readonly unknown[], val: string, key?: string): T[] | Dict<T> {
    if (key === undefined) {
      return arr.map((item) => dataGet(item, val) as T)
    }
    const out: Dict<T> = {}
    for (const item of arr) {
      out[String(dataGet(item, key))] = dataGet(item, val) as T
    }
    return out
  },

  /** Return only the given keys of an object. */
  only<T extends Dict, K extends keyof T>(obj: T, keys: readonly K[]): Pick<T, K> {
    const out = {} as Pick<T, K>
    for (const k of keys) {
      if (k in obj) out[k] = obj[k]
    }
    return out
  },

  /** Return all but the given keys of an object. */
  except<T extends Dict, K extends keyof T>(obj: T, keys: readonly K[]): Omit<T, K> {
    const excluded = new Set<keyof T>(keys)
    const out: Dict = {}
    for (const k of Object.keys(obj)) {
      if (!excluded.has(k)) out[k] = obj[k]
    }
    return out as Omit<T, K>
  },

  /** Filter by predicate, preserving nothing about keys (list in, list out). */
  where<T>(arr: readonly T[], predicate: (val: T, index: number) => boolean): T[] {
    return arr.filter((v, i) => predicate(v, i))
  },

  /** Drop `null`/`undefined` entries. */
  whereNotNull<T>(arr: readonly (T | null | undefined)[]): T[] {
    return arr.filter((v): v is T => v !== null && v !== undefined)
  },

  /** Split into chunks of `size` (last chunk may be shorter). */
  chunk<T>(arr: readonly T[], size: number): T[][] {
    if (size < 1) return []
    const out: T[][] = []
    for (let i = 0; i < arr.length; i += size) {
      out.push(arr.slice(i, i + size))
    }
    return out
  },

  /** Key an array of objects by a column (or a callback). Dot-paths supported for the string form. */
  keyBy<T>(arr: readonly T[], key: string | ((item: T) => string)): Dict<T> {
    const resolver = typeof key === 'function' ? key : (item: T) => String(dataGet(item, key))
    const out: Dict<T> = {}
    for (const item of arr) out[resolver(item)] = item
    return out
  },

  /** Group an array of objects by a column (or a callback). */
  groupBy<T>(arr: readonly T[], key: string | ((item: T) => string)): Dict<T[]> {
    const resolver = typeof key === 'function' ? key : (item: T) => String(dataGet(item, key))
    const out: Dict<T[]> = {}
    for (const item of arr) {
      const k = resolver(item)
      let bucket = out[k]
      if (!bucket) {
        bucket = []
        out[k] = bucket
      }
      bucket.push(item)
    }
    return out
  },

  /** Unique values, preserving first occurrence; optional key resolver for objects. */
  unique<T>(arr: readonly T[], key?: string | ((item: T) => unknown)): T[] {
    const seen = new Set<unknown>()
    const resolver =
      key === undefined
        ? (item: T) => item
        : typeof key === 'function'
          ? key
          : (item: T) => dataGet(item, key)
    const out: T[] = []
    for (const item of arr) {
      const id = resolver(item)
      if (!seen.has(id)) {
        seen.add(id)
        out.push(item)
      }
    }
    return out
  },

  /** Shuffle a copy of the array. Pass an `rng` (0..1) for deterministic shuffles in tests. */
  shuffle<T>(arr: readonly T[], rng: () => number = Math.random): T[] {
    const out = [...arr]
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1))
      ;[out[i], out[j]] = [out[j] as T, out[i] as T]
    }
    return out
  },

  /** Read a nested value by dot-path. See {@link dataGet}. */
  get(target: unknown, path: string | readonly string[], def?: Thunkable<unknown>): unknown {
    return dataGet(target, path, def)
  },

  /** Set a nested value by dot-path. See {@link dataSet}. */
  set(
    target: Record<string, unknown>,
    path: string | readonly string[],
    val: unknown,
    overwrite?: boolean,
  ): Record<string, unknown> {
    return overwrite === undefined
      ? dataSet(target, path, val)
      : dataSet(target, path, val, overwrite)
  },

  /** True if the dot-path exists in the target. */
  has(target: unknown, path: string): boolean {
    const sentinel = Symbol('missing')
    return dataGet(target, path, () => sentinel) !== sentinel
  },

  /** True for arrays and plain objects (the "array-like" things Laravel's `Arr` accepts). */
  accessible(val: unknown): boolean {
    return Array.isArray(val) || isPlainObject(val)
  },
} as const
