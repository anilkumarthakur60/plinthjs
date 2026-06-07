/**
 * `Collection` — the fluent, chainable wrapper over an array, mirroring Laravel's
 * `Illuminate\Support\Collection`. List-backed (the common case in JS); keyed operations like
 * {@link Collection.keyBy}/{@link Collection.groupBy} return plain objects.
 *
 * The lazy (`LazyCollection`) variant and the full long-tail of methods land in later Tier-1
 * passes; this is the high-frequency core, fully tested.
 */
import { Arr } from './arr'
import { dataGet, value } from './helpers'

type KeySelector<T> = string | ((item: T, index: number) => unknown)

function resolve<T>(item: T, index: number, key: KeySelector<T>): unknown {
  return typeof key === 'function' ? key(item, index) : dataGet(item, key)
}

/** Sentinel marking "no value argument supplied" to {@link Collection.where}. */
const WHERE_ANY = Symbol('where.any')

export class Collection<T> implements Iterable<T> {
  private readonly items: T[]

  constructor(items: Iterable<T> = []) {
    this.items = [...items]
  }

  /** Create a collection from an iterable (or a single value, wrapped). */
  static make<T>(items?: Iterable<T>): Collection<T> {
    return new Collection<T>(items)
  }

  [Symbol.iterator](): Iterator<T> {
    return this.items[Symbol.iterator]()
  }

  /** The underlying array (a copy). */
  all(): T[] {
    return [...this.items]
  }

  toArray(): T[] {
    return this.all()
  }

  count(): number {
    return this.items.length
  }

  isEmpty(): boolean {
    return this.items.length === 0
  }

  isNotEmpty(): boolean {
    return this.items.length > 0
  }

  first<D = undefined>(predicate?: (val: T, i: number) => boolean, def?: D): T | D {
    return Arr.first(this.items, predicate, def)
  }

  last<D = undefined>(predicate?: (val: T, i: number) => boolean, def?: D): T | D {
    return Arr.last(this.items, predicate, def)
  }

  /** Element at `index` (negative counts from the end), else `def`. */
  get<D = undefined>(index: number, def?: D): T | D {
    const i = index < 0 ? this.items.length + index : index
    return i >= 0 && i < this.items.length ? (this.items[i] as T) : (value(def) as D)
  }

  push(...values: T[]): Collection<T> {
    return new Collection([...this.items, ...values])
  }

  prepend(...values: T[]): Collection<T> {
    return new Collection([...values, ...this.items])
  }

  concat(other: Iterable<T>): Collection<T> {
    return new Collection([...this.items, ...other])
  }

  map<U>(fn: (val: T, i: number) => U): Collection<U> {
    return new Collection(this.items.map((val, i) => fn(val, i)))
  }

  flatMap<U>(fn: (val: T, i: number) => U | U[]): Collection<U> {
    return new Collection(this.items.flatMap((v, i) => fn(v, i)))
  }

  filter(predicate: (val: T, i: number) => boolean = Boolean): Collection<T> {
    return new Collection(this.items.filter((val, i) => predicate(val, i)))
  }

  reject(predicate: (val: T, i: number) => boolean): Collection<T> {
    return new Collection(this.items.filter((v, i) => !predicate(v, i)))
  }

  /** Keep items where the dot-path `key` strictly equals `val` (or is truthy if `val` omitted). */
  where(key: string, val: unknown = WHERE_ANY): Collection<T> {
    if (val === WHERE_ANY) {
      return new Collection(this.items.filter((item) => Boolean(dataGet(item, key))))
    }
    return new Collection(this.items.filter((item) => dataGet(item, key) === val))
  }

  whereIn(key: string, vals: readonly unknown[]): Collection<T> {
    const set = new Set(vals)
    return new Collection(this.items.filter((item) => set.has(dataGet(item, key))))
  }

  whereNotNull(key?: string): Collection<T> {
    return new Collection(this.items.filter((item) => (key ? dataGet(item, key) : item) != null))
  }

  pluck<V = unknown>(val: string, key?: string): Collection<V> | Record<string, V> {
    return key === undefined
      ? new Collection(Arr.pluck<V>(this.items, val) as V[])
      : (Arr.pluck<V>(this.items, val, key) as Record<string, V>)
  }

  keyBy(key: KeySelector<T>): Record<string, T> {
    return Arr.keyBy(this.items, typeof key === 'function' ? (i) => String(key(i, 0)) : key)
  }

  groupBy(key: KeySelector<T>): Record<string, T[]> {
    return Arr.groupBy(this.items, typeof key === 'function' ? (i) => String(key(i, 0)) : key)
  }

  unique(key?: KeySelector<T>): Collection<T> {
    if (key === undefined) return new Collection(Arr.unique(this.items))
    const seen = new Set<unknown>()
    const out: T[] = []
    for (const [i, item] of this.items.entries()) {
      const id = resolve(item, i, key)
      if (!seen.has(id)) {
        seen.add(id)
        out.push(item)
      }
    }
    return new Collection(out)
  }

  values(): Collection<T> {
    return new Collection([...this.items])
  }

  reverse(): Collection<T> {
    // eslint-disable-next-line unicorn/no-array-reverse -- in-place reverse of a throwaway copy; toReversed() needs ES2023, above target lib.
    return new Collection([...this.items].reverse())
  }

  sort(compare?: (a: T, b: T) => number): Collection<T> {
    const out = [...this.items]
    out.sort(compare ?? defaultCompare)
    return new Collection(out)
  }

