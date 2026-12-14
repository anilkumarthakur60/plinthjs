/**
 * The cache store seam. A `Store` is
 * the lowest layer: it persists keyed values with optional time-to-live, exposed as an async API
 * so disk/network-backed stores (Redis, file, database) can slot in without changing the
 * {@link Repository} above. The first implementation is {@link ArrayStore}, the in-memory
 * store.
 *
 * Time is injected: every store takes `{ now?: () => number }` returning epoch milliseconds, so
 * expiry is deterministic in tests. The default reads the system clock.
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

/** Epoch-millisecond clock - the seam Plinth injects everywhere time is observed. */
export type Clock = () => number

/** Options shared by every {@link Store} - injects the clock so expiry is testable. */
export interface StoreOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. */
  now?: Clock
}

/**
 * The cache store contract. Every method is
 * async so a store may be backed by I/O. TTLs are expressed in **seconds**; a
 * `null`/omitted TTL on {@link Store.put}/{@link Store.add} means "store, but with no expiry yet"
 * is not implied - callers wanting permanence use {@link Store.forever}.
 */
export interface Store {
  /** Fetch a value by key, or `null` when it is missing or expired. The `get` equivalent. */
  get<T = unknown>(key: string): Promise<T | null>
  /** Store a value for `ttlSeconds` (or forever when omitted). The `put` equivalent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean>
  /**
   * Store a value only if the key is absent (or expired), returning `true` when it was written.
   * The `add` equivalent - the atomic building block locks are built on.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean>
  /** Store a value that never expires. The `forever` equivalent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  forever<T>(key: string, value: T): Promise<boolean>
  /** Remove a key, returning `true` when it existed. The `forget` equivalent. */
  forget(key: string): Promise<boolean>
  /** Remove every key. The `flush` equivalent. */
  flush(): Promise<boolean>
  /** Whether a live (non-expired) value exists for the key. The `has` equivalent. */
  has(key: string): Promise<boolean>
  /** Atomically add `by` to a numeric key (seeding `0` when absent), returning the new value. */
  increment(key: string, by?: number): Promise<number>
  /** Atomically subtract `by` from a numeric key, returning the new value. */
  decrement(key: string, by?: number): Promise<number>
  /**
   * Refresh a live key's expiry to `ttlSeconds` from now (forever when omitted) without rewriting
   * its value, returning `false` when the key is absent/expired - the `touch` equivalent. Optional:
   * stores that cannot reset expiry in place omit it and {@link Repository.touch} falls back to a
   * read-then-rewrite.
   */
  touch?(key: string, ttlSeconds?: number): Promise<boolean>
  /**
   * Delete a lock key only while it still holds `owner`'s token, as one atomic step - so a holder
   * whose lock expired can never free a lock another process took since. Optional: stores shared
   * between processes implement it; without it locks fall back to read-then-delete.
   */
  releaseLock?(key: string, owner: string): Promise<boolean>
}

/** A stored entry: the value plus an absolute expiry in epoch ms (`null` means it never expires). */
interface Entry {
  value: unknown
  /** Absolute epoch-ms instant the entry expires at, or `null` for a forever entry. */
  expiresAt: number | null
}

/**
 * `ArrayStore` - the in-memory. Holds entries in a `Map`
 * with per-key absolute expiry computed from the injected clock; an entry whose `expiresAt` has
 * passed is treated as a miss (and pruned on access). Purely in-process and non-persistent, it is
 * the workhorse for tests and the array cache driver.
 */
export class ArrayStore implements Store {
  private readonly entries = new Map<string, Entry>()
  private readonly now: Clock

  /**
   * @param options Injects the clock; defaults to `Date.now` so production reads the wall clock
   *                while tests pass a controllable fake for deterministic expiry.
   */
  constructor(options: StoreOptions = {}) {
    this.now = options.now ?? Date.now
  }

  /** {@inheritDoc Store.get} */
  async get<T = unknown>(key: string): Promise<T | null> {
    const entry = this.entries.get(key)
    if (entry === undefined) return null
    if (this.isExpired(entry)) {
      this.entries.delete(key)
      return null
    }
    return entry.value as T
  }

  /** {@inheritDoc Store.put} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  async put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    this.entries.set(key, { value, expiresAt: this.expiryFor(ttlSeconds) })
    return true
  }

  /** {@inheritDoc Store.add} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  async add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    // Check-and-set with no intervening `await`, so concurrent adds (the lock-acquisition
    // primitive) cannot interleave between the existence check and the write.
    const entry = this.entries.get(key)
    if (entry !== undefined && !this.isExpired(entry)) return false
    this.entries.set(key, { value, expiresAt: this.expiryFor(ttlSeconds) })
    return true
  }

  /** {@inheritDoc Store.forever} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  async forever<T>(key: string, value: T): Promise<boolean> {
    this.entries.set(key, { value, expiresAt: null })
    return true
  }

  /** {@inheritDoc Store.forget} */
  async forget(key: string): Promise<boolean> {
    return this.entries.delete(key)
  }

