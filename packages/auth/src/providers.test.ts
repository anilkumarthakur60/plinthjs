import { Hasher } from '@plinthjs/encryption'
import { describe, expect, it } from 'vitest'

import { ArrayUserProvider, GenericUser } from './providers'

const hasher = new Hasher({ cost: 16 })

function userProvider(): ArrayUserProvider {
  return new ArrayUserProvider(
    [
      new GenericUser({ id: 1, email: 'a@b.c', password: hasher.make('secret') }),
      new GenericUser({ id: 2, email: 'd@e.f', password: hasher.make('hunter2') }),
    ],
    hasher,
  )
}

describe('GenericUser', () => {
  it('exposes identifier, password, and attributes', () => {
    const user = new GenericUser({ id: 7, email: 'x@y.z', password: 'h' })
    expect(user.getAuthIdentifier()).toBe(7)
    expect(user.getAuthIdentifierName()).toBe('id')
    expect(user.getAuthPassword()).toBe('h')
    expect(user.getAttribute('email')).toBe('x@y.z')
  })
})

describe('ArrayUserProvider', () => {
  it('retrieves a user by id', async () => {
    const provider = userProvider()
    const found = await provider.retrieveById(1)
    expect(found?.getAuthIdentifier()).toBe(1)
    expect(await provider.retrieveById(99)).toBeNull()
  })

  it('retrieves a user by non-password credentials', async () => {
    const user = await userProvider().retrieveByCredentials({ email: 'a@b.c', password: 'ignored' })
    expect(user?.getAuthIdentifier()).toBe(1)
  })

  it('returns null when only a password is provided', async () => {
    expect(await userProvider().retrieveByCredentials({ password: 'secret' })).toBeNull()
  })

  it('validates a correct password and rejects a wrong one', async () => {
    const provider = userProvider()
    const user = await provider.retrieveById(1)
    expect(user).not.toBeNull()
    expect(await provider.validateCredentials(user!, { password: 'secret' })).toBe(true)
    expect(await provider.validateCredentials(user!, { password: 'nope' })).toBe(false)
  })
})

describe('ArrayUserProvider rehashPasswordIfRequired', () => {
  it('re-hashes and persists when the cost parameters are stale', async () => {
    const legacy = new Hasher({ cost: 16 })
    const current = new Hasher({ cost: 32 })
    const user = new GenericUser({ id: 1, email: 'a@b.c', password: legacy.make('secret') })
    const provider = new ArrayUserProvider([user], current)

    await provider.rehashPasswordIfRequired(user, { password: 'secret' })

    expect(user.getAuthPassword().startsWith('scrypt$32$')).toBe(true)
    expect(current.check('secret', user.getAuthPassword())).toBe(true)
  })

  it('leaves an up-to-date hash untouched', async () => {
    const provider = userProvider()
    const user = (await provider.retrieveById(1)) as GenericUser
    const before = user.getAuthPassword()
    await provider.rehashPasswordIfRequired(user, { password: 'secret' })
    expect(user.getAuthPassword()).toBe(before)
  })

  it('force re-hashes even when the parameters match', async () => {
    const provider = userProvider()
    const user = (await provider.retrieveById(1)) as GenericUser
    const before = user.getAuthPassword()
    await provider.rehashPasswordIfRequired(user, { password: 'secret' }, true)
    expect(user.getAuthPassword()).not.toBe(before)
    expect(hasher.check('secret', user.getAuthPassword())).toBe(true)
  })

  it('ignores credentials without a string password', async () => {
    const provider = userProvider()
    const user = (await provider.retrieveById(1)) as GenericUser
    const before = user.getAuthPassword()
    await provider.rehashPasswordIfRequired(user, {}, true)
    expect(user.getAuthPassword()).toBe(before)
  })
})
