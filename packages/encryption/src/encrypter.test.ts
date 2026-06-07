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

describe('Encrypter.hashEquals', () => {
  it('is true for equal strings and false otherwise', () => {
    expect(Encrypter.hashEquals('abc', 'abc')).toBe(true)
    expect(Encrypter.hashEquals('abc', 'abd')).toBe(false)
    expect(Encrypter.hashEquals('abc', 'abcd')).toBe(false)
  })
})
