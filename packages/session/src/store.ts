/**
 * The session-store seam — the Laravel `SessionHandlerInterface` / `Illuminate\Session` driver
 * contract. A {@link SessionStore} persists a session's serialized attribute bag keyed by its id,
 * exposed as an async API so file/database/Redis-backed handlers slot in without touching the
 * {@link Session} above. The first implementation is {@link ArraySessionStore}, the in-memory
 * `Illuminate\Session\ArraySessionHandler` equivalent.
 *
 * Time is injected: the array store takes `{ now?: () => number }` returning epoch milliseconds, so
 * garbage collection of expired entries is deterministic in tests. The default reads the system
 * clock.
 */

/** Epoch-millisecond clock — the seam Mason injects everywhere time is observed. */
export type Clock = () => number

/** Options for an {@link ArraySessionStore} — injects the clock so garbage collection is testable. */
export interface ArraySessionStoreOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. */
  now?: Clock
}

/**
 * The session-handler contract — the `SessionHandlerInterface` equivalent. Each method is async so
 * a handler may be backed by I/O. The attribute bag is a plain JSON-serializable record; the store
 * persists it verbatim and is unaware of flash/CSRF conventions, which live in {@link Session}.
 */
export interface SessionStore {
  /** Read the attribute bag for `id`, or `null` when the session is missing or expired. */
  read(id: string): Promise<Record<string, unknown> | null>
  /** Persist the attribute bag for `id`, overwriting any prior data. */
  write(id: string, data: Record<string, unknown>): Promise<void>
  /** Remove the session for `id`. The `destroy` equivalent — used on invalidate/logout. */
  destroy(id: string): Promise<void>
  /** Prune sessions whose last write is older than `maxLifetimeSeconds`. The `gc` equivalent. */
  gc(maxLifetimeSeconds: number): Promise<void>
}

/** A stored session: its attribute bag plus the epoch-ms instant it was last written. */
interface Entry {
  data: Record<string, unknown>
  /** Epoch-ms instant of the last {@link ArraySessionStore.write}, used to age entries out in gc. */
  touchedAt: number
}

/**
 * `ArraySessionStore` — the in-memory `Illuminate\Session\ArraySessionHandler` equivalent. Holds
 * each session's bag in a `Map` with the timestamp of its last write taken from the injected clock;
 * {@link ArraySessionStore.gc} removes any entry untouched for longer than the supplied lifetime.
 * Purely in-process and non-persistent, it is the workhorse for tests and the array session driver.
 */
export class ArraySessionStore implements SessionStore {
  private readonly entries = new Map<string, Entry>()
  private readonly now: Clock

  /**
   * @param options Injects the clock; defaults to `Date.now` so production reads the wall clock
   *                while tests pass a controllable fake for deterministic garbage collection.
   */
  constructor(options: ArraySessionStoreOptions = {}) {
    this.now = options.now ?? Date.now
  }

  /** {@inheritDoc SessionStore.read} */
  async read(id: string): Promise<Record<string, unknown> | null> {
    const entry = this.entries.get(id)
    if (entry === undefined) return null
    // Return a shallow clone so the caller mutating its bag cannot mutate our stored copy.
    return { ...entry.data }
  }

  /** {@inheritDoc SessionStore.write} */
  async write(id: string, data: Record<string, unknown>): Promise<void> {
    this.entries.set(id, { data: { ...data }, touchedAt: this.now() })
  }

  /** {@inheritDoc SessionStore.destroy} */
  async destroy(id: string): Promise<void> {
    this.entries.delete(id)
  }

  /** {@inheritDoc SessionStore.gc} */
  async gc(maxLifetimeSeconds: number): Promise<void> {
    const cutoff = this.now() - maxLifetimeSeconds * 1000
    for (const [id, entry] of this.entries) {
      if (entry.touchedAt <= cutoff) this.entries.delete(id)
    }
  }
}
