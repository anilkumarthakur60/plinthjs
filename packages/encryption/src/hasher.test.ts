import { describe, expect, it } from 'vitest'

import { Hasher, InvalidHashError } from './hasher'

// Use small cost parameters so the suite stays fast and deterministic in CI.
const FAST = { cost: 1024, blockSize: 8, parallelism: 1 }

describe('Hasher - make/check round-trip', () => {
  const hasher = new Hasher(FAST)

  it('make produces a self-describing scrypt string', () => {
    const hash = hasher.make('secret')
    const parts = hash.split('$')
    expect(parts).toHaveLength(6)
    expect(parts[0]).toBe('scrypt')
    expect(parts[1]).toBe(String(FAST.cost))
    expect(parts[2]).toBe(String(FAST.blockSize))
    expect(parts[3]).toBe(String(FAST.parallelism))
  })

  it('check returns true for the correct password', () => {
    const hash = hasher.make('correct horse battery staple')
    expect(hasher.check('correct horse battery staple', hash)).toBe(true)
  })

  it('check returns false for a wrong password', () => {
    const hash = hasher.make('correct horse battery staple')
    expect(hasher.check('Tr0ub4dor&3', hash)).toBe(false)
  })

  it('check is case-sensitive', () => {
    const hash = hasher.make('Password')
    expect(hasher.check('password', hash)).toBe(false)
    expect(hasher.check('Password', hash)).toBe(true)
  })

  it('round-trips an empty-string password', () => {
    const hash = hasher.make('')
    expect(hasher.check('', hash)).toBe(true)
    expect(hasher.check('x', hash)).toBe(false)
  })

  it('round-trips a unicode password', () => {
    const pw = 'pä$$wörd-🔐'
    const hash = hasher.make(pw)
    expect(hasher.check(pw, hash)).toBe(true)
    expect(hasher.check('pa$$word-🔐', hash)).toBe(false)
  })
})

describe('Hasher - salting', () => {
  const hasher = new Hasher(FAST)

  it('produces a different hash each call for the same password (random salt)', () => {
    const a = hasher.make('same-password')
    const b = hasher.make('same-password')
    expect(a).not.toBe(b)
    // Both must still verify.
    expect(hasher.check('same-password', a)).toBe(true)
    expect(hasher.check('same-password', b)).toBe(true)
  })

  it('embeds a 16-byte salt', () => {
    const hash = hasher.make('salty')
    const saltB64 = hash.split('$')[4]!
    expect(Buffer.from(saltB64, 'base64').length).toBe(16)
  })
})

describe('Hasher - check on malformed input', () => {
  const hasher = new Hasher(FAST)

  it('returns false for a non-hash string', () => {
    expect(hasher.check('whatever', 'not-a-hash')).toBe(false)
  })

  it('returns false for a hash with the wrong number of fields', () => {
    expect(hasher.check('x', 'scrypt$1024$8')).toBe(false)
  })

  it('returns false for an unknown algorithm tag', () => {
    const realSalt = Buffer.alloc(16).toString('base64')
    const realHash = Buffer.alloc(64).toString('base64')
    expect(hasher.check('x', `bcrypt$1024$8$1$${realSalt}$${realHash}`)).toBe(false)
  })

  it('returns false for non-numeric cost parameters', () => {
    const salt = Buffer.alloc(16).toString('base64')
    const h = Buffer.alloc(64).toString('base64')
    expect(hasher.check('x', `scrypt$abc$8$1$${salt}$${h}`)).toBe(false)
  })
})

describe('Hasher - needsRehash', () => {
  const hasher = new Hasher(FAST)

  it('is false when parameters match the hasher defaults', () => {
    const hash = hasher.make('pw')
    expect(hasher.needsRehash(hash)).toBe(false)
  })

  it('is true when the cost differs', () => {
    const hash = hasher.make('pw')
    expect(hasher.needsRehash(hash, { ...FAST, cost: 2048 })).toBe(true)
  })

  it('is true when the block size differs', () => {
    const hash = hasher.make('pw')
    expect(hasher.needsRehash(hash, { ...FAST, blockSize: 16 })).toBe(true)
  })

  it('is true when the parallelism differs', () => {
    const hash = hasher.make('pw')
    expect(hasher.needsRehash(hash, { ...FAST, parallelism: 2 })).toBe(true)
  })

  it('is true for a malformed hash', () => {
    expect(hasher.needsRehash('garbage')).toBe(true)
  })

  it('reflects a hasher configured with different defaults', () => {
    const strong = new Hasher({ ...FAST, cost: 2048 })
    const weakHash = hasher.make('pw')
    expect(strong.needsRehash(weakHash)).toBe(true)
    expect(hasher.needsRehash(weakHash)).toBe(false)
  })
})

