import { describe, expect, it } from 'vitest'

import { InMemoryLockStore } from './lock'

import type { LockStore } from './lock'

describe('InMemoryLockStore', () => {
  it('acquires a free key', () => {
    const store = new InMemoryLockStore()
    expect(store.acquire('a')).toBe(true)
  })

  it('refuses a key that is already held', () => {
    const store = new InMemoryLockStore()
    store.acquire('a')
    expect(store.acquire('a')).toBe(false)
  })

  it('lets the key be re-acquired after release', () => {
    const store = new InMemoryLockStore()
    store.acquire('a')
    store.release('a')
    expect(store.acquire('a')).toBe(true)
  })

  it('tracks distinct keys independently', () => {
    const store = new InMemoryLockStore()
    expect(store.acquire('a')).toBe(true)
    expect(store.acquire('b')).toBe(true)
    expect(store.acquire('a')).toBe(false)
  })

  it('treats releasing an unheld key as a no-op', () => {
    const store = new InMemoryLockStore()
    expect(() => store.release('missing')).not.toThrow()
    expect(store.acquire('missing')).toBe(true)
  })

  it('satisfies the LockStore contract', () => {
    const store: LockStore = new InMemoryLockStore()
    expect(typeof store.acquire).toBe('function')
    expect(typeof store.release).toBe('function')
  })
})
