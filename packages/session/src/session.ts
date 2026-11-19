/**
 * The session itself. A {@link Session} wraps a
 * session id and an attribute bag, exposing the familiar `get`/`put`/`pull`/`flash` API. Flash data
 * uses the conventional `_flash.old` / `_flash.new` convention: keys flashed this request live under
 * `new` and are promoted to `old` (then cleared) by {@link Session.ageFlashData} on the next load,
 * giving the "available this request and the next" lifetime. CSRF tokens are lazily minted via the
 * injected {@link generateToken}. The session never reads the clock itself - persistence/timing is
 * the {@link import('./manager').SessionManager}'s concern.
 */

import { dataGet } from '@plinthjs/support'

import { generateToken } from './csrf'

/** Internal key holding the flash bookkeeping (`{ old: string[]; new: string[] }`). */
const FLASH_KEY = '_flash'
/** Internal key holding the lazily generated CSRF token. */
const TOKEN_KEY = '_token'
/** Internal key holding the previous URL recorded for redirect-back. */
const PREVIOUS_URL_KEY = '_previous'
/** Internal key under which flashed old input lives, matching the conventional `_old_input`. */
const OLD_INPUT_KEY = '_old_input'

/** Shape of the flash bookkeeping stored under {@link FLASH_KEY}. */
interface FlashBag {
  /** Keys flashed on a prior request, still visible this request, cleared on the next age. */
  old: string[]
  /** Keys flashed this request; promoted to {@link FlashBag.old} on the next {@link Session.ageFlashData}. */
  new: string[]
}

/**
 * `Session`. Holds the session id and attribute bag and
 * exposes attribute access, flash data, CSRF token management, and id rotation. Construct it with an
 * id and an initial bag (typically from a {@link import('./store').SessionStore}); a manager calls
 * {@link Session.ageFlashData} right after loading so flash lifetimes advance exactly once per
 * request.
 */
export class Session {
  /**
   * @param id         The session id (an opaque token; the manager mints it from `node:crypto`).
   * @param attributes The initial attribute bag, defaulting to empty for a brand-new session.
   */
  /** Mints fresh ids for {@link Session.regenerate}/{@link Session.invalidate} with no explicit id. */
  private idGenerator: (() => string) | undefined

  /** Ids this session has rotated away from; the manager destroys them in the store on save. */
  private retiredIds: string[] = []

  constructor(
    private id: string,
    private attributes: Record<string, unknown> = {},
  ) {}

  /** The current session id. The `getId` equivalent. */
  getId(): string {
    return this.id
  }

  /** Replace the session id without touching the bag. The `setId` equivalent. */
  setId(id: string): void {
    this.id = id
  }

  /**
   * Teach the session how to mint its own ids, so {@link Session.regenerate}/{@link Session.invalidate}
   * can be called with no argument. The {@link SessionManager} installs this on start; explicit-id
   * callers never need it.
   */
  useIdGenerator(generator: () => string): void {
    this.idGenerator = generator
  }

  /** A fresh id from the installed generator, or a clear error when none was installed. */
  private freshId(): string {
    if (this.idGenerator === undefined) {
      throw new Error(
        'Session.regenerate()/invalidate() need an id. Pass one explicitly, or let the SessionManager install an id generator (it does so on start()).',
      )
    }
    return this.idGenerator()
  }

  /** Every attribute in the bag (including the internal `_flash`/`_token` keys). The `all` equivalent. */
  all(): Record<string, unknown> {
    return { ...this.attributes }
  }

  /** Fetch an attribute, returning `fallback` (default `null`) when it is absent. The `get` equivalent. */
  get<T = unknown>(key: string, fallback: T | null = null): T | null {
    if (Object.hasOwn(this.attributes, key)) return this.attributes[key] as T
    return fallback
  }

  /** Store an attribute. The `put` equivalent. */
  put(key: string, value: unknown): void {
    this.attributes[key] = value
  }

  /** Whether the bag holds the key with a non-`null`/non-`undefined` value. The `has` equivalent. */
  has(key: string): boolean {
    return Object.hasOwn(this.attributes, key) && this.attributes[key] != null
  }

  /** Whether the bag contains the key at all, regardless of value. The `exists` equivalent. */
  exists(key: string): boolean {
    return Object.hasOwn(this.attributes, key)
  }

  /**
   * Whether at least one of the given keys is present with a non-`null`/non-`undefined` value -
   * the `hasAny` equivalent, i.e. `keys.some(has)`.
   */
  hasAny(keys: string[]): boolean {
    return keys.some((key) => this.has(key))
  }

  /** Remove an attribute. The `forget` equivalent. */
  forget(key: string): void {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- session attributes are a string-keyed record; key-based removal is the intended API
    delete this.attributes[key]
  }

  /** Remove every attribute, including flash and token bookkeeping. The `flush` equivalent. */
  flush(): void {
    this.attributes = {}
  }

