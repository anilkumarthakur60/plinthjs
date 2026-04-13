import { describe, expect, it, vi } from 'vitest'
import { defaultScopeSerializer, FeatureManager, ScopedFeatures } from './feature-manager'

describe('FeatureManager — define + active/inactive/value', () => {
  it('define registers a feature and returns the manager for chaining', () => {
    const feature = new FeatureManager()
    expect(feature.define('a', () => true)).toBe(feature)
    expect(feature.defined('a')).toBe(true)
    expect(feature.defined('missing')).toBe(false)
  })

  it('active is true for a truthy resolver and false for a falsy one', async () => {
    const feature = new FeatureManager()
    feature.define('on', () => true)
    feature.define('off', () => false)
    expect(await feature.active('on')).toBe(true)
    expect(await feature.active('off')).toBe(false)
  })

  it('inactive is the negation of active', async () => {
    const feature = new FeatureManager()
    feature.define('on', () => true)
    feature.define('off', () => false)
    expect(await feature.inactive('on')).toBe(false)
    expect(await feature.inactive('off')).toBe(true)
  })

  it('value returns the raw resolved value', async () => {
    const feature = new FeatureManager()
    feature.define('flag', () => true)
    expect(await feature.value('flag')).toBe(true)
  })

  it('coerces truthy non-boolean values to active', async () => {
    const feature = new FeatureManager()
    feature.define('variant', () => 'control')
    feature.define('count', () => 0)
    feature.define('empty', () => '')
    expect(await feature.active('variant')).toBe(true)
    expect(await feature.active('count')).toBe(false)
    expect(await feature.active('empty')).toBe(false)
  })

  it('an undefined feature resolves to false / inactive', async () => {
    const feature = new FeatureManager()
    expect(await feature.value('nope')).toBe(false)
    expect(await feature.active('nope')).toBe(false)
    expect(await feature.inactive('nope')).toBe(true)
  })

  it('awaits an async resolver', async () => {
    const feature = new FeatureManager()
    feature.define('async', async () => {
      return await Promise.resolve(true)
    })
    expect(await feature.active('async')).toBe(true)
  })

  it('definedFeatures lists names in registration order', () => {
    const feature = new FeatureManager()
    feature
      .define('b', () => true)
      .define('a', () => true)
      .define('c', () => true)
    expect(feature.definedFeatures()).toEqual(['b', 'a', 'c'])
  })

  it('redefining a feature replaces its resolver after the cache is forgotten', async () => {
    const feature = new FeatureManager()
    feature.define('f', () => true)
    expect(await feature.active('f')).toBe(true)
    feature.define('f', () => false)
    feature.forget('f')
    expect(await feature.active('f')).toBe(false)
  })
})

describe('FeatureManager — richer (variant) values', () => {
  it('value surfaces a variant string while active reports truthiness', async () => {
    const feature = new FeatureManager()
    feature.define('button', () => 'green')
    expect(await feature.value('button')).toBe('green')
    expect(await feature.active('button')).toBe(true)
  })

  it('value surfaces an object payload', async () => {
    const feature = new FeatureManager()
    const payload = { variant: 'b', weight: 0.5 }
    feature.define('experiment', () => payload)
    expect(await feature.value('experiment')).toEqual(payload)
    expect(await feature.value('experiment')).toBe(payload)
  })

  it('a resolver may return a different variant per scope', async () => {
    const feature = new FeatureManager()
    feature.define('variant', (scope) => ((scope as { id: number }).id % 2 === 0 ? 'even' : 'odd'))
    expect(await feature.value('variant', { id: 2 })).toBe('even')
    expect(await feature.value('variant', { id: 3 })).toBe('odd')
  })
})

