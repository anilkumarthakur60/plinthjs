import {
  ArrayTokenRepository,
  ArrayUserProvider,
  PasswordBroker,
  PasswordStatus,
} from '@plinthjs/auth'
import { describe, expect, it } from 'vitest'

import { AccountUser } from './repository'
import { TwoFactorAuthenticationProvider, TwoFactorManager } from './two-factor'

import type { Hasher, UserAttributes, UserRepository } from './repository'

const fakeHasher: Hasher = {
  make: (value) => `hashed:${value}`,
  check: (value, hashed) => hashed === `hashed:${value}`,
}
const TS = 1_700_000_000_000

/** Like a database table: keeps only what create()/update() receive and rebuilds users per read. */
class RowRepository implements UserRepository {
  readonly rows = new Map<number, UserAttributes>([[1, { id: 1, email: 'ada@example.com' }]])
  findByEmail(): Promise<AccountUser | null> {
    return Promise.resolve(null)
  }
  findById(id: string | number): Promise<AccountUser | null> {
    const row = this.rows.get(Number(id))
    return Promise.resolve(row === undefined ? null : new AccountUser({ ...row }))
  }
  create(): Promise<AccountUser> {
    throw new Error('unused')
  }
  update(id: string | number, attributes: UserAttributes): Promise<AccountUser | null> {
    const row = this.rows.get(Number(id))
    if (row === undefined) return Promise.resolve(null)
    Object.assign(row, attributes)
    return this.findById(id)
  }
}

describe('two-factor persistence through update()', () => {
  it('survives enrol, confirm, challenge and recovery-code use on a row-only repository', async () => {
    const repository = new RowRepository()
    const provider = new TwoFactorAuthenticationProvider({ now: () => TS })
    const manager = new TwoFactorManager({
      repository,
      hasher: fakeHasher,
      provider,
      now: () => TS,
    })
    const fresh = async (): Promise<AccountUser> => (await repository.findById(1))!

    const secret = await manager.enable(await fresh())
    expect(repository.rows.get(1)?.two_factor_secret).toBe(secret)
    expect(manager.isEnabled(await fresh())).toBe(false)

    const otp = provider.getCurrentOtp(secret, TS)
    expect(await manager.confirm(await fresh(), '000000')).toBeNull()
    const confirmation = await manager.confirm(await fresh(), otp)
    expect(confirmation).not.toBeNull()
    expect(manager.isEnabled(await fresh())).toBe(true)
    expect(repository.rows.get(1)?.two_factor_confirmed_at).toBe(TS)
    const stored = repository.rows.get(1)?.two_factor_recovery_codes ?? '[]'
    expect(JSON.parse(stored)).toHaveLength(8)
    expect(JSON.parse(stored)[0]).toBe(`hashed:${confirmation!.recoveryCodes[0]!}`)

    expect(await manager.challenge(await fresh(), otp)).toBe(true)
    expect(await manager.challenge(await fresh(), '000000')).toBe(false)

    const code = confirmation!.recoveryCodes[0]!
    expect(await manager.challenge(await fresh(), code)).toBe(true)
    // Consumed in the stored row, so a reloaded user rejects it.
    expect(await manager.challenge(await fresh(), code)).toBe(false)

    await manager.disable(await fresh())
    expect(manager.isEnabled(await fresh())).toBe(false)
    expect(repository.rows.get(1)?.two_factor_secret).toBeNull()
  })
})

describe('accounts with auth providers', () => {
  it('ArrayUserProvider accepts AccountUser, so PasswordBroker works without an adapter', async () => {
    // The auth package types its hasher as the encryption class; this stand-in has the same surface.
    const hasher = {
      ...fakeHasher,
      needsRehash: (): boolean => false,
    } as unknown as ConstructorParameters<typeof ArrayUserProvider>[1] & Hasher
    const user = new AccountUser({
      id: 1,
      email: 'ada@example.com',
      password: hasher.make('old-password'),
    })
    const broker = new PasswordBroker(
      new ArrayUserProvider([user], hasher),
      new ArrayTokenRepository({ hasher }),
    )
    let sent = ''
    const status = await broker.sendResetLink({ email: 'ada@example.com' }, (_user, token) => {
      sent = token
    })
    expect(status).toBe(PasswordStatus.ResetLinkSent)
    const reset = await broker.reset(
      {
        email: 'ada@example.com',
        token: sent,
        password: 'new-password',
        password_confirmation: 'new-password',
      },
      (target, password) => {
        ;(target as AccountUser).attributes['password'] = hasher.make(password)
      },
    )
    expect(reset).toBe(PasswordStatus.PasswordReset)
    expect(hasher.check('new-password', user.getAuthPassword())).toBe(true)
  })
})
