/**
 * `Context` — the Laravel 11+ `Illuminate\Log\Context\Repository` equivalent. A request-scoped
 * bag of structured data in two compartments: **visible** data, merged into every log record's
 * context when the repository is attached to a {@link import('./logger').Logger}, and **hidden**
 * data, carried alongside (for queue propagation, auth payloads, …) but never written to a log
 * line. `push` builds append-only stacks (breadcrumbs), and `dehydrate`/`hydrate` snapshot and
 * restore the whole repository so context can ride across a queue boundary.
 */

import type { LogContext } from './handler'

/**
 * The snapshot produced by {@link Context.dehydrate} and consumed by {@link Context.hydrate} —
 * both compartments, deep-copied so later mutations of the live repository don't leak in. The
 * Laravel queue-propagation payload equivalent.
 */
export interface DehydratedContext {
  /** The visible data at dehydration time. */
  data: LogContext
  /** The hidden data at dehydration time. */
  hidden: LogContext
}

/**
 * `Context` — visible + hidden contextual data shared across log lines, the
 * `Illuminate\Log\Context\Repository` equivalent. Attach one to a `Logger` (or a `LogManager`)
 * and every record's context is enriched with the visible compartment; hidden values never
 * appear on a line but survive {@link Context.dehydrate} / {@link Context.hydrate} round-trips.
 */
export class Context {
  private data: LogContext = {}
  private hidden: LogContext = {}

  /** Add one visible value under `key` — the `Context::add` equivalent. Returns `this`. */
  add(key: string, value: unknown): this
  /** Merge a record of visible values, later keys winning — the array form of `Context::add`. */
  add(values: LogContext): this
  add(key: string | LogContext, value?: unknown): this {
    if (typeof key === 'string') {
      this.data[key] = value
    } else {
      Object.assign(this.data, key)
    }
    return this
  }

  /** Whether a visible value exists under `key` — the `Context::has` equivalent. */
  has(key: string): boolean {
    return Object.hasOwn(this.data, key)
  }

  /** Whether no visible value exists under `key` — the `Context::missing` equivalent. */
  missing(key: string): boolean {
    return !this.has(key)
  }

  /** The visible value under `key`, or `undefined` — the `Context::get` equivalent. */
  get(key: string): unknown {
    return this.data[key]
  }

  /** A snapshot copy of all visible data — the `Context::all` equivalent. */
  all(): LogContext {
    return { ...this.data }
  }

  /** The visible values of just `keys` (absent keys omitted) — the `Context::only` equivalent. */
  only(keys: readonly string[]): LogContext {
    const picked: LogContext = {}
    for (const key of keys) {
      if (this.has(key)) picked[key] = this.data[key]
    }
    return picked
  }

  /** Drop the visible value(s) under `key` — the `Context::forget` equivalent. Returns `this`. */
  forget(key: string | readonly string[]): this {
    for (const item of typeof key === 'string' ? [key] : key) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- string-keyed bag by design
      delete this.data[item]
    }
    return this
  }

  /** Add one hidden value under `key` — the `Context::addHidden` equivalent. Returns `this`. */
  addHidden(key: string, value: unknown): this
  /** Merge a record of hidden values, later keys winning — the array form of `addHidden`. */
  addHidden(values: LogContext): this
  addHidden(key: string | LogContext, value?: unknown): this {
    if (typeof key === 'string') {
      this.hidden[key] = value
    } else {
      Object.assign(this.hidden, key)
    }
    return this
  }

  /** Whether a hidden value exists under `key` — the `Context::hasHidden` equivalent. */
  hasHidden(key: string): boolean {
    return Object.hasOwn(this.hidden, key)
  }

  /** The hidden value under `key`, or `undefined` — the `Context::getHidden` equivalent. */
  getHidden(key: string): unknown {
    return this.hidden[key]
  }

  /** A snapshot copy of all hidden data — the `Context::allHidden` equivalent. */
  allHidden(): LogContext {
    return { ...this.hidden }
  }

  /** The hidden values of just `keys` (absent keys omitted) — the `onlyHidden` equivalent. */
  onlyHidden(keys: readonly string[]): LogContext {
    const picked: LogContext = {}
    for (const key of keys) {
      if (this.hasHidden(key)) picked[key] = this.hidden[key]
    }
    return picked
  }

  /** Drop the hidden value(s) under `key` — the `forgetHidden` equivalent. Returns `this`. */
  forgetHidden(key: string | readonly string[]): this {
    for (const item of typeof key === 'string' ? [key] : key) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- string-keyed bag by design
      delete this.hidden[item]
    }
    return this
  }

  /**
   * Append `values` to the visible stack under `key`, creating it as an array when absent — the
   * `Context::push` equivalent (breadcrumbs). Throws when `key` holds a non-array value.
   */
  push(key: string, ...values: unknown[]): this {
    const existing = this.data[key]
    if (existing !== undefined && !Array.isArray(existing)) {
      throw new TypeError(`Unable to push value onto context stack for key [${key}].`)
    }
    this.data[key] = [...((existing as unknown[] | undefined) ?? []), ...values]
    return this
  }

  /**
   * Append `values` to the hidden stack under `key` — the `Context::pushHidden` equivalent.
   * Throws when `key` holds a non-array value.
   */
  pushHidden(key: string, ...values: unknown[]): this {
    const existing = this.hidden[key]
    if (existing !== undefined && !Array.isArray(existing)) {
      throw new TypeError(`Unable to push value onto hidden context stack for key [${key}].`)
    }
    this.hidden[key] = [...((existing as unknown[] | undefined) ?? []), ...values]
    return this
  }

  /**
   * Invoke `callback(this)` when `condition` is true, `otherwise(this)` when given and it is
   * false — the `Conditionable::when` equivalent. Returns `this` for chaining either way.
   */
  when(
    condition: boolean,
    callback: (context: this) => void,
    otherwise?: (context: this) => void,
  ): this {
    if (condition) {
      callback(this)
    } else if (otherwise !== undefined) {
      otherwise(this)
    }
    return this
  }

  /** Whether both compartments are empty — the `Context::isEmpty` equivalent. */
  isEmpty(): boolean {
    return Object.keys(this.data).length === 0 && Object.keys(this.hidden).length === 0
  }

  /** Drop all visible and hidden data — the `Context::flush` equivalent. Returns `this`. */
  flush(): this {
    this.data = {}
    this.hidden = {}
    return this
  }

  /**
   * Snapshot both compartments for transport across a queue boundary — the `Context::dehydrate`
   * equivalent. Values are deep-copied (`structuredClone`), so later pushes on the live
   * repository don't mutate the snapshot. Returns `null` when the repository is empty, matching
   * Laravel (no payload to carry).
   */
  dehydrate(): DehydratedContext | null {
    if (this.isEmpty()) return null
    return structuredClone({ data: this.data, hidden: this.hidden })
  }

  /**
   * Replace this repository's entire state with a {@link DehydratedContext} snapshot — the
   * `Context::hydrate` equivalent (the queue-worker side). A `null`/`undefined` snapshot simply
   * flushes. The snapshot is deep-copied in, so hydrating twice from one snapshot is safe.
   */
  hydrate(state: DehydratedContext | null | undefined): this {
    this.flush()
    if (state) {
      const restored = structuredClone(state)
      this.add(restored.data)
      this.addHidden(restored.hidden)
    }
    return this
  }
}
