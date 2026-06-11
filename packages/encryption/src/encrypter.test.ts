import { describe, expect, it } from 'vitest'

import { DecryptionError, Encrypter, InvalidKeyError } from './encrypter'

/** A fixed 32-byte key so encryption tests are deterministic w.r.t. construction (not output). */
const KEY = Buffer.alloc(32, 7)

describe('Encrypter — key handling', () => {
  it('accepts a raw 32-byte Buffer', () => {
    expect(() => new Encrypter(KEY)).not.toThrow()
  })

  it('accepts a 32-character utf-8 string key', () => {
    expect(() => new Encrypter('a'.repeat(32))).not.toThrow()
  })

  it('accepts a base64:-prefixed key', () => {
    const b64 = `base64:${KEY.toString('base64')}`
    expect(() => new Encrypter(b64)).not.toThrow()
  })

  it('rejects a key of the wrong length with InvalidKeyError', () => {
    expect(() => new Encrypter(Buffer.alloc(16))).toThrow(InvalidKeyError)
    expect(() => new Encrypter('too-short')).toThrow(InvalidKeyError)
  })

  it('Encrypter.supported reports key validity', () => {
    expect(Encrypter.supported(KEY)).toBe(true)
    expect(Encrypter.supported(`base64:${KEY.toString('base64')}`)).toBe(true)
    expect(Encrypter.supported(Buffer.alloc(8))).toBe(false)
  })

  it('generateKey returns 32 random bytes', () => {
    const k = Encrypter.generateKey()
    expect(Buffer.isBuffer(k)).toBe(true)
    expect(k.length).toBe(32)
    // Two generated keys are overwhelmingly unlikely to collide.
    expect(k.equals(Encrypter.generateKey())).toBe(false)
  })

  it('generateKeyBase64 returns a usable base64: key', () => {
    const k = Encrypter.generateKeyBase64()
    expect(k.startsWith('base64:')).toBe(true)
    expect(Encrypter.supported(k)).toBe(true)
    expect(() => new Encrypter(k)).not.toThrow()
  })
})

describe('Encrypter — round-trips', () => {
  const cipher = new Encrypter(KEY)

  it('round-trips a string value', () => {
    const payload = cipher.encrypt('hello world')
    expect(cipher.decrypt<string>(payload)).toBe('hello world')
  })

  it('round-trips an object value', () => {
    const value = { userId: 42, roles: ['admin', 'user'], active: true }
    const payload = cipher.encrypt(value)
    expect(cipher.decrypt(payload)).toEqual(value)
  })

  it('round-trips a number value', () => {
    const payload = cipher.encrypt(12_345.678)
    expect(cipher.decrypt<number>(payload)).toBe(12_345.678)
  })

  it('round-trips a boolean and null', () => {
    expect(cipher.decrypt<boolean>(cipher.encrypt(true))).toBe(true)
    expect(cipher.decrypt<null>(cipher.encrypt(null))).toBe(null)
  })

  it('round-trips an array value', () => {
    const value = [1, 'two', { three: 3 }]
    expect(cipher.decrypt(cipher.encrypt(value))).toEqual(value)
  })

  it('encryptString / decryptString round-trip a raw string', () => {
    const token = cipher.encryptString('s3cret-token')
    expect(cipher.decryptString(token)).toBe('s3cret-token')
  })

  it('produces a different payload each time (random IV)', () => {
    const a = cipher.encrypt('same')
    const b = cipher.encrypt('same')
    expect(a).not.toBe(b)
    expect(cipher.decrypt<string>(a)).toBe('same')
    expect(cipher.decrypt<string>(b)).toBe('same')
  })

  it('emits a base64 envelope carrying iv, tag and ciphertext', () => {
    const payload = cipher.encrypt('peek')
    const decoded = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'))
    expect(decoded).toHaveProperty('iv')
    expect(decoded).toHaveProperty('tag')
    expect(decoded).toHaveProperty('ciphertext')
    expect(Buffer.from(decoded.iv, 'base64').length).toBe(12)
    expect(Buffer.from(decoded.tag, 'base64').length).toBe(16)
  })
})

describe('Encrypter — failure modes', () => {
  const cipher = new Encrypter(KEY)

  it('throws DecryptionError on a tampered ciphertext', () => {
    const payload = cipher.encrypt('tamper me')
    const decoded = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'))
    const bytes = Buffer.from(decoded.ciphertext, 'base64')
    bytes[0] = bytes[0]! ^ 0xff
    decoded.ciphertext = bytes.toString('base64')
    const tampered = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64')

    expect(() => cipher.decrypt(tampered)).toThrow(DecryptionError)
  })

  it('throws DecryptionError on a tampered auth tag', () => {
    const payload = cipher.encrypt('tag me')
    const decoded = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'))
    const tag = Buffer.from(decoded.tag, 'base64')
    tag[0] = tag[0]! ^ 0xff
    decoded.tag = tag.toString('base64')
    const tampered = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64')

    expect(() => cipher.decrypt(tampered)).toThrow(DecryptionError)
  })

  it('throws DecryptionError when decrypting with the wrong key', () => {
    const other = new Encrypter(Buffer.alloc(32, 9))
    const payload = cipher.encrypt('for me only')
    expect(() => other.decrypt(payload)).toThrow(DecryptionError)
  })

  it('throws DecryptionError on a non-base64 / garbage payload', () => {
    expect(() => cipher.decrypt('not-a-valid-payload!!!')).toThrow(DecryptionError)
  })

  it('throws DecryptionError on a malformed envelope (missing fields)', () => {
    const bad = Buffer.from(JSON.stringify({ iv: 'x' }), 'utf8').toString('base64')
    expect(() => cipher.decrypt(bad)).toThrow(DecryptionError)
  })

  it('throws DecryptionError on a wrong-length IV', () => {
    const payload = cipher.encrypt('iv test')
    const decoded = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'))
    decoded.iv = Buffer.alloc(8).toString('base64')
    const bad = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64')
    expect(() => cipher.decrypt(bad)).toThrow(DecryptionError)
  })
})

