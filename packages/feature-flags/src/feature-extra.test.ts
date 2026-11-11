import { describe, expect, it, vi } from 'vitest'

import {
  defaultScopeSerializer,
  FeatureManager,
  Lottery,
  seedFraction,
  variant,
} from './feature-manager'

describe('FeatureManager - per-scope active/inactive differ by scope', () => {
  it('active/inactive resolve independently per scope', async () => {
    const feature = new FeatureManager()
    feature.define('beta', (scope) => (scope as { id: number }).id === 1)
    expect(await feature.active('beta', { id: 1 })).toBe(true)
    expect(await feature.active('beta', { id: 2 })).toBe(false)
    expect(await feature.inactive('beta', { id: 1 })).toBe(false)
    expect(await feature.inactive('beta', { id: 2 })).toBe(true)
  })

  it('forced overrides on one scope never leak to another', async () => {
    const feature = new FeatureManager()
    feature.define('beta', () => false)
    feature.activate('beta', { id: 1 })
    expect(await feature.active('beta', { id: 1 })).toBe(true)
    expect(await feature.active('beta', { id: 2 })).toBe(false)
  })
})

describe('FeatureManager - rich values coerce to active by truthiness', () => {
  it('a non-empty rich value (variant string / object) is active', async () => {
    const feature = new FeatureManager()
    feature.define('variant', () => 'treatment')
    feature.define('config', () => ({ rate: 0.5 }))
    feature.define('off', () => false)
    expect(await feature.active('variant')).toBe(true)
    expect(await feature.active('config')).toBe(true)
    expect(await feature.active('off')).toBe(false)
  })

  it('inactive is the inverse of active for a rich value', async () => {
    const feature = new FeatureManager()
    feature.define('variant', () => 'treatment')
    feature.define('off', () => false)
    expect(await feature.inactive('variant')).toBe(false)
    expect(await feature.inactive('off')).toBe(true)
  })
})

describe('FeatureManager - rich (non-boolean) values', () => {
  it('value surfaces strings, numbers, and objects unchanged', async () => {
    const feature = new FeatureManager()
    feature.define('color', () => 'green')
    feature.define('limit', () => 42)
    const payload = { tier: 'gold', seats: 5 }
    feature.define('plan', () => payload)
    expect(await feature.value('color')).toBe('green')
    expect(await feature.value('limit')).toBe(42)
    expect(await feature.value('plan')).toBe(payload)
  })

  it('a rich value resolves differently per scope', async () => {
    const feature = new FeatureManager()
    feature.define('tier', (scope) => ((scope as { id: number }).id > 100 ? 'enterprise' : 'free'))
    expect(await feature.value('tier', { id: 200 })).toBe('enterprise')
    expect(await feature.value('tier', { id: 5 })).toBe('free')
  })
})

describe('FeatureManager - resolve-once caching', () => {
  it('caches a rich value so the resolver runs once per scope', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => ({ tier: 'gold' }))
    feature.define('plan', resolver)
    const first = await feature.value('plan', { id: 1 })
    const second = await feature.value('plan', { id: 1 })
    expect(second).toBe(first)
    expect(resolver).toHaveBeenCalledTimes(1)
  })

  it('re-resolves after forget', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => 'a')
    feature.define('x', resolver)
    await feature.value('x', { id: 1 })
    feature.forget('x', { id: 1 })
    await feature.value('x', { id: 1 })
    expect(resolver).toHaveBeenCalledTimes(2)
  })
})

describe('FeatureManager - value() precedence of stored over resolver', () => {
  it('a stored value wins over the resolver and the resolver never runs', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => 'control')
    feature.define('exp', resolver)
    feature.activate('exp', { id: 1 }, 'treatment')
    expect(await feature.value('exp', { id: 1 })).toBe('treatment')
    expect(resolver).not.toHaveBeenCalled()
  })

  it('deactivate stores false, which the resolver cannot override', async () => {
    const feature = new FeatureManager()
    feature.define('exp', () => 'control')
    feature.deactivate('exp', { id: 1 })
    expect(await feature.value('exp', { id: 1 })).toBe(false)
    expect(await feature.active('exp', { id: 1 })).toBe(false)
  })
})

