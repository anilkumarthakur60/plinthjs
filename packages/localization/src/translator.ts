/**
 * `Translator` — the Laravel `Illuminate\Translation\Translator` equivalent. Holds a bag of
 * messages per locale, resolves dot-path keys (with a fallback locale), interpolates `:name`
 * placeholders (honouring casing variants), and picks the right plural form for a `count`.
 *
 * Messages may be added as nested objects (`addMessages`) or as flat dot-key records
 * (`addLines`); both resolve through `@plinthjs/support`'s `dataGet`, so a key like `auth.failed`
 * walks the nested structure regardless of how it was loaded.
 */

import { dataGet, isPlainObject } from '@plinthjs/support'

import { FileLoader, JSON_GROUP } from './loader'
import { getPluralIndex } from './message-selector'

import type { Loader } from './loader'

/** A nested message bag — values are strings or further nested objects. */
export interface MessageBag {
  [key: string]: string | MessageBag
}

/**
 * A flat string-keyed map where the key IS the source sentence — Laravel's JSON translation files
 * (`lang/fr.json`). Looked up literally (never split on dots) by {@link Translator.get}, so a key
 * like `'I agree to the :attribute'` or `'Mr. Smith'` resolves as a whole.
 */
export type StringBag = Record<string, string>

/** Placeholder replacements for `:name`-style tokens. Values are stringified before injection. */
export type Replacements = Record<string, string | number>

/** Options for constructing a {@link Translator} — the `app.locale` / `app.fallback_locale` pair. */
export interface TranslatorOptions {
  /** The active locale, e.g. `'en'`. Resolved first by {@link Translator.get}. */
  locale: string
  /**
   * The fallback locale (or an ordered chain of them) consulted when a key is missing in the
   * active locale, in order, before {@link Translator.get} returns the key itself.
   */
  fallback: string | readonly string[]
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

/**
 * Matches a leading `{n}` exact form or `[lo,hi]`/`[lo,*]` range, capturing the inner spec. The
 * inner character class mirrors Laravel's condition pattern (`[-?\d|*,.]`), so a brace
 * placeholder such as `{count}` is NOT mistaken for an interval and survives into the segment.
 */
const INTERVAL_PATTERN = /^[{[]([-?\d|*,.]*)[}\]]/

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
  private readonly strings = new Map<string, StringBag>()
  /** Per-locale vendor bags, keyed by namespace (`namespace::group.key` resolution). */
  private readonly namespaced = new Map<string, Map<string, MessageBag>>()
  /** The `'locale|namespace|group'` slices already pulled from the loader (incl. negative hits). */
  private readonly loaded = new Set<string>()
  /** The optional loader seam consulted on a cache-miss; lazily a {@link FileLoader} when needed. */
  private loader: Loader | undefined
  private locale: string
  private fallback: string[]

