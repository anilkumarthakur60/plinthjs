import { describe, expect, it } from 'vitest'

import { collect, Collection } from './collection'

class Box {
  readonly v: unknown
  constructor(value: unknown) {
    this.v = value
  }
}

class Cat {
  kind = 'cat'
}
class Dog {
  kind = 'dog'
}

describe('Collection long-tail', () => {
  it('keys returns the integer indices', () => {
    expect(collect(['a', 'b', 'c']).keys().all()).toEqual([0, 1, 2])
  })

  it('mapWithKeys builds a keyed object', () => {
    expect(
      collect([
        { id: 'a', n: 1 },
        { id: 'b', n: 2 },
      ]).mapWithKeys((x) => [x.id, x.n]),
    ).toEqual({ a: 1, b: 2 })
  })

  it('firstWhere finds the first match', () => {
    expect(collect([{ id: 1 }, { id: 2 }]).firstWhere('id', 2)).toEqual({ id: 2 })
    expect(collect([{ id: 1 }]).firstWhere('id', 9)).toBeUndefined()
  })

  it('whereNotIn / whereBetween filter', () => {
    expect(
      collect([{ n: 1 }, { n: 2 }, { n: 3 }])
        .whereNotIn('n', [2])
        .all(),
    ).toEqual([{ n: 1 }, { n: 3 }])
    expect(
      collect([{ n: 1 }, { n: 5 }, { n: 10 }])
        .whereBetween('n', [2, 8])
        .all(),
    ).toEqual([{ n: 5 }])
  })

  it('countBy counts by value or selector', () => {
    expect(collect([1, 1, 2, 3, 3, 3]).countBy()).toEqual({ '1': 2, '2': 1, '3': 3 })
    expect(collect([{ t: 'a' }, { t: 'a' }, { t: 'b' }]).countBy('t')).toEqual({ a: 2, b: 1 })
  })

  it('collapse flattens one level', () => {
    expect(
      collect([[1, 2], [3], [4]])
        .collapse()
        .all(),
    ).toEqual([1, 2, 3, 4])
  })

  it('nth takes every step-th item', () => {
    expect(collect([1, 2, 3, 4, 5, 6]).nth(2).all()).toEqual([1, 3, 5])
    expect(collect([1, 2, 3, 4, 5, 6]).nth(2, 1).all()).toEqual([2, 4, 6])
  })

  it('sole returns the single match or throws', () => {
    expect(collect([5]).sole()).toBe(5)
    expect(collect([1, 2, 3]).sole((x) => x === 2)).toBe(2)
    expect(() => collect<number>([]).sole()).toThrow()
    expect(() => collect([1, 2]).sole()).toThrow()
  })

  it('containsOneItem', () => {
    expect(collect([1]).containsOneItem()).toBe(true)
    expect(collect([1, 2]).containsOneItem()).toBe(false)
  })

  it('mapInto constructs instances', () => {
    expect(
      collect([1, 2])
        .mapInto(Box)
        .all()
        .map((b) => b.v),
    ).toEqual([1, 2])
  })

  it('whereInstanceOf filters by class', () => {
    const items = [new Cat(), new Dog(), new Cat()]
    expect(collect(items).whereInstanceOf(Cat).count()).toBe(2)
  })

  it('takeWhile / takeUntil / skipWhile / skipUntil', () => {
    expect(
      collect([1, 2, 3, 4, 1])
        .takeWhile((x) => x < 3)
        .all(),
    ).toEqual([1, 2])
    expect(
      collect([1, 2, 3, 4])
        .takeUntil((x) => x === 3)
        .all(),
    ).toEqual([1, 2])
    expect(
      collect([1, 2, 3, 4])
        .skipWhile((x) => x < 3)
        .all(),
    ).toEqual([3, 4])
    expect(
      collect([1, 2, 3, 4])
        .skipUntil((x) => x === 3)
        .all(),
    ).toEqual([3, 4])
  })

  it('duplicates returns repeated items', () => {
    expect(collect([1, 2, 1, 3, 2]).duplicates().all()).toEqual([1, 2])
  })

  it('static times / wrap', () => {
    expect(Collection.times(3, (n) => n * 2).all()).toEqual([2, 4, 6])
    expect(Collection.wrap(5).all()).toEqual([5])
    expect(Collection.wrap([1, 2]).all()).toEqual([1, 2])
    expect(Collection.wrap('hi').all()).toEqual(['hi'])
    expect(Collection.wrap(null).all()).toEqual([])
  })
})
