import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
  ArrayTokenStore,
  createToken,
  findToken,
  hashesMatch,
  hashSecret,
  hasApiTokens,
  issueToken,
  parseToken,
  PersonalAccessToken,
  TOKEN_SEPARATOR,
  TokenGuard,
  VERSION,
  WILDCARD_ABILITY,
} from '.'

import type { TokenStore } from '.'

/** Issue a token and return only its stored record. */
async function issued(
  store: TokenStore,
  options: Parameters<typeof createToken>[1],
  seams?: Parameters<typeof createToken>[2],
): Promise<PersonalAccessToken> {
  const result = await createToken(store, options, seams)
  return result.accessToken
}

/** A clock that returns a fixed instant, for deterministic `createdAt`/`lastUsedAt`/expiry. */
function fixedClock(at: number): () => number {
  return () => at
}

describe('VERSION', () => {
  it('is exported as a semver string', async () => {
    expect(typeof VERSION).toBe('string')
    expect(VERSION).toBe('0.1.0')
  })
})

describe('PersonalAccessToken - can / cant', () => {
  it('wildcard ability grants everything', async () => {
    const token = PersonalAccessToken.from({
      id: 'a',
      name: 't',
      tokenHash: 'h',
      abilities: [WILDCARD_ABILITY],
      createdAt: 0,
    })
    expect(token.can('posts:read')).toBe(true)
    expect(token.can('anything-at-all')).toBe(true)
    expect(token.cant('posts:read')).toBe(false)
  })

  it('non-wildcard abilities require an exact match', async () => {
    const token = PersonalAccessToken.from({
      id: 'a',
      name: 't',
      tokenHash: 'h',
      abilities: ['posts:read', 'posts:write'],
      createdAt: 0,
    })
    expect(token.can('posts:read')).toBe(true)
    expect(token.can('posts:delete')).toBe(false)
    expect(token.cant('posts:delete')).toBe(true)
    expect(token.cant('posts:write')).toBe(false)
  })

  it('treats a prefix as a non-match (no glob expansion)', async () => {
    const token = PersonalAccessToken.from({
      id: 'a',
      name: 't',
      tokenHash: 'h',
      abilities: ['posts:read'],
      createdAt: 0,
    })
    expect(token.can('posts')).toBe(false)
    expect(token.can('posts:read:extra')).toBe(false)
  })
})

describe('PersonalAccessToken - isExpired / toAttributes', () => {
  it('isExpired honours expiresAt and never-expiring tokens', async () => {
    const expiring = PersonalAccessToken.from({
      id: 'a',
      name: 't',
      tokenHash: 'h',
      abilities: ['*'],
      createdAt: 0,
      expiresAt: 100,
    })
    expect(expiring.isExpired(99)).toBe(false)
    expect(expiring.isExpired(100)).toBe(true)
    expect(expiring.isExpired(101)).toBe(true)

    const forever = PersonalAccessToken.from({
      id: 'b',
      name: 't',
      tokenHash: 'h',
      abilities: ['*'],
      createdAt: 0,
    })
    expect(forever.isExpired(Number.MAX_SAFE_INTEGER)).toBe(false)
  })

  it('toAttributes omits unset optional fields and round-trips set ones', async () => {
    const minimal = PersonalAccessToken.from({
      id: 'a',
      name: 't',
      tokenHash: 'h',
      abilities: ['*'],
      createdAt: 5,
    }).toAttributes()
    expect(minimal).not.toHaveProperty('tokenableId')
    expect(minimal).not.toHaveProperty('expiresAt')
    expect(minimal.createdAt).toBe(5)

    const full = PersonalAccessToken.from({
      id: 'a',
      name: 't',
      tokenHash: 'h',
      abilities: ['*'],
      createdAt: 5,
      tokenableId: 7,
      tokenableType: 'User',
      lastUsedAt: 9,
      expiresAt: 99,
    }).toAttributes()
    expect(full.tokenableId).toBe(7)
    expect(full.tokenableType).toBe('User')
    expect(full.lastUsedAt).toBe(9)
    expect(full.expiresAt).toBe(99)
  })
})

describe('hashSecret', () => {
  it('is SHA-256 hex of exactly the input', async () => {
    const expected = createHash('sha256').update('s3cr3t').digest('hex')
    expect(hashSecret('s3cr3t')).toBe(expected)
    expect(hashSecret('s3cr3t')).toHaveLength(64)
  })

  it('is deterministic and sensitive to input', async () => {
    expect(hashSecret('a')).toBe(hashSecret('a'))
    expect(hashSecret('a')).not.toBe(hashSecret('b'))
  })
})