describe('FeatureManager - activate / deactivate / forget / purge', () => {
  it('activate stores true by default and an explicit value when given', async () => {
    const feature = new FeatureManager()
    feature.activate('a', { id: 1 })
    feature.activate('b', { id: 1 }, 'gold')
    expect(await feature.value('a', { id: 1 })).toBe(true)
    expect(await feature.value('b', { id: 1 })).toBe('gold')
  })

  it('deactivate stores false for the scope only', async () => {
    const feature = new FeatureManager()
    feature.define('f', () => true)
    feature.deactivate('f', { id: 1 })
    expect(await feature.active('f', { id: 1 })).toBe(false)
    expect(await feature.active('f', { id: 2 })).toBe(true)
  })

  it('forget drops a single scope so it re-resolves', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => true)
    feature.define('f', resolver)
    await feature.value('f', { id: 1 })
    await feature.value('f', { id: 2 })
    feature.forget('f', { id: 1 })
    await feature.value('f', { id: 1 })
    await feature.value('f', { id: 2 })
    expect(resolver).toHaveBeenCalledTimes(3)
  })

  it('purge of named features clears them across all scopes but leaves others', async () => {
    const feature = new FeatureManager()
    const a = vi.fn(() => true)
    const b = vi.fn(() => true)
    feature.define('a', a).define('b', b)
    await feature.value('a', { id: 1 })
    await feature.value('a', { id: 2 })
    await feature.value('b', { id: 1 })
    feature.purge(['a'])
    await feature.value('a', { id: 1 })
    await feature.value('a', { id: 2 })
    await feature.value('b', { id: 1 }) // still cached
    expect(a).toHaveBeenCalledTimes(4)
    expect(b).toHaveBeenCalledTimes(1)
  })

  it('purge with no argument clears every feature, and returns the manager', async () => {
    const feature = new FeatureManager()
    const a = vi.fn(() => true)
    feature.define('a', a)
    await feature.value('a', { id: 1 })
    expect(feature.purge()).toBe(feature)
    await feature.value('a', { id: 1 })
    expect(a).toHaveBeenCalledTimes(2)
  })
})

describe('FeatureManager - values() aggregation', () => {
  it('returns every defined feature mapped to its resolved value for the scope', async () => {
    const feature = new FeatureManager()
    feature.define('a', () => true)
    feature.define('b', () => 'green')
    feature.define('c', () => false)
    expect(await feature.values({ id: 1 })).toEqual({ a: true, b: 'green', c: false })
  })

  it('reflects per-scope differences and forced overrides', async () => {
    const feature = new FeatureManager()
    feature.define('owner', (scope) => (scope as { id: number }).id === 1)
    feature.define('plan', () => 'free')
    feature.activate('plan', { id: 1 }, 'gold')
    expect(await feature.values({ id: 1 })).toEqual({ owner: true, plan: 'gold' })
    expect(await feature.values({ id: 2 })).toEqual({ owner: false, plan: 'free' })
  })
})

describe('FeatureManager - load / loadMissing', () => {
  it('load eagerly resolves and caches the named features', async () => {
    const feature = new FeatureManager()
    const a = vi.fn(() => 'a')
    const b = vi.fn(() => 'b')
    feature.define('a', a).define('b', b)
    const loaded = await feature.load(['a', 'b'], { id: 1 })
    expect(loaded).toEqual({ a: 'a', b: 'b' })
    await feature.value('a', { id: 1 }) // served from cache
    expect(a).toHaveBeenCalledTimes(1)
  })

  it('load with no names targets every defined feature and re-resolves cached ones', async () => {
    const feature = new FeatureManager()
    const a = vi.fn(() => true)
    feature.define('a', a)
    await feature.value('a', { id: 1 })
    await feature.load(undefined, { id: 1 })
    expect(a).toHaveBeenCalledTimes(2)
  })

  it('loadMissing only resolves features not already cached', async () => {
    const feature = new FeatureManager()
    const a = vi.fn(() => true)
    const b = vi.fn(() => true)
    feature.define('a', a).define('b', b)
    await feature.value('a', { id: 1 })
    const result = await feature.loadMissing(['a', 'b'], { id: 1 })
    expect(result).toEqual({ a: true, b: true })
    expect(a).toHaveBeenCalledTimes(1) // not re-run
    expect(b).toHaveBeenCalledTimes(1)
  })
})

