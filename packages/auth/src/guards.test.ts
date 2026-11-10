import { Hasher } from '@plinthjs/encryption'
import { Request } from '@plinthjs/http'
import { Session } from '@plinthjs/session'
import { describe, expect, it } from 'vitest'

import { PASSWORD_HASH_SESSION_KEY, RequestGuard, SessionGuard, TokenGuard } from './guards'
import { ArrayUserProvider, GenericUser } from './providers'

import type { Authenticatable } from './contracts'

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

/** A `Basic` authorization header for `user:password`. */
function basicHeader(user: string, password: string): string {
  return `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`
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
    await guard.logout()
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

describe('SessionGuard attemptWhen', () => {
  it('logs in when every callback returns true', async () => {
    const session = new Session('s', {})
    const guard = new SessionGuard(provider(), session)
    const result = await guard.attemptWhen({ email: 'a@b.c', password: 'secret' }, [
      () => true,
      () => Promise.resolve(true),
    ])
    expect(result).toBe(true)
    expect(await guard.check()).toBe(true)
    expect(session.get('auth.id')).toBe(1)
  })

  it('accepts a single callback', async () => {
    const guard = new SessionGuard(provider(), new Session('s', {}))
    expect(await guard.attemptWhen({ email: 'a@b.c', password: 'secret' }, () => true)).toBe(true)
  })

  it('does not log in when a callback returns false', async () => {
    const session = new Session('s', {})
    const guard = new SessionGuard(provider(), session)
    const result = await guard.attemptWhen({ email: 'a@b.c', password: 'secret' }, [
      () => true,
      () => false,
    ])
    expect(result).toBe(false)
    expect(await guard.check()).toBe(false)
    expect(session.get('auth.id')).toBeNull()
  })

  it('does not run callbacks when the credentials are invalid', async () => {
    const guard = new SessionGuard(provider(), new Session('s', {}))
    let ran = false
    const result = await guard.attemptWhen({ email: 'a@b.c', password: 'wrong' }, () => {
      ran = true
      return true
    })
    expect(result).toBe(false)
    expect(ran).toBe(false)
  })

  it('passes the validated user and the guard to the callbacks', async () => {
    const guard = new SessionGuard(provider(), new Session('s', {}))
    let seen: { id: string | number; sameGuard: boolean } | null = null
    await guard.attemptWhen({ email: 'a@b.c', password: 'secret' }, (user, viaGuard) => {
      seen = { id: user.getAuthIdentifier(), sameGuard: viaGuard === guard }
      return true
    })
    expect(seen).toEqual({ id: 1, sameGuard: true })
  })
})

describe('SessionGuard attempt bookkeeping', () => {
  it('getLastAttempted() returns the retrieved user even when the password failed', async () => {
    const guard = new SessionGuard(provider(), new Session('s', {}))
    expect(guard.getLastAttempted()).toBeNull()
    await guard.attempt({ email: 'a@b.c', password: 'wrong' })
    expect(guard.getLastAttempted()?.getAuthIdentifier()).toBe(1)
  })

  it('getLastAttempted() is null after an unknown-user attempt', async () => {
    const guard = new SessionGuard(provider(), new Session('s', {}))
    await guard.attempt({ email: 'nobody@b.c', password: 'secret' })
    expect(guard.getLastAttempted()).toBeNull()
  })

  it('viaRemember() is false for a credential login and true for a recaller login', async () => {
    const users = provider()
    const session = new Session('s', {})
    const issuing = new SessionGuard(users, session)
    expect(issuing.viaRemember()).toBe(false)
    await issuing.attempt({ email: 'a@b.c', password: 'secret' })
    expect(issuing.viaRemember()).toBe(false)

    const recaller = await issuing.remember((await users.retrieveById(1))!)
    const recalled = new SessionGuard(users, new Session('s2', {}))
    await recalled.loginUsingRecaller(recaller)
    expect(recalled.viaRemember()).toBe(true)
  })

  it('setRememberDuration() overrides the default recaller lifetime', () => {
    const guard = new SessionGuard(provider(), new Session('s', {}))
    expect(guard.getRememberDuration()).toBe(576_000)
    expect(guard.setRememberDuration(120)).toBe(guard)
    expect(guard.getRememberDuration()).toBe(120)
  })

  it('login() stores the password hash for the session-invalidation check', async () => {
    const session = new Session('s', {})
    const guard = new SessionGuard(provider(), session)
    await guard.attempt({ email: 'a@b.c', password: 'secret' })
    const stored = session.get<string>(PASSWORD_HASH_SESSION_KEY)
    expect(typeof stored).toBe('string')
    expect(hasher.check('secret', stored!)).toBe(true)
  })
})

describe('SessionGuard rehash on login', () => {
  it('re-hashes a stale password hash on a successful attempt', async () => {
    const legacy = new Hasher({ cost: 16 })
    const current = new Hasher({ cost: 32 })
    const user = new GenericUser({ id: 1, email: 'a@b.c', password: legacy.make('secret') })
    const users = new ArrayUserProvider([user], current)
    const guard = new SessionGuard(users, new Session('s', {}))

    expect(await guard.attempt({ email: 'a@b.c', password: 'secret' })).toBe(true)
    expect(user.getAuthPassword().startsWith('scrypt$32$')).toBe(true)
    // The new hash still validates the same password.
    expect(await users.validateCredentials(user, { password: 'secret' })).toBe(true)
  })

  it('leaves an up-to-date hash alone', async () => {
    const users = provider()
    const user = (await users.retrieveById(1))!
    const before = user.getAuthPassword()
    const guard = new SessionGuard(users, new Session('s', {}))
    await guard.attempt({ email: 'a@b.c', password: 'secret' })
    expect(user.getAuthPassword()).toBe(before)
  })
})

describe('SessionGuard HTTP Basic', () => {
  it('basic() logs in from a valid Authorization header and returns undefined', async () => {
    const session = new Session('s', {})
    const request = new Request({ headers: { authorization: basicHeader('a@b.c', 'secret') } })
    const guard = new SessionGuard(provider(), session, 'auth.id', { request })
    expect(await guard.basic()).toBeUndefined()
    expect(await guard.check()).toBe(true)
    expect(session.get('auth.id')).toBe(1)
  })

  it('basic() returns a 401 challenge for wrong credentials', async () => {
    const request = new Request({ headers: { authorization: basicHeader('a@b.c', 'wrong') } })
    const guard = new SessionGuard(provider(), new Session('s', {}), 'auth.id', { request })
    const challenge = await guard.basic()
    expect(challenge?.status).toBe(401)
    expect(challenge?.headers['WWW-Authenticate']).toBe('Basic')
  })

  it('basic() returns a 401 challenge when the header is missing', async () => {
    const guard = new SessionGuard(provider(), new Session('s', {}), 'auth.id', {
      request: new Request({}),
    })
    const challenge = await guard.basic()
    expect(challenge?.status).toBe(401)
  })

  it('basic() honors a custom field name', async () => {
    const request = new Request({ headers: { authorization: basicHeader('a@b.c', 'secret') } })
    const guard = new SessionGuard(provider(), new Session('s', {}), 'auth.id', { request })
    expect(await guard.basic('email')).toBeUndefined()
  })

  it('basic() short-circuits when already authenticated', async () => {
    const session = new Session('s', { 'auth.id': 1 })
    // No request set at all — check() succeeding means it is never consulted.
    const guard = new SessionGuard(provider(), session)
    expect(await guard.basic()).toBeUndefined()
  })

  it('onceBasic() authenticates without persisting to the session', async () => {
    const session = new Session('s', {})
    const guard = new SessionGuard(provider(), session).setRequest(
      new Request({ headers: { authorization: basicHeader('a@b.c', 'secret') } }),
    )
    expect(await guard.onceBasic()).toBeUndefined()
    expect(await guard.check()).toBe(true)
    expect(session.get('auth.id')).toBeNull()
  })

  it('onceBasic() returns the challenge on failure', async () => {
    const guard = new SessionGuard(provider(), new Session('s', {})).setRequest(
      new Request({ headers: { authorization: basicHeader('a@b.c', 'nope') } }),
    )
    const challenge = await guard.onceBasic()
    expect(challenge?.status).toBe(401)
    expect(challenge?.headers['WWW-Authenticate']).toBe('Basic')
  })
})

describe('SessionGuard logout variants', () => {
  it('logout() cycles the remember token so old recallers die', async () => {
    const users = provider()
    const session = new Session('s', {})
    const guard = new SessionGuard(users, session)
    await guard.attempt({ email: 'a@b.c', password: 'secret' })
    const recaller = await guard.remember((await users.retrieveById(1))!)
    const token = recaller.split('|')[1]!

    await guard.logout()

    expect(session.get('auth.id')).toBeNull()
    expect(session.get(PASSWORD_HASH_SESSION_KEY)).toBeNull()
    expect(await users.retrieveByToken(1, token)).toBeNull()
  })

  it('logoutCurrentDevice() keeps the remember token valid', async () => {
    const users = provider()
    const session = new Session('s', {})
    const guard = new SessionGuard(users, session)
    await guard.attempt({ email: 'a@b.c', password: 'secret' })
    const recaller = await guard.remember((await users.retrieveById(1))!)
    const token = recaller.split('|')[1]!

    await guard.logoutCurrentDevice()

    expect(session.get('auth.id')).toBeNull()
    expect(await guard.check()).toBe(false)
    expect(await users.retrieveByToken(1, token)).not.toBeNull()
  })

  it('logoutOtherDevices() rejects a wrong password', async () => {
    const guard = new SessionGuard(provider(), new Session('s', { 'auth.id': 1 }))
    await expect(guard.logoutOtherDevices('wrong')).rejects.toThrow(
      /does not match the current password/,
    )
  })

  it('logoutOtherDevices() resolves null for a guest', async () => {
    const guard = new SessionGuard(provider(), new Session('s', {}))
    expect(await guard.logoutOtherDevices('secret')).toBeNull()
  })

  it('logoutOtherDevices() cycles the token, keeps this session, and re-issues a recaller', async () => {
    const users = provider()
    const user = (await users.retrieveById(1))!
    const session = new Session('s', {})
    const guard = new SessionGuard(users, session)
    await guard.attempt({ email: 'a@b.c', password: 'secret' })
    const oldRecaller = await guard.remember(user)
    const oldToken = oldRecaller.split('|')[1]!
    const oldHash = user.getAuthPassword()

    const fresh = await guard.logoutOtherDevices('secret')

    // The old recaller is dead, the freshly issued one works.
    expect(await users.retrieveByToken(1, oldToken)).toBeNull()
    expect(await users.retrieveByToken(1, fresh!.split('|')[1]!)).not.toBeNull()
    // This session stays authenticated, with its stored hash kept in step with the rehash.
    expect(await guard.check()).toBe(true)
    expect(user.getAuthPassword()).not.toBe(oldHash)
    expect(session.get(PASSWORD_HASH_SESSION_KEY)).toBe(user.getAuthPassword())
    // The rehashed password still validates.
    expect(await users.validateCredentials(user, { password: 'secret' })).toBe(true)
  })
})

const userFromToken = async (request: Request): Promise<Authenticatable | null> =>
  request.bearerToken() === 'tok-123' ? provider().retrieveById(1) : null

describe('RequestGuard', () => {
  it('resolves the user through the callback', async () => {
    const guard = new RequestGuard(
      userFromToken,
      new Request({ headers: { authorization: 'Bearer tok-123' } }),
    )
    expect(await guard.check()).toBe(true)
    expect(await guard.id()).toBe(1)
  })

  it('is a guest when the callback returns null', async () => {
    const guard = new RequestGuard(userFromToken, new Request({}))
    expect(await guard.guest()).toBe(true)
    expect(await guard.user()).toBeNull()
  })

  it('is a guest without a request until setRequest() provides one', async () => {
    const guard = new RequestGuard(userFromToken)
    expect(await guard.check()).toBe(false)
    guard.setRequest(new Request({ headers: { authorization: 'Bearer tok-123' } }))
    expect(await guard.check()).toBe(true)
  })

  it('validate() runs the callback against credentials.request', async () => {
    const guard = new RequestGuard(userFromToken)
    const good = new Request({ headers: { authorization: 'Bearer tok-123' } })
    expect(await guard.validate({ request: good })).toBe(true)
    expect(await guard.validate({ request: new Request({}) })).toBe(false)
    expect(await guard.validate({ request: 'not-a-request' })).toBe(false)
  })

  it('forwards the registered provider to the callback', async () => {
    const users = provider()
    const guard = new RequestGuard(
      (request, registered) =>
        request.bearerToken() === 'tok-123' && registered !== undefined
          ? registered.retrieveById(1)
          : null,
      new Request({ headers: { authorization: 'Bearer tok-123' } }),
      users,
    )
    expect(await guard.id()).toBe(1)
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