describe('parseToken', () => {
  it('splits id and secret on the first pipe', async () => {
    expect(parseToken('abc|xyz')).toEqual({ id: 'abc', secret: 'xyz' })
    // A secret may itself contain the separator.
    expect(parseToken('abc|x|y')).toEqual({ id: 'abc', secret: 'x|y' })
  })

  it('returns null for malformed tokens', async () => {
    expect(parseToken('no-pipe')).toBe(null)
    expect(parseToken('|secret-without-id')).toBe(null)
    expect(parseToken('id-without-secret|')).toBe(null)
  })
})

describe('createToken / issueToken', () => {
  it('returns the plaintext once and stores only the hash', async () => {
    const store = new ArrayTokenStore()
    const { accessToken, plainTextToken } = await createToken(store, { name: 'cli' })

    // Plaintext is `${id}|${secret}` and not stored anywhere.
    const parts = parseToken(plainTextToken)
    expect(parts).not.toBe(null)
    expect(parts!.id).toBe(accessToken.id)

    // Only the hash of the secret is persisted; the plaintext is unrecoverable from it.
    expect(accessToken.tokenHash).toBe(hashSecret(parts!.secret))
    expect(accessToken.tokenHash).not.toContain(parts!.secret)
    const found = await findToken(store, accessToken.id)
    expect(found?.tokenHash).toBe(accessToken.tokenHash)
  })

  it('hashes only the secret (the part after the pipe), not the id| prefix', async () => {
    const store = new ArrayTokenStore()
    const { accessToken, plainTextToken } = await createToken(store, { name: 'cli' })
    const secret = plainTextToken.slice(plainTextToken.indexOf(TOKEN_SEPARATOR) + 1)
    expect(accessToken.tokenHash).toBe(createHash('sha256').update(secret).digest('hex'))
    // It must NOT be the hash of the whole plaintext.
    expect(accessToken.tokenHash).not.toBe(
      createHash('sha256').update(plainTextToken).digest('hex'),
    )
  })

  it('defaults abilities to wildcard and applies overrides + expiry + owner', async () => {
    const store = new ArrayTokenStore()
    const def = await issued(store, { name: 'a' })
    expect(def.abilities).toEqual(['*'])

    const scoped = await issued(
      store,
      {
        name: 'b',
        abilities: ['posts:read'],
        expiresAt: 1234,
        tokenableId: 42,
        tokenableType: 'User',
      },
      { now: fixedClock(7) },
    )
    expect(scoped.abilities).toEqual(['posts:read'])
    expect(scoped.expiresAt).toBe(1234)
    expect(scoped.tokenableId).toBe(42)
    expect(scoped.tokenableType).toBe('User')
    expect(scoped.createdAt).toBe(7)
  })

  it('issueToken is an alias of createToken', async () => {
    expect(issueToken).toBe(createToken)
    const store = new ArrayTokenStore()
    const { accessToken } = await issueToken(store, { name: 'alias' })
    expect(await findToken(store, accessToken.id)).toBeDefined()
  })

  it('uses injected id and secret seams', async () => {
    const store = new ArrayTokenStore()
    const { accessToken, plainTextToken } = await createToken(
      store,
      { name: 'seam' },
      { generateId: () => 'fixed-id', generateSecret: () => 'fixed-secret' },
    )
    expect(accessToken.id).toBe('fixed-id')
    expect(plainTextToken).toBe('fixed-id|fixed-secret')
    expect(accessToken.tokenHash).toBe(hashSecret('fixed-secret'))
  })
})

describe('ArrayTokenStore', () => {
  it('find/save/all round-trip', async () => {
    const store = new ArrayTokenStore()
    expect(store.all()).toEqual([])
    const { accessToken } = await createToken(store, { name: 'x' }, { generateId: () => 'known' })
    // Exercise the store method directly (literal arg) as well as the free function.
    expect(store.find('known')).toBe(accessToken)
    expect(await findToken(store, accessToken.id)).toBe(accessToken)
    expect(store.all()).toHaveLength(1)
  })

  it('save replaces by id and find returns undefined for unknown ids', async () => {
    const store = new ArrayTokenStore()
    const { accessToken } = await createToken(store, { name: 'x' }, { generateId: () => 'same' })
    const replacement = PersonalAccessToken.from({
      id: 'same',
      name: 'y',
      tokenHash: 'h',
      abilities: ['*'],
      createdAt: 0,
    })
    store.save(replacement)
    expect(store.size).toBe(1)
    expect(await findToken(store, 'same')).toBe(replacement)
    expect(await findToken(store, 'missing')).toBeUndefined()
    expect(accessToken.id).toBe('same')
  })

  it('delete removes a token and flush clears all', async () => {
    const store = new ArrayTokenStore()
    const a = await issued(store, { name: 'a' })
    const b = await issued(store, { name: 'b' })
    store.delete(a.id)
    expect(await findToken(store, a.id)).toBeUndefined()
    expect(await findToken(store, b.id)).toBeDefined()
    store.flush()
    expect(store.size).toBe(0)
    expect(store.all()).toEqual([])
  })

  it('seeds from an initial iterable', async () => {
    const token = PersonalAccessToken.from({
      id: 'seed',
      name: 's',
      tokenHash: 'h',
      abilities: ['*'],
      createdAt: 0,
    })
    const store = new ArrayTokenStore([token])
    expect(store.size).toBe(1)
    expect(await findToken(store, 'seed')).toBe(token)
  })
})

