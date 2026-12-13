/* eslint-disable @typescript-eslint/no-unnecessary-type-parameters -- T types the value at the call site, as in the Store contract */
/**
 * `FailoverStore` - tries a list of stores in order and uses the first that does not throw, so a
 * cache outage (Redis down, say) degrades to the next store instead of failing the request. Each
 * skipped store is reported through `onFailover` (the manager turns that into a `CacheFailedOver`
 * event). Writes land only in the store that answered, not in all of them.
 */

import type { Store } from './store'

/** Options for a {@link FailoverStore}. */
export interface FailoverStoreOptions {
  /** Called with whatever a store threw, before the next one is tried. */
  onFailover?: (error: unknown) => void
}

export class FailoverStore implements Store {
  constructor(
    private readonly stores: () => Store[],
    private readonly options: FailoverStoreOptions = {},
  ) {}

  private async attempt<R>(run: (store: Store) => Promise<R>): Promise<R> {
    let last: unknown
    let tried = false
    for (const store of this.stores()) {
      tried = true
      try {
        return await run(store)
      } catch (error) {
        last = error
        this.options.onFailover?.(error)
      }
    }
    throw tried ? last : new Error('A failover cache store needs at least one store.')
  }

  get<T = unknown>(key: string): Promise<T | null> {
    return this.attempt((store) => store.get<T>(key))
  }

  put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    return this.attempt((store) => store.put(key, value, ttlSeconds))
  }

  add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    return this.attempt((store) => store.add(key, value, ttlSeconds))
  }

  forever<T>(key: string, value: T): Promise<boolean> {
    return this.attempt((store) => store.forever(key, value))
  }

  forget(key: string): Promise<boolean> {
    return this.attempt((store) => store.forget(key))
  }

  flush(): Promise<boolean> {
    return this.attempt((store) => store.flush())
  }

  has(key: string): Promise<boolean> {
    return this.attempt((store) => store.has(key))
  }

  increment(key: string, by = 1): Promise<number> {
    return this.attempt((store) => store.increment(key, by))
  }

  decrement(key: string, by = 1): Promise<number> {
    return this.attempt((store) => store.decrement(key, by))
  }

  touch(key: string, ttlSeconds?: number): Promise<boolean> {
    return this.attempt(async (store) => {
      if (store.touch !== undefined) return store.touch(key, ttlSeconds)
      const value = await store.get(key)
      if (value === null) return false
      return ttlSeconds === undefined
        ? store.forever(key, value)
        : store.put(key, value, ttlSeconds)
    })
  }

  releaseLock(key: string, owner: string): Promise<boolean> {
    return this.attempt(async (store) => {
      if (store.releaseLock !== undefined) return store.releaseLock(key, owner)
      if ((await store.get<string>(key)) !== owner) return false
      await store.forget(key)
      return true
    })
  }
}
