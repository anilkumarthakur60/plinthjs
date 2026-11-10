import { Hasher } from '@plinthjs/encryption'
import { Request } from '@plinthjs/http'
import { Session } from '@plinthjs/session'
import { describe, expect, it } from 'vitest'

import { EmailVerifier } from './email-verification'
import {
  Attempting,
  Authenticated,
  CurrentDeviceLogout,
  Failed,
  Login,
  Logout,
  OtherDeviceLogout,
  PasswordReset,
  Validated,
  Verified,
} from './events'
import { SessionGuard, TokenGuard } from './guards'
import { ArrayTokenRepository, PasswordBroker } from './passwords'
import { ArrayUserProvider, GenericUser } from './providers'

import type { AuthEvents } from './contracts'
import type { VerifiableUser } from './email-verification'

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

/** A recording dispatcher: every dispatched event lands in `events`, in order. */
function recorder(): { events: object[]; dispatcher: AuthEvents } {
  const events: object[] = []
  return {
    events,
    dispatcher: {
      dispatch: (event: object): void => {
        events.push(event)
      },
    },
  }
}

/** The constructor names of the recorded events, in dispatch order. */
function names(events: object[]): string[] {
  return events.map((event) => event.constructor.name)
}

function guardWith(events: AuthEvents, session = new Session('s', {})): SessionGuard {
  return new SessionGuard(provider(), session, 'auth.id', { events })
}

describe('SessionGuard events', () => {
  it('a successful attempt dispatches Attempting, Validated, Login, Authenticated in order', async () => {
    const { events, dispatcher } = recorder()
    const guard = guardWith(dispatcher)
    await guard.attempt({ email: 'a@b.c', password: 'secret' })
    expect(names(events)).toEqual(['Attempting', 'Validated', 'Login', 'Authenticated'])

    const [attempting, validated, login, authenticated] = events as [
      Attempting,
      Validated,
      Login,
      Authenticated,
    ]
    expect(attempting.guard).toBe('web')
    expect(attempting.credentials['email']).toBe('a@b.c')
    expect(attempting.remember).toBe(false)
    expect(validated.user.getAuthIdentifier()).toBe(1)
    expect(login.remember).toBe(false)
    expect(authenticated.user.getAuthIdentifier()).toBe(1)
  })

  it('a wrong password dispatches Attempting then Failed with the user and credentials', async () => {
    const { events, dispatcher } = recorder()
    await guardWith(dispatcher).attempt({ email: 'a@b.c', password: 'wrong' })
    expect(names(events)).toEqual(['Attempting', 'Failed'])
    const failed = events[1] as Failed
    expect(failed.user?.getAuthIdentifier()).toBe(1)
    expect(failed.credentials['password']).toBe('wrong')
  })

  it('an unknown user dispatches Failed with a null user', async () => {
    const { events, dispatcher } = recorder()
    await guardWith(dispatcher).attempt({ email: 'nobody@b.c', password: 'secret' })
    expect(names(events)).toEqual(['Attempting', 'Failed'])
    expect((events[1] as Failed).user).toBeNull()
  })

  it('attemptWhen with a refusing callback dispatches Validated then Failed (no Login)', async () => {
    const { events, dispatcher } = recorder()
    await guardWith(dispatcher).attemptWhen({ email: 'a@b.c', password: 'secret' }, () => false)
    expect(names(events)).toEqual(['Attempting', 'Validated', 'Failed'])
  })

  it('once() dispatches Attempting, Validated, Authenticated (no Login)', async () => {
    const { events, dispatcher } = recorder()
    await guardWith(dispatcher).once({ email: 'a@b.c', password: 'secret' })
    expect(names(events)).toEqual(['Attempting', 'Validated', 'Authenticated'])
  })

  it('login() dispatches Login then Authenticated', async () => {
    const { events, dispatcher } = recorder()
    const users = provider()
    const guard = new SessionGuard(users, new Session('s', {}), 'auth.id', { events: dispatcher })
    guard.login((await users.retrieveById(1))!)
    expect(names(events)).toEqual(['Login', 'Authenticated'])
  })

  it('logout() dispatches Logout with the user', async () => {
    const { events, dispatcher } = recorder()
    const guard = guardWith(dispatcher, new Session('s', { 'auth.id': 1 }))
    await guard.logout()
    expect(names(events)).toEqual(['Logout'])
    expect((events[0] as Logout).user.getAuthIdentifier()).toBe(1)
  })

  it('logout() as a guest dispatches nothing', async () => {
    const { events, dispatcher } = recorder()
    await guardWith(dispatcher).logout()
    expect(events).toEqual([])
  })

  it('logoutCurrentDevice() dispatches CurrentDeviceLogout', async () => {
    const { events, dispatcher } = recorder()
    await guardWith(dispatcher, new Session('s', { 'auth.id': 1 })).logoutCurrentDevice()
    expect(names(events)).toEqual(['CurrentDeviceLogout'])
    expect((events[0] as CurrentDeviceLogout).guard).toBe('web')
  })

  it('logoutOtherDevices() dispatches OtherDeviceLogout', async () => {
    const { events, dispatcher } = recorder()
    const guard = guardWith(dispatcher, new Session('s', { 'auth.id': 1 }))
    await guard.logoutOtherDevices('secret')
    expect(names(events)).toContain('OtherDeviceLogout')
    const event = events.find((candidate) => candidate instanceof OtherDeviceLogout)!
    expect(event.user.getAuthIdentifier()).toBe(1)
  })

  it('loginUsingRecaller() dispatches Login with remember=true', async () => {
    const users = provider()
    const recaller = await new SessionGuard(users, new Session('s', {})).remember(
      (await users.retrieveById(1))!,
    )
    const { events, dispatcher } = recorder()
    const guard = new SessionGuard(users, new Session('s2', {}), 'auth.id', { events: dispatcher })
    await guard.loginUsingRecaller(recaller)
    expect(names(events)).toEqual(['Login', 'Authenticated'])
    expect((events[0] as Login).remember).toBe(true)
  })

  it('carries a custom guard name on events', async () => {
    const { events, dispatcher } = recorder()
    const guard = new SessionGuard(provider(), new Session('s', {}), 'auth.id', {
      name: 'admin',
      events: dispatcher,
    })
    await guard.attempt({ email: 'a@b.c', password: 'secret' })
    expect((events[0] as Attempting).guard).toBe('admin')
  })
})