  sortBy(key: KeySelector<T>, desc = false): Collection<T> {
    const out = [...this.items]
    out.sort((a, b) => {
      const av = resolve(a, 0, key)
      const bv = resolve(b, 0, key)
      const cmp = defaultCompare(av as T, bv as T)
      return desc ? -cmp : cmp
    })
    return new Collection(out)
  }

  sortByDesc(key: KeySelector<T>): Collection<T> {
    return this.sortBy(key, true)
  }

  take(limit: number): Collection<T> {
    return new Collection(limit < 0 ? this.items.slice(limit) : this.items.slice(0, limit))
  }

  skip(count: number): Collection<T> {
    return new Collection(this.items.slice(count))
  }

  slice(start: number, end?: number): Collection<T> {
    return new Collection(this.items.slice(start, end))
  }

  chunk(size: number): Collection<T[]> {
    return new Collection(Arr.chunk(this.items, size))
  }

  flatten(depth?: number): Collection<unknown> {
    return new Collection(Arr.flatten(this.items, depth))
  }

  each(fn: (val: T, i: number) => undefined | false): this {
    for (let i = 0; i < this.items.length; i++) {
      if (fn(this.items[i] as T, i) === false) break
    }
    return this
  }

  /** Run a side effect with the whole collection; return the collection. */
  tap(fn: (c: this) => void): this {
    fn(this)
    return this
  }

  /** Pass the collection to a callback and return its result. */
  pipe<U>(fn: (c: this) => U): U {
    return fn(this)
  }

  reduce<U>(fn: (carry: U, val: T, i: number) => U, initial: U): U {
    return this.items.reduce((carry, val, i) => fn(carry, val, i), initial)
  }

  sum(key?: KeySelector<T>): number {
    return this.items.reduce<number>((carry, item, i) => {
      const v = key === undefined ? item : resolve(item, i, key)
      return carry + Number(v)
    }, 0)
  }

  avg(key?: KeySelector<T>): number | undefined {
    return this.items.length > 0 ? this.sum(key) / this.items.length : undefined
  }

  min(key?: KeySelector<T>): number | undefined {
    if (this.items.length === 0) return undefined
    return Math.min(...this.items.map((v, i) => Number(key === undefined ? v : resolve(v, i, key))))
  }

  max(key?: KeySelector<T>): number | undefined {
    if (this.items.length === 0) return undefined
    return Math.max(...this.items.map((v, i) => Number(key === undefined ? v : resolve(v, i, key))))
  }

  contains(predicate: T | ((val: T, i: number) => boolean)): boolean {
    if (typeof predicate === 'function') {
      return this.items.some((v, i) => (predicate as (val: T, i: number) => boolean)(v, i))
    }
    return this.items.includes(predicate)
  }

  every(predicate: (val: T, i: number) => boolean): boolean {
    return this.items.every((val, i) => predicate(val, i))
  }

  some(predicate: (val: T, i: number) => boolean): boolean {
    return this.items.some((val, i) => predicate(val, i))
  }

  /** Split into `[passing, failing]` by a predicate. */
  partition(predicate: (val: T, i: number) => boolean): [Collection<T>, Collection<T>] {
    const pass: T[] = []
    const fail: T[] = []
    for (let i = 0; i < this.items.length; i++) {
      const v = this.items[i] as T
      ;(predicate(v, i) ? pass : fail).push(v)
    }
    return [new Collection(pass), new Collection(fail)]
  }

  diff(other: Iterable<T>): Collection<T> {
    const set = new Set(other)
    return new Collection(this.items.filter((v) => !set.has(v)))
  }

  intersect(other: Iterable<T>): Collection<T> {
    const set = new Set(other)
    return new Collection(this.items.filter((v) => set.has(v)))
  }

  random(rng?: () => number): T | undefined {
    if (this.items.length === 0) return undefined
    return Arr.shuffle(this.items, rng)[0]
  }

  shuffle(rng?: () => number): Collection<T> {
    return new Collection(Arr.shuffle(this.items, rng))
  }

  join(glue = ', ', finalGlue?: string): string {
    const parts = this.items.map(String)
    if (finalGlue === undefined || parts.length <= 1) return parts.join(glue)
    return parts.slice(0, -1).join(glue) + finalGlue + parts.at(-1)!
  }

  /** Apply `then` when `condition` is truthy, else `otherwise` if given. */
  when(
    condition: unknown,
    then: (c: this) => Collection<T>,
    otherwise?: (c: this) => Collection<T>,
  ): Collection<T> {
    if (condition) return then(this)
    return otherwise ? otherwise(this) : this
  }

  unless(
    condition: unknown,
    then: (c: this) => Collection<T>,
    otherwise?: (c: this) => Collection<T>,
  ): Collection<T> {
    return this.when(!condition, then, otherwise)
  }

  whenEmpty(then: (c: this) => Collection<T>): Collection<T> {
    return this.isEmpty() ? then(this) : this
  }

  whenNotEmpty(then: (c: this) => Collection<T>): Collection<T> {
    return this.isNotEmpty() ? then(this) : this
  }

  toJSON(): T[] {
    return this.all()
  }
}

function defaultCompare<T>(a: T, b: T): number {
  if (a === b) return 0
  if (a === null || a === undefined) return -1
  if (b === null || b === undefined) return 1
  return a < b ? -1 : 1
}

/** Convenience constructor mirroring Laravel's global `collect()`. */
export function collect<T>(items?: Iterable<T>): Collection<T> {
  return new Collection<T>(items)
}