describe('Hasher - info', () => {
  const hasher = new Hasher(FAST)

  it('extracts the algorithm and cost parameters', () => {
    const hash = hasher.make('pw')
    expect(hasher.info(hash)).toEqual({
      algorithm: 'scrypt',
      options: { cost: FAST.cost, blockSize: FAST.blockSize, parallelism: FAST.parallelism },
    })
  })

  it('returns null for a malformed hash', () => {
    expect(hasher.info('nope')).toBe(null)
  })
})

describe('Hasher - isHashed', () => {
  const hasher = new Hasher(FAST)

  it('is true for a hash produced by make', () => {
    expect(hasher.isHashed(hasher.make('pw'))).toBe(true)
  })

  it('is true for a well-formed hash from another instance', () => {
    const other = new Hasher({ cost: 2048, blockSize: 4, parallelism: 2 })
    expect(hasher.isHashed(other.make('pw'))).toBe(true)
  })

  it('is false for a plain password and arbitrary strings', () => {
    expect(hasher.isHashed('plain-password')).toBe(false)
    expect(hasher.isHashed('')).toBe(false)
    expect(hasher.isHashed('a$b$c')).toBe(false)
  })

  it('is false for an unknown algorithm tag', () => {
    const salt = Buffer.alloc(16, 1).toString('base64')
    const digest = Buffer.alloc(64, 1).toString('base64')
    expect(hasher.isHashed(`bcrypt$1024$8$1$${salt}$${digest}`)).toBe(false)
  })

  it('is false for non-numeric or non-positive cost parameters', () => {
    const salt = Buffer.alloc(16, 1).toString('base64')
    const digest = Buffer.alloc(64, 1).toString('base64')
    expect(hasher.isHashed(`scrypt$abc$8$1$${salt}$${digest}`)).toBe(false)
    expect(hasher.isHashed(`scrypt$0$8$1$${salt}$${digest}`)).toBe(false)
  })

  it('is false when the salt or digest is empty', () => {
    const salt = Buffer.alloc(16, 1).toString('base64')
    const digest = Buffer.alloc(64, 1).toString('base64')
    expect(hasher.isHashed(`scrypt$1024$8$1$$${digest}`)).toBe(false)
    expect(hasher.isHashed(`scrypt$1024$8$1$${salt}$`)).toBe(false)
  })
})

describe('Hasher - verifyConfiguration', () => {
  const hasher = new Hasher(FAST)

  it('accepts the instance defaults', () => {
    expect(hasher.verifyConfiguration()).toBe(true)
  })

  it('accepts explicit sane overrides', () => {
    expect(hasher.verifyConfiguration({ cost: 2048, blockSize: 4, parallelism: 2 })).toBe(true)
  })

  it('rejects a cost that is not a power of two', () => {
    expect(hasher.verifyConfiguration({ ...FAST, cost: 1000 })).toBe(false)
    expect(hasher.verifyConfiguration({ ...FAST, cost: 1023 })).toBe(false)
  })

  it('rejects a cost below two and non-integer costs', () => {
    expect(hasher.verifyConfiguration({ ...FAST, cost: 1 })).toBe(false)
    expect(hasher.verifyConfiguration({ ...FAST, cost: 0 })).toBe(false)
    expect(hasher.verifyConfiguration({ ...FAST, cost: -1024 })).toBe(false)
    expect(hasher.verifyConfiguration({ ...FAST, cost: 1024.5 })).toBe(false)
  })

  it('rejects a non-positive or non-integer block size', () => {
    expect(hasher.verifyConfiguration({ ...FAST, blockSize: 0 })).toBe(false)
    expect(hasher.verifyConfiguration({ ...FAST, blockSize: -8 })).toBe(false)
    expect(hasher.verifyConfiguration({ ...FAST, blockSize: 1.5 })).toBe(false)
  })

  it('rejects a non-positive or non-integer parallelism', () => {
    expect(hasher.verifyConfiguration({ ...FAST, parallelism: 0 })).toBe(false)
    expect(hasher.verifyConfiguration({ ...FAST, parallelism: -1 })).toBe(false)
    expect(hasher.verifyConfiguration({ ...FAST, parallelism: 0.5 })).toBe(false)
  })

  it('rejects parameters scrypt itself cannot satisfy', () => {
    // r * p >= 2^30 is invalid for scrypt; the probe round-trip catches it.
    expect(hasher.verifyConfiguration({ cost: 2, blockSize: 2 ** 20, parallelism: 2 ** 10 })).toBe(
      false,
    )
  })
})

describe('exports', () => {
  it('exposes InvalidHashError', () => {
    expect(new InvalidHashError()).toBeInstanceOf(Error)
    expect(new InvalidHashError().name).toBe('InvalidHashError')
  })
})
