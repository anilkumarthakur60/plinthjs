import { describe, expect, it } from 'vitest'

import { DatabaseSessionStore } from './database-store'
import { SessionManager } from './manager'

import type { SessionDatabase, SessionDatabaseBinding } from './database-store'

/** A controllable fake clock so expiry/gc are deterministic. `at` is mutated by tests. */
function fakeClock(start = 1_000_000_000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

/** One in-memory row of the Laravel-shaped `sessions` table. */
interface SessionRow {
  id: string
  user_id: SessionDatabaseBinding
  ip_address: SessionDatabaseBinding
  user_agent: SessionDatabaseBinding
  payload: string
  last_activity: number
}

/**
 * An in-memory {@link SessionDatabase} fake interpreting exactly the SQL the store emits
 * (select-by-id, insert, update, delete-by-id, and the gc delete). Insert throws on a duplicate
 * id, mirroring a primary-key violation, so the store's update fallback is exercisable.
 */
function fakeDatabase(): { database: SessionDatabase; rows: Map<string, SessionRow> } {
  const rows = new Map<string, SessionRow>()
  const database: SessionDatabase = {
    async select(sql, bindings = []) {
      expect(sql).toContain('select')
      const row = rows.get(String(bindings[0]))
      return row === undefined ? [] : [{ ...row }]
    },
    async statement(sql, bindings = []) {
      if (sql.startsWith('insert into')) {
        const [id, userId, ipAddress, userAgent, payload, lastActivity] = bindings
        if (rows.has(String(id))) throw new Error('UNIQUE constraint failed: sessions.id')
        rows.set(String(id), {
          id: String(id),
          user_id: userId ?? null,
          ip_address: ipAddress ?? null,
          user_agent: userAgent ?? null,
          payload: String(payload),
          last_activity: Number(lastActivity),
        })
        return 1
      }
      if (sql.startsWith('update')) {
        const [userId, ipAddress, userAgent, payload, lastActivity, id] = bindings
        const row = rows.get(String(id))
        if (row === undefined) return 0
        rows.set(String(id), {
          id: String(id),
          user_id: userId ?? null,
          ip_address: ipAddress ?? null,
          user_agent: userAgent ?? null,
          payload: String(payload),
          last_activity: Number(lastActivity),
        })
        return 1
      }
      if (sql.includes('last_activity <=')) {
        const cutoff = Number(bindings[0])
        let deleted = 0
        for (const [id, row] of rows) {
          if (row.last_activity <= cutoff) {
            rows.delete(id)
            deleted += 1
          }
        }
        return deleted
      }
      // delete by id
      return rows.delete(String(bindings[0])) ? 1 : 0
    },
  }
  return { database, rows }
}

/** Decode a row's base64 payload back into the JSON bag for assertions. */
function decodePayload(payload: string): unknown {
  return JSON.parse(Buffer.from(payload, 'base64').toString('utf8'))
}

describe('DatabaseSessionStore', () => {
  it('write then read round-trips the bag', async () => {
    const { database } = fakeDatabase()
    const store = new DatabaseSessionStore(database)
    await store.write('id', { user: 7, name: 'ada' })
    expect(await store.read('id')).toEqual({ user: 7, name: 'ada' })
  })

  it('returns null for a missing id', async () => {
    const { database } = fakeDatabase()
    const store = new DatabaseSessionStore(database)
    expect(await store.read('missing')).toBeNull()
  })

  it('stores the payload base64-encoded JSON with epoch-second last_activity', async () => {
    const { database, rows } = fakeDatabase()
    const clock = fakeClock(5_000_000)
    const store = new DatabaseSessionStore(database, { now: clock.now })
    await store.write('id', { v: 1 })
    const row = rows.get('id')!
    expect(decodePayload(row.payload)).toEqual({ v: 1 })
    expect(row.last_activity).toBe(5000) // 5_000_000 ms -> 5_000 s
  })

  it('rewrites update the existing row rather than inserting a second one', async () => {
    const { database, rows } = fakeDatabase()
    const store = new DatabaseSessionStore(database)
    await store.write('id', { a: 1 })
    await store.write('id', { b: 2 })
    expect(rows.size).toBe(1)
    expect(await store.read('id')).toEqual({ b: 2 })
  })

  it('falls back to an update when the insert hits a duplicate id', async () => {
    const { database, rows } = fakeDatabase()
    const store = new DatabaseSessionStore(database)
    // Simulate a racing writer: the row appears after the existence check would have run.
    const original = database.select.bind(database)
    let first = true
    database.select = async (sql, bindings) => {
      if (first) {
        first = false
        const result = await original(sql, bindings)
        // Another request inserts the row between our existence check and our insert.
        rows.set('id', {
          id: 'id',
          user_id: null,
          ip_address: null,
          user_agent: null,
          payload: Buffer.from('{"racer":true}', 'utf8').toString('base64'),
          last_activity: 1,
        })
        return result
      }
      return original(sql, bindings)
    }
    await store.write('id', { winner: true })
    expect(rows.size).toBe(1)
    expect(decodePayload(rows.get('id')!.payload)).toEqual({ winner: true })
  })

  it('records the supplied user/request context onto the row, defaulting to nulls', async () => {
    const { database, rows } = fakeDatabase()
    const plain = new DatabaseSessionStore(database)
    await plain.write('anon', {})
    expect(rows.get('anon')).toMatchObject({ user_id: null, ip_address: null, user_agent: null })

    const contextual = new DatabaseSessionStore(database, {
      context: () => ({ userId: 7, ipAddress: '127.0.0.1', userAgent: 'vitest' }),
    })
    await contextual.write('known', {})
    expect(rows.get('known')).toMatchObject({
      user_id: 7,
      ip_address: '127.0.0.1',
      user_agent: 'vitest',
    })
  })

  it('honours the lifetime: a row older than lifetimeSeconds reads as null', async () => {
    const { database } = fakeDatabase()
    const clock = fakeClock()
    const store = new DatabaseSessionStore(database, { now: clock.now, lifetimeSeconds: 60 })
    await store.write('id', { v: 1 })
    clock.at += 60_000 // exactly at the lifetime -> still readable (Laravel uses strict <)
    expect(await store.read('id')).toEqual({ v: 1 })
    clock.at += 1000 // one second beyond -> expired
    expect(await store.read('id')).toBeNull()
  })

  it('returns null for a corrupt payload without throwing', async () => {
    const { database, rows } = fakeDatabase()
    const clock = fakeClock()
    const store = new DatabaseSessionStore(database, { now: clock.now })
    rows.set('broken', {
      id: 'broken',
      user_id: null,
      ip_address: null,
      user_agent: null,
      payload: Buffer.from('{ not json', 'utf8').toString('base64'),
      last_activity: Math.floor(clock.at / 1000),
    })
    expect(await store.read('broken')).toBeNull()
  })

  it('read returns a clone so mutating it does not affect a re-read', async () => {
    const { database } = fakeDatabase()
    const store = new DatabaseSessionStore(database)
    await store.write('id', { count: 1 })
    const first = await store.read('id')
    first!['count'] = 999
    expect(await store.read('id')).toEqual({ count: 1 })
  })

  it('destroy deletes the row and is a no-op for a missing id', async () => {
    const { database, rows } = fakeDatabase()
    const store = new DatabaseSessionStore(database)
    await store.write('id', { v: 1 })
    await store.destroy('id')
    expect(rows.size).toBe(0)
    await expect(store.destroy('ghost')).resolves.toBeUndefined()
  })

  it('rejects a table name that is not a bare identifier', () => {
    const { database } = fakeDatabase()
    expect(() => new DatabaseSessionStore(database, { table: 'sessions; drop' })).toThrowError(
      /Invalid session table name/,
    )
  })

  describe('gc', () => {
    it('deletes rows older than the max lifetime and keeps fresh ones', async () => {
      const { database, rows } = fakeDatabase()
      const clock = fakeClock()
      const store = new DatabaseSessionStore(database, { now: clock.now })
      await store.write('old', { v: 1 }) // touched at start
      clock.at += 60_000
      await store.write('fresh', { v: 2 }) // touched 60s later

      clock.at += 1000 // start + 61s; lifetime 60s -> cutoff at start + 1s
      await store.gc(60)

      expect(rows.has('old')).toBe(false)
      expect(await store.read('fresh')).toEqual({ v: 2 })
    })

    it('treats a row exactly at the cutoff as expired', async () => {
      const { database, rows } = fakeDatabase()
      const clock = fakeClock()
      const store = new DatabaseSessionStore(database, { now: clock.now })
      await store.write('id', { v: 1 })
      clock.at += 30_000 // cutoff lands exactly on the row's last_activity
      await store.gc(30)
      expect(rows.has('id')).toBe(false)
    })

    it('a rewrite refreshes last_activity so gc spares the row', async () => {
      const { database, rows } = fakeDatabase()
      const clock = fakeClock()
      const store = new DatabaseSessionStore(database, { now: clock.now })
      await store.write('id', { v: 1 })
      clock.at += 50_000
      await store.write('id', { v: 2 }) // refresh
      clock.at += 50_000 // 50s since the refresh
      await store.gc(60)
      expect(rows.has('id')).toBe(true)
    })
  })

  it('supports the full manager lifecycle: start -> mutate -> persist -> reload -> gc', async () => {
    const { database, rows } = fakeDatabase()
    const clock = fakeClock()
    const store = new DatabaseSessionStore(database, { now: clock.now, lifetimeSeconds: 7200 })
    const manager = new SessionManager(store, { now: clock.now })

    const session = await manager.start()
    session.put('user', 'ada')
    session.flash('status', 'saved')
    await manager.save(session)

    const reloaded = await manager.start(session.getId())
    expect(reloaded.get('user')).toBe('ada')
    expect(reloaded.get('status')).toBe('saved') // flash survives exactly one reload
    await manager.save(reloaded)

    const third = await manager.start(session.getId())
    expect(third.get('user')).toBe('ada')
    expect(third.get('status')).toBeNull() // aged out on the second load

    clock.at += 7_201_000 // outlive the lifetime, then collect
    await store.gc(7200)
    expect(rows.size).toBe(0)
    const fresh = await manager.start(session.getId())
    expect(fresh.get('user')).toBeNull()
  })
})
