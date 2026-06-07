import { describe, expect, it } from 'vitest'

import { Collection, collect } from './collection'

describe('Collection', () => {
  it('constructs, counts, and unwraps', () => {
    const c = collect([1, 2, 3])
    expect(c.count()).toBe(3)
    expect(c.all()).toEqual([1, 2, 3])
    expect(c.isEmpty()).toBe(false)
    expect(collect().isEmpty()).toBe(true)
  })

  it('is iterable', () => {
    expect([...collect([1, 2])]).toEqual([1, 2])
  })

  it('first / last / get', () => {
    const c = collect([10, 20, 30])
    expect(c.first()).toBe(10)
    expect(c.last()).toBe(30)
    expect(c.get(1)).toBe(20)
    expect(c.get(-1)).toBe(30)
    expect(c.get(99, 'def')).toBe('def')
    expect(c.first((n) => n > 15)).toBe(20)
  })

  it('map / filter / reject / flatMap are immutable', () => {
    const c = collect([1, 2, 3, 4])
    expect(c.map((n) => n * 2).all()).toEqual([2, 4, 6, 8])
    expect(c.filter((n) => n % 2 === 0).all()).toEqual([2, 4])
    expect(c.reject((n) => n % 2 === 0).all()).toEqual([1, 3])
    expect(c.flatMap((n) => [n, n]).all()).toEqual([1, 1, 2, 2, 3, 3, 4, 4])
    expect(c.all()).toEqual([1, 2, 3, 4]) // original untouched
  })

  it('where / whereIn / whereNotNull', () => {
    const users = collect([
      { name: 'a', active: true },
      { name: 'b', active: false },
      { name: 'c', active: true },
    ])
    expect(users.where('active', true).count()).toBe(2)
    expect(users.where('active').count()).toBe(2)
    expect(users.whereIn('name', ['a', 'c']).count()).toBe(2)
    expect(collect([1, null, 2]).whereNotNull().all()).toEqual([1, 2])
  })

  it('pluck / keyBy / groupBy', () => {
    const rows = [
      { id: 1, t: 'x' },
      { id: 2, t: 'y' },
      { id: 3, t: 'x' },
    ]
    expect((collect(rows).pluck('id') as Collection<number>).all()).toEqual([1, 2, 3])
    expect(Object.keys(collect(rows).keyBy('id'))).toEqual(['1', '2', '3'])
    expect(collect(rows).groupBy('t')['x']).toHaveLength(2)
  })

  it('unique / reverse / sort / sortBy', () => {
    expect(collect([1, 1, 2, 3, 3]).unique().all()).toEqual([1, 2, 3])
    // eslint-disable-next-line unicorn/no-array-reverse -- Collection.reverse() is the Laravel API, not Array#reverse.
    expect(collect([1, 2, 3]).reverse().all()).toEqual([3, 2, 1])
    // eslint-disable-next-line unicorn/no-array-sort -- Collection.sort() is the Laravel API, not Array#sort.
    expect(collect([3, 1, 2]).sort().all()).toEqual([1, 2, 3])
    expect(
      collect([{ n: 3 }, { n: 1 }, { n: 2 }])
        .sortBy('n')
        .pluck('n'),
    ).toBeInstanceOf(Collection)
    expect(
      (
        collect([{ n: 3 }, { n: 1 }, { n: 2 }])
          .sortByDesc('n')
          .pluck('n') as Collection<number>
      ).all(),
    ).toEqual([3, 2, 1])
  })

  it('take / skip / slice / chunk', () => {
    const c = collect([1, 2, 3, 4, 5])
    expect(c.take(2).all()).toEqual([1, 2])
    expect(c.take(-2).all()).toEqual([4, 5])
    expect(c.skip(2).all()).toEqual([3, 4, 5])
    expect(c.slice(1, 3).all()).toEqual([2, 3])
    expect(c.chunk(2).all()).toEqual([[1, 2], [3, 4], [5]])
  })

  it('aggregates: sum / avg / min / max', () => {
    const c = collect([1, 2, 3, 4])
    expect(c.sum()).toBe(10)
    expect(c.avg()).toBe(2.5)
    expect(c.min()).toBe(1)
    expect(c.max()).toBe(4)
    expect(collect([{ p: 5 }, { p: 15 }]).sum('p')).toBe(20)
    expect(collect([]).avg()).toBeUndefined()
  })

  it('contains / every / some / partition', () => {
    const c = collect([1, 2, 3, 4])
    expect(c.contains(3)).toBe(true)
    expect(c.contains((n) => n > 3)).toBe(true)
    expect(c.every((n) => n > 0)).toBe(true)
    expect(c.some((n) => n > 3)).toBe(true)
    const [even, odd] = c.partition((n) => n % 2 === 0)
    expect(even.all()).toEqual([2, 4])
    expect(odd.all()).toEqual([1, 3])
  })

  it('diff / intersect / concat / prepend / push', () => {
    expect(collect([1, 2, 3]).diff([2]).all()).toEqual([1, 3])
    expect(collect([1, 2, 3]).intersect([2, 3, 9]).all()).toEqual([2, 3])
    // eslint-disable-next-line unicorn/prefer-spread -- Collection.concat() is the Laravel API, not Array#concat.
    expect(collect([1]).concat([2, 3]).all()).toEqual([1, 2, 3])
    expect(collect([2]).prepend(1).all()).toEqual([1, 2])
    expect(collect([1]).push(2, 3).all()).toEqual([1, 2, 3])
  })

  it('each can short-circuit on false', () => {
    const seen: number[] = []
    collect([1, 2, 3, 4]).each((n) => {
      seen.push(n)
      if (n === 2) return false
      return
    })
    expect(seen).toEqual([1, 2])
  })

  it('tap / pipe / when / unless', () => {
    let tapped = 0
    const c = collect([1, 2, 3]).tap((self) => {
      tapped = self.count()
    })
    expect(tapped).toBe(3)
    expect(c.pipe((self) => self.sum())).toBe(6)
    expect(c.when(true, (self) => self.map((n) => n * 10)).all()).toEqual([10, 20, 30])
    expect(c.unless(false, (self) => self.take(1)).all()).toEqual([1])
  })

  it('join with final glue, and toJSON', () => {
    expect(collect(['a', 'b', 'c']).join(', ', ' and ')).toBe('a, b and c')
    expect(JSON.stringify(collect([1, 2]))).toBe('[1,2]')
  })
})