  /** {@inheritDoc Store.flush} */
  async flush(): Promise<boolean> {
    this.entries.clear()
    return true
  }

  /** {@inheritDoc Store.has} */
  async has(key: string): Promise<boolean> {
    const entry = this.entries.get(key)
    if (entry === undefined) return false
    if (this.isExpired(entry)) {
      this.entries.delete(key)
      return false
    }
    return true
  }

  /** {@inheritDoc Store.increment} */
  async increment(key: string, by = 1): Promise<number> {
    // Read and write with no `await` in between, so concurrent increments cannot interleave and
    // lose an update (rate limiters and counters rely on this).
    const entry = this.entries.get(key)
    const live = entry !== undefined && !this.isExpired(entry)
    const base = live && typeof entry.value === 'number' ? entry.value : 0
    const next = base + by
    // Preserve any existing expiry window rather than resetting it on each step.
    this.entries.set(key, { value: next, expiresAt: live ? entry.expiresAt : null })
    return next
  }

  /** {@inheritDoc Store.decrement} */
  async decrement(key: string, by = 1): Promise<number> {
    return this.increment(key, -by)
  }

  /** {@inheritDoc Store.touch} - resets the entry's expiry in place, leaving its value untouched. */
  async touch(key: string, ttlSeconds?: number): Promise<boolean> {
    const entry = this.entries.get(key)
    if (entry === undefined || this.isExpired(entry)) return false
    entry.expiresAt = this.expiryFor(ttlSeconds)
    return true
  }

  /** Whether an entry's absolute expiry has passed under the injected clock. */
  private isExpired(entry: Entry): boolean {
    return entry.expiresAt !== null && entry.expiresAt <= this.now()
  }

  /** Convert a TTL in seconds to an absolute epoch-ms expiry, or `null` when no TTL is given. */
  private expiryFor(ttlSeconds?: number): number | null {
    if (ttlSeconds === undefined) return null
    return this.now() + ttlSeconds * 1000
  }
}

/** Options for a {@link FileStore} - injects the clock and the directory entries are written under. */
export interface FileStoreOptions extends StoreOptions {
  /** Absolute (or process-relative) directory the cache files live in; created lazily on first write. */
  directory: string
}

/**
 * The on-disk envelope a {@link FileStore} serialises per key: the value, its absolute expiry, and
 * the raw key (kept for clarity/debugging since the filename is a hash). The file
 * driver's `expiry + serialized payload` equivalent, expressed as JSON.
 */
interface FileEnvelope {
  /** The raw cache key, retained so a file is self-describing despite its hashed name. */
  key: string
  /** The stored value, round-tripped through JSON. */
  value: unknown
  /** Absolute epoch-ms instant the entry expires at, or `null` for a forever entry. */
  expiresAt: number | null
}

/**
 * `FileStore`. Persists each entry to its own JSON
 * file under {@link FileStoreOptions.directory}, so the cache survives process restarts. The key is
 * hashed (sha1) into a filesystem-safe filename while the raw key is kept inside the envelope; the
 * absolute expiry rides alongside the value, and an entry whose `expiresAt` has passed is unlinked
 * and treated as a miss on access. Mirrors {@link ArrayStore}'s async contract exactly so a
 * {@link Repository} works over either backend unchanged.
 */
const noop = (): void => undefined

export class FileStore implements Store {
  private readonly directory: string
  private readonly now: Clock
  /** Tail of the pending read-modify-write chain per key (see {@link FileStore.serial}). */
  private readonly pending = new Map<string, Promise<unknown>>()

  /**
   * Run `task` after every earlier read-modify-write on the same key in this process has finished,
   * so concurrent `add`/`increment`/`touch` calls cannot interleave their read and write. This
   * guards one process only: several processes sharing a directory are not coordinated, so use the
   * `redis` or `database` store for locks and counters that span processes.
   */
  private serial<R>(key: string, task: () => Promise<R>): Promise<R> {
    const previous = this.pending.get(key) ?? Promise.resolve()
    const run = previous.then(task, task)
    const tail = run.catch(noop)
    this.pending.set(key, tail)
    void tail.then(() => {
      if (this.pending.get(key) === tail) this.pending.delete(key)
    })
    return run
  }

  /**
   * @param options Supplies the storage {@link FileStoreOptions.directory} and injects the clock;
   *                the clock defaults to `Date.now` so production reads the wall clock while tests
   *                pass a controllable fake for deterministic expiry.
   */
  constructor(options: FileStoreOptions) {
    this.directory = options.directory
    this.now = options.now ?? Date.now
  }

