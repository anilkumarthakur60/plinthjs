/**
 * `Repl` - the Plinth REPL engine.
 *
 * The package splits the REPL into two halves so the interesting half is unit-testable:
 *
 * - {@link Repl} owns a persistent `node:vm` context (the shared scope) and the bindings exposed
 *   to evaluated code. {@link Repl.evaluate} compiles a snippet and runs it in that context,
 *   returning the value of its last expression. Declarations (`const x = 1`, `function f() {}`)
 *   persist across calls, exactly like an interactive REPL session - this is the "casters"/scope
 *   machinery, and it is fully covered by tests.
 * - {@link start} is a thin wrapper that boots an interactive `node:repl` whose `eval` hook routes
 *   every line through the same {@link Repl.evaluate}, so the live REPL and the tested engine share
 *   one evaluation path. It is guarded against starting under the test runner and is not unit-tested.
 *
 * Bindings (`app`, framework helpers, anything {@link Repl.register}ed or {@link Repl.setVariable}
 * set) live on the vm context's global object, so evaluated code references them as bare identifiers
 * (`app`, `foo`) with no `this`/`globalThis` ceremony.
 */
import vm from 'node:vm'

import type { Application } from '@plinthjs/core'

/**
 * The bindings exposed to evaluated code: a flat record of name → value placed on the vm context's
 * global object. Bracket access is used internally (`noPropertyAccessFromIndexSignature`).
 */
export type ReplContext = Record<string, unknown>

/** Options for constructing a {@link Repl}. */
export interface ReplOptions {
  /**
   * A `@plinthjs/core` {@link Application} to expose to evaluated code as `app`. Omit for a bare REPL.
   */
  app?: Application
  /**
   * Extra bindings to seed the shared scope with, in addition to (and overriding, on name clash)
   * the framework defaults. Equivalent to Repl's configured casters/aliases.
   */
  context?: ReplContext
}

/**
 * A persistent REPL evaluation engine over `node:vm`.
 *
 * Construct it with optional {@link ReplOptions.app app} and seed {@link ReplOptions.context
 * bindings}; then call {@link evaluate} repeatedly. State accumulates across calls because every
 * snippet runs in the same {@link vm.Context}.
 */
export class Repl {
  /**
   * The live vm context. Its global object carries the bindings *and* receives every top-level
   * declaration made by evaluated code, which is what makes the scope persist between
   * {@link evaluate} calls.
   */
  private readonly vmContext: vm.Context

  /** The bindings record (the same object that backs {@link vmContext}'s globals). */
  private readonly bindings: ReplContext

  constructor(options: ReplOptions = {}) {
    // One record backs both the public `context()` view and the vm globals: `createContext`
    // contextifies this object in place, so later writes to it (register/setVariable) and writes
    // from evaluated code both land here, keeping the two views in sync. Host built-ins are seeded
    // first so a fresh vm context behaves like a real REPL (it has `console`, `JSON`, `Promise`,
    // etc.) and so errors thrown by evaluated code are host `Error` instances rather than opaque
    // cross-realm objects.
    this.bindings = {
      ...hostGlobals(),
      ...defaultBindings(options.app),
      ...options.context,
    }
    this.vmContext = vm.createContext(this.bindings)
  }

  /**
   * Compile and run `code` in the shared scope, returning the value of its last expression
   * (`undefined` for statement-only snippets). Variables, functions, and classes declared at the
   * top level persist into subsequent calls - REPL semantics.
   *
   * Errors are never swallowed. Compilation happens via {@link vm.Script} so a malformed snippet
   * throws a real `SyntaxError` (not the generic `Error` that `vm.runInContext` would produce). A
   * runtime error propagates as the thrown value; because the context is seeded with the host
   * `Error` constructors (see the constructor), `throw new Error(...)` from evaluated code is a host
   * `Error`. A genuinely non-error throw (`throw 'str'`) is re-wrapped so callers always get a
   * `message`.
   *
   * @throws the compilation or runtime error produced by `code`.
   */
  evaluate(code: string): unknown {
    // Compile first: this surfaces syntax errors as real `SyntaxError` instances.
    const script = new vm.Script(code)
    try {
      // The completion value of the script is its last expression - matching REPL behaviour.
      return script.runInContext(this.vmContext, { displayErrors: true }) as unknown
    } catch (error: unknown) {
      // A host `Error` (e.g. evaluated `throw new Error()`, since the host constructors are seeded
      // into the context) passes through untouched. An error-like value from the vm realm - notably
      // engine-thrown errors like `null.foo`, which use the realm's intrinsic `TypeError` rather than
      // the seeded one - is re-hosted to the matching host error type so caller-side `instanceof`
      // holds across the realm boundary. A non-error throw (`throw 'str'`) is wrapped, keeping the
      // original as `cause` so nothing is lost.
      throw toHostError(error)
    }
  }

  /**
   * Like {@link evaluate}, for code that may wait: `await` works at the top level, and a promise
   * gives the value it resolves to. This is what the interactive session uses.
   */
  async evaluateAsync(code: string): Promise<unknown> {
    try {
      return await this.evaluate(compiles(code) ? code : (wrapAwait(code) ?? code))
    } catch (error: unknown) {
      throw toHostError(error)
    }
  }

  /** Set a variable in the shared scope (visible to subsequent {@link evaluate} calls). */
  setVariable(name: string, value: unknown): this {
    this.bindings[name] = value
    return this
  }

