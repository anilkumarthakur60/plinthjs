import { Hasher } from '@plinthjs/encryption'
import { beforeEach, describe, expect, it } from 'vitest'

import { ArrayTokenRepository, PasswordBroker, PasswordStatus } from './passwords'
import { ArrayUserProvider, GenericUser } from './providers'

import type { Authenticatable } from './contracts'

const hasher = new Hasher({ cost: 16 })

const noop = (): void => {
  /* no-op reset callback */
}

describe('PasswordBroker', () => {
  let now: Date
  let broker: PasswordBroker

  const clock = (): Date => now
  const advanceSeconds = (seconds: number): void => {
    now = new Date(now.getTime() + seconds * 1000)
  }

  beforeEach(() => {
    now = new Date('2026-06-07T00:00:00.000Z')
    const provider = new ArrayUserProvider(
      [new GenericUser({ id: 1, email: 'ada@example.com', password: hasher.make('secret') })],
      hasher,
    )
    const tokens = new ArrayTokenRepository({
      hasher,
      now: clock,
      expireMinutes: 60,
      throttleSeconds: 60,
    })
    broker = new PasswordBroker(provider, tokens)
  })

  const sendTo = async (email: string): Promise<{ status: PasswordStatus; token: string }> => {
    let token = ''
    const status = await broker.sendResetLink({ email }, (_user, issued) => {
      token = issued
    })
    return { status, token }
  }

  it('sends a reset link to a known user', async () => {
    const { status, token } = await sendTo('ada@example.com')
    expect(status).toBe(PasswordStatus.ResetLinkSent)
    expect(token).not.toBe('')
  })

  it('reports an invalid user for an unknown email', async () => {
    const { status } = await sendTo('nobody@example.com')
    expect(status).toBe(PasswordStatus.InvalidUser)
  })

  it('throttles repeat requests within the window, then allows after it', async () => {
    await sendTo('ada@example.com')
    const second = await sendTo('ada@example.com')
    expect(second.status).toBe(PasswordStatus.ResetThrottled)

    advanceSeconds(61)
    const third = await sendTo('ada@example.com')
    expect(third.status).toBe(PasswordStatus.ResetLinkSent)
  })

  it('resets the password with a valid token, then consumes it', async () => {
    const { token } = await sendTo('ada@example.com')

    let resetUser: Authenticatable | null = null
    let newPassword = ''
    const status = await broker.reset(
      { email: 'ada@example.com', token, password: 'fresh-pass' },
      (user, password) => {
        resetUser = user
        newPassword = password
      },
    )

    expect(status).toBe(PasswordStatus.PasswordReset)
    expect(resetUser).not.toBeNull()
    expect(newPassword).toBe('fresh-pass')

    // Single-use: the same token no longer works.
    const again = await broker.reset({ email: 'ada@example.com', token, password: 'another' }, noop)
    expect(again).toBe(PasswordStatus.InvalidToken)
  })

  it('accepts one of several resets that arrive together', async () => {
    const { token } = await sendTo('ada@example.com')
    const results = await Promise.all(
      ['one', 'two'].map((password) =>
        broker.reset({ email: 'ada@example.com', token, password }, noop),
      ),
    )
    expect(new Set(results)).toEqual(
      new Set([PasswordStatus.InvalidToken, PasswordStatus.PasswordReset]),
    )
  })

  it('rejects a wrong token', async () => {
    await sendTo('ada@example.com')
    const status = await broker.reset(
      { email: 'ada@example.com', token: 'not-the-token', password: 'fresh-pass' },
      noop,
    )
    expect(status).toBe(PasswordStatus.InvalidToken)
  })

  it('rejects an expired token', async () => {
    const { token } = await sendTo('ada@example.com')
    advanceSeconds(61 * 60) // past the 60-minute expiry
    const status = await broker.reset(
      { email: 'ada@example.com', token, password: 'fresh-pass' },
      noop,
    )
    expect(status).toBe(PasswordStatus.InvalidToken)
  })

  it('rejects an empty new password', async () => {
    const { token } = await sendTo('ada@example.com')
    const status = await broker.reset({ email: 'ada@example.com', token, password: '' }, noop)
    expect(status).toBe(PasswordStatus.InvalidPassword)
  })

  it('reports an invalid user when resetting an unknown email', async () => {
    const status = await broker.reset(
      { email: 'nobody@example.com', token: 'x', password: 'fresh-pass' },
      noop,
    )
    expect(status).toBe(PasswordStatus.InvalidUser)
  })
})