describe('FeatureManager - resolveScopeUsing default scope', () => {
  it('uses the default-scope resolver when no explicit scope is given', async () => {
    const feature = new FeatureManager()
    feature.resolveScopeUsing(() => ({ id: 7 }))
    feature.define('f', (scope) => (scope as { id: number }).id)
    expect(await feature.value('f')).toBe(7)
    expect(await feature.value('f', { id: 9 })).toBe(9)
  })

  it('an explicit scope and the default resolver share storage when keys match', async () => {
    const feature = new FeatureManager()
    feature.resolveScopeUsing(() => ({ id: 1 }))
    const resolver = vi.fn(() => true)
    feature.define('f', resolver)
    await feature.value('f') // default scope { id: 1 }
    await feature.value('f', { id: 1 }) // same key
    expect(resolver).toHaveBeenCalledTimes(1)
  })

  it('defaults to the global scope until a resolver is set, and clears back to it', async () => {
    const feature = new FeatureManager()
    feature.define('f', (scope) => scope === undefined)
    expect(await feature.value('f')).toBe(true)
    feature.resolveScopeUsing(() => ({ id: 1 })).forget('f')
    expect(await feature.value('f')).toBe(false)
    const cleared: (() => unknown) | undefined = undefined
    feature.resolveScopeUsing(cleared).forget('f')
    expect(await feature.value('f')).toBe(true)
  })

  it('returns the manager for chaining', () => {
    const feature = new FeatureManager()
    expect(feature.resolveScopeUsing(() => 1)).toBe(feature)
  })
})

describe('FeatureManager - scopeKey seam', () => {
  it('keys an object by featureScopeIdentifier() in preference to id', () => {
    const feature = new FeatureManager()
    const scope = { id: 1, featureScopeIdentifier: () => 'team:9' }
    expect(feature.scopeKey(scope)).toBe('id:team:9')
  })

  it('keys an object by id and primitives by type:value', () => {
    const feature = new FeatureManager()
    expect(feature.scopeKey({ id: 42 })).toBe('id:42')
    expect(feature.scopeKey(1)).not.toBe(feature.scopeKey('1'))
  })

  it('keys the default scope when called without an argument', () => {
    const feature = new FeatureManager()
    feature.resolveScopeUsing(() => ({ id: 5 }))
    expect(feature.scopeKey()).toBe('id:5')
  })
})

describe('FeatureManager - scoped handle values/load/loadMissing', () => {
  it('scoped values aggregates against the bound scope', async () => {
    const feature = new FeatureManager()
    feature.define('owner', (scope) => (scope as { id: number }).id === 1)
    feature.define('plan', () => 'free')
    expect(await feature.for({ id: 1 }).values()).toEqual({ owner: true, plan: 'free' })
    expect(await feature.for({ id: 2 }).values()).toEqual({ owner: false, plan: 'free' })
  })

  it('scoped load / loadMissing carry the bound scope', async () => {
    const feature = new FeatureManager()
    const a = vi.fn(() => true)
    feature.define('a', a)
    const scoped = feature.for({ id: 1 })
    expect(await scoped.load(['a'])).toEqual({ a: true })
    await scoped.loadMissing(['a']) // already cached, no re-run
    expect(a).toHaveBeenCalledTimes(1)
  })
})

describe('defaultScopeSerializer - featureScopeIdentifier()', () => {
  it('prefers a featureScopeIdentifier() method over id', () => {
    expect(defaultScopeSerializer({ id: 1, featureScopeIdentifier: () => 'tenant:acme' })).toBe(
      'id:tenant:acme',
    )
  })

  it('stringifies a non-primitive identifier stably', () => {
    const key = defaultScopeSerializer({ featureScopeIdentifier: () => ({ a: 1 }) })
    expect(key).toBe('id:{"a":1}')
  })
})

