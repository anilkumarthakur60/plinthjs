import { describe, expect, it } from 'vitest'

import { collect, LazyCollection } from './collection'

describe('LazyCollection', () => {
  it('maps and filters, materialising with toArray', () => {
    expect(
      LazyCollection.make([1, 2, 3, 4])
        .map((x) => x * 2)
        .filter((x) => x > 4)
        .toArray(),
    ).toEqual([6, 8])
  })

  it('take limits an infinite range', () => {
    expect(
      LazyCollection.range(1, Number.POSITIVE_INFINITY)
        .map((x) => x * x)
        .take(3)
        .toArray(),
    ).toEqual([1, 4, 9])
  })

  it('is lazy — only consumes what take needs', () => {
    let calls = 0
    const result = LazyCollection.range(1, 1000)
      .map((x) => {
        calls += 1
        return x
      })
      .take(3)
      .toArray()
    expect(result).toEqual([1, 2, 3])
    expect(calls).toBe(3)
  })

  it('is re-iterable: a chain can be consumed twice', () => {
    const evens = LazyCollection.make([1, 2, 3, 4]).filter((x) => x % 2 === 0)
    expect(evens.toArray()).toEqual([2, 4])
    expect(evens.toArray()).toEqual([2, 4])
  })

  it('times builds a finite lazy sequence', () => {
    expect(LazyCollection.times(3, (n) => n).toArray()).toEqual([1, 2, 3])
  })

  it('terminal ops: reduce / first / count / sum', () => {
    const lazy = LazyCollection.make([1, 2, 3, 4])
    expect(lazy.reduce((carry, x) => carry + x, 0)).toBe(10)
    expect(lazy.first((x) => x > 2)).toBe(3)
    expect(lazy.count()).toBe(4)
    expect(lazy.sum()).toBe(10)
  })

  it('collect() materialises into a Collection', () => {
    expect(
      LazyCollection.make([1, 2, 3])
        .map((x) => x + 1)
        .collect()
        .all(),
    ).toEqual([2, 3, 4])
  })

  it('Collection.lazy() converts eager to lazy', () => {
    expect(
      collect([1, 2, 3])
        .lazy()
        .map((x) => x * 10)
        .toArray(),
    ).toEqual([10, 20, 30])
  })

  it('takeWhile / skip', () => {
    expect(
      LazyCollection.make([1, 2, 3, 1])
        .takeWhile((x) => x < 3)
        .toArray(),
    ).toEqual([1, 2])
    expect(LazyCollection.make([1, 2, 3, 4]).skip(2).toArray()).toEqual([3, 4])
  })
})