describe('hashesMatch - constant-time compare', () => {
  it('returns true for equal strings and false for wrong same-length strings', async () => {
    const h = hashSecret('x')
    expect(hashesMatch(h, h)).toBe(true)
    const other = hashSecret('y')
    expect(other).toHaveLength(h.length)
    expect(hashesMatch(h, other)).toBe(false)
  })

  it('returns false (does not throw) for different-length strings', async () => {
    expect(() => hashesMatch('short', 'a-much-longer-string')).not.toThrow()
    expect(hashesMatch('short', 'a-much-longer-string')).toBe(false)
    expect(hashesMatch('', 'x')).toBe(false)
  })
})

describe('TokenGuard - authenticate', () => {
  it('resolves a valid bearer token to its record', async () => {
    const store = new ArrayTokenStore()
    const guard = new TokenGuard(store, fixedClock(1000))
    const { plainTextToken, accessToken } = await createToken(store, { name: 'cli' })

    const resolved = await guard.authenticate(plainTextToken)
    expect(resolved).not.toBe(null)
    expect(resolved?.id).toBe(accessToken.id)
  })

  it('rejects tampered, unknown, and malformed tokens', async () => {
    const store = new ArrayTokenStore()
    const guard = new TokenGuard(store, fixedClock(1000))
    const { plainTextToken, accessToken } = await createToken(store, { name: 'cli' })

    // Tamper with the secret - same id, wrong secret.
    const tampered = `${accessToken.id}|deadbeef`
    expect(await guard.authenticate(tampered)).toBe(null)

    // Unknown id.
    expect(await guard.authenticate('no-such-id|whatever')).toBe(null)

    // Malformed (no pipe).
    expect(await guard.authenticate('garbage')).toBe(null)

    // The genuine token still authenticates.
    expect(await guard.authenticate(plainTextToken)).not.toBe(null)
  })

  it('rejects a secret that matches another token id (constant-time, no cross-talk)', async () => {
    const store = new ArrayTokenStore()
    const guard = new TokenGuard(store)
    const a = await createToken(store, { name: 'a' })
    const b = await createToken(store, { name: 'b' })
    const aSecret = a.plainTextToken.slice(a.plainTextToken.indexOf('|') + 1)
    // b's id with a's secret must not authenticate.
    expect(await guard.authenticate(`${b.accessToken.id}|${aSecret}`)).toBe(null)
  })

  it('rejects an expired token', async () => {
    const store = new ArrayTokenStore()
    const { plainTextToken } = await createToken(
      store,
      { name: 'cli', expiresAt: 500 },
      { now: fixedClock(0) },
    )

    const past = new TokenGuard(store, fixedClock(499))
    expect(await past.authenticate(plainTextToken)).not.toBe(null)

    const expired = new TokenGuard(store, fixedClock(500))
    expect(await expired.authenticate(plainTextToken)).toBe(null)
    const wellPast = new TokenGuard(store, fixedClock(10_000))
    expect(await wellPast.authenticate(plainTextToken)).toBe(null)
  })

  it('stamps lastUsedAt from the injected clock on success', async () => {
    const store = new ArrayTokenStore()
    const { plainTextToken, accessToken } = await createToken(store, { name: 'cli' })
    expect(accessToken.lastUsedAt).toBeUndefined()

    const guard = new TokenGuard(store, fixedClock(424_242))
    const resolved = await guard.authenticate(plainTextToken)
    expect(resolved?.lastUsedAt).toBe(424_242)
    // Persisted, not just on the returned object.
    const stored = await findToken(store, accessToken.id)
    expect(stored?.lastUsedAt).toBe(424_242)
  })
})

