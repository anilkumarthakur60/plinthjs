/**
 * The {@link ConcurrencyDriver} contract — the `Illuminate\Contracts\Concurrency\Driver` equivalent.
 *
 * A driver runs a batch of work concurrently (`run`) or schedules it to run after the current
 * response (`defer`). The two built-in drivers are the {@link AsyncDriver} (cooperative, on the event
 * loop — the default) and the worker-thread driver (true parallelism for CPU-bound work).
 *
 * The shape contract mirrors Laravel: a batch is either a positional array or a string-keyed record,
 * and `run` resolves to results in the *same shape* — an array maps to an array (same order), a
 * record maps to a record (same keys). If any unit throws, `run` rejects with that error.
 *
 * The contract is generic over the *batch element*: the {@link AsyncDriver} takes {@link Task} thunks,
 * the worker driver takes self-contained jobs. {@link BatchResult} extracts the right result type for
 * either element kind, so a single interface and one `run`/`defer` signature cover both drivers and
 * the {@link import('./manager').ConcurrencyManager} can treat all drivers uniformly.
 */

/** A unit of work handed to a driver: a thunk returning a value or a promise of one. */
export type Task<T> = () => T | Promise<T>

/**
 * A batch of work elements: either a positional array (results come back as an array, same order) or
 * a string-keyed record (results come back as a record, same keys). `E` is the element type — a
 * {@link Task} for the async driver, a worker job for the worker driver. The `Concurrency::run`
 * argument equivalent.
 */
export type Batch<E> = E[] | Record<string, E>

/**
 * The result a single batch element resolves to. A {@link Task} resolves to its awaited return; a
 * worker job (a `{ task, payload }` whose `task` returns `R`) resolves to `R`. Anything else resolves
 * to `never`, surfacing a misuse at the type level.
 */
export type ElementResult<E> =
  E extends Task<infer T>
    ? Awaited<T>
    : E extends { readonly task: (payload: never) => infer R }
      ? Awaited<R>
      : never

/**
 * The result of running a {@link Batch}, preserving its shape: an array batch yields an array of each
 * element's {@link ElementResult}, a record batch yields a record of them by key. The resolved type
 * of {@link ConcurrencyDriver.run}.
 */
export type BatchResult<B> = B extends (infer E)[]
  ? ElementResult<E>[]
  : B extends Record<string, infer E>
    ? Record<string, ElementResult<E>>
    : never

/**
 * A handle returned by {@link ConcurrencyDriver.defer}. Deferred work is fire-and-forget: it is
 * scheduled to run after the current tick and its result/errors are intentionally discarded. The
 * handle lets a caller (or a test) force the work to run *now* and await its completion via
 * {@link DeferHandle.invoke}; awaiting never rejects, mirroring Laravel's after-response semantics
 * where a failing deferred task must not crash the request.
 */
export interface DeferHandle {
  /**
   * Force the deferred work to run immediately (if it has not already started) and resolve once it
   * settles. Never rejects — errors thrown by deferred work are swallowed. Idempotent: repeated calls
   * return the same in-flight/settled promise.
   */
  invoke(): Promise<void>
}

/** The driver contract both the async and worker drivers implement. */
export interface ConcurrencyDriver {
  /**
   * Run every element in `tasks` concurrently and resolve to results in the same shape as the input
   * (array → array in order, record → record by key). Rejects with the first error if any unit
   * throws. The `Concurrency::run` equivalent.
   */
  run<B extends Batch<unknown>>(tasks: B): Promise<BatchResult<B>>

  /**
   * Schedule `tasks` to run after the current tick, fire-and-forget — the `Concurrency::defer`
   * equivalent. Returns a {@link DeferHandle} so callers/tests can force completion. Errors in
   * deferred work are swallowed and never surface.
   */
  defer(tasks: Batch<unknown>): DeferHandle
}

/** Narrowing guard: is this batch the positional-array form (rather than the keyed-record form)? */
export function isArrayBatch<E>(tasks: Batch<E>): tasks is E[] {
  return Array.isArray(tasks)
}