describe('FeatureManager — per-scope resolution + caching', () => {
  it('runs the resolver once per scope and caches the result', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn((scope: unknown) => (scope as { id: number }).id > 0)
    feature.define('f', resolver)

    const alice = { id: 1 }
    await feature.value('f', alice)
    await feature.value('f', alice)
    await feature.active('f', alice)
    expect(resolver).toHaveBeenCalledTimes(1)
  })

  it('runs the resolver once per distinct scope', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => true)
    feature.define('f', resolver)

    await feature.active('f', { id: 1 })
    await feature.active('f', { id: 2 })
    await feature.active('f', { id: 1 })
    expect(resolver).toHaveBeenCalledTimes(2)
  })

  it('treats two scopes with the same id as the same scope', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => true)
    feature.define('f', resolver)

    await feature.active('f', { id: 7, name: 'first' })
    await feature.active('f', { id: 7, name: 'second' })
    expect(resolver).toHaveBeenCalledTimes(1)
  })

  it('caches the global (no-scope) resolution separately from scoped ones', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn((scope: unknown) => scope === undefined)
    feature.define('f', resolver)

    expect(await feature.active('f')).toBe(true)
    expect(await feature.active('f', { id: 1 })).toBe(false)
    await feature.active('f') // cached
    await feature.active('f', { id: 1 }) // cached
    expect(resolver).toHaveBeenCalledTimes(2)
  })

  it('passes the scope through to the resolver', async () => {
    const feature = new FeatureManager()
    const scope = { id: 1 }
    const resolver = vi.fn(() => true)
    feature.define('f', resolver)
    await feature.active('f', scope)
    expect(resolver).toHaveBeenCalledWith(scope)
  })

  it('caches a falsy resolution so the resolver does not re-run', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => false)
    feature.define('f', resolver)
    expect(await feature.active('f', { id: 1 })).toBe(false)
    expect(await feature.active('f', { id: 1 })).toBe(false)
    expect(resolver).toHaveBeenCalledTimes(1)
  })

  it('keys primitive scopes by type so 1 and "1" never collide', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn((scope: unknown) => scope)
    feature.define('f', resolver)
    await feature.value('f', 1)
    await feature.value('f', '1')
    expect(resolver).toHaveBeenCalledTimes(2)
  })

  it('keys an opaque object scope by its JSON shape', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => true)
    feature.define('f', resolver)
    await feature.active('f', { region: 'eu' })
    await feature.active('f', { region: 'eu' })
    await feature.active('f', { region: 'us' })
    expect(resolver).toHaveBeenCalledTimes(2)
  })
})

describe('FeatureManager — activate/deactivate overrides', () => {
  it('activate forces a feature on for a scope, bypassing the resolver', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => false)
    feature.define('f', resolver)
    feature.activate('f', { id: 1 })
    expect(await feature.active('f', { id: 1 })).toBe(true)
    expect(resolver).not.toHaveBeenCalled()
  })

  it('deactivate forces a feature off for a scope, bypassing the resolver', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => true)
    feature.define('f', resolver)
    feature.deactivate('f', { id: 1 })
    expect(await feature.active('f', { id: 1 })).toBe(false)
    expect(resolver).not.toHaveBeenCalled()
  })

  it('activate accepts an explicit (variant) value', async () => {
    const feature = new FeatureManager()
    feature.define('f', () => 'control')
    feature.activate('f', { id: 1 }, 'treatment')
    expect(await feature.value('f', { id: 1 })).toBe('treatment')
    expect(await feature.active('f', { id: 1 })).toBe(true)
  })

  it('overrides are per-scope and do not leak to other scopes', async () => {
    const feature = new FeatureManager()
    feature.define('f', () => false)
    feature.activate('f', { id: 1 })
    expect(await feature.active('f', { id: 1 })).toBe(true)
    expect(await feature.active('f', { id: 2 })).toBe(false)
  })

  it('activate works on a feature that was never defined', async () => {
    const feature = new FeatureManager()
    feature.activate('adhoc', { id: 1 })
    expect(await feature.active('adhoc', { id: 1 })).toBe(true)
  })

  it('activate without a scope forces the global scope', async () => {
    const feature = new FeatureManager()
    feature.define('f', () => false)
    feature.activate('f')
    expect(await feature.active('f')).toBe(true)
    expect(await feature.active('f', { id: 1 })).toBe(false)
  })

  it('a later override replaces an earlier cached resolution after forget', async () => {
    const feature = new FeatureManager()
    feature.define('f', () => true)
    expect(await feature.active('f', { id: 1 })).toBe(true)
    feature.deactivate('f', { id: 1 })
    expect(await feature.active('f', { id: 1 })).toBe(false)
  })

  it('activate/deactivate return the manager for chaining', () => {
    const feature = new FeatureManager()
    expect(feature.activate('a')).toBe(feature)
    expect(feature.deactivate('b')).toBe(feature)
  })
})

