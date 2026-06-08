/**
 * `Collection` — the fluent, chainable wrapper over an array, mirroring Laravel's
 * `Illuminate\Support\Collection`. List-backed (the common case in JS); keyed operations like
 * {@link Collection.keyBy}/{@link Collection.groupBy} return plain objects.
 *
 * The lazy (`LazyCollection`) variant and the full long-tail of methods land in later Tier-1
 * passes; this is the high-frequency core, fully tested.
 */
import { Arr } from './arr'
import { dataGet, dataSet, isPlainObject, value } from './helpers'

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

  /** Build a collection by calling `fn` for `1..count` (the Laravel `Collection::times`). */
  static times<U>(count: number, fn: (n: number) => U): Collection<U> {
    const out: U[] = []
    for (let n = 1; n <= count; n += 1) out.push(fn(n))
    return new Collection(out)
  }

  /** Wrap a value in a collection; arrays/iterables (but not strings) pass through (`Collection::wrap`). */
  static wrap<U>(items: U | Iterable<U>): Collection<U> {
    if (items === null || items === undefined) return new Collection<U>()
    if (typeof items === 'object' && Symbol.iterator in items) {
      return new Collection<U>(items)
    }
    return new Collection<U>([items])
  }

  /** An inclusive numeric range, ascending or descending (the Laravel `Collection::range`). */
  static range(start: number, end: number): Collection<number> {
    const out: number[] = []
    if (start <= end) for (let n = start; n <= end; n += 1) out.push(n)
    else for (let n = start; n >= end; n -= 1) out.push(n)
    return new Collection(out)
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

  // --- Long-tail (Tier-1 pass 2) ------------------------------------------

  /** The integer keys (indices) of the list (the Laravel `keys`). */
  keys(): Collection<number> {
    return new Collection(this.items.map((_item, i) => i))
  }

  /** Map each item to a `[key, value]` pair, returning a keyed object (the Laravel `mapWithKeys`). */
  mapWithKeys<V>(fn: (val: T, i: number) => readonly [string | number, V]): Record<string, V> {
    const out: Record<string, V> = {}
    for (const [i, item] of this.items.entries()) {
      const [key, val] = fn(item, i)
      out[String(key)] = val
    }
    return out
  }

  /** The first item whose dot-path `key` equals `val` (or is truthy when omitted), else `undefined`. */
  firstWhere(key: string, val: unknown = WHERE_ANY): T | undefined {
    return this.items.find((item) =>
      val === WHERE_ANY ? Boolean(dataGet(item, key)) : dataGet(item, key) === val,
    )
  }

  whereNotIn(key: string, vals: readonly unknown[]): Collection<T> {
    const set = new Set(vals)
    return new Collection(this.items.filter((item) => !set.has(dataGet(item, key))))
  }

  whereBetween(key: string, [min, max]: readonly [number, number]): Collection<T> {
    return new Collection(
      this.items.filter((item) => {
        const v = Number(dataGet(item, key))
        return v >= min && v <= max
      }),
    )
  }

  /** Count occurrences keyed by value (or by a selector) — the Laravel `countBy`. */
  countBy(key?: KeySelector<T>): Record<string, number> {
    const counts: Record<string, number> = {}
    for (const [i, item] of this.items.entries()) {
      const id = asKey(key === undefined ? item : resolve(item, i, key))
      counts[id] = (counts[id] ?? 0) + 1
    }
    return counts
  }

  /** Flatten one level of nested arrays (the Laravel `collapse`). */
  collapse(): Collection<unknown> {
    return new Collection(Arr.flatten(this.items, 1))
  }

  /** Every `step`-th item, starting at `offset` (the Laravel `nth`). */
  nth(step: number, offset = 0): Collection<T> {
    const out: T[] = []
    for (let i = offset; i < this.items.length; i += step) out.push(this.items[i] as T)
    return new Collection(out)
  }

  /** The single matching item; throws unless exactly one matches (the Laravel `sole`). */
  sole(predicate?: (val: T, i: number) => boolean): T {
    const matched =
      predicate === undefined ? this.items : this.items.filter((v, i) => predicate(v, i))
    if (matched.length === 0) throw new Error('Collection.sole(): no matching items.')
    if (matched.length > 1) throw new Error(`Collection.sole(): ${matched.length} items matched.`)
    return matched[0] as T
  }

  /** Whether the collection holds exactly one item (the Laravel `containsOneItem`). */
  containsOneItem(): boolean {
    return this.items.length === 1
  }

  /** Construct an instance of `ctor` from each item (the Laravel `mapInto`). */
  mapInto<U>(ctor: new (item: T) => U): Collection<U> {
    return new Collection(this.items.map((item) => new ctor(item)))
  }

  /** Keep only items that are instances of `ctor` (the Laravel `whereInstanceOf`). */
  whereInstanceOf<U>(ctor: abstract new (...args: never[]) => U): Collection<U> {
    return new Collection(this.items.filter((item) => item instanceof ctor) as unknown as U[])
  }

  takeWhile(predicate: (val: T, i: number) => boolean): Collection<T> {
    const out: T[] = []
    for (const [i, item] of this.items.entries()) {
      if (!predicate(item, i)) break
      out.push(item)
    }
    return new Collection(out)
  }

  takeUntil(predicate: (val: T, i: number) => boolean): Collection<T> {
    return this.takeWhile((v, i) => !predicate(v, i))
  }

  skipWhile(predicate: (val: T, i: number) => boolean): Collection<T> {
    let i = 0
    while (i < this.items.length && predicate(this.items[i] as T, i)) i += 1
    return new Collection(this.items.slice(i))
  }

  skipUntil(predicate: (val: T, i: number) => boolean): Collection<T> {
    return this.skipWhile((v, i) => !predicate(v, i))
  }

  /** Items that appear more than once, by value or by a selector (the Laravel `duplicates`). */
  duplicates(key?: KeySelector<T>): Collection<T> {
    const seen = new Set<unknown>()
    const dupes: T[] = []
    for (const [i, item] of this.items.entries()) {
      const id = key === undefined ? item : resolve(item, i, key)
      if (seen.has(id)) dupes.push(item)
      else seen.add(id)
    }
    return new Collection(dupes)
  }

  // --- Long-tail (Tier-1 pass 3) ------------------------------------------

  /** True if `value` is present by strict (`===`) equality (the Laravel `containsStrict`). */
  containsStrict(value: T): boolean {
    return this.items.includes(value)
  }

  /** True if no item satisfies the predicate / equals the value (the Laravel `doesntContain`). */
  doesntContain(predicate: T | ((val: T, i: number) => boolean)): boolean {
    return !this.contains(predicate)
  }

  /** Keep items where the dot-path `key` strictly equals `val` (alias of {@link where}). */
  whereStrict(key: string, val: unknown): Collection<T> {
    return new Collection(this.items.filter((item) => dataGet(item, key) === val))
  }

  /** Keep items where the dot-path `key`'s value is strictly one of `vals` (the Laravel `whereInStrict`). */
  whereInStrict(key: string, vals: readonly unknown[]): Collection<T> {
    return new Collection(this.items.filter((item) => vals.includes(dataGet(item, key))))
  }

  /** Keep items where the dot-path `key`'s value is strictly NOT one of `vals` (the Laravel `whereNotInStrict`). */
  whereNotInStrict(key: string, vals: readonly unknown[]): Collection<T> {
    return new Collection(this.items.filter((item) => !vals.includes(dataGet(item, key))))
  }

  /** Keep items whose dot-path `key` is `null`/`undefined` (or the item itself if omitted). */
  whereNull(key?: string): Collection<T> {
    return new Collection(
      this.items.filter((item) => (key === undefined ? item : dataGet(item, key)) == null),
    )
  }

  /** Keep items whose dot-path `key` is outside `[min, max]` (the Laravel `whereNotBetween`). */
  whereNotBetween(key: string, [min, max]: readonly [number, number]): Collection<T> {
    return new Collection(
      this.items.filter((item) => {
        const v = Number(dataGet(item, key))
        return v < min || v > max
      }),
    )
  }

  /** Unique items by strict (`===`) identity (the Laravel `uniqueStrict`). */
  uniqueStrict(key?: KeySelector<T>): Collection<T> {
    return this.unique(key)
  }

  /** Search for a value (or first item matching a predicate); returns its index or `false`. */
  search(target: T | ((val: T, i: number) => boolean), strict?: boolean): number | false {
    for (const [i, item] of this.items.entries()) {
      if (typeof target === 'function') {
        if ((target as (val: T, i: number) => boolean)(item, i)) return i
      } else if ((strict ?? false) ? item === target : item == target) {
        return i
      }
    }
    return false
  }

  /** The value at dot-path `key` of the first item, else `def` (the Laravel `value`). */
  value(key: string, def?: unknown): unknown {
    const first = this.items[0]
    if (first === undefined) return value(def)
    return dataGet(first, key, () => value(def))
  }

  /** Combine this collection's items (as keys) with `values` (the Laravel `combine`). */
  combine<V>(values: Iterable<V>): Record<string, V> {
    const vals = [...values]
    const out: Record<string, V> = {}
    for (const [i, key] of this.items.entries()) {
      if (i < vals.length) out[String(key)] = vals[i] as V
    }
    return out
  }

  /** Flip values and indices: `{ value: index }` (the Laravel `flip`). */
  flip(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const [i, item] of this.items.entries()) out[String(item)] = i
    return out
  }

  /** Cartesian product of this collection with the given lists (the Laravel `crossJoin`). */
  crossJoin(...lists: Iterable<unknown>[]): Collection<unknown[]> {
    let result: unknown[][] = this.items.map((item) => [item])
    for (const list of lists) {
      const next: unknown[][] = []
      const others = [...list]
      for (const row of result) {
        for (const item of others) next.push([...row, item])
      }
      result = next
    }
    return new Collection(result)
  }

  /** Zip this collection with one or more iterables into tuples (the Laravel `zip`). */
  zip(...lists: Iterable<unknown>[]): Collection<unknown[]> {
    const others = lists.map((l) => [...l])
    return new Collection(this.items.map((item, i) => [item, ...others.map((o) => o[i])]))
  }

  /** Flatten an object-of-objects (or this collection's single object item) to dot-keyed pairs. */
  dot(): Record<string, unknown> {
    return dotFlatten(this.items.length === 1 ? this.items[0] : this.items)
  }

  /** Expand dot-keyed entries of this collection's single object item back into nested form. */
  undot(): Record<string, unknown> {
    const source = (this.items.length === 1 ? this.items[0] : this.items) as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(source)) dataSet(out, key, source[key])
    return out
  }

  /** Run a side effect over each item, spreading array items as arguments (the Laravel `eachSpread`). */
  eachSpread(fn: (...args: unknown[]) => undefined | false): this {
    for (const [i, item] of this.items.entries()) {
      const args = Array.isArray(item) ? [...item, i] : [item, i]
      if (fn(...args) === false) break
    }
    return this
  }

  /** Map over items, spreading each array item as arguments (the Laravel `mapSpread`). */
  mapSpread<U>(fn: (...args: unknown[]) => U): Collection<U> {
    return new Collection(
      this.items.map((item, i) => (Array.isArray(item) ? fn(...item, i) : fn(item, i))),
    )
  }

  /** Map items to `[group, value]` pairs, grouping values under each group (the Laravel `mapToGroups`). */
  mapToGroups<V>(fn: (val: T, i: number) => readonly [string | number, V]): Record<string, V[]> {
    const out: Record<string, V[]> = {}
    for (const [i, item] of this.items.entries()) {
      const [key, val] = fn(item, i)
      const k = String(key)
      let bucket = out[k]
      if (!bucket) {
        bucket = []
        out[k] = bucket
      }
      bucket.push(val)
    }
    return out
  }

  /** All but the items at the given integer index keys (the Laravel `except`). */
  except(keys: Iterable<number>): Collection<T> {
    const drop = new Set(keys)
    return new Collection(this.items.filter((_item, i) => !drop.has(i)))
  }

  /** Only the items at the given integer index keys, in original order (the Laravel `only`). */
  only(keys: Iterable<number>): Collection<T> {
    const keep = new Set(keys)
    return new Collection(this.items.filter((_item, i) => keep.has(i)))
  }

  /** True if every given integer index exists (the Laravel `has`). */
  has(...keys: number[]): boolean {
    return keys.every((k) => k >= 0 && k < this.items.length)
  }

  /** True if any given integer index exists (the Laravel `hasAny`). */
  hasAny(...keys: number[]): boolean {
    return keys.some((k) => k >= 0 && k < this.items.length)
  }

  /** Join items by `glue`, optionally plucking a column first (the Laravel `implode`). */
  implode(glueOrKey: string, glue?: string): string {
    if (glue === undefined) return this.items.map(String).join(glueOrKey)
    return this.items.map((item) => String(dataGet(item, glueOrKey))).join(glue)
  }

  /** A slice for page `page` of `perPage` items (the Laravel `forPage`). */
  forPage(page: number, perPage: number): Collection<T> {
    const start = Math.max(page - 1, 0) * perPage
    return new Collection(this.items.slice(start, start + perPage))
  }

  /** The first item, or throw when empty / no match (the Laravel `firstOrFail`). */
  firstOrFail(predicate?: (val: T, i: number) => boolean): T {
    for (const [i, item] of this.items.entries()) {
      if (predicate === undefined || predicate(item, i)) return item
    }
    throw new Error('Collection.firstOrFail(): no matching items.')
  }

  /** The median of the items (or of a plucked column), or `undefined` when empty. */
  median(key?: KeySelector<T>): number | undefined {
    const nums = this.items
      .map((item, i) => Number(key === undefined ? item : resolve(item, i, key)))
      .filter((n) => !Number.isNaN(n))
    if (nums.length === 0) return undefined
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted is ES2023, above target lib.
    const sorted = [...nums].sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!
  }

  /** The most frequent value(s) (or of a plucked column), or `undefined` when empty. */
  mode(key?: KeySelector<T>): number[] | undefined {
    if (this.items.length === 0) return undefined
    const counts = new Map<number, number>()
    for (const [i, item] of this.items.entries()) {
      const n = Number(key === undefined ? item : resolve(item, i, key))
      counts.set(n, (counts.get(n) ?? 0) + 1)
    }
    const highest = Math.max(...counts.values())
    const modes: number[] = []
    for (const [n, c] of counts) if (c === highest) modes.push(n)
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted is ES2023, above target lib.
    return [...modes].sort((a, b) => a - b)
  }

  /** The percentage of items satisfying the predicate (the Laravel `percentage`). */
  percentage(predicate: (val: T, i: number) => boolean, precision?: number): number | undefined {
    if (this.items.length === 0) return undefined
    const matched = this.items.filter((v, i) => predicate(v, i)).length
    const factor = 10 ** (precision ?? 2)
    return Math.round((matched / this.items.length) * 100 * factor) / factor
  }

  /** Append all items from the given iterable (list-backed `merge` — the Laravel `merge`). */
  merge(items: Iterable<T>): Collection<T> {
    return new Collection([...this.items, ...items])
  }

  /** Recursively merge object items by index (the Laravel `mergeRecursive`). */
  mergeRecursive(items: Iterable<T>): Collection<unknown> {
    const other = [...items]
    const length = Math.max(this.items.length, other.length)
    const out: unknown[] = []
    for (let i = 0; i < length; i += 1) {
      if (i >= this.items.length) out.push(other[i])
      else if (i >= other.length) out.push(this.items[i])
      else out.push(mergeRecursiveValue(this.items[i], other[i]))
    }
    return new Collection(out)
  }

  /** Replace items at the given integer index keys with new values (the Laravel `replace`). */
  replace(items: Iterable<T>): Collection<T> {
    const replacements = [...items]
    return new Collection(
      this.items.map((item, i) => (i < replacements.length ? (replacements[i] as T) : item)),
    )
  }

  /** Recursively replace object items by index (the Laravel `replaceRecursive`). */
  replaceRecursive(items: Iterable<T>): Collection<unknown> {
    const other = [...items]
    return new Collection(
      this.items.map((item, i) => (i < other.length ? mergeRecursiveValue(item, other[i]) : item)),
    )
  }

  /** Items from this collection plus any from `items` at indices beyond its length (the Laravel `union`). */
  union(items: Iterable<T>): Collection<T> {
    const other = [...items]
    return new Collection([...this.items, ...other.slice(this.items.length)])
  }

  /** Repeat the collection `times` times (the Laravel `multiply`). */
  multiply(times: number): Collection<T> {
    const out: T[] = []
    for (let n = 0; n < times; n += 1) out.push(...this.items)
    return new Collection(out)
  }

  /** Pad to `size` with `value`; negative `size` pads on the left (the Laravel `pad`). */
  pad(size: number, value: T): Collection<T> {
    const need = Math.abs(size) - this.items.length
    if (need <= 0) return new Collection([...this.items])
    const filler = Array.from({ length: need }, () => value)
    return new Collection(size < 0 ? [...filler, ...this.items] : [...this.items, ...filler])
  }

  /** Fixed-size windows over the items, advancing by `step` (the Laravel `sliding`). */
  sliding(size: number, step?: number): Collection<Collection<T>> {
    const out: Collection<T>[] = []
    for (let i = 0; i + size <= this.items.length; i += Math.max(step ?? 1, 1)) {
      out.push(new Collection(this.items.slice(i, i + size)))
    }
    return new Collection(out)
  }

  /** Split into at most `groups` roughly-equal chunks (the Laravel `split`). */
  split(groups: number): Collection<Collection<T>> {
    if (groups < 1 || this.items.length === 0) return new Collection<Collection<T>>([])
    const size = Math.floor(this.items.length / groups)
    const remainder = this.items.length % groups
    const out: Collection<T>[] = []
    let start = 0
    for (let g = 0; g < groups && start < this.items.length; g += 1) {
      const take = size + (g < remainder ? 1 : 0)
      out.push(new Collection(this.items.slice(start, start + take)))
      start += take
    }
    return new Collection(out)
  }

  /** Split into `groups` chunks, filling each to capacity before the next (the Laravel `splitIn`). */
  splitIn(groups: number): Collection<Collection<T>> {
    const size = Math.ceil(this.items.length / groups)
    return new Collection(
      this.chunk(size)
        .all()
        .map((chunk) => new Collection(chunk)),
    )
  }

  /** Sort by value descending (the Laravel `sortDesc`). */
  sortDesc(): Collection<T> {
    const out = [...this.items]
    out.sort((a, b) => -defaultCompare(a, b))
    return new Collection(out)
  }

  /** Sort object items by their keys ascending (the Laravel `sortKeys`). */
  sortKeys(): Collection<T> {
    return new Collection(this.items.map((item) => sortObjectKeys(item, false) as T))
  }

  /** Sort object items by their keys descending (the Laravel `sortKeysDesc`). */
  sortKeysDesc(): Collection<T> {
    return new Collection(this.items.map((item) => sortObjectKeys(item, true) as T))
  }

  /** Sort object items by their keys using a custom comparator (the Laravel `sortKeysUsing`). */
  sortKeysUsing(compare: (a: string, b: string) => number): Collection<T> {
    return new Collection(this.items.map((item) => sortObjectKeysUsing(item, compare) as T))
  }

  /** Pass the collection through a series of callbacks, folding the result (the Laravel `pipeThrough`). */
  pipeThrough(callbacks: Iterable<(c: unknown) => unknown>): unknown {
    return [...callbacks].reduce<unknown>((carry, cb) => cb(carry), this)
  }

  /** Construct an instance of `ctor` from this whole collection (the Laravel `pipeInto`). */
  pipeInto<U>(ctor: new (c: this) => U): U {
    return new ctor(this)
  }

  /** Reduce, spreading the carry tuple as separate arguments (the Laravel `reduceSpread`). */
  reduceSpread<U extends unknown[]>(fn: (...args: [...U, T, number]) => U, ...initial: U): U {
    let carry: U = initial
    for (const [i, item] of this.items.entries()) {
      carry = fn(...carry, item, i)
    }
    return carry
  }

  // --- Mutating operations (mirror Laravel's in-place collection methods) ---

  /** Mutate in place by mapping each item, returning this (the Laravel `transform`). */
  transform(fn: (val: T, i: number) => T): this {
    for (let i = 0; i < this.items.length; i += 1) {
      this.items[i] = fn(this.items[i] as T, i)
    }
    return this
  }

  /** Remove the item(s) at the given integer index key(s), in place (the Laravel `forget`). */
  forget(...keys: number[]): this {
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted is ES2023, above target lib.
    const sorted = [...keys].sort((a, b) => b - a)
    for (const k of sorted) {
      if (k >= 0 && k < this.items.length) this.items.splice(k, 1)
    }
    return this
  }

  /** Get and remove the item at an integer index key, in place (the Laravel `pull`). */
  pull<D = undefined>(key: number, def?: D): T | D {
    if (key < 0 || key >= this.items.length) return value(def) as D
    const [removed] = this.items.splice(key, 1)
    return removed as T
  }

  /** Set the item at an integer index key (appending when out of range), in place (the Laravel `put`). */
  put(key: number, val: T): this {
    if (key >= 0 && key < this.items.length) this.items[key] = val
    else this.items.push(val)
    return this
  }

  /** Remove and return the last `count` items, in place (the Laravel `pop`). */
  pop(count?: number): T | Collection<T> | undefined {
    if (count === undefined) return this.items.pop()
    const out: T[] = []
    for (let i = 0; i < count && this.items.length > 0; i += 1) out.push(this.items.pop() as T)
    return new Collection(out)
  }

  /** Remove and return the first `count` items, in place (the Laravel `shift`). */
  shift(count?: number): T | Collection<T> | undefined {
    if (count === undefined) return this.items.shift()
    const out: T[] = []
    for (let i = 0; i < count && this.items.length > 0; i += 1) out.push(this.items.shift() as T)
    return new Collection(out)
  }

  /** Remove a slice and optionally splice in items, in place; returns the removed items (the Laravel `splice`). */
  splice(start: number, deleteCount?: number, ...items: T[]): Collection<T> {
    const removed =
      deleteCount === undefined
        ? this.items.splice(start)
        : this.items.splice(start, deleteCount, ...items)
    return new Collection(removed)
  }

  /** A lazy view over this collection's items (the Laravel `lazy`). */
  lazy(): LazyCollection<T> {
    return new LazyCollection<T>(this.items)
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

/** A string key for a value, used by {@link Collection.countBy}. */
function asKey(val: unknown): string {
  if (typeof val === 'string') return val
  if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'bigint') {
    return val.toString()
  }
  return JSON.stringify(val)
}

