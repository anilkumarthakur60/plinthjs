/**
 * `Fluent<T>` — a fluent attribute bag, mirroring Laravel's `Illuminate\Support\Fluent`.
 *
 * TypeScript has no `__get` magic, so attributes are read with {@link Fluent.get} (dot-path aware)
 * or {@link Fluent.value} (top-level only) instead of property access; create instances via
 * `Fluent.make({...})` or `new Fluent({...})`.
 */
import { Collection } from './collection'
import { dataGet, dataSet, isPlainObject, value as resolve } from './helpers'

import type { Thunkable } from './helpers'

/** Coerce any value into a `Fluent`-shaped attribute record (PHP's `(array)` cast, roughly). */
function toAttributes(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return {}
  if (isPlainObject(val)) return { ...val }
  if (Array.isArray(val)) {
    const list = val as readonly unknown[]
    return Object.fromEntries(list.map((item, index) => [String(index), item]))
  }
  return { 0: val }
}

export class Fluent<T = unknown> implements Iterable<[string, T]> {
  /** All of the attributes set on the fluent instance. */
  private readonly attributes: Record<string, T> = {}

  constructor(attributes: Record<string, T> = {}) {
    this.fill(attributes)
  }

  /** Create a new fluent instance (Laravel's `Fluent::make`). */
  static make<U = unknown>(attributes: Record<string, U> = {}): Fluent<U> {
    return new Fluent(attributes)
  }

  /** Get an attribute using "dot" notation, falling back to `fallback` (resolved if a thunk). */
  get(key: string, fallback?: Thunkable<unknown>): unknown {
    return dataGet(this.attributes, key, fallback)
  }

  /** Set an attribute using "dot" notation. */
  set(key: string, val: T): this {
    dataSet(this.attributes, key, val)
    return this
  }

  /** Fill the instance with an attribute record (existing keys are overwritten). */
  fill(attributes: Record<string, T>): this {
    for (const [key, val] of Object.entries(attributes)) {
      this.attributes[key] = val
    }
    return this
  }

  /** Get a top-level attribute by exact key (no dot-path), falling back to `fallback`. */
  value(key: string, fallback?: Thunkable<unknown>): unknown {
    if (Object.hasOwn(this.attributes, key)) {
      return this.attributes[key]
    }
    return resolve(fallback)
  }

  /** Get the value of the given key as a new nested `Fluent` instance. */
  scope(key: string, fallback?: Thunkable<unknown>): Fluent {
    return new Fluent(toAttributes(this.get(key, fallback)))
  }

  /** All attributes — or, given dot-path keys, a nested subset containing just those paths. */
  all(): Record<string, T>
  all(keys: readonly string[]): Record<string, unknown>
  all(keys?: readonly string[]): Record<string, unknown> {
    if (keys === undefined || keys.length === 0) {
      return { ...this.attributes }
    }

    const results: Record<string, unknown> = {}
    for (const key of keys) {
      const val = dataGet(this.attributes, key)
      if (val !== undefined) dataSet(results, key, val)
    }
    return results
  }

  /** The raw attribute record (a copy). */
  getAttributes(): Record<string, T> {
    return { ...this.attributes }
  }

  /** JSON representation — the attribute record (`JSON.stringify` calls this). */
  toJSON(): Record<string, T> {
    return { ...this.attributes }
  }

  /** The attribute at `key` as a string (`''` default; objects fall back rather than stringify). */
  string(key: string, fallback = ''): string {
    const val = this.get(key)
    if (typeof val === 'string') return val
    if (typeof val === 'number' || typeof val === 'boolean') return String(val)
    return fallback
  }

  /** The attribute at `key` as a truncated integer (parsing numeric strings, like PHP `intval`). */
  integer(key: string, fallback = 0): number {
    const val = this.get(key)
    if (typeof val === 'number') return Number.isFinite(val) ? Math.trunc(val) : fallback
    if (typeof val === 'boolean') return val ? 1 : 0
    if (typeof val === 'string') {
      const parsed = Number.parseInt(val, 10)
      return Number.isNaN(parsed) ? fallback : parsed
    }
    return fallback
  }

  /** The attribute at `key` as a float (parsing numeric strings, like PHP `floatval`). */
  float(key: string, fallback = 0): number {
    const val = this.get(key)
    if (typeof val === 'number') return Number.isFinite(val) ? val : fallback
    if (typeof val === 'string') {
      const parsed = Number.parseFloat(val)
      return Number.isNaN(parsed) ? fallback : parsed
    }
    return fallback
  }

  /** The attribute at `key` as a boolean, with PHP `filter_var` semantics ('1', 'true', 'on', 'yes'). */
  boolean(key: string, fallback = false): boolean {
    const val = this.get(key)
    if (typeof val === 'boolean') return val
    if (typeof val === 'number') {
      if (val === 1) return true
      if (val === 0) return false
      return fallback
    }
    if (typeof val === 'string') {
      const normalized = val.trim().toLowerCase()
      if (['1', 'true', 'on', 'yes'].includes(normalized)) return true
      if (['0', 'false', 'off', 'no', ''].includes(normalized)) return false
      return fallback
    }
    return fallback
  }

  /** The attribute at `key` as an array (missing → `[]`, scalar → wrapped, array → copied). */
  array(key: string): unknown[] {
    const val = this.get(key)
    if (val === undefined || val === null) return []
    if (Array.isArray(val)) return [...(val as readonly unknown[])]
    return [val]
  }

  /**
   * The attribute at `key` as a {@link Collection} — or, with no key, a collection of the
   * `[key, value]` attribute entries.
   */
  collect(key?: string): Collection<unknown> {
    if (key === undefined) {
      return new Collection<unknown>(Object.entries(this.attributes))
    }
    return new Collection(this.array(key))
  }

  /** Determine whether the instance has no attributes. */
  isEmpty(): boolean {
    return Object.keys(this.attributes).length === 0
  }

  /** Determine whether the instance has any attributes. */
  isNotEmpty(): boolean {
    return !this.isEmpty()
  }

  /** Iterate the `[key, value]` attribute entries. */
  [Symbol.iterator](): Iterator<[string, T]> {
    return Object.entries(this.attributes)[Symbol.iterator]()
  }
}
