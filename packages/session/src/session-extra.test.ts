import { describe, expect, it } from 'vitest'

import { Session } from './session'

describe('Session old input', () => {
  it('flashInput then getOldInput round-trips the whole record and individual keys', () => {
    const session = new Session('id')
    session.flashInput({ name: 'ada', email: 'ada@example.com' })
    expect(session.getOldInput()).toEqual({ name: 'ada', email: 'ada@example.com' })
    expect(session.getOldInput('name')).toBe('ada')
  })

  it('getOldInput returns an empty record and the fallback when nothing was flashed', () => {
    const session = new Session('id')
    expect(session.getOldInput()).toEqual({})
    expect(session.getOldInput('missing', 'fb')).toBe('fb')
  })

  it('getOldInput resolves dot-paths into nested old input', () => {
    const session = new Session('id')
    session.flashInput({ user: { profile: { city: 'Kathmandu' } } })
    expect(session.getOldInput('user.profile.city')).toBe('Kathmandu')
    expect(session.getOldInput('user.profile.missing', null)).toBeNull()
  })

  it('old is an alias of getOldInput', () => {
    const session = new Session('id')
    session.flashInput({ name: 'ada' })
    expect(session.old('name')).toBe('ada')
    expect(session.old()).toEqual({ name: 'ada' })
  })

  it('hasOldInput reports presence overall and per key', () => {
    const empty = new Session('id')
    expect(empty.hasOldInput()).toBe(false)
    expect(empty.hasOldInput('name')).toBe(false)

    const session = new Session('id')
    session.flashInput({ name: 'ada' })
    expect(session.hasOldInput()).toBe(true)
    expect(session.hasOldInput('name')).toBe(true)
    expect(session.hasOldInput('other')).toBe(false)
  })

  it('old input ages out after the second ageFlashData like other flash data', () => {
    const session = new Session('id')
    session.flashInput({ name: 'ada' })

    session.ageFlashData() // next request: old input still visible
    expect(session.hasOldInput()).toBe(true)
    expect(session.getOldInput('name')).toBe('ada')

    session.ageFlashData() // request after: swept away
    expect(session.hasOldInput()).toBe(false)
    expect(session.getOldInput()).toEqual({})
  })
})

describe('Session attribute helpers', () => {
  it('push creates the array then appends to it', () => {
    const session = new Session('id')
    session.push('items', 'a')
    expect(session.get('items')).toEqual(['a'])
    session.push('items', 'b')
    expect(session.get('items')).toEqual(['a', 'b'])
  })

  it('push replaces a non-array value with a fresh single-element array', () => {
    const session = new Session('id', { items: 'scalar' })
    session.push('items', 'a')
    expect(session.get('items')).toEqual(['a'])
  })

  it('remember computes the value once and caches it', () => {
    const session = new Session('id')
    let calls = 0
    const first = session.remember('key', () => {
      calls += 1
      return 'computed'
    })
    const second = session.remember('key', () => {
      calls += 1
      return 'other'
    })
    expect(first).toBe('computed')
    expect(second).toBe('computed')
    expect(calls).toBe(1)
  })

  it('remember returns an existing value without invoking the callback', () => {
    const session = new Session('id', { key: 'present' })
    let called = false
    const value = session.remember('key', () => {
      called = true
      return 'fresh'
    })
    expect(value).toBe('present')
    expect(called).toBe(false)
  })

  it('replace merges many attributes at once', () => {
    const session = new Session('id', { a: 1 })
    session.replace({ b: 2, c: 3 })
    expect(session.get('a')).toBe(1)
    expect(session.get('b')).toBe(2)
    expect(session.get('c')).toBe(3)
  })

  it('replace overwrites existing keys', () => {
    const session = new Session('id', { a: 1 })
    session.replace({ a: 99 })
    expect(session.get('a')).toBe(99)
  })

  it('only returns just the present requested keys', () => {
    const session = new Session('id', { a: 1, b: 2, c: 3 })
    expect(session.only(['a', 'c'])).toEqual({ a: 1, c: 3 })
    expect(session.only(['a', 'missing'])).toEqual({ a: 1 })
  })

  it('except returns everything but the named keys', () => {
    const session = new Session('id', { a: 1, b: 2, c: 3 })
    expect(session.except(['b'])).toEqual({ a: 1, c: 3 })
    expect(session.except(['a', 'b', 'c'])).toEqual({})
  })

  it('hasAny reports whether at least one key is present with a value', () => {
    const session = new Session('id', { a: 1, nulled: null })
    expect(session.hasAny(['a'])).toBe(true)
    expect(session.hasAny(['missing', 'a'])).toBe(true)
    expect(session.hasAny(['missing', 'other'])).toBe(false)
    expect(session.hasAny(['nulled'])).toBe(false) // null does not count, matching has()
    expect(session.hasAny([])).toBe(false)
  })

  it('remove pulls the value: returns it and deletes the key', () => {
    const session = new Session('id', { a: 1 })
    expect(session.remove('a')).toBe(1)
    expect(session.exists('a')).toBe(false)
    expect(session.remove('a')).toBeNull() // already gone -> null, like pull without a fallback
  })

  it('missing is the inverse of has (absent or null is missing)', () => {
    const session = new Session('id', { present: 1, nulled: null })
    expect(session.missing('present')).toBe(false)
    expect(session.missing('nulled')).toBe(true)
    expect(session.missing('absent')).toBe(true)
  })
})