/** Flatten a nested array/object structure into a single level of dot-keyed entries. */
function dotFlatten(input: unknown, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const entries: [string, unknown][] = Array.isArray(input)
    ? input.map((v, i) => [String(i), v])
    : isPlainObject(input)
      ? Object.keys(input).map((k) => [k, input[k]])
      : []
  for (const [key, val] of entries) {
    const path = prefix === '' ? key : `${prefix}.${key}`
    if (Array.isArray(val) || isPlainObject(val)) {
      const nested = dotFlatten(val, path)
      if (Object.keys(nested).length === 0) out[path] = val
      else Object.assign(out, nested)
    } else {
      out[path] = val
    }
  }
  return out
}

/** Recursively merge two values: plain objects deep-merge, everything else takes `b`. */
function mergeRecursiveValue(a: unknown, b: unknown): unknown {
  if (isPlainObject(a) && isPlainObject(b)) {
    const out: Record<string, unknown> = { ...a }
    for (const key of Object.keys(b)) {
      out[key] = key in out ? mergeRecursiveValue(out[key], b[key]) : b[key]
    }
    return out
  }
  return b
}

/** Return a copy of a plain object with its keys sorted (ascending or descending). */
function sortObjectKeys(item: unknown, desc: boolean): unknown {
  if (!isPlainObject(item)) return item
  return sortObjectKeysUsing(item, (a, b) => {
    const cmp = a < b ? -1 : a > b ? 1 : 0
    return desc ? -cmp : cmp
  })
}

