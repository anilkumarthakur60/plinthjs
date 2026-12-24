import { Hasher } from '@plinthjs/encryption'
import { Session } from '@plinthjs/session'
import { describe, expect, it } from 'vitest'

import { SessionGuard } from './guards'
import { ArrayUserProvider, GenericUser } from './providers'

const hasher = new Hasher({ cost: 16 })

const makeProvider = (): ArrayUserProvider =>
  new ArrayUserProvider(
    [new GenericUser({ id: 1, email: 'a@b.c', password: hasher.make('secret') })],
    hasher,
  )

describe('SessionGuard remember-me', () => {
  it('remember() issues a recaller and persists the token', async () => {
    const provider = makeProvider()
    const guard = new SessionGuard(provider, new Session('s', {}))
    const user = await provider.retrieveById(1)

    const recaller = await guard.remember(user!)

    expect(recaller).toMatch(/^1\|[0-9a-f]+$/)
    const token = recaller.split('|')[1]!
    expect(await provider.retrieveByToken(1, token)).not.toBeNull()
  })

  it('keeps the token of other devices, unless a fresh one is asked for', async () => {
    const provider = makeProvider()
    const user = (await provider.retrieveById(1))!
    const laptop = await new SessionGuard(provider, new Session('a', {})).remember(user)
    const phone = new SessionGuard(provider, new Session('b', {}))
    expect(await phone.remember(user)).toBe(laptop)
    expect(await phone.remember(user, true)).not.toBe(laptop)
  })

  it('loginUsingRecaller logs the user in from a valid recaller', async () => {
    const provider = makeProvider()
    const session = new Session('s', {})
    const user = await provider.retrieveById(1)
    const recaller = await new SessionGuard(provider, session).remember(user!)

    const recalled = await new SessionGuard(provider, session).loginUsingRecaller(recaller)

    expect(recalled?.getAuthIdentifier()).toBe(1)
    expect(session.get('auth.id')).toBe(1)
  })

  it('rejects a recaller with the wrong token', async () => {
    const provider = makeProvider()
    const guard = new SessionGuard(provider, new Session('s', {}))
    await guard.remember((await provider.retrieveById(1))!)
    expect(await guard.loginUsingRecaller('1|wrong-token')).toBeNull()
  })

  it('rejects a malformed recaller', async () => {
    const guard = new SessionGuard(makeProvider(), new Session('s', {}))
    expect(await guard.loginUsingRecaller('garbage')).toBeNull()
    expect(await guard.loginUsingRecaller('')).toBeNull()
  })
})
