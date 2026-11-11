/**
 * `start` - the interactive front-end for {@link Tinker}.
 *
 * Boots a `node:repl` server whose custom `eval` hook routes every entered line through a single
 * shared {@link Tinker} instance, so the live REPL and {@link Tinker.evaluate} (which the tests
 * exercise) run identical evaluation against the same persistent scope. The repl's own context is
 * seeded with the same bindings, so tab-completion and inspection see what the engine sees.
 *
 * This module is the deliberately-thin, non-unit-tested wrapper: the testable logic lives entirely
 * in {@link Tinker}. {@link start} refuses to launch under a test runner (see {@link runningTests})
 * so importing it from a test can never spawn a process-attached REPL.
 */
import repl from 'node:repl'

import { Tinker } from './tinker'

import type { TinkerContext, TinkerOptions } from './tinker'

/** Options for {@link start}: the {@link Tinker} construction options plus REPL presentation. */
export interface StartOptions extends TinkerOptions {
  /** The prompt string shown before each input line. Defaults to `'plinth> '`. */
  prompt?: string
  /** A pre-built {@link Tinker} to drive instead of constructing one from the other options. */
  tinker?: Tinker
}

/**
 * Launch an interactive Plinth REPL and return the running `node:repl` server.
 *
 * Every line is evaluated by a shared {@link Tinker}, so declarations persist across prompts just as
 * they do across {@link Tinker.evaluate} calls. Pass {@link StartOptions.tinker} to reuse an
 * existing engine (and its accumulated scope), or {@link TinkerOptions.app app} /
 * {@link TinkerOptions.context context} to build a fresh one.
 *
 * @throws if called under a test runner - the interactive loop must not start during tests.
 */
export function start(options: StartOptions = {}): repl.REPLServer {
  if (runningTests()) {
    throw new Error(
      'Tinker.start() must not be launched under a test runner; call new Tinker().evaluate() instead.',
    )
  }

  const tinker = options.tinker ?? new Tinker(options)

  const server = repl.start({
    prompt: options.prompt ?? 'plinth> ',
    useGlobal: false,
    // Route the repl's evaluator through the shared Tinker engine. The callback contract is
    // node's: report errors via `cb(err)`, results via `cb(null, result)`.
    eval(code: string, _context, _file, cb: (error: Error | null, result?: unknown) => void): void {
      try {
        const result = tinker.evaluate(code)
        cb(null, result)
      } catch (error: unknown) {
        cb(error instanceof Error ? error : new Error(String(error)))
      }
    },
  })

  // Mirror the engine's bindings onto the repl context so `.help`, inspection, and completion see
  // the same names the evaluator does.
  seedReplContext(server.context, tinker.context())

  return server
}

/** Copy the engine bindings onto the repl server's context object. */
function seedReplContext(target: Record<string, unknown>, bindings: TinkerContext): void {
  for (const key of Object.keys(bindings)) {
    target[key] = bindings[key]
  }
}

/**
 * Whether we appear to be running under a test runner. Vitest sets `VITEST`; `NODE_ENV=test` is the
 * conventional fallback. Used to keep {@link start} from spawning an interactive REPL in tests.
 */
function runningTests(): boolean {
  if (typeof process === 'undefined') return false
  return process.env['VITEST'] !== undefined || process.env['NODE_ENV'] === 'test'
}
