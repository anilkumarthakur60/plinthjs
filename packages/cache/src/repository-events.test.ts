import { describe, expect, it } from 'vitest'

import {
  CacheFailedOver,
  CacheFlushing,
  ForgettingKey,
  KeyForgetFailed,
  KeyForgotten,
  RetrievingKey,
  RetrievingManyKeys,
  WritingKey,
  WritingManyKeys,
} from './events'
import { FailoverStore } from './failover-store'
import { fakeDynamoDb } from './fake-dynamodb'
import { fakeMongoCollection } from './fake-mongo'
import { LimiterTimeoutError } from './funnel'
import { LockTimeoutError } from './lock'
import { CacheManager } from './manager'
import { MemoStore } from './memo-store'
import { Repository } from './repository'
import { ArrayStore } from './store'

import type { Store } from './store'

function recorder(): { events: object[]; dispatch: (event: object) => void } {
  const events: object[] = []
  return { events, dispatch: (event) => void events.push(event) }
}

/** A fake clock whose `sleep` advances time, so blocking helpers finish instantly. */
function clock(): { now: () => number; sleep: (ms: number) => Promise<void> } {
  let at = 1_000_000
  return { now: () => at, sleep: async (ms) => void (at += ms) }
}

describe('get with a default', () => {
  it('returns a plain default, a closure result or an async closure result on a miss', async () => {
    const cache = new Repository(new ArrayStore())
    expect(await cache.get('k', 'fallback')).toBe('fallback')
    expect(await cache.get('k', () => 'from closure')).toBe('from closure')
    expect(await cache.get('k', async () => 7)).toBe(7)
    expect(await cache.get('k')).toBeNull()
  })

  it('never runs the default when the key is present', async () => {
    const cache = new Repository(new ArrayStore())
    await cache.put('k', 'real')
    expect(
      await cache.get('k', () => {
        throw new Error('should not run')
      }),
    ).toBe('real')
  })
})

describe('memo', () => {
  it('reads the store once, then answers from memory until a write', async () => {
    const inner = new ArrayStore()
    let reads = 0
    const spy: Store = Object.assign(Object.create(inner) as Store, {
      get: async <T>(key: string) => {
        reads += 1
        return inner.get<T>(key)
      },
    })
    const cache = new Repository(spy).memo()
    await cache.put('k', 1)
    expect(await cache.get('k')).toBe(1)
    expect(await cache.get('k')).toBe(1)
    expect(reads).toBe(1)
    await cache.put('k', 2)
    expect(await cache.get('k')).toBe(2)
    expect(reads).toBe(2)
    await cache.increment('k')
    expect(await cache.get('k')).toBe(3)
    await cache.forget('k')
    expect(await cache.get('k')).toBeNull()
  })

  it('does not see writes made through another instance (documented), but flush clears memory', async () => {
    const inner = new ArrayStore()
    const memo = new MemoStore(inner)
    await inner.put('k', 'a')
    expect(await memo.get('k')).toBe('a')
    await inner.put('k', 'b')
    expect(await memo.get('k')).toBe('a')
    await memo.flush()
    expect(await memo.get('k')).toBeNull()
  })

  it('manager.memo(name) wraps a named store', async () => {
    const manager = new CacheManager()
    await manager.store().put('x', 1)
    expect(await manager.memo().get('x')).toBe(1)
  })
})