/** Return a copy of a plain object with its keys sorted by a custom comparator. */
function sortObjectKeysUsing(item: unknown, compare: (a: string, b: string) => number): unknown {
  if (!isPlainObject(item)) return item
  // eslint-disable-next-line unicorn/no-array-sort -- toSorted is ES2023, above target lib.
  const keys = Object.keys(item).sort(compare)
  const out: Record<string, unknown> = {}
  for (const key of keys) out[key] = item[key]
  return out
}

/** A source for a {@link LazyCollection}: any iterable, or a factory producing one (re-iterable). */
export type LazySource<T> = Iterable<T> | (() => Iterable<T>)

/**
 * `LazyCollection` — the generator-backed, lazily-evaluated cousin of {@link Collection} (the Laravel
 * `Illuminate\Support\LazyCollection`). Operations (`map`/`filter`/`take`/…) build a new lazy chain
 * without materialising; terminal operations (`toArray`/`each`/`reduce`/`first`/`count`/`sum`/
 * `collect`) consume it. Backed by a re-iterable source factory, so a chain can be iterated more than
 * once and can model infinite sequences (`LazyCollection.range`, `times`) consumed by `take`.
 */
export class LazyCollection<T> implements Iterable<T> {
  private readonly makeIterable: () => Iterable<T>

