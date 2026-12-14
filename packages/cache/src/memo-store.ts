/* eslint-disable @typescript-eslint/no-unnecessary-type-parameters -- T types the value at the call site, as in the Store contract */
/**
 * `MemoStore` - decorates a store so values it has read stay in memory for as long as the object
 * lives. Meant to be short-lived (one request or job): it never expires what it remembers, and it
 * does not see writes made through another instance. Every write, delete and flush through it
 * drops the memoized value and goes straight to the underlying store.
 */

import type { Store } from './store'

export class MemoStore implements Store {
  private readonly memo = new Map<string, unknown>()

  constructor(private readonly inner: Store) {}

  async get<T = unknown>(key: string): Promise<T | null> {
    if (this.memo.has(key)) return this.memo.get(key) as T
    const value = await this.inner.get<T>(key)
    if (value !== null) this.memo.set(key, value) // misses are not remembered
    return value
  }

  async put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    this.memo.delete(key)
    return this.inner.put(key, value, ttlSeconds)
  }

  async add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    this.memo.delete(key)
    return this.inner.add(key, value, ttlSeconds)
  }

  async forever<T>(key: string, value: T): Promise<boolean> {
    this.memo.delete(key)
    return this.inner.forever(key, value)
  }

  async forget(key: string): Promise<boolean> {
    this.memo.delete(key)
    return this.inner.forget(key)
  }

  async flush(): Promise<boolean> {
    this.memo.clear()
    return this.inner.flush()
  }

  async has(key: string): Promise<boolean> {
    return this.memo.has(key) || this.inner.has(key)
  }

  async increment(key: string, by = 1): Promise<number> {
    this.memo.delete(key)
    return this.inner.increment(key, by)
  }

  async decrement(key: string, by = 1): Promise<number> {
    this.memo.delete(key)
    return this.inner.decrement(key, by)
  }

  async touch(key: string, ttlSeconds?: number): Promise<boolean> {
    this.memo.delete(key)
    if (this.inner.touch !== undefined) return this.inner.touch(key, ttlSeconds)
    const value = await this.inner.get(key)
    if (value === null) return false
    return ttlSeconds === undefined
      ? this.inner.forever(key, value)
      : this.inner.put(key, value, ttlSeconds)
  }

  async releaseLock(key: string, owner: string): Promise<boolean> {
    this.memo.delete(key)
    if (this.inner.releaseLock !== undefined) return this.inner.releaseLock(key, owner)
    if ((await this.inner.get<string>(key)) !== owner) return false
    await this.inner.forget(key)
    return true
  }
}