describe('events', () => {
  it('announces the before/after pairs for reads, writes, forgets and flushes', async () => {
    const bus = recorder()
    const cache = new Repository(new ArrayStore(), { events: bus, storeName: 'array' })
    await cache.put('a', 1)
    await cache.get('a')
    await cache.many(['a', 'b'])
    await cache.putMany({ c: 3 })
    await cache.forget('a')
    await cache.forget('never')
    await cache.flush()
    const names = bus.events.map((event) => event.constructor.name)
    expect(names).toEqual(
      expect.arrayContaining([
        'WritingKey',
        'KeyWritten',
        'RetrievingKey',
        'CacheHit',
        'RetrievingManyKeys',
        'WritingManyKeys',
        'ForgettingKey',
        'KeyForgotten',
        'KeyForgetFailed',
        'CacheFlushing',
        'CacheFlushed',
      ]),
    )
    expect(bus.events.filter((e) => e instanceof RetrievingKey)).toHaveLength(1) // many() only announces RetrievingManyKeys
    expect(bus.events.find((e) => e instanceof RetrievingManyKeys)).toMatchObject({
      keys: ['a', 'b'],
    })
    expect(bus.events.find((e) => e instanceof WritingManyKeys)).toMatchObject({
      keys: ['c'],
      values: [3],
    })
    expect(bus.events.find((e) => e instanceof WritingKey)).toMatchObject({
      key: 'a',
      value: 1,
      storeName: 'array',
    })
    expect(bus.events.filter((e) => e instanceof ForgettingKey)).toHaveLength(2)
    expect(bus.events.filter((e) => e instanceof KeyForgotten)).toHaveLength(1)
    expect(bus.events.filter((e) => e instanceof KeyForgetFailed)).toHaveLength(1)
    expect(bus.events.some((e) => e instanceof CacheFlushing)).toBe(true)
  })

  it('a store configured with events: false announces nothing', async () => {
    const bus = recorder()
    const manager = new CacheManager({
      events: bus,
      config: { quiet: { driver: 'array', events: false }, loud: { driver: 'array' } },
    })
    await manager.store('quiet').put('a', 1)
    expect(bus.events).toHaveLength(0)
    await manager.store('loud').put('a', 1)
    expect(bus.events.length).toBeGreaterThan(0)
  })
})

describe('locks and limiters', () => {
  it('withoutOverlapping throws LockTimeoutError when the lock is never free', async () => {
    const { now, sleep } = clock()
    const cache = new Repository(new ArrayStore({ now }), { now, sleep })
    await cache.lock('busy', 100).get()
    await expect(cache.withoutOverlapping('busy', () => 1, { waitFor: 2 })).rejects.toBeInstanceOf(
      LockTimeoutError,
    )
  })

  it('funnel runs the failure callback, or throws LimiterTimeoutError without one', async () => {
    const { now, sleep } = clock()
    const cache = new Repository(new ArrayStore({ now }), { now, sleep })
    await cache.lock('funnel:f:0', 100).get()
    expect(
      await cache
        .funnel('f')
        .limit(1)
        .block(1)
        .run(
          () => 'ran',
          () => 'busy',
        ),
    ).toBe('busy')
    await expect(
      cache
        .funnel('f')
        .limit(1)
        .block(1)
        .run(() => 'ran'),
    ).rejects.toBeInstanceOf(LimiterTimeoutError)
  })

  it('funnel releases its slot when the callback throws, and rejects a bad limit', async () => {
    const cache = new Repository(new ArrayStore())
    await expect(
      cache
        .funnel('g')
        .limit(1)
        .run(() => {
          throw new Error('boom')
        }),
    ).rejects.toThrow('boom')
    expect(
      await cache
        .funnel('g')
        .limit(1)
        .block(0)
        .run(() => 'ok'),
    ).toBe('ok')
    expect(() => cache.funnel('g').limit(0)).toThrow(RangeError)
  })

  it('restoreLock lets another instance release a lock by its owner token', async () => {
    const cache = new Repository(new ArrayStore())
    const lock = cache.lock('r', 60)
    await lock.get()
    expect(
      await new Repository((cache as unknown as { store: Store }).store)
        .restoreLock('r', lock.owner())
        .release(),
    ).toBe(true)
  })
})

const down = async (): Promise<never> => {
  throw new Error('down')
}