  constructor(source: LazySource<T> = []) {
    this.makeIterable = typeof source === 'function' ? source : (): Iterable<T> => source
  }

  /** Wrap an iterable or source factory in a lazy collection. */
  static make<T>(source?: LazySource<T>): LazyCollection<T> {
    return new LazyCollection<T>(source)
  }

  /** A lazy sequence of `fn(1)…fn(count)`. */
  static times<U>(count: number, fn: (n: number) => U): LazyCollection<U> {
    return new LazyCollection<U>(function* () {
      for (let n = 1; n <= count; n += 1) yield fn(n)
    })
  }

  /** A lazy inclusive numeric range (ascending or descending). */
  static range(start: number, end: number): LazyCollection<number> {
    return new LazyCollection<number>(function* () {
      if (start <= end) for (let n = start; n <= end; n += 1) yield n
      else for (let n = start; n >= end; n -= 1) yield n
    })
  }

  [Symbol.iterator](): Iterator<T> {
    return this.makeIterable()[Symbol.iterator]()
  }

  map<U>(fn: (val: T, i: number) => U): LazyCollection<U> {
    return this.chain<U>(function* (items) {
      let i = 0
      for (const item of items) {
        yield fn(item, i)
        i += 1
      }
    })
  }

  filter(predicate: (val: T, i: number) => boolean = Boolean): LazyCollection<T> {
    return this.chain<T>(function* (items) {
      let i = 0
      for (const item of items) {
        if (predicate(item, i)) yield item
        i += 1
      }
    })
  }

