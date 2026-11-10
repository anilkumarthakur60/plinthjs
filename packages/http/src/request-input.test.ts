import { Collection } from '@plinthjs/support'
import { describe, expect, it } from 'vitest'

import { Request } from './request'

/** Build a GET request whose query string carries the given input. */
const withQuery = (query: string): Request => new Request({ method: 'GET', url: `/?${query}` })

/** Build a request with a JSON body. */
const withJson = (body: Record<string, unknown>): Request =>
  new Request({
    method: 'POST',
    url: '/',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('Request — boolean()', () => {
  it('reads truthy spellings as true', () => {
    const req = withQuery('a=1&b=true&c=on&d=yes')
    expect(req.boolean('a')).toBe(true)
    expect(req.boolean('b')).toBe(true)
    expect(req.boolean('c')).toBe(true)
    expect(req.boolean('d')).toBe(true)
  })

  it('reads anything else as false and honors the default when absent', () => {
    const req = withQuery('a=0&b=no&c=banana')
    expect(req.boolean('a')).toBe(false)
    expect(req.boolean('c')).toBe(false)
    expect(req.boolean('missing')).toBe(false)
    expect(req.boolean('missing', true)).toBe(true)
  })

  it('coerces real JSON booleans/numbers', () => {
    const req = withJson({ on: true, off: false, one: 1, two: 2 })
    expect(req.boolean('on')).toBe(true)
    expect(req.boolean('off')).toBe(false)
    expect(req.boolean('one')).toBe(true)
    expect(req.boolean('two')).toBe(false)
  })
})

describe('Request — integer()', () => {
  it('coerces numeric strings, truncating fractions', () => {
    const req = withQuery('a=42&b=3.9')
    expect(req.integer('a')).toBe(42)
    expect(req.integer('b')).toBe(3)
  })

  it('falls back when absent or non-numeric', () => {
    const req = withQuery('a=abc')
    expect(req.integer('a')).toBe(0)
    expect(req.integer('missing')).toBe(0)
    expect(req.integer('missing', 7)).toBe(7)
    expect(req.integer('a', 5)).toBe(5)
  })
})

describe('Request — float()', () => {
  it('coerces numeric strings to floats', () => {
    const req = withQuery('a=3.5&b=10')
    expect(req.float('a')).toBe(3.5)
    expect(req.float('b')).toBe(10)
  })

  it('falls back when absent or non-numeric', () => {
    const req = withQuery('a=nan')
    expect(req.float('a')).toBe(0)
    expect(req.float('missing', 1.5)).toBe(1.5)
  })
})

describe('Request — string()', () => {
  it('coerces values to a primitive string', () => {
    const req = withJson({ name: 'Ada', age: 36 })
    expect(req.string('name')).toBe('Ada')
    expect(req.string('age')).toBe('36')
    expect(typeof req.string('name')).toBe('string')
  })

  it('returns the default (or empty) when absent', () => {
    const req = withQuery('')
    expect(req.string('missing')).toBe('')
    expect(req.string('missing', 'fallback')).toBe('fallback')
  })
})

describe('Request — enum()', () => {
  const roles = ['admin', 'editor', 'viewer'] as const

  it('returns the value when it is a member', () => {
    const req = withQuery('role=editor')
    expect(req.enum('role', roles)).toBe('editor')
    expect(req.enum('role', roles)).not.toBeUndefined()
  })

  it('returns undefined when absent or not a member', () => {
    expect(withQuery('role=ghost').enum('role', roles)).toBeUndefined()
    expect(withQuery('').enum('role', roles)).toBeUndefined()
  })
})

describe('Request — collect()', () => {
  it('wraps all input values when no key is given', () => {
    const req = withQuery('a=1&b=2')
    const all = req.collect()
    expect(all).toBeInstanceOf(Collection)
    expect(all.all()).toEqual(['1', '2'])
  })

  it('collects an array value as-is and wraps a scalar', () => {
    const req = withJson({ tags: ['x', 'y'], one: 'solo' })
    expect(req.collect('tags').all()).toEqual(['x', 'y'])
    expect(req.collect('one').all()).toEqual(['solo'])
    expect(req.collect('missing').count()).toBe(0)
  })
})

describe('Request — filled() / isNotFilled() / missing()', () => {
  it('filled is true only when present and non-blank', () => {
    const req = withQuery('a=1&b=')
    expect(req.filled('a')).toBe(true)
    expect(req.filled('b')).toBe(false)
    expect(req.filled('missing')).toBe(false)
  })

  it('isNotFilled and missing complement filled/has', () => {
    const req = withQuery('a=1&b=')
    expect(req.isNotFilled('b')).toBe(true)
    expect(req.isNotFilled('a')).toBe(false)
    expect(req.missing('missing')).toBe(true)
    expect(req.missing('b')).toBe(false)
  })
})

describe('Request — hasAny()', () => {
  it('is true when at least one key is present', () => {
    const req = withQuery('a=1')
    expect(req.hasAny(['x', 'a'])).toBe(true)
    expect(req.hasAny(['a'])).toBe(true)
  })

  it('is false when none of the keys are present', () => {
    const req = withQuery('a=1')
    expect(req.hasAny(['x', 'y'])).toBe(false)
    expect(req.hasAny([])).toBe(false)
  })
})

describe('Request — whenHas() / whenFilled()', () => {
  it('whenHas runs the callback only when present', () => {
    const req = withQuery('a=1&b=')
    expect(req.whenHas('a', (v) => `got:${String(v)}`)).toBe('got:1')
    expect(req.whenHas('b', () => 'present')).toBe('present')
    expect(req.whenHas('missing', () => 'ran', 'def')).toBe('def')
  })

  it('whenFilled runs the callback only when present and non-blank', () => {
    const req = withQuery('a=1&b=')
    expect(req.whenFilled('a', (v) => `v:${String(v)}`)).toBe('v:1')
    expect(req.whenFilled('b', () => 'ran', 'fallback')).toBe('fallback')
    expect(req.whenFilled('missing', () => 'ran')).toBeUndefined()
  })
})

describe('Request — merge() / mergeIfMissing()', () => {
  it('merge overrides existing keys and is immutable', () => {
    const req = withQuery('a=1&b=2')
    const merged = req.merge({ b: 'changed', c: 'new' })
    expect(merged.input('b')).toBe('changed')
    expect(merged.input('c')).toBe('new')
    expect(req.input('b')).toBe('2')
    expect(req.has('c')).toBe(false)
  })

  it('mergeIfMissing only adds keys not already present', () => {
    const req = withQuery('a=1')
    const merged = req.mergeIfMissing({ a: 'ignored', d: 'added' })
    expect(merged.input('a')).toBe('1')
    expect(merged.input('d')).toBe('added')
    expect(req.has('d')).toBe(false)
  })
})

describe('Request — keys()', () => {
  it('lists merged-input keys', () => {
    const req = withQuery('a=1&b=2')
    expect(req.keys()).toEqual(expect.arrayContaining(['a', 'b']))
    expect(req.keys()).toHaveLength(2)
  })

  it('includes merged keys', () => {
    const req = withQuery('a=1').merge({ z: 'z' })
    expect(req.keys()).toEqual(expect.arrayContaining(['a', 'z']))
    expect(req.keys()).toContain('z')
  })
})
