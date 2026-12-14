import { sqliteConnection } from '@plinthjs/database'
import { RedisConnection } from '@plinthjs/redis'
import { describe, expect, it } from 'vitest'

import { DatabaseStore } from './database-store'
import { startFakeMemcached } from './fake-memcached'
import { MemcachedStore } from './memcached-store'
import { NullStore } from './null-store'
import { RedisStore } from './redis-store'
import { Repository } from './repository'

const redisHost = process.env['REDIS_HOST']

describe('store specifics', () => {
  it('RedisStore.flush never touches keys outside its prefix and refuses an empty prefix', async () => {
    if (redisHost === undefined || redisHost === '') return
    const connection = new RedisConnection({ host: redisHost })
    await connection.connect()
    const store = new RedisStore(connection, { prefix: 'plinth_flush_a_' })
    const other = new RedisStore(connection, { prefix: 'plinth_flush_b_' })
    await store.put('one', 1)
    await other.put('one', 1)
    await store.flush()
    expect(await store.has('one')).toBe(false)
    expect(await other.has('one')).toBe(true)
    await other.flush()
    await expect(new RedisStore(connection, { prefix: '' }).flush()).rejects.toThrow(
      /empty key prefix/,
    )
    await connection.quit()
  })

  it('RedisStore restarts a non-numeric counter from the step', async () => {
    if (redisHost === undefined || redisHost === '') return
    const connection = new RedisConnection({ host: redisHost })
    await connection.connect()
    const store = new RedisStore(connection, { prefix: 'plinth_nonnum_' })
    await store.put('k', 'text')
    expect(await store.increment('k', 3)).toBe(3)
    await store.flush()
    await connection.quit()
  })

  it('DatabaseStore prefixes keys, flushes only its prefix, prunes expired rows and rejects a bad table name', async () => {
    const db = sqliteConnection()
    await db.statement(
      'create table cache (cache_key varchar(255) primary key, value text not null, expires_at bigint null)',
    )
    const clock = { at: 1_000_000 }
    const a = new DatabaseStore(db, { prefix: 'a_', now: () => clock.at })
    const b = new DatabaseStore(db, { prefix: 'b_', now: () => clock.at })
    await a.put('k', 1, 10)
    await b.put('k', 2)
    await a.flush()
    expect(await a.has('k')).toBe(false)
    expect(await b.get('k')).toBe(2)
    await b.put('soon', 1, 5)
    clock.at += 6000
    expect(await b.pruneExpired()).toBe(1)
    expect(() => new DatabaseStore(db, { table: 'cache; drop table cache' })).toThrow(
      /Invalid cache table/,
    )
  })

  it('DatabaseStore treats % and _ in a prefix literally when flushing', async () => {
    const db = sqliteConnection()
    await db.statement(
      'create table cache (cache_key varchar(255) primary key, value text not null, expires_at bigint null)',
    )
    const a = new DatabaseStore(db, { prefix: 'a_' })
    const lookalike = new DatabaseStore(db, { prefix: 'aX' })
    await a.put('k', 1)
    await lookalike.put('k', 1)
    await a.flush()
    expect(await lookalike.has('k')).toBe(true)
  })

  it('NullStore remembers nothing, so remember always recomputes', async () => {
    const repo = new Repository(new NullStore())
    let calls = 0
    await repo.remember('k', 60, () => ++calls)
    await repo.remember('k', 60, () => ++calls)
    expect(calls).toBe(2)
    expect(await repo.has('k')).toBe(false)
  })

  it('MemcachedStore spreads keys across weighted servers and survives a dropped connection', async () => {
    const one = await startFakeMemcached()
    const two = await startFakeMemcached()
    const store = new MemcachedStore({
      servers: [
        { host: '127.0.0.1', port: one.port },
        { host: '127.0.0.1', port: two.port },
      ],
    })
    for (let i = 0; i < 40; i += 1) await store.put(`key${String(i)}`, i)
    expect(one.items.size).toBeGreaterThan(5)
    expect(two.items.size).toBeGreaterThan(5)
    expect(one.items.size + two.items.size).toBe(40)
    expect(await store.get('key7')).toBe(7)
    store.close() // a dropped connection reopens on next use
    expect(await store.get('key7')).toBe(7)
    await store.flush()
    expect(one.items.size + two.items.size).toBe(0)
    store.close()
    await one.close()
    await two.close()
  })

  it('MemcachedStore fails clearly when the server is unreachable', async () => {
    const store = new MemcachedStore({ servers: [{ host: '127.0.0.1', port: 1 }], timeout: 500 })
    await expect(store.get('k')).rejects.toThrow(/Memcached/)
  })

  it('MemcachedStore sends exact bytes for multi-byte values', async () => {
    const server = await startFakeMemcached()
    const store = new MemcachedStore({ servers: [{ host: '127.0.0.1', port: server.port }] })
    const text = '日本語 🚀 line\r\nbreak'
    await store.put('k', text)
    expect(await store.get('k')).toBe(text)
    store.close()
    await server.close()
  })
})
