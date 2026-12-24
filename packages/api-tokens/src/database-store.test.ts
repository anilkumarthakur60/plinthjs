import { DatabaseSync } from 'node:sqlite'

import { beforeEach, expect, it } from 'vitest'

import { createToken, DatabaseTokenStore, TokenGuard } from '.'

let store: DatabaseTokenStore

beforeEach(() => {
  const db = new DatabaseSync(':memory:')
  db.exec(
    'create table personal_access_tokens (id text primary key, name text, token text, abilities text, tokenable_type text, tokenable_id text, last_used_at integer, expires_at integer, created_at integer)',
  )
  store = new DatabaseTokenStore({
    select: async (sql, bindings = []) => db.prepare(sql).all(...bindings),
    statement: async (sql, bindings = []) => db.prepare(sql).run(...bindings),
  })
})

it('stores a token and authenticates it', async () => {
  const { plainTextToken } = await createToken(store, {
    name: 'phone',
    abilities: ['read'],
    tokenableId: 7,
    expiresAt: 5000,
  })
  const token = await new TokenGuard(store, () => 1000).authenticate(plainTextToken)
  expect(token).toMatchObject({ name: 'phone', abilities: ['read'], tokenableId: '7' })
  const [saved] = await store.all()
  expect(saved?.lastUsedAt).toBe(1000)
  expect(await new TokenGuard(store, () => 5000).authenticate(plainTextToken)).toBeNull()
})

it('does not bring back a token deleted while it was in use', async () => {
  const { accessToken } = await createToken(store, { name: 'phone', tokenableId: 7 })
  await store.delete(accessToken.id)
  accessToken.lastUsedAt = 1
  await store.save(accessToken)
  expect(await store.all()).toEqual([])
})

it('deletes the tokens of one owner, and expired ones', async () => {
  await createToken(store, { name: 'a', tokenableId: 1 })
  await createToken(store, { name: 'b', tokenableId: 2, expiresAt: 10 })
  await createToken(store, { name: 'c', tokenableId: 2 })
  const names = async (): Promise<string[]> => {
    const tokens = await store.all()
    return tokens.map((token) => token.name)
  }
  await store.deleteExpired(10)
  expect(await names()).toEqual(['a', 'c'])
  await store.deleteFor(1)
  expect(await names()).toEqual(['c'])
})
