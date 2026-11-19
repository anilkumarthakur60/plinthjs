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

describe('Facade.restore', () => {
  it('restores the original service after a swap, and restoreAll unwinds in order', async () => {
    const { Container } = await import('./container')
    const { Facade } = await import('./facade')
    const c = new Container()
    c.singleton('svc', () => ({ name: 'real' }))
    Facade.setContainer(c)
    const first = Facade.swapWithToken('svc', { name: 'fake1' })
    Facade.swapWithToken('svc', { name: 'fake2' })
    expect(c.make<{ name: string }>('svc').name).toBe('fake2')
    expect(first.token).toBeTypeOf('symbol')
    Facade.restoreAll()
    expect(c.make<{ name: string }>('svc').name).toBe('real')
    Facade.clearContainer()
  })

  it('unbinds a token that did not exist before the swap', async () => {
    const { Container } = await import('./container')
    const { Facade } = await import('./facade')
    const c = new Container()
    Facade.setContainer(c)
    const { token } = Facade.swapWithToken('fresh', { a: 1 })
    expect(c.bound('fresh')).toBe(true)
    Facade.restore(token)
    expect(c.bound('fresh')).toBe(false)
    Facade.clearContainer()
  })
})