describe('TokenGuard - authenticateToken / check', () => {
  it('authenticateToken returns the owner id or null', async () => {
    const store = new ArrayTokenStore()
    const guard = new TokenGuard(store)
    const owned = await createToken(store, { name: 'owned', tokenableId: 99 })
    expect(await guard.authenticateToken(owned.plainTextToken)).toBe(99)

    const ownerless = await createToken(store, { name: 'ownerless' })
    expect(await guard.authenticateToken(ownerless.plainTextToken)).toBe(null)
    expect(await guard.authenticateToken('bad|token')).toBe(null)
  })

  it('check reports validity', async () => {
    const store = new ArrayTokenStore()
    const guard = new TokenGuard(store)
    const { plainTextToken } = await createToken(store, { name: 'cli' })
    expect(await guard.check(plainTextToken)).toBe(true)
    expect(await guard.check('nope|nope')).toBe(false)
  })

  it('a revoked (deleted) token no longer authenticates', async () => {
    const store = new ArrayTokenStore()
    const guard = new TokenGuard(store)
    const { plainTextToken, accessToken } = await createToken(store, { name: 'cli' })
    expect(await guard.check(plainTextToken)).toBe(true)
    store.delete(accessToken.id)
    expect(await guard.check(plainTextToken)).toBe(false)
    expect(await guard.authenticate(plainTextToken)).toBe(null)
  })
})

describe('hasApiTokens', () => {
  it('createToken stamps the owner and persists', async () => {
    const store = new ArrayTokenStore()
    const api = hasApiTokens(store, { id: 7, type: 'User' })
    const { accessToken, plainTextToken } = await api.createToken({ name: 'phone' })
    expect(accessToken.tokenableId).toBe(7)
    expect(accessToken.tokenableType).toBe('User')
    expect(await findToken(store, accessToken.id)).toBeDefined()
    expect(plainTextToken.startsWith(`${accessToken.id}|`)).toBe(true)
  })

  it('tokens lists only the owner’s tokens', async () => {
    const store = new ArrayTokenStore()
    const alice = hasApiTokens(store, { id: 'alice' })
    const bob = hasApiTokens(store, { id: 'bob' })
    await alice.createToken({ name: 'a1' })
    await alice.createToken({ name: 'a2' })
    await bob.createToken({ name: 'b1' })
    expect(await alice.tokens()).toHaveLength(2)
    expect(await bob.tokens()).toHaveLength(1)
  })

  it('tokenCan reflects the owner’s abilities including the wildcard', async () => {
    const store = new ArrayTokenStore()
    const owner = hasApiTokens(store, { id: 1 })
    await owner.createToken({ name: 'scoped', abilities: ['posts:read'] })
    expect(await owner.tokenCan('posts:read')).toBe(true)
    expect(await owner.tokenCan('posts:write')).toBe(false)

    await owner.createToken({ name: 'super', abilities: ['*'] })
    expect(await owner.tokenCan('posts:write')).toBe(true)
    expect(await owner.tokenCan('anything')).toBe(true)
  })

  it('respects the morph type when scoping ownership', async () => {
    const store = new ArrayTokenStore()
    // Two owners share an id but differ by type.
    const user = hasApiTokens(store, { id: 1, type: 'User' })
    const admin = hasApiTokens(store, { id: 1, type: 'Admin' })
    await user.createToken({ name: 'u', abilities: ['posts:read'] })
    expect(await user.tokens()).toHaveLength(1)
    expect(await admin.tokens()).toHaveLength(0)
    expect(await admin.tokenCan('posts:read')).toBe(false)
  })
})

/** A store whose every call is asynchronous, like a database-backed repository. */
class AsyncTokenStore implements TokenStore {
  private readonly rows = new Map<string, PersonalAccessToken>()
  async find(id: string): Promise<PersonalAccessToken | undefined> {
    await Promise.resolve()
    return this.rows.get(id)
  }
  async save(token: PersonalAccessToken): Promise<void> {
    await Promise.resolve()
    this.rows.set(token.id, token)
  }
  async delete(id: string): Promise<void> {
    await Promise.resolve()
    this.rows.delete(id)
  }
  async all(): Promise<PersonalAccessToken[]> {
    await Promise.resolve()
    return [...this.rows.values()]
  }
}

describe('asynchronous TokenStore', () => {
  it('issues, authenticates, stamps lastUsedAt, lists and revokes through an async store', async () => {
    const store = new AsyncTokenStore()
    const guard = new TokenGuard(store, fixedClock(5000))
    const api = hasApiTokens(store, { id: 3, type: 'User' })

    const { accessToken, plainTextToken } = await api.createToken({
      name: 'cli',
      abilities: ['posts:read'],
    })
    expect(await api.tokens()).toHaveLength(1)
    expect(await api.tokenCan('posts:read')).toBe(true)

    expect(await guard.check(plainTextToken)).toBe(true)
    expect(await guard.authenticateToken(plainTextToken)).toBe(3)
    const stored = await store.find(accessToken.id)
    expect(stored?.lastUsedAt).toBe(5000)
    expect(await guard.check(`${accessToken.id}|wrong`)).toBe(false)

    await store.delete(accessToken.id)
    expect(await guard.authenticate(plainTextToken)).toBeNull()
  })
})
