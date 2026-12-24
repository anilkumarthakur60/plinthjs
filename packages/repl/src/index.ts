/**
 * @plinthjs/repl - the Plinth REPL.
 *
 * A dependency-free (Node built-ins + `@plinthjs/core`/`@plinthjs/support` only) REPL split into a
 * testable engine and a thin interactive wrapper:
 *
 * - {@link Repl} runs snippets in a persistent `node:vm` context, returning the last expression's
 *   value and carrying top-level declarations across calls (REPL scope semantics). Bindings -
 *   `app`, registered helpers, set variables - are exposed to evaluated code as bare identifiers.
 * - {@link start} boots a `node:repl` whose evaluator delegates to a shared {@link Repl}, so the
 *   live REPL and the unit-tested {@link Repl.evaluate} path are one and the same. It refuses to
 *   launch under a test runner.
 */

/** The Plinth version this build of `repl` ships with. */
export const VERSION = '0.1.0'

export { replCommands } from './commands'
export { type StartOptions, start } from './start'
export { Repl, type ReplContext, type ReplOptions } from './repl'
