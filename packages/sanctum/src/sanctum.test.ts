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

/** A clock that returns a fixed instant, for deterministic `createdAt`/`lastUsedAt`/expiry. */
function fixedClock(at: number): () => number {
  return () => at
}

describe('VERSION', () => {
  it('is exported as a semver string', () => {
    expect(typeof VERSION).toBe('string')
    expect(VERSION).toBe('0.1.0')
  })
})

describe('PersonalAccessToken — can / cant', () => {
  it('wildcard ability grants everything', () => {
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

  it('non-wildcard abilities require an exact match', () => {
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

  it('treats a prefix as a non-match (no glob expansion)', () => {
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

describe('PersonalAccessToken — isExpired / toAttributes', () => {
  it('isExpired honours expiresAt and never-expiring tokens', () => {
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

  it('toAttributes omits unset optional fields and round-trips set ones', () => {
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
  it('is SHA-256 hex of exactly the input', () => {
    const expected = createHash('sha256').update('s3cr3t').digest('hex')
    expect(hashSecret('s3cr3t')).toBe(expected)
    expect(hashSecret('s3cr3t')).toHaveLength(64)
  })

  it('is deterministic and sensitive to input', () => {
    expect(hashSecret('a')).toBe(hashSecret('a'))
    expect(hashSecret('a')).not.toBe(hashSecret('b'))
  })
})

describe('parseToken', () => {
  it('splits id and secret on the first pipe', () => {
    expect(parseToken('abc|xyz')).toEqual({ id: 'abc', secret: 'xyz' })
    // A secret may itself contain the separator.
    expect(parseToken('abc|x|y')).toEqual({ id: 'abc', secret: 'x|y' })
  })

  it('returns null for malformed tokens', () => {
    expect(parseToken('no-pipe')).toBe(null)
    expect(parseToken('|secret-without-id')).toBe(null)
    expect(parseToken('id-without-secret|')).toBe(null)
  })
})

describe('createToken / issueToken', () => {
  it('returns the plaintext once and stores only the hash', () => {
    const store = new ArrayTokenStore()
    const { accessToken, plainTextToken } = createToken(store, { name: 'cli' })

    // Plaintext is `${id}|${secret}` and not stored anywhere.
    const parts = parseToken(plainTextToken)
    expect(parts).not.toBe(null)
    expect(parts!.id).toBe(accessToken.id)

    // Only the hash of the secret is persisted; the plaintext is unrecoverable from it.
    expect(accessToken.tokenHash).toBe(hashSecret(parts!.secret))
    expect(accessToken.tokenHash).not.toContain(parts!.secret)
    expect(findToken(store, accessToken.id)?.tokenHash).toBe(accessToken.tokenHash)
  })

  it('hashes only the secret (the part after the pipe), not the id| prefix', () => {
    const store = new ArrayTokenStore()
    const { accessToken, plainTextToken } = createToken(store, { name: 'cli' })
    const secret = plainTextToken.slice(plainTextToken.indexOf(TOKEN_SEPARATOR) + 1)
    expect(accessToken.tokenHash).toBe(createHash('sha256').update(secret).digest('hex'))
    // It must NOT be the hash of the whole plaintext.
    expect(accessToken.tokenHash).not.toBe(
      createHash('sha256').update(plainTextToken).digest('hex'),
    )
  })

  it('defaults abilities to wildcard and applies overrides + expiry + owner', () => {
    const store = new ArrayTokenStore()
    const def = createToken(store, { name: 'a' }).accessToken
    expect(def.abilities).toEqual(['*'])

    const scoped = createToken(
      store,
      {
        name: 'b',
        abilities: ['posts:read'],
        expiresAt: 1234,
        tokenableId: 42,
        tokenableType: 'User',
      },
      { now: fixedClock(7) },
    ).accessToken
    expect(scoped.abilities).toEqual(['posts:read'])
    expect(scoped.expiresAt).toBe(1234)
    expect(scoped.tokenableId).toBe(42)
    expect(scoped.tokenableType).toBe('User')
    expect(scoped.createdAt).toBe(7)
  })

  it('issueToken is an alias of createToken', () => {
    expect(issueToken).toBe(createToken)
    const store = new ArrayTokenStore()
    const { accessToken } = issueToken(store, { name: 'alias' })
    expect(findToken(store, accessToken.id)).toBeDefined()
  })

  it('uses injected id and secret seams', () => {
    const store = new ArrayTokenStore()
    const { accessToken, plainTextToken } = createToken(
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
  it('find/save/all round-trip', () => {
    const store = new ArrayTokenStore()
    expect(store.all()).toEqual([])
    const { accessToken } = createToken(store, { name: 'x' }, { generateId: () => 'known' })
    // Exercise the store method directly (literal arg) as well as the free function.
    expect(store.find('known')).toBe(accessToken)
    expect(findToken(store, accessToken.id)).toBe(accessToken)
    expect(store.all()).toHaveLength(1)
  })

  it('save replaces by id and find returns undefined for unknown ids', () => {
    const store = new ArrayTokenStore()
    const { accessToken } = createToken(store, { name: 'x' }, { generateId: () => 'same' })
    const replacement = PersonalAccessToken.from({
      id: 'same',
      name: 'y',
      tokenHash: 'h',
      abilities: ['*'],
      createdAt: 0,
    })
    store.save(replacement)
    expect(store.size).toBe(1)
    expect(findToken(store, 'same')).toBe(replacement)
    expect(findToken(store, 'missing')).toBeUndefined()
    expect(accessToken.id).toBe('same')
  })

  it('delete removes a token and flush clears all', () => {
    const store = new ArrayTokenStore()
    const a = createToken(store, { name: 'a' }).accessToken
    const b = createToken(store, { name: 'b' }).accessToken
    store.delete(a.id)
    expect(findToken(store, a.id)).toBeUndefined()
    expect(findToken(store, b.id)).toBeDefined()
    store.flush()
    expect(store.size).toBe(0)
    expect(store.all()).toEqual([])
  })

  it('seeds from an initial iterable', () => {
    const token = PersonalAccessToken.from({
      id: 'seed',
      name: 's',
      tokenHash: 'h',
      abilities: ['*'],
      createdAt: 0,
    })
    const store = new ArrayTokenStore([token])
    expect(store.size).toBe(1)
    expect(findToken(store, 'seed')).toBe(token)
  })
})

describe('hashesMatch — constant-time compare', () => {
  it('returns true for equal strings and false for wrong same-length strings', () => {
    const h = hashSecret('x')
    expect(hashesMatch(h, h)).toBe(true)
    const other = hashSecret('y')
    expect(other).toHaveLength(h.length)
    expect(hashesMatch(h, other)).toBe(false)
  })

  it('returns false (does not throw) for different-length strings', () => {
    expect(() => hashesMatch('short', 'a-much-longer-string')).not.toThrow()
    expect(hashesMatch('short', 'a-much-longer-string')).toBe(false)
    expect(hashesMatch('', 'x')).toBe(false)
  })
})

describe('TokenGuard — authenticate', () => {
  it('resolves a valid bearer token to its record', () => {
    const store = new ArrayTokenStore()
    const guard = new TokenGuard(store, fixedClock(1000))
    const { plainTextToken, accessToken } = createToken(store, { name: 'cli' })

    const resolved = guard.authenticate(plainTextToken)
    expect(resolved).not.toBe(null)
    expect(resolved?.id).toBe(accessToken.id)
  })

  it('rejects tampered, unknown, and malformed tokens', () => {
    const store = new ArrayTokenStore()
    const guard = new TokenGuard(store, fixedClock(1000))
    const { plainTextToken, accessToken } = createToken(store, { name: 'cli' })

    // Tamper with the secret — same id, wrong secret.
    const tampered = `${accessToken.id}|deadbeef`
    expect(guard.authenticate(tampered)).toBe(null)

    // Unknown id.
    expect(guard.authenticate('no-such-id|whatever')).toBe(null)

    // Malformed (no pipe).
    expect(guard.authenticate('garbage')).toBe(null)

    // The genuine token still authenticates.
    expect(guard.authenticate(plainTextToken)).not.toBe(null)
  })

  it('rejects a secret that matches another token id (constant-time, no cross-talk)', () => {
    const store = new ArrayTokenStore()
    const guard = new TokenGuard(store)
    const a = createToken(store, { name: 'a' })
    const b = createToken(store, { name: 'b' })
    const aSecret = a.plainTextToken.slice(a.plainTextToken.indexOf('|') + 1)
    // b's id with a's secret must not authenticate.
    expect(guard.authenticate(`${b.accessToken.id}|${aSecret}`)).toBe(null)
  })

  it('rejects an expired token', () => {
    const store = new ArrayTokenStore()
    const { plainTextToken } = createToken(
      store,
      { name: 'cli', expiresAt: 500 },
      { now: fixedClock(0) },
    )

    const past = new TokenGuard(store, fixedClock(499))
    expect(past.authenticate(plainTextToken)).not.toBe(null)

    const expired = new TokenGuard(store, fixedClock(500))
    expect(expired.authenticate(plainTextToken)).toBe(null)
    const wellPast = new TokenGuard(store, fixedClock(10_000))
    expect(wellPast.authenticate(plainTextToken)).toBe(null)
  })

  it('stamps lastUsedAt from the injected clock on success', () => {
    const store = new ArrayTokenStore()
    const { plainTextToken, accessToken } = createToken(store, { name: 'cli' })
    expect(accessToken.lastUsedAt).toBeUndefined()

    const guard = new TokenGuard(store, fixedClock(424_242))
    const resolved = guard.authenticate(plainTextToken)
    expect(resolved?.lastUsedAt).toBe(424_242)
    // Persisted, not just on the returned object.
    expect(findToken(store, accessToken.id)?.lastUsedAt).toBe(424_242)
  })
})

describe('TokenGuard — authenticateToken / check', () => {
  it('authenticateToken returns the owner id or null', () => {
    const store = new ArrayTokenStore()
    const guard = new TokenGuard(store)
    const owned = createToken(store, { name: 'owned', tokenableId: 99 })
    expect(guard.authenticateToken(owned.plainTextToken)).toBe(99)

    const ownerless = createToken(store, { name: 'ownerless' })
    expect(guard.authenticateToken(ownerless.plainTextToken)).toBe(null)
    expect(guard.authenticateToken('bad|token')).toBe(null)
  })

  it('check reports validity', () => {
    const store = new ArrayTokenStore()
    const guard = new TokenGuard(store)
    const { plainTextToken } = createToken(store, { name: 'cli' })
    expect(guard.check(plainTextToken)).toBe(true)
    expect(guard.check('nope|nope')).toBe(false)
  })

  it('a revoked (deleted) token no longer authenticates', () => {
    const store = new ArrayTokenStore()
    const guard = new TokenGuard(store)
    const { plainTextToken, accessToken } = createToken(store, { name: 'cli' })
    expect(guard.check(plainTextToken)).toBe(true)
    store.delete(accessToken.id)
    expect(guard.check(plainTextToken)).toBe(false)
    expect(guard.authenticate(plainTextToken)).toBe(null)
  })
})

describe('hasApiTokens', () => {
  it('createToken stamps the owner and persists', () => {
    const store = new ArrayTokenStore()
    const api = hasApiTokens(store, { id: 7, type: 'User' })
    const { accessToken, plainTextToken } = api.createToken({ name: 'phone' })
    expect(accessToken.tokenableId).toBe(7)
    expect(accessToken.tokenableType).toBe('User')
    expect(findToken(store, accessToken.id)).toBeDefined()
    expect(plainTextToken.startsWith(`${accessToken.id}|`)).toBe(true)
  })

  it('tokens lists only the owner’s tokens', () => {
    const store = new ArrayTokenStore()
    const alice = hasApiTokens(store, { id: 'alice' })
    const bob = hasApiTokens(store, { id: 'bob' })
    alice.createToken({ name: 'a1' })
    alice.createToken({ name: 'a2' })
    bob.createToken({ name: 'b1' })
    expect(alice.tokens()).toHaveLength(2)
    expect(bob.tokens()).toHaveLength(1)
  })

  it('tokenCan reflects the owner’s abilities including the wildcard', () => {
    const store = new ArrayTokenStore()
    const owner = hasApiTokens(store, { id: 1 })
    owner.createToken({ name: 'scoped', abilities: ['posts:read'] })
    expect(owner.tokenCan('posts:read')).toBe(true)
    expect(owner.tokenCan('posts:write')).toBe(false)

    owner.createToken({ name: 'super', abilities: ['*'] })
    expect(owner.tokenCan('posts:write')).toBe(true)
    expect(owner.tokenCan('anything')).toBe(true)
  })

  it('respects the morph type when scoping ownership', () => {
    const store = new ArrayTokenStore()
    // Two owners share an id but differ by type.
    const user = hasApiTokens(store, { id: 1, type: 'User' })
    const admin = hasApiTokens(store, { id: 1, type: 'Admin' })
    user.createToken({ name: 'u', abilities: ['posts:read'] })
    expect(user.tokens()).toHaveLength(1)
    expect(admin.tokens()).toHaveLength(0)
    expect(admin.tokenCan('posts:read')).toBe(false)
  })
})
