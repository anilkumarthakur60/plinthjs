import { describe, expect, it } from 'vitest'
import { generateToken, verifyToken } from './csrf'

describe('generateToken', () => {
  it('returns a non-empty string', () => {
    expect(typeof generateToken()).toBe('string')
    expect(generateToken().length).toBeGreaterThan(0)
  })

  it('produces a ~40-character url-safe base64 token', () => {
    const token = generateToken()
    expect(token.length).toBe(40)
    // base64url alphabet only: no '+', '/', or '=' padding.
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('produces a distinct token on each call', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateToken()))
    expect(tokens.size).toBe(50)
  })
})

describe('verifyToken', () => {
  it('returns true for two identical tokens', () => {
    const token = generateToken()
    expect(verifyToken(token, token)).toBe(true)
  })

  it('returns true for equal but distinct string instances', () => {
    expect(verifyToken('abc123', `${'abc'}123`)).toBe(true)
  })

  it('returns false for two different tokens of equal length', () => {
    expect(verifyToken('aaaaaa', 'aaaaab')).toBe(false)
  })

  it('returns false for tokens of differing length without throwing', () => {
    expect(verifyToken('short', 'a-much-longer-token-value')).toBe(false)
  })

  it('returns false when one side is empty', () => {
    expect(verifyToken('', 'something')).toBe(false)
    expect(verifyToken('something', '')).toBe(false)
  })

  it('returns true for two empty strings', () => {
    expect(verifyToken('', '')).toBe(true)
  })

  it('rejects a freshly generated token against a different one', () => {
    expect(verifyToken(generateToken(), generateToken())).toBe(false)
  })
})