  /** {@inheritDoc Store.get} */
  async get<T = unknown>(key: string): Promise<T | null> {
    const envelope = await this.readEnvelope(key)
    if (envelope === null) return null
    if (this.isExpired(envelope)) {
      await this.forget(key)
      return null
    }
    return envelope.value as T
  }

  /** {@inheritDoc Store.put} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  async put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    await this.writeEnvelope(key, value, this.expiryFor(ttlSeconds))
    return true
  }

  /** {@inheritDoc Store.add} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  async add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    return this.serial(key, async () => {
      if (await this.has(key)) return false
      return this.put(key, value, ttlSeconds)
    })
  }

  /** {@inheritDoc Store.forever} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  async forever<T>(key: string, value: T): Promise<boolean> {
    await this.writeEnvelope(key, value, null)
    return true
  }

  /** {@inheritDoc Store.forget} */
  async forget(key: string): Promise<boolean> {
    try {
      await unlink(this.pathFor(key))
      return true
    } catch (error) {
      if (isEnoent(error)) return false
      throw error
    }
  }

  /** {@inheritDoc Store.flush} */
  async flush(): Promise<boolean> {
    await rm(this.directory, { recursive: true, force: true })
    return true
  }

  /** {@inheritDoc Store.has} */
  async has(key: string): Promise<boolean> {
    return (await this.get(key)) !== null
  }

  /** {@inheritDoc Store.increment} */
  async increment(key: string, by = 1): Promise<number> {
    return this.serial(key, async () => {
      const envelope = await this.liveEnvelope(key)
      const base = typeof envelope?.value === 'number' ? envelope.value : 0
      const next = base + by
      // Preserve any existing expiry window rather than resetting it on each step.
      await this.writeEnvelope(key, next, envelope?.expiresAt ?? null)
      return next
    })
  }

  /** {@inheritDoc Store.decrement} */
  async decrement(key: string, by = 1): Promise<number> {
    return this.increment(key, -by)
  }

  /**
   * {@inheritDoc Store.touch} - rewrites the envelope with a new expiry while carrying the stored
   * value across verbatim.
   */
  async touch(key: string, ttlSeconds?: number): Promise<boolean> {
    return this.serial(key, async () => {
      const envelope = await this.liveEnvelope(key)
      if (envelope === null) return false
      await this.writeEnvelope(key, envelope.value, this.expiryFor(ttlSeconds))
      return true
    })
  }

  /** Read and parse the envelope for `key`, or `null` when the file is absent. */
  private async readEnvelope(key: string): Promise<FileEnvelope | null> {
    let raw: string
    try {
      raw = await readFile(this.pathFor(key), 'utf8')
    } catch (error) {
      if (isEnoent(error)) return null
      throw error
    }
    const parsed: unknown = JSON.parse(raw)
    return isEnvelope(parsed) ? parsed : null
  }

  /** Read the envelope for `key`, returning `null` when it is absent or already expired. */
  private async liveEnvelope(key: string): Promise<FileEnvelope | null> {
    const envelope = await this.readEnvelope(key)
    if (envelope === null || this.isExpired(envelope)) return null
    return envelope
  }

  /** Serialise an envelope to the key's file, creating the directory on first write. */
  private async writeEnvelope(
    key: string,
    value: unknown,
    expiresAt: number | null,
  ): Promise<void> {
    await mkdir(this.directory, { recursive: true })
    const envelope: FileEnvelope = { key, value, expiresAt }
    await writeFile(this.pathFor(key), JSON.stringify(envelope), 'utf8')
  }

  /** Whether an envelope's absolute expiry has passed under the injected clock. */
  private isExpired(envelope: FileEnvelope): boolean {
    return envelope.expiresAt !== null && envelope.expiresAt <= this.now()
  }

  /** Convert a TTL in seconds to an absolute epoch-ms expiry, or `null` when no TTL is given. */
  private expiryFor(ttlSeconds?: number): number | null {
    if (ttlSeconds === undefined) return null
    return this.now() + ttlSeconds * 1000
  }

  /** The absolute file path a key's envelope lives at - its sha1 hash keeps arbitrary keys safe. */
  private pathFor(key: string): string {
    const hashed = createHash('sha1').update(key).digest('hex')
    return path.join(this.directory, `${hashed}.json`)
  }
}

/** Whether a caught error is a Node `ENOENT` (missing file/dir), which callers treat as "absent". */
function isEnoent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/** Narrow parsed JSON to a well-formed {@link FileEnvelope} envelope. */
function isEnvelope(value: unknown): value is FileEnvelope {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record['key'] === 'string' &&
    (record['expiresAt'] === null || typeof record['expiresAt'] === 'number')
  )
}
