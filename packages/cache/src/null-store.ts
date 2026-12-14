/**
 * `NullStore` - a store that keeps nothing: every read misses and every write is accepted and
 * dropped. It turns caching off without touching call sites (`remember` always runs its callback),
 * which is handy in tests and when debugging a stale-cache problem.
 *
 * Locks built on it never exclude anyone: `add` always reports success.
 */

import type { Store } from './store'

export class NullStore implements Store {
  /** {@inheritDoc Store.get} */
  async get<T = unknown>(_key: string): Promise<T | null> {
    return null
  }

  /** {@inheritDoc Store.put} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- mirrors the Store signature
  async put<T>(_key: string, _value: T, _ttlSeconds?: number): Promise<boolean> {
    return true
  }

  /** {@inheritDoc Store.add} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- mirrors the Store signature
  async add<T>(_key: string, _value: T, _ttlSeconds?: number): Promise<boolean> {
    return true
  }

  /** {@inheritDoc Store.forever} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- mirrors the Store signature
  async forever<T>(_key: string, _value: T): Promise<boolean> {
    return true
  }

  /** {@inheritDoc Store.forget} */
  async forget(_key: string): Promise<boolean> {
    return false
  }

  /** {@inheritDoc Store.flush} */
  async flush(): Promise<boolean> {
    return true
  }

  /** {@inheritDoc Store.has} */
  async has(_key: string): Promise<boolean> {
    return false
  }

  /** {@inheritDoc Store.increment} - nothing is remembered, so the result is just the step. */
  async increment(_key: string, by = 1): Promise<number> {
    return by
  }

  /** {@inheritDoc Store.decrement} */
  async decrement(_key: string, by = 1): Promise<number> {
    return -by
  }

  /** {@inheritDoc Store.touch} */
  async touch(_key: string, _ttlSeconds?: number): Promise<boolean> {
    return false
  }
}