describe('failover store', () => {
  const broken: Store = new Proxy({} as Store, { get: () => down })

  it('uses the next store when one throws and reports it', async () => {
    const bus = recorder()
    const manager = new CacheManager({
      events: bus,
      stores: { broken: () => broken },
      config: {
        safe: { driver: 'failover', stores: ['broken', 'backup'] },
        backup: { driver: 'array' },
      },
    })
    const cache = manager.store('safe')
    await cache.put('k', 'v')
    expect(await cache.get('k')).toBe('v')
    expect(await manager.store('backup').get('k')).toBe('v')
    expect(await cache.add('lock', 1)).toBe(true)
    expect(await cache.increment('n')).toBe(1)
    const failed = bus.events.filter((e) => e instanceof CacheFailedOver)
    expect(failed.length).toBeGreaterThan(0)
    expect(failed[0]).toMatchObject({ storeName: 'safe' })
  })

  it('throws the last error when every store is down, and rejects an empty or self-referencing list', async () => {
    const all = new FailoverStore(() => [broken, broken])
    await expect(all.get('k')).rejects.toThrow('down')
    await expect(new FailoverStore(() => []).get('k')).rejects.toThrow(/at least one store/)
    const manager = new CacheManager({
      config: { loop: { driver: 'failover', stores: ['loop'] }, none: { driver: 'failover' } },
    })
    expect(() => manager.store('loop')).toThrow(/itself/)
    expect(() => manager.store('none')).toThrow(/stores/)
  })
})

describe('config-driven manager', () => {
  it('builds array, null, file, redis and database stores from config', async () => {
    const seen: (string | undefined)[] = []
    const fakeRedis = { prefix: '' } as never
    const manager = new CacheManager({
      default: 'main',
      fileDirectory: '/tmp/plinth-config-cache-unused',
      config: {
        main: { driver: 'array' },
        off: { driver: 'null' },
        r: { driver: 'redis', connection: 'cache', prefix: 'p_' },
        d: { driver: 'database', connection: 'cache', table: 'cache' },
      },
      connections: {
        redis: (connection) => {
          seen.push(connection)
          return fakeRedis
        },
        database: (connection) => {
          seen.push(connection)
          return { select: async () => [], statement: async () => ({}) }
        },
      },
    })
    await manager.store().put('a', 1)
    expect(await manager.store().get('a')).toBe(1)
    expect(await manager.store('off').get('a')).toBeNull()
    manager.store('r')
    manager.store('d')
    expect(seen).toEqual(['cache', 'cache'])
    expect(manager.storeNames()).toEqual(
      expect.arrayContaining(['array', 'file', 'main', 'off', 'r', 'd']),
    )
  })

  it('builds mongodb and dynamodb stores from config', async () => {
    const asked: unknown[] = []
    const manager = new CacheManager({
      config: {
        m: { driver: 'mongodb', connection: 'cache', collection: 'items', prefix: 'p_' },
        d: {
          driver: 'dynamodb',
          key: 'AKID',
          secret: 'SECRET',
          region: 'eu-west-1',
          table: 'c',
          endpoint: 'http://localhost:8000',
        },
        d2: { driver: 'dynamodb', table: 'c2' },
      },
      connections: {
        mongodb: (connection, collection) => {
          asked.push([connection, collection])
          return fakeMongoCollection()
        },
        dynamodb: (config) => (config.table === 'c2' ? fakeDynamoDb() : (undefined as never)),
      },
    })
    const m = manager.store('m')
    await m.put('k', 1)
    expect(await m.get('k')).toBe(1)
    expect(asked).toEqual([['cache', 'items']])
    expect(manager.store('d2')).toBeDefined()
    expect(() => new CacheManager({ config: { d: { driver: 'dynamodb' } } }).store('d')).toThrow(
      /key.*secret/,
    )
    expect(() => new CacheManager({ config: { m: { driver: 'mongodb' } } }).store('m')).toThrow(
      /connections\.mongodb/,
    )
  })

  it('explains what is missing', () => {
    const manager = new CacheManager({
      config: {
        r: { driver: 'redis' },
        d: { driver: 'database' },
        f: { driver: 'file' },
        x: { driver: 'nope' },
      },
    })
    expect(() => manager.store('r')).toThrow(/connections\.redis/)
    expect(() => manager.store('d')).toThrow(/connections\.database/)
    expect(() => manager.store('f')).toThrow(/path/)
    expect(() => manager.store('x')).toThrow(/not supported/)
    expect(() => manager.store('missing')).toThrow(/not defined/)
  })

  it('a custom driver from extend() receives the store config', () => {
    let received: unknown
    const manager = new CacheManager({ config: { mine: { driver: 'custom', region: 'eu' } } })
    manager.extend('custom', (config) => {
      received = config
      return new ArrayStore()
    })
    manager.store('mine')
    expect(received).toMatchObject({ driver: 'custom', region: 'eu' })
  })
})
