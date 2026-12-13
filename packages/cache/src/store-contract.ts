import { describe, expect, it, afterAll, beforeAll } from 'vitest'

import { Repository } from './repository'
import './tagged'

import type { Store } from './store'

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

/** What every store that really keeps values must do, whatever it is built on. */
export function contract(
  name: string,
  make: () => Promise<{ store: Store; stop?: () => Promise<void> }>,
  canFlush = true,
): void {
  describe(`${name} store`, () => {
    let store: Store
    let stop: (() => Promise<void>) | undefined
    let repo: Repository
    beforeAll(async () => {
      const made = await make()
      store = made.store
      stop = made.stop
      repo = new Repository(store)
    })
    afterAll(async () => {
      if (canFlush) await store.flush()
      await stop?.()
    })

    it('stores and reads strings, numbers, booleans, objects, arrays and null', async () => {
      await repo.put('str', 'héllo "quoted" \n multi-line')
      await repo.put('num', 12.5)
      await repo.put('bool', false)
      await repo.put('obj', { a: 1, b: ['x', { c: null }] })
      await repo.put('nil', null)
      expect(await repo.get('str')).toBe('héllo "quoted" \n multi-line')
      expect(await repo.get('num')).toBe(12.5)
      expect(await repo.get('bool')).toBe(false)
      expect(await repo.get('obj')).toEqual({ a: 1, b: ['x', { c: null }] })
      expect(await repo.has('nil')).toBe(true)
      expect(await repo.get('missing')).toBeNull()
      expect(await repo.has('missing')).toBe(false)
    })

    it('handles awkward keys (spaces, unicode, very long)', async () => {
      for (const key of ['a key with spaces', 'ключ/键:*?[x]', 'k'.repeat(400)]) {
        await repo.put(key, key.length)
        expect(await repo.get(key)).toBe(key.length)
      }
    })

    it('expires a value after its TTL and a zero or negative TTL stores nothing', async () => {
      await repo.put('short', 'v', 1)
      expect(await repo.get('short')).toBe('v')
      await repo.put('gone', 'v', 0)
      await repo.put('gone-too', 'v', -5)
      expect(await repo.has('gone')).toBe(false)
      expect(await repo.has('gone-too')).toBe(false)
      await sleep(1100)
      expect(await repo.get('short')).toBeNull()
    })

    it('add writes only when absent, and only one of many concurrent adds wins', async () => {
      expect(await repo.add('once', 'first')).toBe(true)
      expect(await repo.add('once', 'second')).toBe(false)
      expect(await repo.get('once')).toBe('first')
      const wins = await Promise.all(Array.from({ length: 20 }, (_, i) => repo.add('race', i)))
      expect(wins.filter(Boolean)).toHaveLength(1)
    })

    it('add succeeds over an expired value', async () => {
      await repo.put('stale', 'old', 1)
      await sleep(1100)
      expect(await repo.add('stale', 'new', 10)).toBe(true)
      expect(await repo.get('stale')).toBe('new')
    })

    it('forever, forget and has', async () => {
      await repo.forever('f', 1)
      expect(await repo.has('f')).toBe(true)
      expect(await repo.forget('f')).toBe(true)
      expect(await repo.forget('f')).toBe(false)
      expect(await repo.has('f')).toBe(false)
    })

    it('increments and decrements atomically, creating the key when absent', async () => {
      expect(await repo.increment('hits')).toBe(1)
      expect(await repo.increment('hits', 5)).toBe(6)
      expect(await repo.decrement('hits', 2)).toBe(4)
      await Promise.all(Array.from({ length: 25 }, () => repo.increment('hits')))
      expect(await repo.get('hits')).toBe(29)
    })

    it('increment keeps the expiry of a counter created with a TTL', async () => {
      await repo.add('ttl-counter', 0, 1)
      await repo.increment('ttl-counter')
      await sleep(1100)
      expect(await repo.get('ttl-counter')).toBeNull()
    })

    it('touch extends a live key and refuses a missing one', async () => {
      await repo.put('t', 'v', 1)
      expect(await repo.touch('t', 30)).toBe(true)
      await sleep(1100)
      expect(await repo.get('t')).toBe('v')
      expect(await repo.touch('never-set', 30)).toBe(false)
    })

    it('remember, pull, many and putMany', async () => {
      let calls = 0
      const make = (): number => ++calls
      expect(await repo.remember('rem', 30, make)).toBe(1)
      expect(await repo.remember('rem', 30, make)).toBe(1)
      await repo.putMany({ m1: 1, m2: 2 }, 30)
      expect(await repo.many(['m1', 'm2', 'm3'])).toEqual({ m1: 1, m2: 2, m3: null })
      expect(await repo.pull('m1')).toBe(1)
      expect(await repo.has('m1')).toBe(false)
    })

    it('tags flush only their own entries', async () => {
      await repo.tags(['posts']).put('a', 1, 30)
      await repo.tags(['users']).put('b', 2, 30)
      await repo.tags(['posts']).flush()
      expect(await repo.tags(['posts']).get('a')).toBeNull()
      expect(await repo.tags(['users']).get('b')).toBe(2)
    })

    it('locks are exclusive, owned, restorable and force-releasable', async () => {
      const lock = repo.lock('job', 30)
      expect(await lock.get()).toBe(true)
      expect(await repo.lock('job', 30).get()).toBe(false)
      expect(await repo.restoreLock('job', 'wrong-owner').release()).toBe(false)
      expect(await repo.lock('job').get()).toBe(false)
      expect(await repo.restoreLock('job', lock.owner()).release()).toBe(true)
      expect(await repo.lock('job', 30).get()).toBe(true)
      await repo.lock('job').forceRelease()
      expect(await repo.lock('job', 30).get()).toBe(true)
      await repo.lock('job').forceRelease()
    })

    it('an expired lock holder cannot release the next holder', async () => {
      const first = repo.lock('expiring', 1)
      expect(await first.get()).toBe(true)
      await sleep(1100)
      const second = repo.lock('expiring', 30)
      expect(await second.get()).toBe(true)
      expect(await first.release()).toBe(false)
      expect(await repo.lock('expiring').get()).toBe(false)
      await second.release()
    })

    it('withoutOverlapping serialises callers and funnel limits parallelism', async () => {
      let inside = 0
      let peak = 0
      const work = async (): Promise<void> => {
        inside += 1
        peak = Math.max(peak, inside)
        await sleep(30)
        inside -= 1
      }
      await Promise.all(
        Array.from({ length: 4 }, () =>
          repo.withoutOverlapping('wo', work, { lockFor: 10, waitFor: 10 }),
        ),
      )
      expect(peak).toBe(1)
      inside = 0
      peak = 0
      await Promise.all(
        Array.from({ length: 6 }, () =>
          repo.funnel('fn').limit(2).releaseAfter(10).block(10).run(work),
        ),
      )
      expect(peak).toBe(2)
    })

    it.runIf(canFlush)('flush empties the store', async () => {
      await repo.put('x', 1)
      await repo.flush()
      expect(await repo.has('x')).toBe(false)
    })
  })
}