  /**
   * @param options The active `locale` and the `fallback` locale (or chain) consulted on a miss.
   */
  constructor(options: TranslatorOptions) {
    this.locale = options.locale
    this.fallback = normaliseFallback(options.fallback)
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

  /**
   * Register a flat string-keyed map for `locale`, where each key is the source sentence — the
   * Laravel JSON translation files (`lang/fr.json`) consumed by `__('Some sentence')`. Keys are
   * matched literally, so they may contain dots or punctuation. Successive calls merge, with later
   * values overriding earlier ones for the same key.
   */
  addStrings(locale: string, strings: StringBag): this {
    const existing = this.strings.get(locale) ?? {}
    this.strings.set(locale, { ...existing, ...strings })
    return this
  }

  /**
   * Install the {@link Loader} consulted on a cache-miss — the `Translator` constructor's loader
   * argument in Laravel. Replaces any previously installed (or lazily created) loader. Pass it once
   * up front, or rely on {@link Translator.addPath} / {@link Translator.addNamespace} /
   * {@link Translator.addJsonPath} to build a {@link FileLoader} on demand.
   */
  setLoader(loader: Loader): this {
    this.loader = loader
    return this
  }

  /** The installed loader, or `undefined` when none has been set or lazily created yet. */
  getLoader(): Loader | undefined {
    return this.loader
  }

  /**
   * Point the translator at a base `directory` of grouped (`<dir>/<locale>/<group>.json`) and flat
   * JSON (`<dir>/<locale>.json`) files — a convenience that lazily creates a {@link FileLoader}.
   * Files are only read on a cache-miss, never eagerly scanned. Calling this when a custom
   * {@link Loader} (non-{@link FileLoader}) is installed throws, since it cannot be configured.
   */
  addPath(directory: string): this {
    this.fileLoader(directory)
    return this
  }

  /**
   * Register a vendor `namespace` served from `directory` — the `Lang::addNamespace()` equivalent.
   * Resolves `namespace::group.key` by reading `<directory>/<locale>/<group>.json` on a cache-miss.
   * Lazily creates a backing {@link FileLoader}.
   */
  addNamespace(namespace: string, directory: string): this {
    this.fileLoader().addNamespace(namespace, directory)
    return this
  }

  /**
   * Register a `directory` of flat JSON (string-key) files (`<directory>/<locale>.json`) — the
   * `Lang::addJsonPath()` equivalent. The message IS the key when no translation is found. Lazily
   * creates a backing {@link FileLoader}; multiple paths merge in registration order.
   */
  addJsonPath(directory: string): this {
    this.fileLoader().addJsonPath(directory)
    return this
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

  /**
   * The fallback locale — the `App::getFallbackLocale()` equivalent. Returns the first locale of
   * the configured chain (the empty string when no fallback is set).
   */
  getFallback(): string {
    return this.fallback[0] ?? ''
  }

  /** The full ordered fallback chain consulted on a miss, as a fresh array. */
  getFallbackChain(): string[] {
    return [...this.fallback]
  }

  /**
   * Set the fallback locale, or an ordered chain of them — the `App::setFallbackLocale()`
   * equivalent. Each is consulted in turn by {@link Translator.get} before the key is returned.
   */
  setFallback(fallback: string | readonly string[]): this {
    this.fallback = normaliseFallback(fallback)
    return this
  }

  /**
   * Whether `key` resolves to a string in `locale` — the `Lang::hasForLocale()` equivalent. Checks
   * the JSON-string map then the nested bag; does not consult the fallback chain.
   */
  hasForLocale(key: string, locale?: string): boolean {
    return this.resolve(key, locale ?? this.locale) !== undefined
  }

  /**
   * Whether `key` resolves to a string in the given (or current) locale — the `Lang::has()`
   * equivalent. Does not consult the fallback chain.
   */
  has(key: string, locale?: string): boolean {
    return this.hasForLocale(key, locale ?? this.locale)
  }

  /**
   * Resolve `key` to its translated string, then interpolate `replacements`. Tries the given (or
   * current) locale first, then each fallback locale in turn, and finally returns `key` itself when
   * nothing matches — the Laravel `trans()` / `__()` equivalent. Within each locale the literal
   * JSON-string map is consulted before the nested dot-path bag.
   */
  get(key: string, replacements: Replacements = {}, locale?: string): string {
    const active = locale ?? this.locale
    let line = this.resolve(key, active)
    for (let i = 0; line === undefined && i < this.fallback.length; i++) {
      line = this.resolve(key, this.fallback[i]!)
    }
    if (line === undefined) return key
    return makeReplacements(line, replacements)
  }

  /**
   * Pick the plural form of `key` for `count`, then interpolate `replacements`. Explicit interval
   * forms such as `'{0} none|[1,19] some|[20,*] many'` win first; otherwise the pipe segment is
   * picked by the locale's plural rule (`'singular|plural'` for English, three Slavic forms for
   * `ru`, six for `ar`, …). The `count` is injected automatically as both `:count` and the brace
   * form `{count}` — the Laravel `trans_choice()` equivalent.
   */
  choice(key: string, count: number, replacements: Replacements = {}, locale?: string): string {
    const effectiveLocale = locale ?? this.locale
    const line = this.get(key, {}, effectiveLocale)
    const withCount: Replacements = { count, ...replacements }
    const form = selectPluralForm(line, count, effectiveLocale)
    return makeReplacements(form, withCount)
  }

  /**
   * Resolve `key` to a string within `locale`. The literal JSON-string map wins first (Laravel's
   * JSON loader precedence), then the nested dot-path bag. Returns `undefined` when absent.
   */
  private resolve(key: string, locale: string): string | undefined {
    const { namespace, group, item } = parseKey(key)

    if (namespace !== JSON_GROUP) {
      this.ensureLoaded(locale, group, namespace)
      const bag = this.namespaced.get(locale)?.get(namespace)
      const found: unknown = bag && item !== undefined ? dataGet(bag, item) : undefined
      return typeof found === 'string' ? found : undefined
    }

    // Default namespace: literal JSON string map first (Laravel's JSON precedence), lazily loaded.
    this.ensureLoaded(locale, JSON_GROUP, JSON_GROUP)
    const string = this.strings.get(locale)?.[key]
    if (typeof string === 'string') return string

    // Then the nested dot-path bag, loading the addressed group from disk on a cache-miss.
    if (group !== undefined) this.ensureLoaded(locale, group, JSON_GROUP)
    const bag = this.messages.get(locale)
    if (!bag) return undefined

    const found: unknown = dataGet(bag, key)
    return typeof found === 'string' ? found : undefined
  }

  /**
   * Pull a `locale`/`group`/`namespace` slice from the loader once, caching the result (and the
   * fact that it was attempted, so a negative hit is not retried). No-op when no loader is set, when
   * there is no group to address, or when the slice has already been loaded.
   */
  private ensureLoaded(locale: string, group: string | undefined, namespace: string): void {
    if (this.loader === undefined || group === undefined) return
    const token = `${locale}|${namespace}|${group}`
    if (this.loaded.has(token)) return
    this.loaded.add(token)

    const bag = this.loader.load(locale, group, namespace)
    if (!bag) return

    if (group === JSON_GROUP) {
      this.addStrings(locale, bag as StringBag)
    } else if (namespace === JSON_GROUP) {
      this.addMessages(locale, { [group]: bag })
    } else {
      this.mergeNamespaced(locale, namespace, { [group]: bag })
    }
  }

  /** Deep-merge a loaded vendor `bag` into the per-locale namespaced cache. */
  private mergeNamespaced(locale: string, namespace: string, bag: MessageBag): void {
    let perLocale = this.namespaced.get(locale)
    if (!perLocale) {
      perLocale = new Map<string, MessageBag>()
      this.namespaced.set(locale, perLocale)
    }
    perLocale.set(namespace, mergeBags(perLocale.get(namespace) ?? {}, bag))
  }

  /**
   * Return the backing {@link FileLoader}, creating one (optionally rooted at `directory`) when no
   * loader is set. Throws when a non-{@link FileLoader} loader is installed, since the path /
   * namespace helpers can only configure a {@link FileLoader}.
   */
  private fileLoader(directory?: string): FileLoader {
    if (this.loader === undefined) {
      const created = directory === undefined ? new FileLoader() : new FileLoader({ directory })
      this.loader = created
      return created
    }
    if (!(this.loader instanceof FileLoader)) {
      throw new TypeError(
        'addPath/addNamespace/addJsonPath require a FileLoader; a custom Loader is installed.',
      )
    }
    if (directory !== undefined) this.loader.addJsonPath(directory)
    return this.loader
  }
}

/** Coerce a fallback option (a single locale or a chain) into an array, dropping empty entries. */
function normaliseFallback(fallback: string | readonly string[]): string[] {
  const chain = typeof fallback === 'string' ? [fallback] : [...fallback]
  return chain.filter((locale) => locale.length > 0)
}

/** A parsed translation key — the Laravel `NamespacedItemResolver::parseKey()` equivalent. */
interface ParsedKey {
  /** The vendor namespace before `::`, or `'*'` (the default app namespace) when absent. */
  namespace: string
  /** The first dot-segment — the file/group to load — or `undefined` for an empty key. */
  group: string | undefined
  /** The full dot-path within the group's bag, or `undefined` for an empty key. */
  item: string | undefined
}

/**
 * Split `key` into its `namespace::group.item` parts. A leading `namespace::` scopes the lookup to
 * a vendor namespace (default `'*'`); the remainder's first dot-segment is the group and the whole
 * remainder is the item path resolved within that group's bag.
 */
function parseKey(key: string): ParsedKey {
  const separator = key.indexOf('::')
  const namespace = separator === -1 ? JSON_GROUP : key.slice(0, separator)
  const rest = separator === -1 ? key : key.slice(separator + 2)
  if (rest.length === 0) return { namespace, group: undefined, item: undefined }
  const dot = rest.indexOf('.')
  const group = dot === -1 ? rest : rest.slice(0, dot)
  return { namespace, group, item: rest }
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
 * Split a translation line on `|` and pick the segment matching `count` — the Laravel
 * `MessageSelector::choose` equivalent. Explicit interval segments (`{n}`, `[lo,hi]`) win when
 * one matches; otherwise the interval prefixes are stripped and the segment is picked by the
 * locale's plural index (see {@link getPluralIndex}), falling back to the first segment when the
 * line declares fewer forms than the rule asks for.
 */
function selectPluralForm(line: string, count: number, locale: string): string {
  const segments = line.split('|')

  // Prefer an explicit interval match when a segment declares one.
  for (const raw of segments) {
    if (INTERVAL_PATTERN.test(raw)) {
      const segment = parseSegment(raw)
      if (segment.matches(count)) return segment.text
    }
  }

  // No interval applied: strip prefixes and pick by the locale's plural rule.
  const stripped = segments.map((raw) => parseSegment(raw).text)
  if (stripped.length === 1) return stripped[0]!
  return stripped[getPluralIndex(locale, count)] ?? stripped[0]!
}

/**
 * Interpolate placeholders in `line`. The Laravel `:name` form honours the token's casing —
 * `:NAME` upper-cases the value, `:Name` capitalizes it, `:name` injects it verbatim — and the
 * brace form `{name}` injects the value verbatim (used by the message-format style `{count}`).
 * The replacement key is matched case-insensitively. Longer keys are substituted first so
 * `:name_full` is not clobbered by `:name`.
 */
function makeReplacements(line: string, replacements: Replacements): string {
  // eslint-disable-next-line unicorn/no-array-sort -- lib:ES2022 target lacks Array.toSorted; sort is on a fresh Object.keys array
  const keys = Object.keys(replacements).sort((a, b) => b.length - a.length)
  let result = line
  for (const key of keys) {
    const raw = String(replacements[key])
    result = result.replace(buildColonPattern(key), (token) => recase(token, raw))
    result = result.replace(buildBracePattern(key), raw)
  }
  return result
}

/** Build a regex matching `:key`, with trailing word chars excluded so `:name` skips `:names`. */
function buildColonPattern(key: string): RegExp {
  // Match a colon, the key (case-insensitively), not followed by a word char so `:name` does not
  // partially match `:names`.
  return new RegExp(`:(${escapeRegExp(key)})(?![A-Za-z0-9_])`, 'gi')
}

/** Build a regex matching the brace form `{key}` (case-insensitively), e.g. `{count}`. */
function buildBracePattern(key: string): RegExp {
  return new RegExp(String.raw`\{${escapeRegExp(key)}\}`, 'gi')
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
