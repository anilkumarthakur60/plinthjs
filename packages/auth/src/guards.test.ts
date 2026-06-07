import { Hasher } from '@mason/encryption'
import { Request } from '@mason/http'
import { Session } from '@mason/session'
import { describe, expect, it } from 'vitest'

import { SessionGuard, TokenGuard } from './guards'
import { ArrayUserProvider, GenericUser } from './providers'

const hasher = new Hasher({ cost: 16 })

function provider(): ArrayUserProvider {
  return new ArrayUserProvider(
    [
      new GenericUser({
        id: 1,
        email: 'a@b.c',
        password: hasher.make('secret'),
        api_token: 'tok-123',
      }),
    ],
    hasher,
  )
}

describe('SessionGuard', () => {
  it('is a guest with an empty session', async () => {
    const guard = new SessionGuard(provider(), new Session('s', {}))
    expect(await guard.check()).toBe(false)
    expect(await guard.guest()).toBe(true)
    expect(await guard.user()).toBeNull()
    expect(await guard.id()).toBeNull()
  })

  it('attempt() logs in with valid credentials and persists the id', async () => {
    const session = new Session('s', {})
    const guard = new SessionGuard(provider(), session)
    expect(await guard.attempt({ email: 'a@b.c', password: 'secret' })).toBe(true)
    expect(await guard.check()).toBe(true)
    expect(await guard.id()).toBe(1)
    expect(session.get('auth.id')).toBe(1)
  })

  it('attempt() fails with a wrong password', async () => {
    const guard = new SessionGuard(provider(), new Session('s', {}))
    expect(await guard.attempt({ email: 'a@b.c', password: 'wrong' })).toBe(false)
    expect(await guard.check()).toBe(false)
  })

  it('resolves a user from a pre-populated session', async () => {
    const guard = new SessionGuard(provider(), new Session('s', { 'auth.id': 1 }))
    const user = await guard.user()
    expect(user?.getAuthIdentifier()).toBe(1)
  })

  it('logout() clears the session and the user', async () => {
    const session = new Session('s', { 'auth.id': 1 })
    const guard = new SessionGuard(provider(), session)
    await guard.user()
    guard.logout()
    expect(await guard.check()).toBe(false)
    expect(session.get('auth.id')).toBeNull()
  })

  it('loginUsingId() logs in a known user', async () => {
    const guard = new SessionGuard(provider(), new Session('s', {}))
    const user = await guard.loginUsingId(1)
    expect(user?.getAuthIdentifier()).toBe(1)
    expect(await guard.check()).toBe(true)
  })

  it('once() validates for this request without persisting', async () => {
    const session = new Session('s', {})
    const guard = new SessionGuard(provider(), session)
    expect(await guard.once({ email: 'a@b.c', password: 'secret' })).toBe(true)
    expect(await guard.check()).toBe(true)
    expect(session.get('auth.id')).toBeNull()
  })
})

describe('TokenGuard', () => {
  it('authenticates from a bearer token', async () => {
    const guard = new TokenGuard(
      provider(),
      new Request({ headers: { authorization: 'Bearer tok-123' } }),
    )
    expect(await guard.check()).toBe(true)
    const user = await guard.user()
    expect(user?.getAuthIdentifier()).toBe(1)
  })

  it('authenticates from a query token', async () => {
    const guard = new TokenGuard(provider(), new Request({ url: '/?api_token=tok-123' }))
    expect(await guard.check()).toBe(true)
  })

  it('is a guest without a token', async () => {
    expect(await new TokenGuard(provider(), new Request({})).check()).toBe(false)
  })

  it('is a guest with a wrong token', async () => {
    const guard = new TokenGuard(
      provider(),
      new Request({ headers: { authorization: 'Bearer nope' } }),
    )
    expect(await guard.check()).toBe(false)
  })
})
