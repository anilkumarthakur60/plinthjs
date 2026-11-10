import { afterEach, describe, expect, it } from 'vitest'

import { Application } from './application'
import { createFacade, Facade } from './facade'

interface CacheContract {
  store: Record<string, unknown>
  get(key: string): unknown
  put(key: string, value: unknown): void
}

class ArrayCache implements CacheContract {
  store: Record<string, unknown> = {}
  get(key: string) {
    return this.store[key]
  }
  put(key: string, value: unknown) {
    this.store[key] = value
  }
}

afterEach(() => Facade.clearContainer())

describe('facades', () => {
  it('proxies static-style calls to the resolved instance', () => {
    const app = new Application()
    app.singleton('cache', () => new ArrayCache())
    Facade.setContainer(app)

    const Cache = createFacade<CacheContract>('cache')
    Cache.put('name', 'Plinth')
    expect(Cache.get('name')).toBe('Plinth')
    // Reads reflect the same underlying singleton.
    expect(Cache.store['name']).toBe('Plinth')
  })

  it('throws a helpful error when no container is set', () => {
    const Cache = createFacade<CacheContract>('cache')
    expect(() => Cache.get('x')).toThrow(/facade root has not been set/i)
  })

  it('swap() rebinds the token to a fake for testing', () => {
    const app = new Application()
    app.singleton('cache', () => new ArrayCache())
    Facade.setContainer(app)

    const fake: CacheContract = { store: {}, get: () => 'faked', put: () => {} }
    Facade.swap('cache', fake)

    const Cache = createFacade<CacheContract>('cache')
    expect(Cache.get('anything')).toBe('faked')
  })
})
