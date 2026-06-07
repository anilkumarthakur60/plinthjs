/**
 * `Translator` — the Laravel `Illuminate\Translation\Translator` equivalent. Holds a bag of
 * messages per locale, resolves dot-path keys (with a fallback locale), interpolates `:name`
 * placeholders (honouring casing variants), and picks the right plural form for a `count`.
 *
 * Messages may be added as nested objects (`addMessages`) or as flat dot-key records
 * (`addLines`); both resolve through `@mason/support`'s `dataGet`, so a key like `auth.failed`
 * walks the nested structure regardless of how it was loaded.
 */

import { dataGet, isPlainObject } from '@mason/support'

/** A nested message bag — values are strings or further nested objects. */
export interface MessageBag {
  [key: string]: string | MessageBag
}

/** Placeholder replacements for `:name`-style tokens. Values are stringified before injection. */
export type Replacements = Record<string, string | number>

/** Options for constructing a {@link Translator} — the `app.locale` / `app.fallback_locale` pair. */
export interface TranslatorOptions {
  /** The active locale, e.g. `'en'`. Resolved first by {@link Translator.get}. */
  locale: string
  /** The fallback locale consulted when a key is missing in the active locale. */
  fallback: string
}

/**
 * Parse a single explicit-range plural segment, e.g. `{0}`, `{2}`, `[1,19]`, or `[20,*]`.
 * Returns the matcher predicate and the message text, or `null` when the segment has no
 * leading interval (a bare pipe form like `singular`/`plural`).
 */
interface PluralSegment {
  /** Whether `count` falls inside this segment's interval. */
  matches(count: number): boolean
  /** The message text for this segment, with the interval prefix stripped. */
  text: string
}

/** Matches a leading `{n}` exact form or `[lo,hi]`/`[lo,*]` range, capturing the inner spec. */
const INTERVAL_PATTERN = /^[{[]([^[\]{}]*)[}\]]/

/**
 * Parse the interval prefix of a plural segment. `{n}` matches `count === n`; `[lo,hi]` matches
 * an inclusive range where `hi` may be `*` for "and above". A segment without a prefix never
 * matches an explicit range and is returned with `matches` always false.
 */
function parseSegment(segment: string): PluralSegment {
  const match = INTERVAL_PATTERN.exec(segment)
  if (!match) {
    return { matches: () => false, text: segment.trim() }
  }
  const spec = match[1]!.trim()
  const text = segment.slice(match[0].length).trim()
  const isRange = segment.startsWith('[')

  if (!isRange) {
    const exact = Number(spec)
    return { matches: (count) => Number.isFinite(exact) && count === exact, text }
  }

  const [lowRaw, highRaw] = spec.split(',').map((part) => part.trim())
  const low = Number(lowRaw)
  const high = highRaw === '*' ? Number.POSITIVE_INFINITY : Number(highRaw ?? lowRaw)
  return {
    matches: (count) => count >= low && count <= high,
    text,
  }
}

/**
 * `Translator` — resolves translation keys to strings with replacements and pluralization.
 * The `Illuminate\Translation\Translator` equivalent; holds an in-memory bag of locales.
 */
export class Translator {
  private readonly messages = new Map<string, MessageBag>()
  private locale: string
  private fallback: string

  /**
   * @param options The active `locale` and the `fallback` locale consulted on a miss.
   */
  constructor(options: TranslatorOptions) {
    this.locale = options.locale
    this.fallback = options.fallback
  }

  /**
   * Merge a nested message bag into `locale`, deep-merging with anything already registered.
   * The Laravel "load a translation file" equivalent — `addMessages('en', { auth: { failed } })`.
   */
  addMessages(locale: string, messages: MessageBag): this {
    const existing = this.messages.get(locale) ?? {}
    this.messages.set(locale, mergeBags(existing, messages))
    return this
  }

  /**
   * Merge flat dot-keyed lines (`{ 'auth.failed': '…' }`) into `locale`, expanding each dot-path
   * into the nested bag so it resolves identically to {@link Translator.addMessages}.
   */
  addLines(locale: string, lines: Record<string, string>): this {
    const expanded: MessageBag = {}
    for (const [key, line] of Object.entries(lines)) {
      assignPath(expanded, key.split('.'), line)
    }
    return this.addMessages(locale, expanded)
  }

  /** The currently active locale — the `App::getLocale()` equivalent. */
  getLocale(): string {
    return this.locale
  }

  /** Set the active locale — the `App::setLocale()` equivalent. */
  setLocale(locale: string): this {
    this.locale = locale
    return this
  }

  /** Set the fallback locale — the `App::setFallbackLocale()` equivalent. */
  setFallback(fallback: string): this {
    this.fallback = fallback
    return this
  }

  /**
   * Whether `key` resolves to a string in the given (or current) locale — the `Lang::has()`
   * equivalent. Does not consult the fallback locale.
   */
  has(key: string, locale?: string): boolean {
    return typeof this.resolve(key, locale ?? this.locale) === 'string'
  }

