import { Hasher } from '@plinthjs/encryption'
import { Request } from '@plinthjs/http'
import { describe, expect, it } from 'vitest'

import { AuthManager } from './manager'
import { ArrayUserProvider, GenericUser } from './providers'

import type { Guard } from './contracts'

function fakeGuard(): Guard {
  return {
    check: () => Promise.resolve(false),
    guest: () => Promise.resolve(true),
    user: () => Promise.resolve(null),
    id: () => Promise.resolve(null),
    validate: () => Promise.resolve(false),
    setUser: () => {},
  }
}

describe('AuthManager', () => {
  it('resolves a registered guard by name and as the default', () => {
    const manager = new AuthManager('web').extend('web', fakeGuard)
    expect(manager.guard()).toBeDefined()
    expect(manager.guard('web')).toBeDefined()
  })

  it('throws for an unknown guard', () => {
    expect(() => new AuthManager().guard('nope')).toThrow(/not defined/)
  })

  it('honors a changed default guard', () => {
    const manager = new AuthManager('web').extend('api', fakeGuard).setDefaultGuard('api')
    expect(manager.getDefaultGuard()).toBe('api')
    expect(manager.guard()).toBeDefined()
  })
})

describe('AuthManager.viaRequest', () => {
  const hasher = new Hasher({ cost: 16 })

  function provider(): ArrayUserProvider {
    return new ArrayUserProvider(
      [new GenericUser({ id: 1, email: 'a@b.c', password: hasher.make('secret') })],
      hasher,
    )
  }

  it('registers a guard driver that resolves the user from the request', async () => {
    const manager = new AuthManager().viaRequest('custom', (request) =>
      request.bearerToken() === 'tok-123' ? provider().retrieveById(1) : null,
    )
    const guard = manager.guard(
      'custom',
      new Request({ headers: { authorization: 'Bearer tok-123' } }),
    )
    expect(await guard.check()).toBe(true)
    expect(await guard.id()).toBe(1)
  })

  it('yields a guest when the callback returns null', async () => {
    const manager = new AuthManager().viaRequest('custom', () => null)
    const guard = manager.guard('custom', new Request({}))
    expect(await guard.guest()).toBe(true)
  })

  it('forwards the registered provider to the callback', async () => {
    const manager = new AuthManager().viaRequest(
      'custom',
      (request, users) =>
        request.bearerToken() === 'tok-123' && users !== undefined ? users.retrieveById(1) : null,
      provider(),
    )
    const guard = manager.guard(
      'custom',
      new Request({ headers: { authorization: 'Bearer tok-123' } }),
    )
    expect(await guard.id()).toBe(1)
  })

  it('builds a fresh guard per resolve so requests do not leak', async () => {
    const manager = new AuthManager().viaRequest('custom', (request) =>
      request.bearerToken() === 'tok-123' ? provider().retrieveById(1) : null,
    )
    const authed = manager.guard(
      'custom',
      new Request({ headers: { authorization: 'Bearer tok-123' } }),
    )
    const guest = manager.guard('custom', new Request({}))
    expect(await authed.check()).toBe(true)
    expect(await guest.check()).toBe(false)
  })
})
