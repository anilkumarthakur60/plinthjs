import { describe, expect, it } from 'vitest'

import { Collection, collect } from './collection'

class Wrapped {
  constructor(readonly inner: Collection<number>) {}
}

describe('Collection long-tail (pass 3)', () => {
  it('containsStrict matches by ===', () => {
    expect(collect([1, 2, 3]).containsStrict(2)).toBe(true)
    expect(collect([1, 2, 3]).containsStrict(9)).toBe(false)
  })

  it('doesntContain is the inverse of contains', () => {
    expect(collect([1, 2, 3]).doesntContain(9)).toBe(true)
    expect(collect([1, 2, 3]).doesntContain((n) => n === 2)).toBe(false)
  })

  it('whereStrict filters by strict equality', () => {
    expect(
      collect([{ id: 1 }, { id: 2 }])
        .whereStrict('id', 2)
        .all(),
    ).toEqual([{ id: 2 }])
    // string '1' does not strictly equal number 1
    expect(
      collect([{ id: 1 }])
        .whereStrict('id', '1')
        .count(),
    ).toBe(0)
  })

  it('whereInStrict / whereNotInStrict', () => {
    const rows = [{ n: 1 }, { n: 2 }, { n: 3 }]
    expect(collect(rows).whereInStrict('n', [1, 3]).all()).toEqual([{ n: 1 }, { n: 3 }])
    expect(collect(rows).whereNotInStrict('n', [1, 3]).all()).toEqual([{ n: 2 }])
  })

  it('whereNull filters null/undefined by key or item', () => {
    expect(
      collect([{ a: null }, { a: 1 }, { a: undefined }])
        .whereNull('a')
        .count(),
    ).toBe(2)
    expect(collect([1, null, 2, undefined]).whereNull().all()).toEqual([null, undefined])
  })

  it('whereNotBetween excludes the inclusive range', () => {
    expect(
      collect([{ n: 1 }, { n: 5 }, { n: 10 }])
        .whereNotBetween('n', [2, 8])
        .all(),
    ).toEqual([{ n: 1 }, { n: 10 }])
    expect(
      collect([{ n: 2 }, { n: 8 }])
        .whereNotBetween('n', [2, 8])
        .count(),
    ).toBe(0)
  })

  it('uniqueStrict dedupes', () => {
    expect(collect([1, 1, 2, 3, 3]).uniqueStrict().all()).toEqual([1, 2, 3])
    expect(
      collect([{ id: 1 }, { id: 1 }, { id: 2 }])
        .uniqueStrict('id')
        .count(),
    ).toBe(2)
  })

  it('search returns index or false', () => {
    expect(collect([10, 20, 30]).search(20)).toBe(1)
    expect(collect([10, 20, 30]).search(99)).toBe(false)
    expect(collect([10, 20, 30]).search((n) => n > 15)).toBe(1)
    // loose vs strict
    expect(collect([0, '1', 2]).search(1)).toBe(1)
    expect(collect([0, '1', 2]).search(1, true)).toBe(false)
  })

  it('value reads a key off the first item', () => {
    expect(collect([{ name: 'a' }, { name: 'b' }]).value('name')).toBe('a')
    expect(collect<{ name: string }>([]).value('name', 'def')).toBe('def')
    expect(collect([{ x: { y: 5 } }]).value('x.y')).toBe(5)
  })

  it('combine pairs keys with values', () => {
    expect(collect(['a', 'b']).combine([1, 2])).toEqual({ a: 1, b: 2 })
    // extra keys without matching values are dropped
    expect(collect(['a', 'b', 'c']).combine([1])).toEqual({ a: 1 })
  })

  it('flip swaps value -> index', () => {
    expect(collect(['a', 'b', 'c']).flip()).toEqual({ a: 0, b: 1, c: 2 })
    expect(collect<string>([]).flip()).toEqual({})
  })

  it('crossJoin builds the cartesian product', () => {
    expect(collect([1, 2]).crossJoin(['a', 'b']).all()).toEqual([
      [1, 'a'],
      [1, 'b'],
      [2, 'a'],
      [2, 'b'],
    ])
    // single list passes each item through as a 1-tuple
    expect(collect([1, 2]).crossJoin().all()).toEqual([[1], [2]])
  })

  it('zip interleaves with other lists', () => {
    expect(collect([1, 2, 3]).zip(['a', 'b', 'c']).all()).toEqual([
      [1, 'a'],
      [2, 'b'],
      [3, 'c'],
    ])
    // shorter list yields undefined holes
    expect(collect([1, 2]).zip(['a']).all()).toEqual([
      [1, 'a'],
      [2, undefined],
    ])
  })

  it('dot flattens nested structures', () => {
    expect(collect([{ a: { b: 1 }, c: 2 }]).dot()).toEqual({ 'a.b': 1, c: 2 })
    expect(collect([{ a: 1 }, { b: 2 }]).dot()).toEqual({ '0.a': 1, '1.b': 2 })
  })

  it('undot expands dot keys back to nested', () => {
    expect(collect([{ 'a.b': 1, c: 2 }]).undot()).toEqual({ a: { b: 1 }, c: 2 })
    expect(collect([{ 'x.y.z': 5 }]).undot()).toEqual({ x: { y: { z: 5 } } })
  })

  it('eachSpread spreads array items as args', () => {
    const seen: string[] = []
    collect([
      ['a', 1],
      ['b', 2],
    ]).eachSpread((letter, num): undefined => {
      seen.push(`${letter as string}${num as number}`)
    })
    expect(seen).toEqual(['a1', 'b2'])

    const stopped: number[] = []
    collect([[1], [2], [3]]).eachSpread((n) => {
      stopped.push(n as number)
      if (n === 2) return false
      return
    })
    expect(stopped).toEqual([1, 2])
  })

  it('mapSpread maps over spread array items', () => {
    expect(
      collect([
        [1, 2],
        [3, 4],
      ])
        .mapSpread((a, b) => (a as number) + (b as number))
        .all(),
    ).toEqual([3, 7])
    // non-array items are passed through with their index
    expect(
      collect([5, 6])
        .mapSpread((v) => (v as number) * 2)
        .all(),
    ).toEqual([10, 12])
  })

  it('mapToGroups groups values under returned keys', () => {
    const result = collect([
      { team: 'red', name: 'a' },
      { team: 'blue', name: 'b' },
      { team: 'red', name: 'c' },
    ]).mapToGroups((x) => [x.team, x.name])
    expect(result).toEqual({ red: ['a', 'c'], blue: ['b'] })
    expect(collect<number>([]).mapToGroups((x) => [x, x])).toEqual({})
  })

  it('except / only operate on integer index keys', () => {
    expect(collect(['a', 'b', 'c', 'd']).except([1, 3]).all()).toEqual(['a', 'c'])
    expect(collect(['a', 'b', 'c', 'd']).only([0, 2]).all()).toEqual(['a', 'c'])
  })

  it('has / hasAny check index presence', () => {
    const c = collect(['a', 'b', 'c'])
    expect(c.has(0, 2)).toBe(true)
    expect(c.has(0, 5)).toBe(false)
    expect(c.hasAny(5, 2)).toBe(true)
    expect(c.hasAny(5, 6)).toBe(false)
  })

  it('implode joins values, optionally plucking a column', () => {
    expect(collect([1, 2, 3]).implode('-')).toBe('1-2-3')
    expect(collect([{ name: 'a' }, { name: 'b' }]).implode('name', ', ')).toBe('a, b')
  })

  it('forPage slices a page', () => {
    const c = collect([1, 2, 3, 4, 5])
    expect(c.forPage(1, 2).all()).toEqual([1, 2])
    expect(c.forPage(3, 2).all()).toEqual([5])
  })

  it('firstOrFail returns or throws', () => {
    expect(collect([1, 2, 3]).firstOrFail()).toBe(1)
    expect(collect([1, 2, 3]).firstOrFail((n) => n > 1)).toBe(2)
    expect(() => collect<number>([]).firstOrFail()).toThrow()
    expect(() => collect([1, 2]).firstOrFail((n) => n > 9)).toThrow()
  })

  it('median computes the middle value', () => {
    expect(collect([1, 2, 3]).median()).toBe(2)
    expect(collect([1, 2, 3, 4]).median()).toBe(2.5)
    expect(collect([{ p: 10 }, { p: 20 }, { p: 30 }]).median('p')).toBe(20)
    expect(collect<number>([]).median()).toBeUndefined()
  })

  it('mode finds the most frequent value(s)', () => {
    expect(collect([1, 1, 2, 3]).mode()).toEqual([1])
    expect(collect([1, 1, 2, 2, 3]).mode()).toEqual([1, 2])
    expect(collect<number>([]).mode()).toBeUndefined()
  })

  it('percentage computes the matching share', () => {
    expect(collect([1, 2, 3, 4]).percentage((n) => n % 2 === 0)).toBe(50)
    expect(collect([1, 2, 3]).percentage((n) => n === 1, 2)).toBe(33.33)
    expect(collect<number>([]).percentage(() => true)).toBeUndefined()
  })

  it('merge appends other items', () => {
    expect(collect([1, 2]).merge([3, 4]).all()).toEqual([1, 2, 3, 4])
    expect(collect<number>([]).merge([1]).all()).toEqual([1])
  })

  it('mergeRecursive deep-merges object items by index', () => {
    expect(
      collect<Record<string, unknown>>([{ a: 1, b: { x: 1 } }])
        .mergeRecursive([{ b: { y: 2 }, c: 3 }])
        .all(),
    ).toEqual([{ a: 1, b: { x: 1, y: 2 }, c: 3 }])
    // extra items from the longer side are appended
    expect(
      collect<Record<string, unknown>>([{ a: 1 }])
        .mergeRecursive([{ a: 2 }, { z: 9 }])
        .all(),
    ).toEqual([{ a: 2 }, { z: 9 }])
  })

  it('replace overwrites items by index', () => {
    expect(collect(['a', 'b', 'c']).replace(['x']).all()).toEqual(['x', 'b', 'c'])
    expect(collect(['a', 'b']).replace(['x', 'y', 'z']).all()).toEqual(['x', 'y'])
  })

  it('replaceRecursive deep-replaces object items by index', () => {
    const base = collect<Record<string, unknown>>([{ a: { x: 1, y: 2 } }])
    expect(base.replaceRecursive([{ a: { y: 9 } }]).all()).toEqual([{ a: { x: 1, y: 9 } }])
    expect(collect(['a', 'b']).replaceRecursive(['x']).all()).toEqual(['x', 'b'])
  })

  it('union adds items beyond this length', () => {
    expect(collect([1, 2]).union([9, 9, 3, 4]).all()).toEqual([1, 2, 3, 4])
    expect(collect([1, 2, 3]).union([9]).all()).toEqual([1, 2, 3])
  })

  it('multiply repeats the collection', () => {
    expect(collect([1, 2]).multiply(3).all()).toEqual([1, 2, 1, 2, 1, 2])
    expect(collect([1, 2]).multiply(0).all()).toEqual([])
  })

  it('pad fills to a target length', () => {
    expect(collect([1, 2]).pad(4, 0).all()).toEqual([1, 2, 0, 0])
    expect(collect([1, 2]).pad(-4, 0).all()).toEqual([0, 0, 1, 2])
    expect(collect([1, 2, 3]).pad(2, 0).all()).toEqual([1, 2, 3])
  })

  it('sliding builds windows', () => {
    expect(
      collect([1, 2, 3, 4])
        .sliding(2)
        .all()
        .map((w) => w.all()),
    ).toEqual([
      [1, 2],
      [2, 3],
      [3, 4],
    ])
    expect(
      collect([1, 2, 3, 4, 5])
        .sliding(2, 2)
        .all()
        .map((w) => w.all()),
    ).toEqual([
      [1, 2],
      [3, 4],
    ])
  })

  it('split chunks into N roughly-equal groups', () => {
    expect(
      collect([1, 2, 3, 4, 5])
        .split(2)
        .all()
        .map((g) => g.all()),
    ).toEqual([
      [1, 2, 3],
      [4, 5],
    ])
    expect(collect<number>([]).split(3).all()).toEqual([])
  })

  it('splitIn fills groups to capacity first', () => {
    expect(
      collect([1, 2, 3, 4, 5])
        .splitIn(2)
        .all()
        .map((g) => g.all()),
    ).toEqual([
      [1, 2, 3],
      [4, 5],
    ])
    expect(
      collect([1, 2, 3])
        .splitIn(3)
        .all()
        .map((g) => g.all()),
    ).toEqual([[1], [2], [3]])
  })

  it('sortDesc sorts descending', () => {
    expect(collect([3, 1, 2]).sortDesc().all()).toEqual([3, 2, 1])
    expect(collect(['a', 'c', 'b']).sortDesc().all()).toEqual(['c', 'b', 'a'])
  })

  it('sortKeys / sortKeysDesc order object keys', () => {
    expect(
      collect([{ b: 2, a: 1, c: 3 }])
        .sortKeys()
        .all(),
    ).toEqual([{ a: 1, b: 2, c: 3 }])
    expect(
      Object.keys(
        collect([{ b: 2, a: 1 }])
          .sortKeysDesc()
          .all()[0]!,
      ),
    ).toEqual(['b', 'a'])
  })

  it('sortKeysUsing orders by a custom comparator', () => {
    const sorted = collect([{ bb: 1, a: 2, ccc: 3 }]).sortKeysUsing((x, y) => x.length - y.length)
    expect(Object.keys(sorted.all()[0]!)).toEqual(['a', 'bb', 'ccc'])
    // reverse comparator
    const rev = collect([{ a: 1, bb: 2 }]).sortKeysUsing((x, y) => y.length - x.length)
    expect(Object.keys(rev.all()[0]!)).toEqual(['bb', 'a'])
  })

  it('pipeThrough folds callbacks', () => {
    const result = collect([1, 2, 3]).pipeThrough([
      (c) => (c as Collection<number>).map((n) => n * 2),
      (c) => (c as Collection<number>).sum(),
    ])
    expect(result).toBe(12)
    // empty callback list returns the collection unchanged
    expect(collect([1]).pipeThrough([])).toBeInstanceOf(Collection)
  })

  it('pipeInto constructs a class from the collection', () => {
    const wrapped = collect([1, 2]).pipeInto(Wrapped)
    expect(wrapped).toBeInstanceOf(Wrapped)
    expect(wrapped.inner.all()).toEqual([1, 2])
  })

  it('reduceSpread folds with a spread carry tuple', () => {
    const [sum, product] = collect([1, 2, 3, 4]).reduceSpread<[number, number]>(
      (s, p, item) => [s + item, p * item],
      0,
      1,
    )
    expect(sum).toBe(10)
    expect(product).toBe(24)
  })

  it('transform mutates in place and returns this', () => {
    const c = collect([1, 2, 3])
    const returned = c.transform((n) => n * 10)
    expect(returned).toBe(c)
    expect(c.all()).toEqual([10, 20, 30])
  })

  it('forget removes items at indices in place', () => {
    const c = collect(['a', 'b', 'c', 'd'])
    c.forget(1, 3)
    expect(c.all()).toEqual(['a', 'c'])
    const single = collect(['x', 'y'])
    single.forget(0)
    expect(single.all()).toEqual(['y'])
  })

  it('pull gets and removes an item', () => {
    const c = collect(['a', 'b', 'c'])
    expect(c.pull(1)).toBe('b')
    expect(c.all()).toEqual(['a', 'c'])
    expect(c.pull(99, 'fallback')).toBe('fallback')
  })

  it('put sets or appends an item in place', () => {
    const c = collect(['a', 'b'])
    c.put(0, 'x')
    expect(c.all()).toEqual(['x', 'b'])
    c.put(99, 'appended')
    expect(c.all()).toEqual(['x', 'b', 'appended'])
  })

  it('pop removes from the end', () => {
    const c = collect([1, 2, 3])
    expect(c.pop()).toBe(3)
    expect(c.all()).toEqual([1, 2])
    const c2 = collect([1, 2, 3, 4])
    expect((c2.pop(2) as Collection<number>).all()).toEqual([4, 3])
    expect(c2.all()).toEqual([1, 2])
  })

  it('shift removes from the front', () => {
    const c = collect([1, 2, 3])
    expect(c.shift()).toBe(1)
    expect(c.all()).toEqual([2, 3])
    const c2 = collect([1, 2, 3, 4])
    expect((c2.shift(2) as Collection<number>).all()).toEqual([1, 2])
    expect(c2.all()).toEqual([3, 4])
  })

  it('splice removes and inserts in place', () => {
    const c = collect([1, 2, 3, 4])
    expect(c.splice(1, 2).all()).toEqual([2, 3])
    expect(c.all()).toEqual([1, 4])
    const c2 = collect([1, 2, 3])
    expect(c2.splice(1, 1, 9, 9).all()).toEqual([2])
    expect(c2.all()).toEqual([1, 9, 9, 3])
  })

  it('static range builds inclusive sequences', () => {
    expect(Collection.range(1, 5).all()).toEqual([1, 2, 3, 4, 5])
    expect(Collection.range(3, 1).all()).toEqual([3, 2, 1])
  })
})
