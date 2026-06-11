import { describe, expect, it } from 'vitest'

import { createTemporaryUrl, verifyTemporaryUrl } from './signed-url'

const KEY = 'app-secret'

describe('createTemporaryUrl / verifyTemporaryUrl', () => {
  it('round-trips a signed relative URL', () => {
    const url = createTemporaryUrl('/storage/a.txt', Date.now() + 60_000, KEY)
    expect(url).toMatch(/^\/storage\/a\.txt\?expires=\d+&signature=[0-9a-f]{64}$/)
    expect(verifyTemporaryUrl(url, { key: KEY })).toBe(true)
  })

  it('accepts a Date expiry and appends to existing query strings', () => {
    const url = createTemporaryUrl('/storage/a.txt?dl=1', new Date(Date.now() + 60_000), KEY)
    expect(url).toContain('?dl=1&expires=')
    expect(verifyTemporaryUrl(url, { key: KEY })).toBe(true)
  })

  it('signs absolute URLs over the path component only', () => {
    const expires = Date.now() + 60_000
    const absolute = createTemporaryUrl('https://cdn.test/storage/a.txt', expires, KEY)
    const relative = createTemporaryUrl('/storage/a.txt', expires, KEY)
    // Same path + expiry + key -> same signature, so either form verifies.
    expect(absolute.split('signature=')[1]).toBe(relative.split('signature=')[1])
    expect(verifyTemporaryUrl(absolute, { key: KEY })).toBe(true)
  })

  it('rejects an expired URL (boundary: equal expiry still verifies)', () => {
    const now = Date.now()
    const url = createTemporaryUrl('/storage/a.txt', now, KEY)
    expect(verifyTemporaryUrl(url, { key: KEY, now })).toBe(true)
    expect(verifyTemporaryUrl(url, { key: KEY, now: now + 1 })).toBe(false)
  })

  it('rejects tampered paths, expiries, and signatures', () => {
    const expires = Date.now() + 60_000
    const url = createTemporaryUrl('/storage/a.txt', expires, KEY)
    expect(verifyTemporaryUrl(url.replace('a.txt', 'b.txt'), { key: KEY })).toBe(false)
    expect(
      verifyTemporaryUrl(url.replace(`expires=${String(expires)}`, 'expires=9999999999999'), {
        key: KEY,
      }),
    ).toBe(false)
    const flipped = url.endsWith('0') ? `${url.slice(0, -1)}1` : `${url.slice(0, -1)}0`
    expect(verifyTemporaryUrl(flipped, { key: KEY })).toBe(false)
  })

  it('rejects the wrong key', () => {
    const url = createTemporaryUrl('/storage/a.txt', Date.now() + 60_000, KEY)
    expect(verifyTemporaryUrl(url, { key: 'other' })).toBe(false)
  })

  it('verifies decomposed parts so an http route can validate query params', () => {
    const expires = Date.now() + 60_000
    const url = createTemporaryUrl('/storage/a.txt', expires, KEY)
    const signature = url.split('signature=')[1]!
    expect(verifyTemporaryUrl({ path: '/storage/a.txt', expires, signature }, { key: KEY })).toBe(
      true,
    )
    expect(verifyTemporaryUrl({ path: '/storage/b.txt', expires, signature }, { key: KEY })).toBe(
      false,
    )
  })

  it('returns false for malformed inputs instead of throwing', () => {
    expect(verifyTemporaryUrl('/storage/a.txt', { key: KEY })).toBe(false)
    expect(verifyTemporaryUrl('/storage/a.txt?expires=abc&signature=00', { key: KEY })).toBe(false)
    expect(verifyTemporaryUrl('/storage/a.txt?signature=00', { key: KEY })).toBe(false)
    expect(
      verifyTemporaryUrl(
        { path: '/a', expires: Date.now() + 1000, signature: 'not-hex' },
        { key: KEY },
      ),
    ).toBe(false)
  })
})