  /**
   * Resolve `key` to its translated string, then interpolate `replacements`. Tries the given (or
   * current) locale first, then the fallback locale, and finally returns `key` itself when nothing
   * matches — the Laravel `trans()` / `__()` equivalent.
   */
  get(key: string, replacements: Replacements = {}, locale?: string): string {
    const active = locale ?? this.locale
    const line = this.resolve(key, active) ?? this.resolve(key, this.fallback)
    if (typeof line !== 'string') return key
    return makeReplacements(line, replacements)
  }

  /**
   * Pick the plural form of `key` for `count`, then interpolate `replacements`. Supports the pipe
   * form `'singular|plural'` (`count === 1` picks the first) and explicit interval forms such as
   * `'{0} none|[1,19] some|[20,*] many'`. The `count` is injected as `:count` automatically — the
   * Laravel `trans_choice()` equivalent.
   */
  choice(key: string, count: number, replacements: Replacements = {}, locale?: string): string {
    const line = this.get(key, {}, locale)
    const withCount: Replacements = { count, ...replacements }
    const form = selectPluralForm(line, count)
    return makeReplacements(form, withCount)
  }

  /** Resolve a dot-path key to a string within `locale`, or `undefined` when absent. */
  private resolve(key: string, locale: string): string | undefined {
    const bag = this.messages.get(locale)
    if (!bag) return undefined

    const found: unknown = dataGet(bag, key)
    return typeof found === 'string' ? found : undefined
  }
}

/** Deep-merge `incoming` into a copy of `base`, with nested bags merged recursively. */
function mergeBags(base: MessageBag, incoming: MessageBag): MessageBag {
  const result: MessageBag = { ...base }
  for (const [key, value] of Object.entries(incoming)) {
    const existing = result[key]
    result[key] =
      isPlainObject(value) && isPlainObject(existing)
        ? mergeBags(existing as MessageBag, value as MessageBag)
        : value
  }
  return result
}

/** Assign `value` at the dot-path `segments` within `bag`, creating intermediate bags as needed. */
function assignPath(bag: MessageBag, segments: string[], value: string): void {
  let current = bag
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i]!
    const next = current[segment]

    if (isPlainObject(next)) {
      current = next as MessageBag
    } else {
      const created: MessageBag = {}
      current[segment] = created
      current = created
    }
  }
  current[segments.at(-1)!] = value
}

/**
 * Split a translation line on `|` and pick the segment matching `count`. Explicit interval
 * segments (`{n}`, `[lo,hi]`) win when one matches; otherwise the bare pipe form is used
 * (`count === 1` picks the first segment, anything else picks the last). Falls back to the whole
 * line when there are no segments.
 */
function selectPluralForm(line: string, count: number): string {
  const segments = line.split('|')
  if (segments.length === 0) return line

  const everyIntervalled = segments.every((raw) => INTERVAL_PATTERN.test(raw))

  // Prefer an explicit interval match when a segment declares one.
  for (const raw of segments) {
    if (INTERVAL_PATTERN.test(raw)) {
      const segment = parseSegment(raw)
      if (segment.matches(count)) return segment.text
    }
  }

  // Every segment was an interval but none matched: there is no applicable form.
  if (everyIntervalled) return ''

  // Bare pipe form: first segment for the singular, last for the plural.
  const first = segments[0]!
  const last = segments.at(-1)!
  return (count === 1 ? first : last).trim()
}

/**
 * Interpolate `:name`-style placeholders in `line`. The replacement key is matched
 * case-insensitively against the token, and the token's own casing decides the output casing:
 * `:NAME` upper-cases the value, `:Name` capitalizes it, and `:name` injects it verbatim.
 * Longer keys are substituted first so `:name_full` is not clobbered by `:name`.
 */
function makeReplacements(line: string, replacements: Replacements): string {
  // eslint-disable-next-line unicorn/no-array-sort -- lib:ES2022 target lacks Array.toSorted; sort is on a fresh Object.keys array
  const keys = Object.keys(replacements).sort((a, b) => b.length - a.length)
  let result = line
  for (const key of keys) {
    const raw = String(replacements[key])
    result = result.replace(buildTokenPattern(key), (token) => recase(token, raw))
  }
  return result
}

/** Build a regex matching `:key` with optional trailing word chars stripped for casing detection. */
function buildTokenPattern(key: string): RegExp {
  // Match a colon, the key (case-insensitively), not followed by a word char so `:name` does not
  // partially match `:names`.
  return new RegExp(`:(${escapeRegExp(key)})(?![A-Za-z0-9_])`, 'gi')
}

/** Decide the output casing of `value` from the casing of the matched token (sans leading `:`). */
function recase(token: string, value: string): string {
  const matched = token.slice(1) // drop the leading ':'
  // All-upper token (and the key has letters to compare against) -> upper-case the value.
  if (matched.toUpperCase() === matched && matched.toLowerCase() !== matched) {
    return value.toUpperCase()
  }
  // Leading-upper token -> capitalize the value.
  const firstChar = matched.charAt(0)
  if (firstChar === firstChar.toUpperCase() && firstChar !== firstChar.toLowerCase()) {
    return value.charAt(0).toUpperCase() + value.slice(1)
  }
  return value
}

/** Escape regex metacharacters in a placeholder key. */
function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
}
