import { describe, expect, it } from 'vitest'

import { Arr } from './arr'

describe('Arr', () => {
  it('wrap', () => {
    expect(Arr.wrap('a')).toEqual(['a'])
    expect(Arr.wrap(['a'])).toEqual(['a'])
    expect(Arr.wrap(null)).toEqual([])
  })

  it('first / last with predicates and defaults', () => {
    expect(Arr.first([1, 2, 3])).toBe(1)
    expect(Arr.first([1, 2, 3], (n) => n > 1)).toBe(2)
    expect(Arr.first([], undefined, 'def')).toBe('def')
    expect(Arr.last([1, 2, 3])).toBe(3)
    expect(Arr.last([1, 2, 3], (n) => n < 3)).toBe(2)
  })

  it('flatten respects depth', () => {
    expect(Arr.flatten([1, [2, [3]]])).toEqual([1, 2, 3])
    expect(Arr.flatten([1, [2, [3]]], 1)).toEqual([1, 2, [3]])
  })

  it('collapse', () => {
    expect(Arr.collapse([[1], [2, 3]])).toEqual([1, 2, 3])
  })

  it('pluck with and without keys', () => {
    const rows = [
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
    ]
    expect(Arr.pluck(rows, 'name')).toEqual(['a', 'b'])
    expect(Arr.pluck(rows, 'name', 'id')).toEqual({ 1: 'a', 2: 'b' })
  })

  it('only / except', () => {
    const obj = { a: 1, b: 2, c: 3 }
    expect(Arr.only(obj, ['a', 'c'])).toEqual({ a: 1, c: 3 })
    expect(Arr.except(obj, ['b'])).toEqual({ a: 1, c: 3 })
  })

  it('whereNotNull / chunk', () => {
    expect(Arr.whereNotNull([1, null, 2, undefined])).toEqual([1, 2])
    expect(Arr.chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
  })

  it('keyBy / groupBy', () => {
    const rows = [
      { id: 1, t: 'x' },
      { id: 2, t: 'x' },
      { id: 3, t: 'y' },
    ]
    expect(Object.keys(Arr.keyBy(rows, 'id'))).toEqual(['1', '2', '3'])
    expect(Arr.groupBy(rows, 't')).toEqual({ x: [rows[0], rows[1]], y: [rows[2]] })
  })

  it('unique by key', () => {
    expect(Arr.unique([1, 1, 2, 3, 3])).toEqual([1, 2, 3])
    expect(Arr.unique([{ id: 1 }, { id: 1 }, { id: 2 }], 'id')).toHaveLength(2)
  })

  it('shuffle is deterministic with a seeded rng', () => {
    // rng always returns 0 → always picks index 0 in Fisher-Yates
    expect(Arr.shuffle([1, 2, 3], () => 0)).toEqual([2, 3, 1])
  })

  it('get / set / has dot-paths', () => {
    const data = { a: { b: 1 } }
    expect(Arr.get(data, 'a.b')).toBe(1)
    expect(Arr.has(data, 'a.b')).toBe(true)
    expect(Arr.has(data, 'a.z')).toBe(false)
    Arr.set(data, 'a.c', 2)
    expect(Arr.get(data, 'a.c')).toBe(2)
  })

  it('accessible', () => {
    expect(Arr.accessible([])).toBe(true)
    expect(Arr.accessible({})).toBe(true)
    expect(Arr.accessible('x')).toBe(false)
  })
})