describe('Encrypter — key rotation', () => {
  const oldKey = Buffer.alloc(32, 1)
  const olderKey = Buffer.alloc(32, 2)

  it('decrypts a payload produced under a previous key', () => {
    const payload = new Encrypter(oldKey).encrypt({ id: 7 })
    const rotated = new Encrypter(KEY, [oldKey])
    expect(rotated.decrypt(payload)).toEqual({ id: 7 })
  })

  it('decryptString falls back through previous keys in order', () => {
    const payload = new Encrypter(olderKey).encryptString('legacy-token')
    const rotated = new Encrypter(KEY, [oldKey, olderKey])
    expect(rotated.decryptString(payload)).toBe('legacy-token')
  })

  it('still decrypts current-key payloads when previous keys are configured', () => {
    const rotated = new Encrypter(KEY, [oldKey])
    expect(rotated.decrypt<string>(rotated.encrypt('fresh'))).toBe('fresh')
  })

  it('accepts base64:-prefixed previous keys', () => {
    const payload = new Encrypter(oldKey).encryptString('b64-legacy')
    const rotated = new Encrypter(KEY, [`base64:${oldKey.toString('base64')}`])
    expect(rotated.decryptString(payload)).toBe('b64-legacy')
  })

  it('withPreviousKeys returns a new Encrypter that keeps the current key', () => {
    const base = new Encrypter(KEY)
    const payload = new Encrypter(oldKey).encryptString('rotated-in')
    expect(() => base.decryptString(payload)).toThrow(DecryptionError)

    const rotated = base.withPreviousKeys([oldKey])
    expect(rotated.decryptString(payload)).toBe('rotated-in')
    expect(rotated.decryptString(base.encryptString('current'))).toBe('current')
    // The original instance is untouched.
    expect(base.getPreviousKeys()).toEqual([])
  })

  it('throws DecryptionError only after every key fails', () => {
    const stranger = new Encrypter(Buffer.alloc(32, 9))
    const rotated = new Encrypter(KEY, [oldKey, olderKey])
    expect(() => rotated.decrypt(stranger.encrypt('not yours'))).toThrow(DecryptionError)
  })

  it('a tampered payload still throws even with previous keys configured', () => {
    const rotated = new Encrypter(KEY, [oldKey])
    const payload = new Encrypter(oldKey).encrypt('tamper me')
    const decoded = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'))
    const bytes = Buffer.from(decoded.ciphertext, 'base64')
    bytes[0] = bytes[0]! ^ 0xff
    decoded.ciphertext = bytes.toString('base64')
    const tampered = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64')

    expect(() => rotated.decrypt(tampered)).toThrow(DecryptionError)
  })

  it('rejects an invalid previous key with InvalidKeyError', () => {
    expect(() => new Encrypter(KEY, [Buffer.alloc(8)])).toThrow(InvalidKeyError)
    expect(() => new Encrypter(KEY).withPreviousKeys(['too-short'])).toThrow(InvalidKeyError)
  })

  it('getKey returns the current 32-byte key', () => {
    const cipher = new Encrypter(KEY, [oldKey])
    expect(cipher.getKey().equals(KEY)).toBe(true)
  })

  it('getAllKeys returns the current key first, then previous keys in order', () => {
    const cipher = new Encrypter(KEY, [oldKey, olderKey])
    const keys = cipher.getAllKeys()
    expect(keys).toHaveLength(3)
    expect(keys[0]!.equals(KEY)).toBe(true)
    expect(keys[1]!.equals(oldKey)).toBe(true)
    expect(keys[2]!.equals(olderKey)).toBe(true)
  })

  it('getPreviousKeys returns only the rotated-out keys', () => {
    const cipher = new Encrypter(KEY, [oldKey, olderKey])
    const previous = cipher.getPreviousKeys()
    expect(previous).toHaveLength(2)
    expect(previous[0]!.equals(oldKey)).toBe(true)
    expect(previous[1]!.equals(olderKey)).toBe(true)
    expect(new Encrypter(KEY).getPreviousKeys()).toEqual([])
  })

  it('returned key buffers are defensive copies', () => {
    const cipher = new Encrypter(KEY, [oldKey])
    cipher.getKey().fill(0)
    cipher.getAllKeys()[1]!.fill(0)
    // Internal keys are unaffected: round-trips still work for both keys.
    expect(cipher.decrypt<string>(cipher.encrypt('intact'))).toBe('intact')
    expect(cipher.decryptString(new Encrypter(oldKey).encryptString('intact'))).toBe('intact')
  })
})

describe('Encrypter.hashEquals', () => {
  it('is true for equal strings and false otherwise', () => {
    expect(Encrypter.hashEquals('abc', 'abc')).toBe(true)
    expect(Encrypter.hashEquals('abc', 'abd')).toBe(false)
    expect(Encrypter.hashEquals('abc', 'abcd')).toBe(false)
  })
})
