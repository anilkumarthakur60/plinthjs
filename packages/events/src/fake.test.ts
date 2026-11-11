import { describe, expect, it } from 'vitest'

import { FakeDispatcher } from './fake'

describe('FakeDispatcher - recording', () => {
  it('records a dispatched event instead of invoking listeners', async () => {
    const fake = new FakeDispatcher()
    let called = false
    fake.listen('user.created', () => void (called = true))

    const results = await fake.dispatch('user.created', { id: 1 })

    expect(called).toBe(false)
    expect(results).toEqual([])
    expect(fake.dispatched('user.created')).toEqual([{ id: 1 }])
  })

  it('records the payload of each dispatch in order', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('e', 1)
    await fake.dispatch('e', 2)

    expect(fake.dispatched('e')).toEqual([1, 2])
  })

  it('records via until without invoking listeners and resolves undefined', async () => {
    const fake = new FakeDispatcher()
    let called = false
    fake.listen('q', () => void (called = true))

    expect(await fake.until('q', 'payload')).toBeUndefined()
    expect(called).toBe(false)
    expect(fake.dispatched('q')).toEqual(['payload'])
  })

  it('records an undefined payload when none is supplied', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('ping')
    expect(fake.dispatched('ping')).toEqual([undefined])
  })

  it('dispatched returns [] for an event that never fired', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('a')
    expect(fake.dispatched('b')).toEqual([])
  })

  it('once and subscribe are inert no-ops returning this', () => {
    const fake = new FakeDispatcher()
    expect(fake.once('e', () => {})).toBe(fake)
    expect(fake.subscribe({ subscribe() {} })).toBe(fake)
    expect(fake.listen('e', () => {})).toBe(fake)
    expect(fake.setQueue({ push() {} })).toBe(fake)
  })
})

describe('FakeDispatcher - dispatched predicate', () => {
  it('filters recorded payloads by a predicate', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('order', { total: 10 })
    await fake.dispatch('order', { total: 99 })

    const big = fake.dispatched('order', (payload) => (payload as { total: number }).total > 50)

    expect(big).toEqual([{ total: 99 }])
  })

  it('passes the event name as the second predicate argument', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('e', 1)

    let seenName: unknown
    fake.dispatched('e', (_payload, name) => {
      seenName = name
      return true
    })

    expect(seenName).toBe('e')
  })

  it('hasDispatched reflects whether a matching event was recorded', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('e', 5)

    expect(fake.hasDispatched('e')).toBe(true)
    expect(fake.hasDispatched('e', (p) => p === 5)).toBe(true)
    expect(fake.hasDispatched('e', (p) => p === 6)).toBe(false)
    expect(fake.hasDispatched('other')).toBe(false)
  })
})

describe('FakeDispatcher - assertDispatched', () => {
  it('passes when the event was dispatched', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('e')
    expect(() => fake.assertDispatched('e')).not.toThrow()
  })

  it('throws when the event was not dispatched', () => {
    const fake = new FakeDispatcher()
    expect(() => fake.assertDispatched('e')).toThrow(/\[e\] event was not dispatched/)
  })

  it('passes when a payload matches the predicate', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('e', { ok: true })
    expect(() => fake.assertDispatched('e', (p) => (p as { ok: boolean }).ok)).not.toThrow()
  })

  it('throws when no payload matches the predicate', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('e', { ok: false })
    expect(() => fake.assertDispatched('e', (p) => (p as { ok: boolean }).ok)).toThrow(
      /matching the given predicate/,
    )
  })

  it('returns this for chaining', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('e')
    expect(fake.assertDispatched('e')).toBe(fake)
  })
})

describe('FakeDispatcher - assertNotDispatched', () => {
  it('passes when the event was never dispatched', () => {
    const fake = new FakeDispatcher()
    expect(() => fake.assertNotDispatched('e')).not.toThrow()
  })

  it('throws when the event was dispatched', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('e')
    expect(() => fake.assertNotDispatched('e')).toThrow(/unexpected \[e\] event was dispatched/)
  })

  it('honours a predicate so non-matching dispatches pass', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('e', 1)
    expect(() => fake.assertNotDispatched('e', (p) => p === 2)).not.toThrow()
    expect(() => fake.assertNotDispatched('e', (p) => p === 1)).toThrow()
  })
})

describe('FakeDispatcher - assertDispatchedTimes', () => {
  it('passes on the exact count', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('e')
    await fake.dispatch('e')
    expect(() => fake.assertDispatchedTimes('e', 2)).not.toThrow()
  })

  it('throws on a different count', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('e')
    expect(() => fake.assertDispatchedTimes('e', 2)).toThrow(/dispatched 1 time\(s\) instead of 2/)
  })

  it('asserts zero for an event that never fired', () => {
    const fake = new FakeDispatcher()
    expect(() => fake.assertDispatchedTimes('e', 0)).not.toThrow()
  })
})

describe('FakeDispatcher - assertNothingDispatched', () => {
  it('passes when no events were dispatched', () => {
    const fake = new FakeDispatcher()
    expect(() => fake.assertNothingDispatched()).not.toThrow()
  })

  it('throws and names the dispatched events', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('a')
    await fake.dispatch('b')
    expect(() => fake.assertNothingDispatched()).toThrow(/a, b/)
  })
})

describe('FakeDispatcher - push / flush', () => {
  it('does not record a pushed event until flush', async () => {
    const fake = new FakeDispatcher()
    fake.push('e', 1)
    expect(fake.dispatched('e')).toEqual([])

    await fake.flush('e')
    expect(fake.dispatched('e')).toEqual([1])
  })

  it('flushes multiple pushes in order and discards them', async () => {
    const fake = new FakeDispatcher()
    fake.push('e', 1).push('e', 2)
    await fake.flush('e')
    await fake.flush('e')

    expect(fake.dispatched('e')).toEqual([1, 2])
  })

  it('flush resolves to [] (a fake collects no results)', async () => {
    const fake = new FakeDispatcher()
    fake.push('e', 1)
    expect(await fake.flush('e')).toEqual([])
    expect(await fake.flush('missing')).toEqual([])
  })

  it('forgetPushed(event) drops only that event', async () => {
    const fake = new FakeDispatcher()
    fake.push('a').push('b')
    fake.forgetPushed('a')

    await fake.flush('a')
    await fake.flush('b')
    expect(fake.dispatched('a')).toEqual([])
    expect(fake.dispatched('b')).toEqual([undefined])
  })

  it('forgetPushed() drops everything', async () => {
    const fake = new FakeDispatcher()
    fake.push('a').push('b')
    fake.forgetPushed()

    await fake.flush('a')
    await fake.flush('b')
    expect(fake.dispatched('a')).toEqual([])
    expect(fake.dispatched('b')).toEqual([])
  })

  it('push and forgetPushed return this for chaining', () => {
    const fake = new FakeDispatcher()
    expect(fake.push('e')).toBe(fake)
    expect(fake.forgetPushed()).toBe(fake)
  })
})