describe('FeatureManager — forget / flushCache', () => {
  it('forget clears one scope so the resolver re-runs', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => true)
    feature.define('f', resolver)
    await feature.active('f', { id: 1 })
    feature.forget('f', { id: 1 })
    await feature.active('f', { id: 1 })
    expect(resolver).toHaveBeenCalledTimes(2)
  })

  it('forget targets only the named scope, leaving others cached', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => true)
    feature.define('f', resolver)
    await feature.active('f', { id: 1 })
    await feature.active('f', { id: 2 })
    feature.forget('f', { id: 1 })
    await feature.active('f', { id: 1 }) // re-run
    await feature.active('f', { id: 2 }) // still cached
    expect(resolver).toHaveBeenCalledTimes(3)
  })

  it('forget clears a forced override too', async () => {
    const feature = new FeatureManager()
    feature.define('f', () => false)
    feature.activate('f', { id: 1 })
    expect(await feature.active('f', { id: 1 })).toBe(true)
    feature.forget('f', { id: 1 })
    expect(await feature.active('f', { id: 1 })).toBe(false)
  })

  it('forget on a never-cached feature is a no-op', () => {
    const feature = new FeatureManager()
    expect(feature.forget('f', { id: 1 })).toBe(feature)
  })

  it('forgetAll clears every scope of a feature', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => true)
    feature.define('f', resolver)
    await feature.active('f', { id: 1 })
    await feature.active('f', { id: 2 })
    feature.forgetAll('f')
    await feature.active('f', { id: 1 })
    await feature.active('f', { id: 2 })
    expect(resolver).toHaveBeenCalledTimes(4)
  })

  it('flushCache drops every cached value across features and scopes', async () => {
    const feature = new FeatureManager()
    const a = vi.fn(() => true)
    const b = vi.fn(() => true)
    feature.define('a', a).define('b', b)
    await feature.active('a', { id: 1 })
    await feature.active('b', { id: 2 })
    feature.flushCache()
    await feature.active('a', { id: 1 })
    await feature.active('b', { id: 2 })
    expect(a).toHaveBeenCalledTimes(2)
    expect(b).toHaveBeenCalledTimes(2)
  })

  it('flushCache discards forced overrides but keeps definitions', async () => {
    const feature = new FeatureManager()
    feature.define('f', () => false)
    feature.activate('f', { id: 1 })
    feature.flushCache()
    expect(feature.defined('f')).toBe(true)
    expect(await feature.active('f', { id: 1 })).toBe(false)
  })

  it('forget/flushCache/forgetAll return the manager for chaining', () => {
    const feature = new FeatureManager()
    expect(feature.forget('f')).toBe(feature)
    expect(feature.forgetAll('f')).toBe(feature)
    expect(feature.flushCache()).toBe(feature)
  })
})

describe('FeatureManager — for(scope) accessor', () => {
  it('for returns a ScopedFeatures bound to the scope', () => {
    const feature = new FeatureManager()
    expect(feature.for({ id: 1 })).toBeInstanceOf(ScopedFeatures)
  })

  it('scoped active/value/inactive carry the bound scope', async () => {
    const feature = new FeatureManager()
    feature.define('f', (scope) => (scope as { id: number }).id === 1)
    const forOne = feature.for({ id: 1 })
    const forTwo = feature.for({ id: 2 })
    expect(await forOne.active('f')).toBe(true)
    expect(await forTwo.active('f')).toBe(false)
    expect(await forOne.inactive('f')).toBe(false)
    expect(await forOne.value('f')).toBe(true)
  })

  it('scoped activate/deactivate forces the bound scope only', async () => {
    const feature = new FeatureManager()
    feature.define('f', () => false)
    feature.for({ id: 1 }).activate('f')
    expect(await feature.active('f', { id: 1 })).toBe(true)
    expect(await feature.active('f', { id: 2 })).toBe(false)
  })

  it('scoped activate accepts a variant value', async () => {
    const feature = new FeatureManager()
    feature.for({ id: 1 }).activate('f', 'gold')
    expect(await feature.value('f', { id: 1 })).toBe('gold')
  })

  it('scoped forget clears the bound scope', async () => {
    const feature = new FeatureManager()
    const resolver = vi.fn(() => true)
    feature.define('f', resolver)
    const forOne = feature.for({ id: 1 })
    await forOne.active('f')
    forOne.forget('f')
    await forOne.active('f')
    expect(resolver).toHaveBeenCalledTimes(2)
  })

  it('scoped allAreActive / someAreActive carry the bound scope', async () => {
    const feature = new FeatureManager()
    feature.define('a', (scope) => (scope as { id: number }).id === 1)
    feature.define('b', () => true)
    const forOne = feature.for({ id: 1 })
    const forTwo = feature.for({ id: 2 })
    expect(await forOne.allAreActive(['a', 'b'])).toBe(true)
    expect(await forTwo.allAreActive(['a', 'b'])).toBe(false)
    expect(await forTwo.someAreActive(['a', 'b'])).toBe(true)
  })

  it('scoped activate/deactivate/forget return the accessor for chaining', () => {
    const feature = new FeatureManager()
    const scoped = feature.for({ id: 1 })
    expect(scoped.activate('a')).toBe(scoped)
    expect(scoped.deactivate('b')).toBe(scoped)
    expect(scoped.forget('c')).toBe(scoped)
  })
})

