/**
 * Recorders and entry builders — the Laravel Pulse `Recorders\*Recorder` equivalents, headless.
 *
 * In Laravel, a recorder subscribes to a framework event (a query run, a request handled, an
 * exception reported) and translates it into one or more Pulse entries. Plinth is a library, so wiring
 * a recorder to a live framework signal is the **application's** job — here we provide the pure entry
 * builders a recorder is made of.
 *
 * Each builder is a pure function that turns a domain input into an {@link EntryDraft} (the `type`,
 * `key`, and the optional `value`/`tags` of the entry to record), holds no state, performs no I/O, and
 * never touches the clock — given the same input it produces the same draft, so it is trivially
 * testable. Several builders take a **threshold** and return `undefined` for measurements below it
 * (the Laravel Pulse `slow_query`/`slow_request` threshold behaviour): only the *interesting* slow
 * outliers are worth recording. To record, hand a draft to {@link Pulse.ingest}.
 *
 * Wiring these to live events — subscribing to the query/request/exception signals and calling the
 * recorder — is the host application's job; this package only supplies the builders.
 */

/**
 * The `type` + `key` + optional `value`/`tags` half of a `PulseEntry` — everything a builder can
 * determine from its domain input, before the recorder stamps the `timestamp`. The Laravel Pulse
 * pre-timestamp entry payload equivalent.
 */
export interface EntryDraft {
  /** The kind of metric this draft describes. */
  readonly type: string
  /** The measured subject aggregates group by. */
  readonly key: string
  /** The measured magnitude, when the metric carries one. */
  readonly value?: number
  /** Searchable tags to attach to the entry. */
  readonly tags?: string[]
}

/** Options shared by the threshold-gated recorders. */
export interface ThresholdOptions {
  /**
   * Minimum duration, in milliseconds, a measurement must reach to be recorded. Measurements with a
   * duration strictly below the threshold return `undefined` (nothing to record). The Laravel Pulse
   * `slow_query`/`slow_request` threshold equivalent.
   */
  threshold?: number
}

/** The Laravel Pulse default slow-query / slow-request threshold, in milliseconds. */
export const DEFAULT_SLOW_THRESHOLD = 1000

/** The metric {@link PulseEntry.type} each builder records under — the Laravel Pulse entry types. */
export const PulseType = {
  /** A query slower than its threshold. */
  SlowQuery: 'slow_query',
  /** A request slower than its threshold. */
  SlowRequest: 'slow_request',
  /** A reported exception. */
  Exception: 'exception',
  /** A cache lookup that hit. */
  CacheHit: 'cache_hit',
  /** A cache lookup that missed. */
  CacheMiss: 'cache_miss',
  /** A request attributed to a user. */
  UserRequest: 'user_request',
  /** A processed queue job, keyed by queue. */
  Queue: 'queue',
} as const

/**
 * Build a `slow_query` entry draft for a query that took `durationMs`, keyed by the `sql` — the
 * Laravel Pulse `SlowQueries` recorder equivalent. Returns `undefined` when `durationMs` is below
 * `options.threshold` (default {@link DEFAULT_SLOW_THRESHOLD}), so only genuinely slow queries are
 * recorded; the `value` is the duration so `max`/`p95` aggregates surface the worst offenders.
 */
export function slowQuery(
  sql: string,
  durationMs: number,
  options?: ThresholdOptions,
): EntryDraft | undefined {
  const threshold = options?.threshold ?? DEFAULT_SLOW_THRESHOLD
  if (durationMs < threshold) return undefined
  return { type: PulseType.SlowQuery, key: sql, value: durationMs }
}

/**
 * Build a `slow_request` entry draft for a request that took `durationMs`, keyed by the `route` — the
 * Laravel Pulse `SlowRequests` recorder equivalent. Returns `undefined` when `durationMs` is below
 * `options.threshold` (default {@link DEFAULT_SLOW_THRESHOLD}); the `value` is the duration.
 */
export function slowRequest(
  route: string,
  durationMs: number,
  options?: ThresholdOptions,
): EntryDraft | undefined {
  const threshold = options?.threshold ?? DEFAULT_SLOW_THRESHOLD
  if (durationMs < threshold) return undefined
  return { type: PulseType.SlowRequest, key: route, value: durationMs }
}

/**
 * Build an `exception` entry draft from a thrown error, keyed by the error class (so `count`
 * aggregates group failures of one kind) — the Laravel Pulse `Exceptions` recorder equivalent. Tags
 * the entry with the class name. Carries no value (it is an occurrence metric counted by `count`).
 */
export function exceptionEntry(error: Error): EntryDraft {
  const name = error.name
  return { type: PulseType.Exception, key: name, tags: [name] }
}

/**
 * Build a cache-interaction entry draft, keyed by the cache `key` — the Laravel Pulse `CacheInteractions`
 * recorder equivalent. The {@link PulseEntry.type} is `cache_hit` when `hit` is `true`, else
 * `cache_miss`, so hit and miss rates aggregate separately. An occurrence metric (no value).
 */
export function cacheInteraction(key: string, hit: boolean): EntryDraft {
  return { type: hit ? PulseType.CacheHit : PulseType.CacheMiss, key }
}

/**
 * Build a `user_request` entry draft attributing a request to `userId` — the Laravel Pulse
 * `UserRequests` recorder equivalent. Keyed by the user id so `count` aggregates surface the busiest
 * users. An occurrence metric (no value).
 */
export function userRequest(userId: string | number): EntryDraft {
  return { type: PulseType.UserRequest, key: String(userId) }
}

/**
 * Build a `queue` entry draft for a processed job that took `durationMs`, keyed by the `queue` name —
 * the Laravel Pulse `Queues` recorder equivalent. The `value` is the processing duration so
 * `avg`/`p95`/`max` aggregates describe queue throughput.
 */
export function queueEntry(queue: string, durationMs: number): EntryDraft {
  return { type: PulseType.Queue, key: queue, value: durationMs }
}