  /** Read a variable from the shared scope (set via {@link setVariable} or declared in evaluated code). */
  getVariable(name: string): unknown {
    return this.bindings[name]
  }

  /**
   * Register a helper/binding under `name` - the Repl casters/aliases equivalent. Identical to
   * {@link setVariable} in mechanics; named separately to read intentionally at call sites (helpers
   * and services vs. plain variables).
   */
  register(name: string, value: unknown): this {
    this.bindings[name] = value
    return this
  }

  /**
   * The live bindings record (the shared scope). Reads reflect everything currently in scope,
   * including top-level declarations made by evaluated code. Mutating the returned object mutates
   * the scope; prefer {@link setVariable}/{@link register} for clarity.
   */
  context(): ReplContext {
    return this.bindings
  }
}

/**
 * The default bindings every Repl session starts with. Currently just `app` (when one is
 * supplied) - the seam where framework helpers/aliases would be added as the framework grows.
 */
function defaultBindings(app?: Application): ReplContext {
  const bindings: ReplContext = {}
  if (app !== undefined) bindings['app'] = app
  return bindings
}

/**
 * A curated set of host-realm standard globals to seed into the vm context. A bare `vm` context has
 * none of these, so without seeding, evaluated code could not call `console.log`, build a `Promise`,
 * or parse `JSON` - and `Error`s it throws would be opaque cross-realm objects. Seeding the host
 * constructors makes evaluated errors `instanceof Error` in the host (the developer-facing contract)
 * and gives the REPL a usable standard library. The async timer/`fetch` globals are included so
 * snippets can `await` and do I/O like a real session. Only present globals are forwarded.
 */
function hostGlobals(): ReplContext {
  const names = [
    // I/O & diagnostics
    'console',
    // Data & math
    'JSON',
    'Math',
    'Date',
    'RegExp',
    // Structured types
    'Array',
    'Object',
    'Map',
    'Set',
    'WeakMap',
    'WeakSet',
    'Symbol',
    'BigInt',
    'Number',
    'String',
    'Boolean',
    'Promise',
    'Proxy',
    'Reflect',
    // Error constructors - seeding these is what makes evaluated errors host `Error`s.
    'Error',
    'TypeError',
    'RangeError',
    'SyntaxError',
    'ReferenceError',
    'EvalError',
    'URIError',
    // Coercion helpers
    'parseInt',
    'parseFloat',
    'isNaN',
    'isFinite',
    'encodeURIComponent',
    'decodeURIComponent',
    'structuredClone',
    // Async & I/O seams a REPL session expects
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'queueMicrotask',
    'fetch',
    'URL',
    'URLSearchParams',
    'TextEncoder',
    'TextDecoder',
    'process',
  ] as const

  const host = globalThis as unknown as Record<string, unknown>
  const out: ReplContext = {}
  for (const name of names) {
    if (name in host) out[name] = host[name]
  }
  return out
}

function compiles(code: string): boolean {
  try {
    new vm.Script(code)
    return true
  } catch {
    return false
  }
}

/** `code` as an async function call, or `undefined` when `await` is not what stops it compiling. */
function wrapAwait(code: string): string | undefined {
  if (!/\bawait\b/.test(code)) return undefined
  const body = code.trim().replace(/;$/, '')
  // Without its keyword, a declaration assigns a global, so the variable is there on the next line.
  const declaration = /^(?:const|let|var)\s+([\s\S]+)$/.exec(body)?.[1]
  const candidates =
    declaration === undefined
      ? [`(async () => (${body}\n))()`, `(async () => {${body}\n})()`]
      : [`(async () => { void (${declaration}\n) })()`, `(async () => {${body}\n})()`]
  return candidates.find((candidate) => compiles(candidate))
}

/** The error as one of the host's, whichever realm it was thrown in. */
function toHostError(error: unknown): Error {
  if (error instanceof Error) return error
  if (isErrorLike(error)) return rehostError(error)
  return new Error(String(error), { cause: error })
}

/**
 * Whether a caught value behaves like an `Error` - an object carrying a string `message`. Used in
 * place of `instanceof Error`, which is false for errors thrown from inside the vm context (a
 * separate realm with its own `Error` constructor) even though they are genuine `Error` objects.
 */
function isErrorLike(
  value: unknown,
): value is { message: string; name?: unknown; stack?: unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'message' in value &&
    typeof value.message === 'string'
  )
}

/** Host error constructors keyed by name, for re-hosting cross-realm (vm) errors. */
const HOST_ERROR_CONSTRUCTORS: Record<string, new (message?: string) => Error> = {
  Error,
  TypeError,
  RangeError,
  SyntaxError,
  ReferenceError,
  EvalError,
  URIError,
}

/**
 * Re-create a cross-realm vm error as a host `Error` of the matching type (by `name`), so that
 * caller-side `instanceof TypeError`/etc. holds. Preserves the message and stack.
 */
function rehostError(value: { message: string; name?: unknown; stack?: unknown }): Error {
  const name = typeof value.name === 'string' ? value.name : 'Error'
  const Ctor = HOST_ERROR_CONSTRUCTORS[name] ?? Error
  const hosted = new Ctor(value.message)
  if (typeof value.stack === 'string') hosted.stack = value.stack
  return hosted
}
