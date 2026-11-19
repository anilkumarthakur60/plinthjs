import { describe, expect, it } from 'vitest'

import { Chance } from './chance'
import { collect } from './collection'
import { dataSet } from './helpers'
import { Str } from './str'
import { Uri } from './uri'

describe('Str.plural / singular irregulars', () => {
  it('handles irregular and uncountable nouns', () => {
    expect(Str.plural('child')).toBe('children')
    expect(Str.plural('Person')).toBe('People')
    expect(Str.plural('goose')).toBe('geese')
    expect(Str.plural('sheep')).toBe('sheep')
    expect(Str.plural('data')).toBe('data')
    expect(Str.plural('grandchild')).toBe('grandchildren')
    expect(Str.plural('human')).toBe('humans')
    expect(Str.singular('children')).toBe('child')
    expect(Str.singular('Mice')).toBe('Mouse')
    expect(Str.singular('news')).toBe('news')
    expect(Str.plural('box')).toBe('boxes')
  })
})

describe('dataSet wildcard', () => {
  it('sets every element instead of creating a literal * key', () => {
    const target: Record<string, unknown> = { users: [{ name: 'a' }, { name: 'b' }] }
    dataSet(target, 'users.*.active', true)
    expect(target).toEqual({
      users: [
        { name: 'a', active: true },
        { name: 'b', active: true },
      ],
    })
    expect('*' in (target['users'] as object)).toBe(false)
  })

  it('respects overwrite=false and sets leaf wildcards', () => {
    const t: Record<string, unknown> = { rows: [{ x: 1 }, {}] }
    dataSet(t, 'rows.*.x', 9, false)
    expect(t['rows']).toEqual([{ x: 1 }, { x: 9 }])
    const o: Record<string, unknown> = { flags: { a: 0, b: 0 } }
    dataSet(o, 'flags.*', 1)
    expect(o['flags']).toEqual({ a: 1, b: 1 })
  })
})

describe('Collection list semantics and random', () => {
  it('union is list based, not a set union', () => {
    expect(collect([1, 2]).union([2, 3]).all()).toEqual([1, 2])
    expect(collect([1]).union([5, 6]).all()).toEqual([1, 6])
    expect(collect([1, 2]).merge([2, 3]).unique().all()).toEqual([1, 2, 3])
  })

  it('replace works by index and never grows', () => {
    expect(collect([1, 2, 3]).replace([9]).all()).toEqual([9, 2, 3])
    expect(collect([1]).replace([7, 8]).all()).toEqual([7])
  })

  it('random indexes with the rng directly', () => {
    expect(collect(['a', 'b', 'c']).random(() => 0)).toBe('a')
    expect(collect(['a', 'b', 'c']).random(() => 0.5)).toBe('b')
    expect(collect(['a', 'b', 'c']).random(() => 0.999)).toBe('c')
    expect(collect(['a', 'b', 'c']).random(() => 1)).toBe('c')
  })
})

describe('Uri query repeated keys', () => {
  it('keeps arrays for repeated keys', () => {
    const q = Uri.of('https://x.test/?a=1&a=2&b=3&c[]=4&c[]=5').query().all()
    expect(q).toEqual({ a: ['1', '2'], b: '3', c: ['4', '5'] })
  })
})

describe('Chance.reset and scoped forcing', () => {
  it('reset clears a forced result', () => {
    Chance.alwaysWin()
    expect(Chance.odds(1, 1_000_000).choose()).toBe(true)
    Chance.reset()
    Chance.alwaysLose()
    expect(Chance.odds(1, 1).choose()).toBe(false)
    Chance.reset()
    expect(Chance.odds(1, 1).choose()).toBe(true)
  })

  it('restores randomness even when the callback throws', () => {
    expect(() =>
      Chance.alwaysLose(() => {
        throw new Error('x')
      }),
    ).toThrow('x')
    expect(Chance.odds(1, 1).choose()).toBe(true)
  })
})
