import { describe, expect, it } from 'vitest'

import { ArrayUserRepository, FortifyUser } from './repository'
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  replaceRecoveryCode,
  TwoFactorAuthenticationProvider,
  TwoFactorManager,
} from './two-factor'

import type { Hasher } from './repository'

// A trivial reversible hasher: deterministic and fast, sufficient for asserting "stored != plaintext".
const fakeHasher: Hasher = {
  make: (value) => `hashed:${value}`,
  check: (value, hashed) => hashed === `hashed:${value}`,
}

// RFC 6238 test vector: the ASCII secret "12345678901234567890" base32-encoded; T=59s -> 287082.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
// A second fixed vector verified against the reference implementation.
const FIXED_SECRET = 'JBSWY3DPEHPK3PXP'
const FIXED_TS = 1_700_000_000_000
const FIXED_OTP = '324550'

describe('base32', () => {
  it('round-trips arbitrary bytes', () => {
    const bytes = Uint8Array.from([0, 1, 2, 250, 128, 64, 255])
    expect([...base32Decode(base32Encode(bytes))]).toEqual([...bytes])
  })

  it('matches the RFC 4648 encoding of a known string and is padding/case tolerant', () => {
    expect(base32Encode(Buffer.from('12345678901234567890'))).toBe(RFC_SECRET)
    expect([...base32Decode('jbswy3dpehpk3pxp')]).toEqual([...base32Decode(FIXED_SECRET)])
  })
})

describe('TwoFactorAuthenticationProvider', () => {
  it('generateSecretKey returns a decodable base32 secret, random each time', () => {
    const provider = new TwoFactorAuthenticationProvider()
    const a = provider.generateSecretKey()
    const b = provider.generateSecretKey()
    expect(a).toMatch(/^[A-Z2-7]+$/)
    expect(() => base32Decode(a)).not.toThrow()
    expect(a).not.toBe(b)
  })

  it('getCurrentOtp is deterministic for a fixed secret + timestamp', () => {
    const provider = new TwoFactorAuthenticationProvider()
    expect(provider.getCurrentOtp(FIXED_SECRET, FIXED_TS)).toBe(FIXED_OTP)
    // Same inputs -> same output (no hidden state).
    expect(provider.getCurrentOtp(FIXED_SECRET, FIXED_TS)).toBe(FIXED_OTP)
  })

  it('matches the RFC 6238 reference vector (T=59s -> 287082)', () => {
    const provider = new TwoFactorAuthenticationProvider()
    expect(provider.getCurrentOtp(RFC_SECRET, 59_000)).toBe('287082')
    expect(provider.getCurrentOtp(RFC_SECRET, 59_000)).toHaveLength(6)
  })

  it('verify accepts the current code and rejects a wrong one', () => {
    const provider = new TwoFactorAuthenticationProvider({ now: () => FIXED_TS })
    expect(provider.verify(FIXED_SECRET, FIXED_OTP)).toBe(true)
    expect(provider.verify(FIXED_SECRET, '000000')).toBe(false)
  })

  it('verify tolerates clock drift within the window and rejects beyond it', () => {
    // Code minted one step (30s) earlier; default window=1 accepts it, window=0 does not.
    const minted = new TwoFactorAuthenticationProvider().getCurrentOtp(
      FIXED_SECRET,
      FIXED_TS - 30_000,
    )
    const provider = new TwoFactorAuthenticationProvider({ now: () => FIXED_TS })
    expect(provider.verify(FIXED_SECRET, minted)).toBe(true)
    expect(provider.verify(FIXED_SECRET, minted, 0)).toBe(false)
    // Two steps away is outside the default window.
    const stale = new TwoFactorAuthenticationProvider().getCurrentOtp(
      FIXED_SECRET,
      FIXED_TS - 90_000,
    )
    expect(provider.verify(FIXED_SECRET, stale)).toBe(false)
  })

  it('verify rejects malformed codes (wrong length / non-digits)', () => {
    const provider = new TwoFactorAuthenticationProvider({ now: () => FIXED_TS })
    expect(provider.verify(FIXED_SECRET, '123')).toBe(false)
    expect(provider.verify(FIXED_SECRET, '')).toBe(false)
  })

  it('qrCodeUrl produces a valid otpauth provisioning URI', () => {
    const provider = new TwoFactorAuthenticationProvider()
    const url = provider.qrCodeUrl('Plinth App', 'ada@example.com', FIXED_SECRET)
    expect(url).toMatch(/^otpauth:\/\/totp\/Plinth%20App:ada%40example\.com\?/)
    const query = new URL(url).searchParams
    expect(query.get('secret')).toBe(FIXED_SECRET)
    expect(query.get('issuer')).toBe('Plinth App')
    expect(query.get('algorithm')).toBe('SHA1')
    expect(query.get('digits')).toBe('6')
    expect(query.get('period')).toBe('30')
  })
})

