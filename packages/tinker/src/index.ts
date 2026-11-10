/**
 * @plinthjs/tinker — the Plinth REPL, the Laravel `Laravel\Tinker` equivalent.
 *
 * A dependency-free (Node built-ins + `@plinthjs/core`/`@plinthjs/support` only) REPL split into a
 * testable engine and a thin interactive wrapper:
 *
 * - {@link Tinker} runs snippets in a persistent `node:vm` context, returning the last expression's
 *   value and carrying top-level declarations across calls (REPL scope semantics). Bindings —
 *   `app`, registered helpers, set variables — are exposed to evaluated code as bare identifiers.
 * - {@link start} boots a `node:repl` whose evaluator delegates to a shared {@link Tinker}, so the
 *   live REPL and the unit-tested {@link Tinker.evaluate} path are one and the same. It refuses to
 *   launch under a test runner.
 */

/** The Plinth version this build of `tinker` ships with. */
export const VERSION = '0.1.0'

export { type StartOptions, start } from './start'
export { Tinker, type TinkerContext, type TinkerOptions } from './tinker'
