/**
 * Pure runtime helpers the compiled templates call — the data-side counterparts of Blade's
 * `Illuminate\View` runtime (`Factory` loop management, `Js::from`, `json_encode` with HEX flags,
 * `Gate` checks for `@can`, the session accessor for `@session`, and `app()->environment()` for
 * `@env`). They are bundled into the {@link import('./compiler').Runtime} threaded through every
 * compiled template, and the generally useful ones are re-exported from the package barrel.
 */

/**
 * The `$loop` variable exposed as `loop` inside `@foreach`/`@forelse` blocks (the Laravel
 * `Illuminate\View\Concerns\ManagesLoops` loop object): `index` is 0-based, `iteration` 1-based,
 * `first`/`last`/`even`/`odd` describe the current iteration (`odd` is true on the 1st, 3rd, …),
 * `count`/`remaining` the collection size, and `depth`/`parent` nest across enclosing loops.
 */
export class LoopVariable {
  /** The 0-based index of the current iteration. */
  index = -1
  /** The 1-based number of the current iteration. */
  iteration = 0
  /** Whether this is the first iteration. */
  first = true
  /** Whether this is the last iteration. */
  last = false
  /** Whether this is an odd iteration (true on the 1st, 3rd, …). */
  odd = false
  /** Whether this is an even iteration (true on the 2nd, 4th, …). */
  even = true
  /** How many iterations remain after the current one. */
  remaining: number
  /** The total number of items being iterated. */
  readonly count: number
  /** The nesting depth of this loop (1 for a top-level loop). */
  readonly depth: number
  /** The enclosing loop's variable, when this loop is nested. */
  readonly parent: LoopVariable | undefined

  constructor(count: number, parent?: LoopVariable) {
    this.count = count
    this.remaining = count
    this.depth = parent === undefined ? 1 : parent.depth + 1
    this.parent = parent
  }

  /** Advance to the next iteration (the compiled loop calls this at the top of each pass). */
  advance(): void {
    this.index = this.iteration
    this.iteration += 1
    this.first = this.index === 0
    this.odd = !this.odd
    this.even = !this.even
    this.remaining = this.count - this.iteration
    this.last = this.iteration === this.count
  }
}

/** Whether `value` is a {@link LoopVariable} (how compiled loops find their parent loop). */
export function isLoop(value: unknown): value is LoopVariable {
  return value instanceof LoopVariable
}

/**
 * Normalize a `@foreach (items as item)` collection to an array of values: arrays pass through,
 * iterables are spread, plain objects yield their values (PHP `foreach` semantics), strings their
 * characters, and nullish collections iterate zero times.
 */
export function loopItems(value: unknown): unknown[] {
  if (value === null || value === undefined) return []
  if (Array.isArray(value)) return value
  // eslint-disable-next-line @typescript-eslint/no-misused-spread -- code-point iteration is the documented contract for strings
  if (typeof value === 'string') return [...value]
  if (typeof value === 'object') {
    if (Symbol.iterator in value) return [...(value as Iterable<unknown>)]
    return Object.values(value)
  }
  return []
}

/**
 * Normalize a `@foreach (items as key => value)` collection to `[key, value]` entries: `Map`s keep
 * their keys, everything else goes through `Object.entries` (array indices become string keys, as
 * `Object.entries` defines), and nullish collections iterate zero times.
 */
export function loopEntries(value: unknown): [unknown, unknown][] {
  if (value === null || value === undefined) return []
  if (value instanceof Map) return [...(value as Map<unknown, unknown>).entries()]
  if (typeof value === 'object') return Object.entries(value)
  return []
}

/** Escape the JSON-significant HTML characters into `\uXXXX` sequences (PHP's `JSON_HEX_*` flags). */
function escapeJsonForHtml(json: string): string {
  return json
    .replaceAll(/\\([\s\S])/g, (match, escaped: string) =>
      escaped === '"' ? String.raw`\u0022` : match,
    )
    .replaceAll('<', String.raw`\u003C`)
    .replaceAll('>', String.raw`\u003E`)
    .replaceAll('&', String.raw`\u0026`)
    .replaceAll("'", String.raw`\u0027`)
}

/**
 * Encode a value as HTML-safe JSON for `@json` (the Laravel `json_encode` with `JSON_HEX_TAG |
 * JSON_HEX_APOS | JSON_HEX_AMP | JSON_HEX_QUOT`): `<`, `>`, `&`, `'`, and in-string `"` become
 * `\uXXXX` escapes so the payload is safe inside `<script>` blocks; string-delimiter quotes remain
 * (use `@js`/{@link jsEncode} for HTML-attribute contexts). `space` pretty-prints, as
 * `JSON.stringify` does.
 */
export function jsonEncode(value: unknown, space?: number | string): string {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return 'null'
  return escapeJsonForHtml(JSON.stringify(value, undefined, space))
}

/**
 * Encode a value as a JavaScript expression for `@js` (the Laravel `Js::from`): scalars become
 * literals, strings a single-quoted literal, and objects/arrays `JSON.parse('…')` — in every case
 * the result contains no `<`, `>`, `&`, `'`, or `"` characters, so it is safe in single- or
 * double-quoted HTML attributes as well as `<script>` blocks.
 */
export function jsEncode(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'string') return `'${jsonEncode(value).slice(1, -1)}'`
  const json = jsonEncode(value)
  if (json === '[]' || json === '{}') return json
  const literal = json.replaceAll('\\', '\\\\').replaceAll('"', String.raw`\u0022`)
  return `JSON.parse('${literal}')`
}

/**
 * Evaluate an `@can`/`@cannot` check against the view's `can` function (the Laravel
 * `Gate::check`): when the view data provides `can(ability, ...args)` its boolean result decides
 * the block; when there is no such function every ability is denied.
 */
export function gateCheck(gate: unknown, ...args: unknown[]): boolean {
  if (typeof gate !== 'function') return false
  return Boolean((gate as (...gateArgs: unknown[]) => unknown)(...args))
}

/** Evaluate `@canany([...abilities], ...args)`: true when any ability passes {@link gateCheck}. */
export function gateAny(gate: unknown, abilities: unknown, ...args: unknown[]): boolean {
  if (!Array.isArray(abilities)) return gateCheck(gate, abilities, ...args)
  return abilities.some((ability) => gateCheck(gate, ability, ...args))
}

/**
 * Read `key` from the view's `session` value for `@session` (the Laravel `session()->get(...)`).
 * The convention, in order of precedence: a function is called as `session(key)`; a `Map` or any
 * object with a `get` method is asked via `.get(key)`; a plain object (e.g. flashed data) is
 * indexed. Anything else — including a missing `session` — yields `undefined`.
 */
export function sessionGet(source: unknown, key: string): unknown {
  if (source === null || source === undefined) return undefined
  if (typeof source === 'function') return (source as (sessionKey: string) => unknown)(key)
  if (typeof source === 'object') {
    const accessor = (source as { get?: unknown }).get
    if (typeof accessor === 'function') {
      return (accessor as (sessionKey: string) => unknown).call(source, key)
    }
    return (source as Record<string, unknown>)[key]
  }
  return undefined
}

/** Whether the engine's environment matches an `@env` argument (a name or an array of names). */
export function envMatches(current: string, target: unknown): boolean {
  if (Array.isArray(target)) return target.includes(current)
  return target === current
}

/** The environment used when none is configured: `process.env['APP_ENV'] ?? 'production'`. */
export function defaultEnvironment(): string {
  return process.env['APP_ENV'] ?? 'production'
}