describe('recovery codes', () => {
  it('generateRecoveryCodes returns the requested count in XXXX-XXXX shape, all unique', () => {
    const codes = generateRecoveryCodes({ count: 8 })
    expect(codes).toHaveLength(8)
    for (const code of codes) expect(code).toMatch(/^[A-Z2-7]+-[A-Z2-7]+$/)
    expect(new Set(codes).size).toBe(8)
  })

  it('defaults to 8 codes', () => {
    expect(generateRecoveryCodes()).toHaveLength(8)
  })

  it('replaceRecoveryCode swaps only the used code', () => {
    const codes = ['AAAA-AAAA', 'BBBB-BBBB', 'CCCC-CCCC']
    const next = replaceRecoveryCode(codes, 'BBBB-BBBB', 'ZZZZ-ZZZZ')
    expect(next).toEqual(['AAAA-AAAA', 'ZZZZ-ZZZZ', 'CCCC-CCCC'])
    // Unknown code leaves the list untouched.
    expect(replaceRecoveryCode(codes, 'NOPE-NOPE', 'ZZZZ-ZZZZ')).toEqual(codes)
  })
})

const buildManager = (): { manager: TwoFactorManager; user: FortifyUser } => {
  const user = new FortifyUser({ id: 1, email: 'ada@example.com' })
  const repository = new ArrayUserRepository({ users: [user] })
  const provider = new TwoFactorAuthenticationProvider({ now: () => FIXED_TS })
  const manager = new TwoFactorManager({
    repository,
    hasher: fakeHasher,
    provider,
    now: () => FIXED_TS,
  })
  return { manager, user }
}

describe('TwoFactorManager', () => {
  it('enable stores an unconfirmed secret with no recovery codes', async () => {
    const { manager, user } = buildManager()
    const secret = await manager.enable(user)
    expect(secret).toMatch(/^[A-Z2-7]+$/)
    expect(user.twoFactor?.secret).toBe(secret)
    expect(user.twoFactor?.confirmedAt).toBeNull()
    expect(user.twoFactor?.recoveryCodes).toBeNull()
    expect(manager.isEnabled(user)).toBe(false)
  })

  it('confirm verifies the code, then marks confirmed and issues hashed recovery codes', async () => {
    const { manager, user } = buildManager()
    const secret = await manager.enable(user)
    const code = manager.getProvider().getCurrentOtp(secret, FIXED_TS)

    const result = await manager.confirm(user, code)
    expect(result).not.toBeNull()
    expect(result!.recoveryCodes).toHaveLength(8)
    expect(manager.isEnabled(user)).toBe(true)
    // Stored codes are hashed, never the plaintext shown to the user.
    expect(user.twoFactor?.recoveryCodes).not.toContain(result!.recoveryCodes[0])
    expect(user.twoFactor?.recoveryCodes?.[0]).toBe(`hashed:${result!.recoveryCodes[0]!}`)
  })

  it('confirm rejects a wrong code and a not-yet-enabled user', async () => {
    const { manager, user } = buildManager()
    expect(await manager.confirm(user, '000000')).toBeNull()
    await manager.enable(user)
    expect(await manager.confirm(user, '000000')).toBeNull()
    expect(manager.isEnabled(user)).toBe(false)
  })

  it('challenge accepts a valid TOTP and rejects a wrong one', async () => {
    const { manager, user } = buildManager()
    const secret = await manager.enable(user)
    await manager.confirm(user, manager.getProvider().getCurrentOtp(secret, FIXED_TS))

    expect(
      await manager.challenge(user, manager.getProvider().getCurrentOtp(secret, FIXED_TS)),
    ).toBe(true)
    expect(await manager.challenge(user, '000000')).toBe(false)
  })

  it('challenge consumes a recovery code single-use', async () => {
    const { manager, user } = buildManager()
    const secret = await manager.enable(user)
    const { recoveryCodes } = (await manager.confirm(
      user,
      manager.getProvider().getCurrentOtp(secret, FIXED_TS),
    ))!
    const code = recoveryCodes[0]!

    expect(await manager.challenge(user, code)).toBe(true)
    // The same recovery code cannot be reused.
    expect(await manager.challenge(user, code)).toBe(false)
  })

  it('challenge fails before confirmation', async () => {
    const { manager, user } = buildManager()
    expect(await manager.challenge(user, '000000')).toBe(false)
    await manager.enable(user)
    expect(await manager.challenge(user, '000000')).toBe(false)
  })

  it('disable clears the secret and recovery codes', async () => {
    const { manager, user } = buildManager()
    const secret = await manager.enable(user)
    await manager.confirm(user, manager.getProvider().getCurrentOtp(secret, FIXED_TS))
    expect(manager.isEnabled(user)).toBe(true)

    await manager.disable(user)
    expect(manager.isEnabled(user)).toBe(false)
    expect(user.twoFactor?.secret).toBeNull()
    expect(user.twoFactor?.recoveryCodes).toBeNull()
  })
})
