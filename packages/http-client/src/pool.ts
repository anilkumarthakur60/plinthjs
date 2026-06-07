/**
 * Concurrent request pool — runs many requests with a bounded concurrency limit and returns the
 * results in the same order they were supplied. The Laravel `Http::pool(fn ($pool) => [...])`
 * equivalent: dispatch a batch of requests in parallel, then read the ordered responses.
 *
 * Each pooled item is a thunk returning a promise (e.g. `() => Http({ fetch }).get(url)`), so the
 * pool stays transport-agnostic and works against the injectable fake — it never touches the
 * network itself.
 */
import type { HttpResponse } from './response'

/** A deferred request: a function that starts the request when invoked. */
export type PoolRequest<T> = () => Promise<T>

/** Options for {@link pool}. */
export interface PoolOptions {
  /**
   * Maximum number of requests in flight at once. Defaults to running them all concurrently
   * (`Infinity`). The Laravel pool runs unbounded; a limit is offered for politeness/back-pressure.
   */
  concurrency?: number
}

/**
 * A single pool result, mirroring `Promise.allSettled`: either a fulfilled value or the rejection
 * reason. Lets one failing request not reject the whole batch. The Laravel pool likewise surfaces
 * each response (or exception) by index.
 */
export type PoolResult<T> =
  | { readonly status: 'fulfilled'; readonly value: T }
  | { readonly status: 'rejected'; readonly reason: unknown }

/**
 * Run `requests` with at most `concurrency` in flight, returning a {@link PoolResult} per request
 * in the original order. A rejected request is captured (never throws); inspect `status` to branch.
 * The Laravel `Http::pool(...)` equivalent for arbitrary deferred requests.
 */
export async function pool<T = HttpResponse>(
  requests: readonly PoolRequest<T>[],
  options: PoolOptions = {},
): Promise<PoolResult<T>[]> {
  const total = requests.length
  const results: PoolResult<T>[] = []
  if (total === 0) {
    return results
  }

  const limit = normaliseConcurrency(options.concurrency, total)
  let nextIndex = 0

  // Each worker pulls the next index off the shared cursor until the queue is drained, so at most
  // `limit` requests are ever in flight. Results are written back by index to preserve order.
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = nextIndex
      nextIndex += 1
      if (index >= total) {
        return
      }
      const request = requests[index]
      if (request === undefined) {
        continue
      }
      try {
        results[index] = { status: 'fulfilled', value: await request() }
      } catch (error) {
        results[index] = { status: 'rejected', reason: error }
      }
    }
  }

  const workerCount = Math.min(limit, total)
  const workers: Promise<void>[] = []
  for (let i = 0; i < workerCount; i += 1) {
    workers.push(worker())
  }
  await Promise.all(workers)

  return results
}

/**
 * Like {@link pool}, but resolves to the fulfilled values in order and rejects if any request
 * fails (the first rejection encountered by index). The Laravel pool "happy path" equivalent for
 * callers that prefer fail-fast semantics over per-item results.
 */
export async function poolValues<T = HttpResponse>(
  requests: readonly PoolRequest<T>[],
  options: PoolOptions = {},
): Promise<T[]> {
  const results = await pool(requests, options)
  return results.map((result) => {
    if (result.status === 'rejected') {
      throw result.reason instanceof Error
        ? result.reason
        : new Error(
            typeof result.reason === 'string' || typeof result.reason === 'number'
              ? String(result.reason)
              : 'Pooled request failed.',
          )
    }
    return result.value
  })
}

/** Clamp the requested concurrency to a positive integer no larger than the batch size. */
function normaliseConcurrency(concurrency: number | undefined, total: number): number {
  if (concurrency === undefined || !Number.isFinite(concurrency)) {
    return total
  }
  const floored = Math.floor(concurrency)
  if (floored < 1) {
    return 1
  }
  return Math.min(floored, total)
}