describe('FeatureManager — allAreActive / someAreActive', () => {
  it('allAreActive is true only when every feature is active', async () => {
    const feature = new FeatureManager()
    feature.define('a', () => true)
    feature.define('b', () => true)
    feature.define('c', () => false)
    expect(await feature.allAreActive(['a', 'b'])).toBe(true)
    expect(await feature.allAreActive(['a', 'b', 'c'])).toBe(false)
  })

  it('allAreActive of an empty list is vacuously true', async () => {
    const feature = new FeatureManager()
    expect(await feature.allAreActive([])).toBe(true)
  })

  it('someAreActive is true when at least one feature is active', async () => {
    const feature = new FeatureManager()
    feature.define('a', () => false)
    feature.define('b', () => true)
    expect(await feature.someAreActive(['a', 'b'])).toBe(true)
  })

  it('someAreActive is false when none are active', async () => {
    const feature = new FeatureManager()
    feature.define('a', () => false)
    feature.define('b', () => false)
    expect(await feature.someAreActive(['a', 'b'])).toBe(false)
  })

  it('someAreActive of an empty list is false', async () => {
    const feature = new FeatureManager()
    expect(await feature.someAreActive([])).toBe(false)
  })

  it('allAreActive short-circuits on the first inactive feature', async () => {
    const feature = new FeatureManager()
    const a = vi.fn(() => false)
    const b = vi.fn(() => true)
    feature.define('a', a).define('b', b)
    expect(await feature.allAreActive(['a', 'b'])).toBe(false)
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).not.toHaveBeenCalled()
  })

  it('someAreActive short-circuits on the first active feature', async () => {
    const feature = new FeatureManager()
    const a = vi.fn(() => true)
    const b = vi.fn(() => true)
    feature.define('a', a).define('b', b)
    expect(await feature.someAreActive(['a', 'b'])).toBe(true)
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).not.toHaveBeenCalled()
  })

  it('allAreActive / someAreActive respect the scope', async () => {
    const feature = new FeatureManager()
    feature.define('a', (scope) => (scope as { id: number }).id === 1)
    feature.define('b', () => true)
    expect(await feature.allAreActive(['a', 'b'], { id: 1 })).toBe(true)
    expect(await feature.allAreActive(['a', 'b'], { id: 2 })).toBe(false)
    expect(await feature.someAreActive(['a', 'b'], { id: 2 })).toBe(true)
  })
})

describe('defaultScopeSerializer + custom serializer', () => {
  it('serializes null and undefined to the same shared key', () => {
    expect(defaultScopeSerializer(undefined)).toBe(defaultScopeSerializer(null))
  })

  it('distinguishes primitives by type', () => {
    expect(defaultScopeSerializer(1)).not.toBe(defaultScopeSerializer('1'))
    expect(defaultScopeSerializer(true)).not.toBe(defaultScopeSerializer('true'))
  })

  it('keys an object by featureScopeId in preference to id', () => {
    expect(defaultScopeSerializer({ featureScopeId: 'team:9', id: 1 })).toBe('id:team:9')
  })

  it('keys an object by id when featureScopeId is absent', () => {
    expect(defaultScopeSerializer({ id: 42 })).toBe('id:42')
  })

  it('keys a class instance by its id property', () => {
    class User {
      constructor(public id: number) {}
    }
    expect(defaultScopeSerializer(new User(5))).toBe('id:5')
  })

  it('falls back to JSON for an identity-less object', () => {
    expect(defaultScopeSerializer({ region: 'eu' })).toBe('json:{"region":"eu"}')
  })

  it('honours a custom serializer for resolution caching', async () => {
    const serializer = vi.fn((scope: unknown) => `tenant:${(scope as { tenant: string }).tenant}`)
    const feature = new FeatureManager({ serializer })
    const resolver = vi.fn(() => true)
    feature.define('f', resolver)

    await feature.active('f', { tenant: 'acme', user: 1 })
    await feature.active('f', { tenant: 'acme', user: 2 })
    expect(resolver).toHaveBeenCalledTimes(1)
    expect(serializer).toHaveBeenCalled()
  })
})
