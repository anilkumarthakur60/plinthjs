/**
 * @plinthjs/octane — a persistent, high-throughput application server: the Laravel Octane equivalent
 * for Plinth, built only on Node built-ins (`node:http`, `node:cluster`) and the `@plinthjs/support` +
 * `@plinthjs/core` + `@plinthjs/http` packages.
 *
 * A conventional runtime boots the framework on **every** request and discards it; Octane boots the
 * {@link import('@plinthjs/core').Application} **once** and reuses that warm instance across many
 * requests. The {@link OctaneWorker} is the testable core of that model — it runs each request
 * through the warm {@link import('@plinthjs/http').HttpKernel} without re-bootstrapping and then flushes
 * per-request container state (scoped/request-bound instances) so requests stay isolated. That flush
 * is the central correctness property of a long-lived server and runs after every request, success or
 * failure. The {@link OctaneServer} serves a warm worker over `node:http`, optionally forking a pool
 * of worker processes with `node:cluster`.
 */

/** The Plinth version this build of `octane` ships with. */
export const VERSION = '0.1.0'

export { OctaneServer, type OctaneServeOptions } from './server'
export {
  type BootHook,
  type OctaneContext,
  type OctaneContextFactory,
  OctaneWorker,
  type OctaneWorkerInit,
  type RequestHandledHook,
  type RequestHook,
  type TerminateHook,
  type TickHook,
} from './worker'

/**
 * Run `tasks` concurrently and resolve with their results in order — a dependency-free
 * `Promise.all` seam (the Laravel Octane `concurrently()` analog, minus the worker-pool transport).
 * Each task is a thunk so callers can defer side effects until this kicks them all off at once.
 */
export function concurrently<T>(tasks: readonly (() => Promise<T>)[]): Promise<T[]> {
  return Promise.all(tasks.map((task) => task()))
}