  reject(predicate: (val: T, i: number) => boolean): LazyCollection<T> {
    return this.filter((val, i) => !predicate(val, i))
  }

  take(limit: number): LazyCollection<T> {
    return this.chain<T>(function* (items) {
      if (limit <= 0) return
      let taken = 0
      for (const item of items) {
        yield item
        taken += 1
        if (taken >= limit) break
      }
    })
  }

  skip(count: number): LazyCollection<T> {
    return this.chain<T>(function* (items) {
      let i = 0
      for (const item of items) {
        if (i >= count) yield item
        i += 1
      }
    })
  }

  takeWhile(predicate: (val: T, i: number) => boolean): LazyCollection<T> {
    return this.chain<T>(function* (items) {
      let i = 0
      for (const item of items) {
        if (!predicate(item, i)) break
        yield item
        i += 1
      }
    })
  }

  takeUntil(predicate: (val: T, i: number) => boolean): LazyCollection<T> {
    return this.takeWhile((val, i) => !predicate(val, i))
  }

  /** Run a side effect over each item; returns nothing (terminal). Return `false` to stop early. */
  each(fn: (val: T, i: number) => undefined | false): void {
    let i = 0
    for (const item of this) {
      if (fn(item, i) === false) break
      i += 1
    }
  }

  /** The first item (optionally matching `predicate`), else `def`. Stops early (terminal). */
  first<D = undefined>(predicate?: (val: T, i: number) => boolean, def?: D): T | D {
    let i = 0
    for (const item of this) {
      if (predicate === undefined || predicate(item, i)) return item
      i += 1
    }
    return def as D
  }

  reduce<U>(fn: (carry: U, val: T, i: number) => U, initial: U): U {
    let carry = initial
    let i = 0
    for (const item of this) {
      carry = fn(carry, item, i)
      i += 1
    }
    return carry
  }

  sum(fn?: (val: T) => number): number {
    let total = 0
    for (const item of this) total += fn === undefined ? Number(item) : fn(item)
    return total
  }

  count(): number {
    const iterator = this[Symbol.iterator]()
    let total = 0
    while (iterator.next().done !== true) total += 1
    return total
  }

  /** Materialise into a plain array (terminal). */
  toArray(): T[] {
    return [...this]
  }

  /** Materialise into an eager {@link Collection} (terminal). */
  collect(): Collection<T> {
    return new Collection<T>(this)
  }

  /** Build a downstream lazy collection from a generator over this one's items. */
  private chain<U>(generator: (items: Iterable<T>) => Generator<U>): LazyCollection<U> {
    const upstream = (): Iterable<T> => this
    return new LazyCollection<U>(() => generator(upstream()))
  }
}
