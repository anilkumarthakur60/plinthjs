/**
 * `Benchmark` — measure callback execution time in milliseconds, mirroring Laravel's
 * `Illuminate\Support\Benchmark`. Built on `performance.now()`; async callbacks are awaited so the
 * measured window covers their full settlement.
 */

/** A callable to benchmark; a returned promise is awaited before the clock stops. */
export type Benchmarkable = () => unknown

/** Run `callback` `iterations` times and return the average duration in milliseconds. */
async function average(callback: Benchmarkable, iterations: number): Promise<number> {
  let total = 0
  for (let index = 0; index < iterations; index += 1) {
    const start = performance.now()
    const result = callback()
    if (result instanceof Promise) await result
    total += performance.now() - start
  }
  return total / iterations
}

/**
 * Measure a callable (→ average milliseconds) or a keyed record of callables (→ record of average
 * milliseconds) over the given number of iterations. Mirrors `Benchmark::measure`.
 */
export function measure(benchmarkable: Benchmarkable, iterations?: number): Promise<number>
export function measure(
  benchmarkables: Record<string, Benchmarkable>,
  iterations?: number,
): Promise<Record<string, number>>
export async function measure(
  benchmarkables: Benchmarkable | Record<string, Benchmarkable>,
  iterations = 1,
): Promise<number | Record<string, number>> {
  if (typeof benchmarkables === 'function') {
    return average(benchmarkables, iterations)
  }

  const results: Record<string, number> = {}
  for (const [name, callback] of Object.entries(benchmarkables)) {
    results[name] = await average(callback, iterations)
  }
  return results
}

/**
 * Measure a callable once and return both its (awaited) result and the duration in milliseconds.
 * Mirrors `Benchmark::value`.
 */
export async function value<T>(callback: () => T | Promise<T>): Promise<[Awaited<T>, number]> {
  const start = performance.now()
  const result = await callback()
  return [result, performance.now() - start]
}

/** The Laravel-style namespace: `Benchmark.measure(...)` / `Benchmark.value(...)`. */
export const Benchmark: { measure: typeof measure; value: typeof value } = { measure, value }