describe('TokenGuard events', () => {
  it('dispatches Authenticated when a token resolves a user', async () => {
    const { events, dispatcher } = recorder()
    const guard = new TokenGuard(
      provider(),
      new Request({ headers: { authorization: 'Bearer tok-123' } }),
      'api_token',
      { events: dispatcher },
    )
    await guard.user()
    expect(names(events)).toEqual(['Authenticated'])
    expect((events[0] as Authenticated).guard).toBe('api')
  })

  it('dispatches nothing for a guest', async () => {
    const { events, dispatcher } = recorder()
    await new TokenGuard(provider(), new Request({}), 'api_token', {
      events: dispatcher,
    }).user()
    expect(events).toEqual([])
  })
})

describe('PasswordBroker events', () => {
  it('dispatches PasswordReset after a successful reset', async () => {
    const { events, dispatcher } = recorder()
    const users = provider()
    const broker = new PasswordBroker(
      users,
      new ArrayTokenRepository({ hasher, createToken: () => 'fixed-token' }),
      dispatcher,
    )
    await broker.sendResetLink({ email: 'a@b.c' }, () => {})
    await broker.reset({ email: 'a@b.c', token: 'fixed-token', password: 'new-secret' }, () => {})
    expect(names(events)).toEqual(['PasswordReset'])
    expect((events[0] as PasswordReset).user.getAuthIdentifier()).toBe(1)
  })

  it('does not dispatch on an invalid token', async () => {
    const { events, dispatcher } = recorder()
    const broker = new PasswordBroker(provider(), new ArrayTokenRepository({ hasher }), dispatcher)
    await broker.reset({ email: 'a@b.c', token: 'bogus', password: 'new-secret' }, () => {})
    expect(events).toEqual([])
  })
})

function verifiableUser(): VerifiableUser & { verified: boolean } {
  return {
    verified: false,
    getAuthIdentifier: () => 1,
    getAuthIdentifierName: () => 'id',
    getAuthPassword: () => '',
    getEmailForVerification: () => 'a@b.c',
    hasVerifiedEmail(): boolean {
      return this.verified
    },
    markEmailAsVerified(): void {
      this.verified = true
    },
  }
}

describe('EmailVerifier events', () => {
  it('dispatches Verified on first verification only', async () => {
    const { events, dispatcher } = recorder()
    const verifier = new EmailVerifier({ secret: 'k', events: dispatcher })
    const user = verifiableUser()
    const payload = verifier.sign(user)

    expect(await verifier.verify(user, payload)).toBe(true)
    expect(await verifier.verify(user, payload)).toBe(true)
    expect(names(events)).toEqual(['Verified'])
    expect((events[0] as Verified).user.getAuthIdentifier()).toBe(1)
  })
})
