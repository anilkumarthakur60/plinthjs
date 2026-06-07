import { beforeEach, describe, expect, it } from 'vitest'

import { EmailVerifier } from './email-verification'

import type { Authenticatable } from './contracts'
import type { MustVerifyEmail } from './email-verification'

class TestUser implements Authenticatable, MustVerifyEmail {
  verifiedAt: string | null = null

  constructor(
    private readonly id: number,
    private email: string,
  ) {}

  getAuthIdentifier(): number {
    return this.id
  }
  getAuthIdentifierName(): string {
    return 'id'
  }
  getAuthPassword(): string {
    return ''
  }
  getEmailForVerification(): string {
    return this.email
  }
  hasVerifiedEmail(): boolean {
    return this.verifiedAt !== null
  }
  markEmailAsVerified(): void {
    this.verifiedAt = '2026-06-07T00:00:00.000Z'
  }
  changeEmail(email: string): void {
    this.email = email
  }
}

describe('EmailVerifier', () => {
  let now: Date
  const clock = (): Date => now
  let verifier: EmailVerifier

  beforeEach(() => {
    now = new Date('2026-06-07T00:00:00.000Z')
    verifier = new EmailVerifier({ secret: 's3cret', expireMinutes: 60, now: clock })
  })

  it('signs and verifies, marking the user verified', async () => {
    const user = new TestUser(1, 'ada@example.com')
    expect(await verifier.verify(user, verifier.sign(user))).toBe(true)
    expect(user.hasVerifiedEmail()).toBe(true)
  })

  it('rejects a tampered signature', async () => {
    const user = new TestUser(1, 'ada@example.com')
    const payload = verifier.sign(user)
    expect(await verifier.verify(user, { ...payload, signature: 'tampered' })).toBe(false)
    expect(user.hasVerifiedEmail()).toBe(false)
  })

  it('rejects an expired payload', async () => {
    const user = new TestUser(1, 'ada@example.com')
    const payload = verifier.sign(user)
    now = new Date(now.getTime() + 61 * 60_000)
    expect(await verifier.verify(user, payload)).toBe(false)
  })

  it('is invalidated when the email changes after signing', () => {
    const user = new TestUser(1, 'ada@example.com')
    const payload = verifier.sign(user)
    user.changeEmail('new@example.com')
    expect(verifier.isValid(user, payload)).toBe(false)
  })

  it('is idempotent for an already-verified user', async () => {
    const user = new TestUser(1, 'ada@example.com')
    user.markEmailAsVerified()
    expect(await verifier.verify(user, verifier.sign(user))).toBe(true)
  })
})
