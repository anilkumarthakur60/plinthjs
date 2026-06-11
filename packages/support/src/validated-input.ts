/**
 * `ValidatedInput` — the immutable wrapper around a validator's validated data, mirroring
 * Laravel's `Illuminate\Support\ValidatedInput`. Dot-paths work throughout (`input('user.name')`,
 * `only(['user.name'])`, …) and the instance iterates as `[key, value]` entries.
 */
import { Arr } from './arr'
import { Collection } from './collection'
import { dataGet, dataSet, isPlainObject } from './helpers'

import type { Thunkable } from './helpers'

/** A copy of `obj` without `key` (avoids `delete` with a dynamic key). */
function omitKey(obj: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([existing]) => existing !== key))
}

/** A copy of `target` with the dot-`path` removed; untouched branches are shared, not cloned. */
function forgetPath(target: Record<string, unknown>, path: string): Record<string, unknown> {
  const separator = path.indexOf('.')
  if (separator === -1) return omitKey(target, path)

  const head = path.slice(0, separator)
  const rest = path.slice(separator + 1)
  const nested = target[head]
  if (!isPlainObject(nested)) return { ...target }

  return { ...target, [head]: forgetPath(nested, rest) }
}

export class ValidatedInput implements Iterable<[string, unknown]> {
  /** The underlying validated input. */
  private readonly inputData: Record<string, unknown>

  constructor(input: Record<string, unknown> = {}) {
    this.inputData = { ...input }
  }

  /** The raw underlying input (a shallow copy). */
  all(): Record<string, unknown> {
    return { ...this.inputData }
  }

  /** A subset containing only the given dot-path keys (missing paths are skipped). */
  only(keys: string | readonly string[]): Record<string, unknown> {
    const list = typeof keys === 'string' ? [keys] : keys
    const results: Record<string, unknown> = {}
    for (const key of list) {
      const val = dataGet(this.inputData, key)
      if (val !== undefined) dataSet(results, key, val)
    }
    return results
  }

  /** A copy of the input with the given dot-path keys removed. */
  except(keys: string | readonly string[]): Record<string, unknown> {
    const list = typeof keys === 'string' ? [keys] : keys
    let results = this.all()
    for (const key of list) {
      results = forgetPath(results, key)
    }
    return results
  }

  /** A new instance with `items` merged over the validated input. */
  merge(items: Record<string, unknown>): ValidatedInput {
    return new ValidatedInput({ ...this.inputData, ...items })
  }

  /** Determine whether all of the given dot-path keys exist (a present `null` counts). */
  has(keys: string | readonly string[]): boolean {
    const list = typeof keys === 'string' ? [keys] : keys
    return list.every((key) => Arr.has(this.inputData, key))
  }

  /** Determine whether none of the given dot-path keys exist. */
  missing(keys: string | readonly string[]): boolean {
    return !this.has(keys)
  }

  /** The top-level keys of the input. */
  keys(): string[] {
    return Object.keys(this.inputData)
  }

  /** The value at the dot-path `key` (the whole record with no key), or `fallback`. */
  input(key?: string, fallback?: Thunkable<unknown>): unknown {
    if (key === undefined) return this.all()
    return dataGet(this.inputData, key, fallback)
  }

  /**
   * The value at `key` as a {@link Collection}: arrays become item collections, plain objects
   * become `[key, value]` entry collections, scalars are wrapped. With no key, collects the whole
   * input's entries.
   */
  collect(key?: string): Collection<unknown> {
    const target = key === undefined ? this.inputData : this.input(key)
    if (Array.isArray(target)) return new Collection(target as readonly unknown[])
    if (isPlainObject(target)) return new Collection<unknown>(Object.entries(target))
    return target === undefined ? new Collection<unknown>() : new Collection<unknown>([target])
  }

  /** Iterate the `[key, value]` entries of the input. */
  [Symbol.iterator](): Iterator<[string, unknown]> {
    return Object.entries(this.inputData)[Symbol.iterator]()
  }

  /** JSON representation — the raw input record (`JSON.stringify` calls this). */
  toJSON(): Record<string, unknown> {
    return this.all()
  }
}
