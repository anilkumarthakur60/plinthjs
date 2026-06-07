import { describe, expect, it } from 'vitest'

import { encryptedCast, enumCast } from './casts'
import { Model } from './model'

import type { CastEncrypter } from './casts'

class Article extends Model {
  static override table = 'articles'
  static override fillable = ['status']
  static override casts = { status: enumCast(['draft', 'published']) }
}

const fakeEncrypter: CastEncrypter = {
  encrypt: (value) => `enc(${JSON.stringify(value)})`,
  decrypt: (payload) => JSON.parse(payload.slice(4, -1)) as unknown,
}

class Secret extends Model {
  static override table = 'secrets'
  static override fillable = ['ssn']
  static override casts = { ssn: encryptedCast(fakeEncrypter) }
}

describe('enumCast', () => {
  it('stores and reads a valid member', () => {
    const article = new Article()
    article.setAttribute('status', 'published')
    expect(article.getAttribute('status')).toBe('published')
  })

  it('throws when setting a non-member', () => {
    expect(() => new Article().setAttribute('status', 'bogus')).toThrow(/Invalid enum value/)
  })

  it('reads an invalid stored value as null', () => {
    expect(Article.hydrate({ status: 'bogus' }).getAttribute('status')).toBeNull()
  })

  it('passes null through', () => {
    const article = new Article()
    article.setAttribute('status', null)
    expect(article.getAttribute('status')).toBeNull()
  })
})

describe('encryptedCast', () => {
  it('encrypts on write and decrypts on read', () => {
    const secret = new Secret()
    secret.setAttribute('ssn', '123-45-6789')
    expect(secret.getRawAttribute('ssn')).toBe('enc("123-45-6789")')
    expect(secret.getAttribute('ssn')).toBe('123-45-6789')
  })

  it('round-trips structured data', () => {
    const secret = new Secret()
    secret.setAttribute('ssn', { a: 1 })
    expect(secret.getAttribute('ssn')).toEqual({ a: 1 })
  })

  it('passes null through', () => {
    const secret = new Secret()
    secret.setAttribute('ssn', null)
    expect(secret.getRawAttribute('ssn')).toBeNull()
    expect(secret.getAttribute('ssn')).toBeNull()
  })
})
