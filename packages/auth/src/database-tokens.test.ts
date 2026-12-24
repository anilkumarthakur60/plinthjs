import { DatabaseSync } from 'node:sqlite'

import { Hasher } from '@plinthjs/encryption'
import { beforeEach, describe, expect, it } from 'vitest'

import { DatabaseTokenRepository } from './database-tokens'
import { PasswordBroker, PasswordStatus } from './passwords'
import { ArrayUserProvider, GenericUser } from './providers'

import type { TokenDatabase } from './database-tokens'

const hasher = new Hasher()
const ada = new GenericUser({ id: 1, email: 'ada@example.com', password: 'x' })
const bob = new GenericUser({ id: 2, email: 'bob@example.com', password: 'x' })

let db: DatabaseSync
let clock: number
let tokens: DatabaseTokenRepository

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  db.exec(
    'create table password_reset_tokens (email text primary key, token text, created_at integer)',
  )
  clock = 1_800_000_000_000
  const database: TokenDatabase = {
    select: (sql, bindings = []) => Promise.resolve(db.prepare(sql).all(...bindings)),
    statement: (sql, bindings = []) => Promise.resolve(db.prepare(sql).run(...bindings)),
  }
  tokens = new DatabaseTokenRepository(database, { now: () => new Date(clock) })
})

describe('DatabaseTokenRepository', () => {
  it('stores a hash, and accepts the token only for its user until it expires', async () => {
    const token = await tokens.create(ada)
    const row = db.prepare('select token from password_reset_tokens').get()
    expect(row!['token']).not.toBe(token)

    expect(await tokens.exists(ada, token)).toBe(true)
    expect(await tokens.exists(ada, 'wrong')).toBe(false)
    expect(await tokens.exists(bob, token)).toBe(false)
    clock += 60 * 60_000
    expect(await tokens.exists(ada, token)).toBe(false)
  })

  it('replaces the last token, throttles, and clears expired rows', async () => {
    const first = await tokens.create(ada)
    expect(await tokens.recentlyCreatedToken(ada)).toBe(true)
    clock += 61_000
    expect(await tokens.recentlyCreatedToken(ada)).toBe(false)
    const second = await tokens.create(ada)
    expect(await tokens.exists(ada, first)).toBe(false)
    expect(await tokens.exists(ada, second)).toBe(true)

    clock += 60 * 60_000
    await tokens.create(bob)
    await tokens.deleteExpired()
    expect(db.prepare('select email from password_reset_tokens').all()).toHaveLength(1)
  })

  it('lets one link change the password once, however many submits arrive together', async () => {
    const broker = new PasswordBroker(new ArrayUserProvider([ada], hasher), tokens)
    const token = await tokens.create(ada)
    const lookup = { email: 'ada@example.com' }
    expect(await broker.tokenIsValid(lookup, token)).toBe(true)
    expect(await broker.tokenIsValid(lookup, 'wrong')).toBe(false)
    expect(await broker.tokenIsValid({ email: 'nobody@example.com' }, token)).toBe(false)

    const saved: string[] = []
    const results = await Promise.all(
      ['one', 'two', 'three'].map((password) =>
        broker.reset({ ...lookup, token, password }, (_user, value) => {
          saved.push(value)
        }),
      ),
    )
    expect(results.filter((result) => result === PasswordStatus.PasswordReset)).toHaveLength(1)
    expect(saved).toHaveLength(1)
    expect(await broker.tokenIsValid(lookup, token)).toBe(false)
  })

  it('does not use up a token that is wrong, expired or for someone else', async () => {
    const token = await tokens.create(ada)
    expect(await tokens.consume(ada, 'wrong')).toBe(false)
    expect(await tokens.consume(bob, token)).toBe(false)
    expect(await tokens.exists(ada, token)).toBe(true)
    clock += 60 * 60_000
    expect(await tokens.consume(ada, token)).toBe(false)
  })

  it('refuses an unsafe table name', () => {
    expect(() => new DatabaseTokenRepository({} as TokenDatabase, { table: 'a; drop' })).toThrow(
      /Invalid/,
    )
  })

  it('lets a retry through when sending the link failed', async () => {
    const broker = new PasswordBroker(new ArrayUserProvider([ada], hasher), tokens)
    const lookup = { email: 'ada@example.com' }
    await expect(
      broker.sendResetLink(lookup, () => {
        throw new Error('mail is down')
      }),
    ).rejects.toThrow('mail is down')
    expect(await broker.sendResetLink(lookup, () => {})).toBe(PasswordStatus.ResetLinkSent)
  })
})
