import { Hasher } from '@plinthjs/encryption'
import { Session } from '@plinthjs/session'
import { describe, expect, it } from 'vitest'

import { SessionGuard } from './guards'
import { ArrayUserProvider, GenericUser } from './providers'

import type { Authenticatable } from './contracts'

const hasher = new Hasher({ cost: 16 })
const credentials = { email: 'a@b.c', password: 'secret' }

const makeProvider = (): ArrayUserProvider =>
  new ArrayUserProvider(
    [new GenericUser({ id: 1, email: 'a@b.c', password: hasher.make('secret') })],
    hasher,
  )

describe('SessionGuard session id rotation', () => {
  it('login() rotates the session id and keeps the bag', async () => {
    const provider = makeProvider()
    const session = new Session('fixated', { keep: 'me' })
    const guard = new SessionGuard(provider, session)
    guard.login((await provider.retrieveById(1))!)
    expect(session.getId()).not.toBe('fixated')
    expect(session.takeRetiredIds()).toEqual(['fixated'])
    expect(session.get('keep')).toBe('me')
    expect(session.get('auth.id')).toBe(1)
  })

  it('a successful attempt rotates; a failed one does not', async () => {
    const provider = makeProvider()
    const session = new Session('fixated')
    const guard = new SessionGuard(provider, session)
    expect(await guard.attempt({ email: 'a@b.c', password: 'bad' })).toBe(false)
    expect(session.getId()).toBe('fixated')
    expect(await guard.attempt(credentials)).toBe(true)
    expect(session.getId()).not.toBe('fixated')
  })

  it('loginUsingRecaller rotates too', async () => {
    const provider = makeProvider()
    const recaller = await new SessionGuard(provider, new Session('x')).remember(
      (await provider.retrieveById(1))!,
    )
    const session = new Session('fixated')
    await new SessionGuard(provider, session).loginUsingRecaller(recaller)
    expect(session.getId()).not.toBe('fixated')
  })

  it('uses a custom regenerateSession hook, or none when false', async () => {
    const provider = makeProvider()
    const user = (await provider.retrieveById(1))!
    let calls = 0
    new SessionGuard(provider, new Session('s'), 'auth.id', {
      regenerateSession: () => {
        calls += 1
      },
    }).login(user)
    expect(calls).toBe(1)
    const session = new Session('s')
    new SessionGuard(provider, session, 'auth.id', { regenerateSession: false }).login(user)
    expect(session.getId()).toBe('s')
  })
})

describe('SessionGuard attempt() remember flag', () => {
  it('issues a recaller that loginUsingRecaller accepts', async () => {
    const provider = makeProvider()
    const guard = new SessionGuard(provider, new Session('s'))
    expect(await guard.attempt(credentials, true)).toBe(true)
    const recaller = guard.pullRecaller()
    expect(recaller).toMatch(/^1\|[0-9a-f]+$/)
    expect(guard.pullRecaller()).toBeNull()

    const other = new SessionGuard(provider, new Session('t'))
    const recalled = await other.loginUsingRecaller(recaller!)
    expect(recalled?.getAuthIdentifier()).toBe(1)
    expect(other.viaRemember()).toBe(true)
  })

  it('issues nothing by default', async () => {
    const guard = new SessionGuard(makeProvider(), new Session('s'))
    await guard.attempt(credentials)
    expect(guard.pullRecaller()).toBeNull()
  })
})

describe('ArrayUserProvider with any Authenticatable', () => {
  class Custom implements Authenticatable {
    constructor(private readonly row: Record<string, unknown>) {}
    getAuthIdentifier(): string | number {
      return this.row['id'] as number
    }
    getAuthIdentifierName(): string {
      return 'id'
    }
    getAuthPassword(): string {
      return this.row['password'] as string
    }
    getAttribute(key: string): unknown {
      return this.row[key]
    }
  }

  it('finds and validates a non-GenericUser; remember tokens are skipped gracefully', async () => {
    const provider = new ArrayUserProvider(
      [new Custom({ id: 7, email: 'a@b.c', password: hasher.make('secret') })],
      hasher,
    )
    const found = await provider.retrieveByCredentials({ email: 'a@b.c' })
    expect(found?.getAuthIdentifier()).toBe(7)
    expect(await provider.validateCredentials(found!, { password: 'secret' })).toBe(true)
    expect(await provider.retrieveByToken(7, 'whatever')).toBeNull()
    await expect(provider.updateRememberToken(found!, 't')).resolves.toBeUndefined()
  })
})
