/**
 * Atomic cache locks. A {@link Lock}
 * is acquired by atomically writing a sentinel key into a {@link Store} only if it is absent
 * (`store.add`), so two competing callers cannot both win. {@link ArrayLock} is the in-memory
 * implementation built over {@link ArrayStore}. Blocking acquisition retries against the injected
 * clock and throws {@link LockTimeoutError} on timeout - never the wall clock, so tests stay
 * deterministic.
 */

import { randomUUID } from 'node:crypto'

import type { Clock, Store } from './store'

/**
 * Thrown by {@link Lock.block} when the lock cannot be acquired within the allotted seconds.
 */
export class LockTimeoutError extends Error {
  constructor(name: string, seconds: number) {
    super(`Timed out after ${seconds}s waiting to acquire lock [${name}].`)
    this.name = 'LockTimeoutError'
  }
}

/**
 * The atomic-lock contract. A lock is a named
 * mutex backed by a cache key; acquisition is "set only if absent", release deletes the key.
 */
export interface Lock {
  /** Attempt to acquire the lock once; resolves `true` only if this caller won it. */
  acquire(): Promise<boolean>
  /**
   * Release the lock, but only while this instance still owns it: if the lock expired and another
   * holder took it, this is a no-op so it never frees someone else's lock. Resolves `true` when the
   * lock was released.
   */
  release(): Promise<boolean>
  /** Release the lock regardless of who holds it (use for stuck locks, e.g. from an admin command). */
  forceRelease(): Promise<void>
  /** The opaque token identifying this holder; another instance can pass it as `owner` to release. */
  owner(): string
  /**
   * Acquire, run `callback` (when given), then release in a `finally` - the `Lock::get` equivalent.
   * Returns the callback's result when acquired, the bare `true` when acquired without a callback,
   * or `false` when the lock could not be taken (in which case `callback` never runs).
   */
  get<T>(callback?: () => T | Promise<T>): Promise<T | boolean>
  /**
   * Block until the lock is acquired or `seconds` elapse, retrying against the injected clock - the
   * `Lock::block` equivalent. Runs `callback` (when given) once acquired and always releases.
   *
   * @throws {LockTimeoutError} when the lock cannot be acquired within `seconds`.
   */
  block<T>(seconds: number, callback?: () => T | Promise<T>): Promise<T | boolean>
}

/** Options for an {@link ArrayLock}. Injects the clock so blocking acquisition is deterministic. */
export interface ArrayLockOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. */
  now?: Clock
  /** Milliseconds to wait between blocking-acquire retries. Defaults to 250. */
  retryAfterMs?: number
  /** Async sleep used between retries; injected so tests advance a fake clock instead of waiting. */
  sleep?: (ms: number) => Promise<void>
  /** Owner token for this lock instance. Defaults to a random UUID. */
  owner?: string
}

/**
 * `ArrayLock` - the lock over an array/store backend. Acquisition writes the
 * lock key via {@link Store.add} (set-only-if-absent), so contention is resolved atomically: only
 * the first writer for a given key succeeds until it releases.
 */
export class ArrayLock implements Lock {
  private readonly now: Clock
  private readonly retryAfterMs: number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly ownerToken: string

  /**
   * @param store   The backing store the lock key lives in.
   * @param name    The lock name (used as the store key).
   * @param seconds Optional auto-expiry for the lock key, so a crashed holder cannot wedge it
   *                forever; omitted means the lock is held until explicitly released.
   * @param options Injects the clock, retry cadence, and sleep for deterministic blocking.
   */
  constructor(
    private readonly store: Store,
    private readonly name: string,
    private readonly seconds?: number,
    options: ArrayLockOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.retryAfterMs = options.retryAfterMs ?? 250
    this.sleep = options.sleep ?? defaultSleep
    this.ownerToken = options.owner ?? randomUUID()
  }

  /** {@inheritDoc Lock.owner} */
  owner(): string {
    return this.ownerToken
  }

  /** {@inheritDoc Lock.acquire} */
  async acquire(): Promise<boolean> {
    return this.store.add(this.name, this.ownerToken, this.seconds)
  }

  /** {@inheritDoc Lock.release} */
  async release(): Promise<boolean> {
    // A store shared between processes releases atomically (compare-and-delete in one step).
    if (this.store.releaseLock !== undefined)
      return this.store.releaseLock(this.name, this.ownerToken)
    // Otherwise check-then-delete, which narrows the window (an expired holder can no longer free a
    // lock that someone else already re-acquired); it is exact for a single-process store.
    if ((await this.store.get<string>(this.name)) !== this.ownerToken) return false
    await this.store.forget(this.name)
    return true
  }

  /** {@inheritDoc Lock.forceRelease} */
  async forceRelease(): Promise<void> {
    await this.store.forget(this.name)
  }

  /** {@inheritDoc Lock.get} */
  async get<T>(callback?: () => T | Promise<T>): Promise<T | boolean> {
    if (!(await this.acquire())) return false
    if (callback === undefined) return true
    try {
      return await callback()
    } finally {
      await this.release()
    }
  }

  /** {@inheritDoc Lock.block} */
  async block<T>(seconds: number, callback?: () => T | Promise<T>): Promise<T | boolean> {
    const deadline = this.now() + seconds * 1000
    // Try once immediately, then retry until the deadline passes under the injected clock.
    while (!(await this.acquire())) {
      if (this.now() >= deadline) throw new LockTimeoutError(this.name, seconds)
      await this.sleep(this.retryAfterMs)
    }
    if (callback === undefined) return true
    try {
      return await callback()
    } finally {
      await this.release()
    }
  }
}

/** Real-clock sleep used when no `sleep` is injected - never exercised by deterministic tests. */
function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