describe('seedFraction', () => {
  it('is deterministic for the same seed', () => {
    expect(seedFraction('user:1')).toBe(seedFraction('user:1'))
  })

  it('stays within [0, 1) and varies by seed', () => {
    const value = seedFraction('user:1')
    expect(value).toBeGreaterThanOrEqual(0)
    expect(value).toBeLessThan(1)
    expect(seedFraction('user:1')).not.toBe(seedFraction('user:2'))
  })
})

describe('variant - deterministic weighted selection', () => {
  it('returns the same pick for the same seed and a member of values', () => {
    const values = ['control', 'red', 'green'] as const
    const first = variant(values, 'user:1')
    expect(variant(values, 'user:1')).toBe(first)
    expect(values).toContain(first)
  })

  it('different seeds can land on different variants', () => {
    const values = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    const picks = new Set(values.map((_, index) => variant(values, `scope:${index}`)))
    expect(picks.size).toBeGreaterThan(1)
  })

  it('honours weights - a zero-weight value is never chosen', () => {
    const seeds = Array.from({ length: 50 }, (_, index) => `seed:${index}`)
    const picks = seeds.map((seed) => variant(['keep', 'never'], seed, [1, 0]))
    expect(picks.every((pick) => pick === 'keep')).toBe(true)
    expect(picks).toContain('keep')
  })

  it('a fully weighted single bucket always wins', () => {
    expect(variant(['x', 'y'], 'seed:a', [0, 1])).toBe('y')
    expect(variant(['x', 'y'], 'seed:b', [0, 1])).toBe('y')
  })

  it('throws for empty values, mismatched weights, and bad totals', () => {
    expect(() => variant([], 'seed')).toThrow(RangeError)
    expect(() => variant(['a', 'b'], 'seed', [1])).toThrow(RangeError)
    expect(() => variant(['a', 'b'], 'seed', [0, 0])).toThrow(RangeError)
    expect(() => variant(['a', 'b'], 'seed', [-1, 2])).toThrow(RangeError)
  })

  it('drives a stable per-scope variant inside a define resolver', async () => {
    const feature = new FeatureManager()
    feature.define('button', (scope) =>
      variant(['control', 'red', 'green'], defaultScopeSerializer(scope)),
    )
    const a = await feature.value('button', { id: 1 })
    const b = await feature.value('button', { id: 1 })
    expect(b).toBe(a)
    expect(['control', 'red', 'green']).toContain(a)
  })
})

describe('Lottery - deterministic odds', () => {
  it('odds(1, 1) always wins and odds(0, 1) never wins', () => {
    expect(Lottery.odds(1, 1).wins('anyone')).toBe(true)
    expect(Lottery.odds(0, 1).wins('anyone')).toBe(false)
  })

  it('is deterministic per seed and loses is the inverse of wins', () => {
    const lottery = Lottery.odds(1, 3)
    const verdict = lottery.wins('user:1')
    expect(lottery.wins('user:1')).toBe(verdict)
    expect(lottery.loses('user:1')).toBe(!verdict)
  })

  it('odds default denominator is 100', () => {
    expect(Lottery.odds(100).wins('x')).toBe(true)
    expect(Lottery.odds(0).wins('x')).toBe(false)
  })

  it('chance builds from a probability and validates range', () => {
    expect(Lottery.chance(1).wins('x')).toBe(true)
    expect(Lottery.chance(0).wins('x')).toBe(false)
    expect(() => Lottery.chance(2)).toThrow(RangeError)
  })

  it('odds validates its arguments', () => {
    expect(() => Lottery.odds(1, 0)).toThrow(RangeError)
    expect(() => Lottery.odds(2, 1)).toThrow(RangeError)
    expect(() => Lottery.odds(-1, 10)).toThrow(RangeError)
  })

  it('a ~10% rollout selects a strict subset of scopes', () => {
    const rollout = Lottery.odds(10, 100)
    const seeds = Array.from({ length: 200 }, (_, index) => `scope:${index}`)
    const winners = seeds.filter((seed) => rollout.wins(seed)).length
    expect(winners).toBeGreaterThan(0)
    expect(winners).toBeLessThan(seeds.length)
  })
})