  /** Fetch then remove an attribute, returning `fallback` when absent. The `pull` equivalent. */
  pull<T = unknown>(key: string, fallback: T | null = null): T | null {
    const value = this.get<T>(key, fallback)
    this.forget(key)
    return value
  }

  /** Fetch then remove an attribute - the `remove` equivalent, an alias of {@link Session.pull}. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T is the caller-supplied cast type for the removed value, matching pull's call-site inference
  remove<T = unknown>(key: string): T | null {
    return this.pull<T>(key)
  }

  /** Add `amount` (default 1) to a numeric attribute, seeding `0` when absent. The `increment` equivalent. */
  increment(key: string, amount = 1): number {
    const current = this.get(key)
    const base = typeof current === 'number' ? current : 0
    const next = base + amount
    this.put(key, next)
    return next
  }

  /** Subtract `amount` (default 1) from a numeric attribute. The `decrement` equivalent. */
  decrement(key: string, amount = 1): number {
    return this.increment(key, -amount)
  }

  /**
   * Whether the bag lacks the key or holds `null`/`undefined` there - the `missing` equivalent and
   * the exact inverse of {@link Session.has}.
   */
  missing(key: string): boolean {
    return !this.has(key)
  }

  /**
   * Append `value` to the array stored at `key` - the `push` equivalent. Seeds `[]` when the key is
   * absent; when the existing value is not an array the usual reader yields `[]`, so the prior value
   * is discarded and replaced with `[value]`.
   */
  push(key: string, value: unknown): void {
    const current = this.get(key)
    const array = Array.isArray(current) ? [...(current as unknown[])] : []
    array.push(value)
    this.put(key, array)
  }

  /**
   * Return the value at `key`, or compute it via `callback`, store it, and return it - the
   * `remember` equivalent. The callback runs only when the key is absent (`has` is false).
   */
  remember<T>(key: string, callback: () => T): T {
    if (this.has(key)) return this.get<T>(key) as T
    const value = callback()
    this.put(key, value)
    return value
  }

  /** Merge many attributes into the bag at once - the `replace` equivalent. */
  replace(attributes: Record<string, unknown>): void {
    for (const key of Object.keys(attributes)) {
      this.put(key, attributes[key])
    }
  }

  /** A new record holding only the given keys that are present - the `only` equivalent. */
  only(keys: string[]): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const key of keys) {
      if (Object.hasOwn(this.attributes, key)) out[key] = this.attributes[key]
    }
    return out
  }

  /** A copy of the whole bag with the given keys removed - the `except` equivalent. */
  except(keys: string[]): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(this.attributes)) {
      if (!keys.includes(key)) out[key] = this.attributes[key]
    }
    return out
  }

  // --- Flash data -----------------------------------------------------------

  /**
   * Flash a value for this request and the next - the `flash` equivalent. The value is stored as a
   * normal attribute and its key is registered in `_flash.new`, so it survives one
   * {@link Session.ageFlashData} (the next request) before being swept away by the one after.
   */
  flash(key: string, value: unknown): void {
    this.put(key, value)
    const flash = this.flashBag()
    flash.new = addUnique(flash.new, key)
    // A key being freshly flashed should not also be aged out as "old" this request.
    flash.old = flash.old.filter((k) => k !== key)
    this.put(FLASH_KEY, flash)
  }

  /**
   * Flash a value for the current request only - the `now` equivalent. The value is set but its key
   * is registered in `_flash.old`, so the very next {@link Session.ageFlashData} clears it.
   */
  now(key: string, value: unknown): void {
    this.put(key, value)
    const flash = this.flashBag()
    flash.old = addUnique(flash.old, key)
    this.put(FLASH_KEY, flash)
  }

  /** Re-flash all currently-old flash data for one more request - the `reflash` equivalent. */
  reflash(): void {
    const flash = this.flashBag()
    flash.new = mergeUnique(flash.new, flash.old)
    flash.old = []
    this.put(FLASH_KEY, flash)
  }

  /** Re-flash the given currently-old keys for one more request - the `keep` equivalent. */
  keep(keys: string[]): void {
    const flash = this.flashBag()
    flash.new = mergeUnique(flash.new, keys)
    flash.old = flash.old.filter((k) => !keys.includes(k))
    this.put(FLASH_KEY, flash)
  }

  /**
   * Advance the flash lifetime by one request - the `ageFlashData` equivalent. Removes every value
   * whose key is still in `_flash.old` (it has now lived its two requests), then promotes
   * `_flash.new` into `_flash.old` and empties `new`. A manager calls this once right after loading
   * a session so flash data flows new -> old -> gone across exactly two requests.
   */
  ageFlashData(): void {
    const flash = this.flashBag()
    for (const key of flash.old) {
      if (!flash.new.includes(key)) this.forget(key)
    }
    flash.old = [...flash.new]
    flash.new = []
    this.put(FLASH_KEY, flash)
  }

  // --- Old input ------------------------------------------------------------

  /**
   * Flash a map of request input under `_old_input` for redirect-back form repopulation - the
   * `flashInput` equivalent. Routed through {@link Session.flash} so it ages out after exactly one
   * request like any other flash data.
   */
  flashInput(input: Record<string, unknown>): void {
    this.flash(OLD_INPUT_KEY, input)
  }

  /**
   * Read previously flashed input - the `getOldInput` equivalent. With no `key` returns the whole
   * old-input record (or `{}` when none was flashed); with a `key` returns that entry, resolved with
   * `dataGet` so dot-paths reach nested values, falling back to `fallback` (default `null`).
   */
  getOldInput(key?: string, fallback: unknown = null): unknown {
    const input = this.get<Record<string, unknown>>(OLD_INPUT_KEY)
    if (key === undefined) return input ?? {}
    if (input === null) return fallback
    return dataGet(input, key, fallback)
  }

  /** Alias of {@link Session.getOldInput} following the usual `old()` helper. */
  old(key?: string, fallback: unknown = null): unknown {
    return this.getOldInput(key, fallback)
  }

  /**
   * Whether any old input was flashed - the `hasOldInput` equivalent. With a `key`, whether that
   * (dot-path) entry resolved to a non-`null`/non-`undefined` value.
   */
  hasOldInput(key?: string): boolean {
    if (key === undefined) {
      const input = this.get<Record<string, unknown>>(OLD_INPUT_KEY)
      return input !== null && Object.keys(input).length > 0
    }
    return this.getOldInput(key) != null
  }

  // --- CSRF token -----------------------------------------------------------

  /** The CSRF token, minting and storing one lazily on first access. The `token` equivalent. */
  token(): string {
    if (typeof this.attributes[TOKEN_KEY] !== 'string') this.regenerateToken()
    return this.attributes[TOKEN_KEY] as string
  }

  /** Mint and store a fresh CSRF token. The `regenerateToken` equivalent. */
  regenerateToken(): void {
    this.put(TOKEN_KEY, generateToken())
  }

  // --- Id rotation ----------------------------------------------------------

  /**
   * Assign a fresh id while keeping the bag intact, then mint a new CSRF token - the `regenerate`
   * equivalent used to thwart session fixation on login. `newId` is optional: when omitted, the id
   * is minted from the generator the {@link SessionManager} installed on start.
   */
  regenerate(newId: string = this.freshId()): void {
    this.retire()
    this.setId(newId)
    this.regenerateToken()
  }

  /**
   * Assign a fresh id and discard every attribute - the `invalidate` equivalent used on logout. A
   * fresh CSRF token is minted lazily on the next {@link Session.token} call. `newId` is optional
   * (see {@link Session.regenerate}).
   */
  invalidate(newId: string = this.freshId()): void {
    this.flush()
    this.retire()
    this.setId(newId)
  }

  /**
   * Take (and clear) the ids this session rotated away from, so the {@link SessionManager} can
   * destroy their store entries. Without this the pre-rotation session would stay readable by
   * anyone who held the old id (the fixation window regenerate exists to close).
   */
  takeRetiredIds(): string[] {
    const ids = this.retiredIds
    this.retiredIds = []
    return ids
  }

  /** Remember the current id as retired (once) before it is replaced. */
  private retire(): void {
    if (!this.retiredIds.includes(this.id)) this.retiredIds.push(this.id)
  }

  // --- Previous URL ---------------------------------------------------------

  /** The previously visited URL recorded for redirect-back, or `null`. The `previousUrl` equivalent. */
  previousUrl(): string | null {
    return this.get<string>(PREVIOUS_URL_KEY)
  }

  /** Record the previously visited URL for redirect-back. The `setPreviousUrl` equivalent. */
  setPreviousUrl(url: string): void {
    this.put(PREVIOUS_URL_KEY, url)
  }

  /** Read the flash bookkeeping, repairing/initialising it when missing or malformed. */
  private flashBag(): FlashBag {
    const raw = this.attributes[FLASH_KEY]
    if (isFlashBag(raw)) return { old: [...raw.old], new: [...raw.new] }
    return { old: [], new: [] }
  }
}

/** Append `key` to `list` only when absent, returning a new array. */
function addUnique(list: string[], key: string): string[] {
  return list.includes(key) ? list : [...list, key]
}

/** Union of two key lists with order preserved and duplicates dropped. */
function mergeUnique(base: string[], extra: string[]): string[] {
  const out = [...base]
  for (const key of extra) {
    if (!out.includes(key)) out.push(key)
  }
  return out
}

/** Narrow an unknown attribute to a well-formed {@link FlashBag}. */
function isFlashBag(value: unknown): value is FlashBag {
  if (typeof value !== 'object' || value === null) return false
  const bag = value as Record<string, unknown>
  return (
    Array.isArray(bag['old']) &&
    Array.isArray(bag['new']) &&
    bag['old'].every((k) => typeof k === 'string') &&
    bag['new'].every((k) => typeof k === 'string')
  )
}
