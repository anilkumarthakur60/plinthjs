import { describe, expect, it } from 'vitest'

import {
  ArrayBroadcaster,
  BroadcastFake,
  BroadcastManager,
  broadcast,
  broadcastNow,
  Channel,
  channel,
  ChannelRegistry,
  eventChannels,
  eventName,
  eventPayload,
  isShouldBroadcast,
  isShouldBroadcastNow,
  LogBroadcaster,
  NullBroadcaster,
  PresenceChannel,
  presenceChannel,
  PrivateChannel,
  privateChannel,
  SHOULD_BROADCAST_NOW,
  toChannelArray,
  VERSION,
} from '.'

import type { ShouldBroadcast } from '.'

describe('channels', () => {
  it('a public channel name equals its base name', () => {
    const c = new Channel('orders.1')
    expect(c.name()).toBe('orders.1')
    expect(c.base()).toBe('orders.1')
    expect(c.toString()).toBe('orders.1')
  })

  it('a private channel name is prefixed with private-', () => {
    const c = new PrivateChannel('orders.1')
    expect(c.name()).toBe('private-orders.1')
    expect(c.base()).toBe('orders.1')
    expect(String(c)).toBe('private-orders.1')
  })

  it('a presence channel name is prefixed with presence-', () => {
    const c = new PresenceChannel('room.1')
    expect(c.name()).toBe('presence-room.1')
    expect(c.base()).toBe('room.1')
  })

  it('the channel helper builds the requested visibility', () => {
    expect(channel('a').name()).toBe('a')
    expect(channel('a', 'private')).toBeInstanceOf(PrivateChannel)
    expect(channel('a', 'private').name()).toBe('private-a')
    expect(channel('a', 'presence')).toBeInstanceOf(PresenceChannel)
    expect(channel('a', 'presence').name()).toBe('presence-a')
  })

  it('the private/presence shorthands build the right channel', () => {
    expect(privateChannel('x')).toBeInstanceOf(PrivateChannel)
    expect(privateChannel('x').name()).toBe('private-x')
    expect(presenceChannel('y')).toBeInstanceOf(PresenceChannel)
    expect(presenceChannel('y').name()).toBe('presence-y')
  })

  it('toChannelArray normalises a single channel or a list', () => {
    const one = new Channel('a')
    expect(toChannelArray(one)).toEqual([one])
    const many = [new Channel('a'), new Channel('b')]
    expect(toChannelArray(many)).toBe(many)
    expect(toChannelArray(many)).toHaveLength(2)
  })
})

class OrderShipped implements ShouldBroadcast {
  constructor(readonly orderId: number) {}
  broadcastOn(): Channel {
    return new PrivateChannel(`orders.${String(this.orderId)}`)
  }
  broadcastAs(): string {
    return 'order.shipped'
  }
  broadcastWith(): Record<string, unknown> {
    return { id: this.orderId }
  }
}

class BareEvent implements ShouldBroadcast {
  broadcastOn(): Channel[] {
    return [new Channel('a'), new Channel('b')]
  }
}

describe('broadcastable events', () => {
  it('resolves channels from broadcastOn (single or array)', () => {
    const single = eventChannels(new OrderShipped(7))
    expect(single).toHaveLength(1)
    expect(single[0]!.name()).toBe('private-orders.7')

    const many = eventChannels(new BareEvent())
    expect(many.map((c) => c.name())).toEqual(['a', 'b'])
  })

  it('resolves the event name from broadcastAs or the constructor name', () => {
    expect(eventName(new OrderShipped(1))).toBe('order.shipped')
    expect(eventName(new BareEvent())).toBe('BareEvent')
  })

  it('resolves the payload from broadcastWith or an empty object', () => {
    expect(eventPayload(new OrderShipped(3))).toEqual({ id: 3 })
    expect(eventPayload(new BareEvent())).toEqual({})
  })

  it('isShouldBroadcast guards on a broadcastOn method', () => {
    expect(isShouldBroadcast(new BareEvent())).toBe(true)
    expect(isShouldBroadcast({})).toBe(false)
    expect(isShouldBroadcast(null)).toBe(false)
  })

  it('broadcastNow brands an event and isShouldBroadcastNow detects it', () => {
    const plain = new BareEvent()
    expect(isShouldBroadcastNow(plain)).toBe(false)

    const now = broadcastNow(new BareEvent())
    expect(isShouldBroadcastNow(now)).toBe(true)
    expect(now[SHOULD_BROADCAST_NOW]).toBe(true)
  })
})

describe('LogBroadcaster', () => {
  it('writes a formatted line per broadcast through the sink', () => {
    const lines: string[] = []
    const log = new LogBroadcaster((line) => lines.push(line))
    log.broadcast([new PrivateChannel('orders.1')], 'order.shipped', { id: 1 })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('[order.shipped]')
    expect(lines[0]).toContain('private-orders.1')
    expect(lines[0]).toContain('{"id":1}')
  })
})

describe('NullBroadcaster', () => {
  it('discards broadcasts and returns nothing', () => {
    const nul = new NullBroadcaster()
    expect(nul.broadcast([new Channel('a')], 'e', {})).toBeUndefined()
    // No throw, nothing observable - a second call is equally inert.
    expect(() => nul.broadcast([new Channel('b')], 'e2', { x: 1 })).not.toThrow()
  })
})

describe('BroadcastFake', () => {
  it('records broadcasts with channel wire names', () => {
    const fake = new BroadcastFake()
    fake.broadcast([new PrivateChannel('orders.1'), new Channel('public')], 'e', { a: 1 })
    const recorded = fake.broadcasts()
    expect(recorded).toHaveLength(1)
    expect(recorded[0]!.channels).toEqual(['private-orders.1', 'public'])
    expect(recorded[0]!.event).toBe('e')
    expect(recorded[0]!.payload).toEqual({ a: 1 })
  })

  it('broadcasts() returns a snapshot copy', () => {
    const fake = new BroadcastFake()
    fake.broadcast([new Channel('a')], 'e', {})
    const first = fake.broadcasts()
    first.push({ channels: ['x'], event: 'y', payload: {} })
    expect(fake.broadcasts()).toHaveLength(1)
  })

  it('assertBroadcasted passes by name and predicate, throws when absent', () => {
    const fake = new BroadcastFake()
    fake.broadcast([new Channel('a')], 'order.shipped', { id: 9 })
    expect(fake.assertBroadcasted('order.shipped')).toBe(fake)
    expect(() => fake.assertBroadcasted((b) => b.payload['id'] === 9)).not.toThrow()
    expect(() => fake.assertBroadcasted('missing')).toThrow(/to have been broadcast/)
    expect(() => fake.assertBroadcasted((b) => b.event === 'nope')).toThrow(/the given predicate/)
  })

  it('assertNotBroadcasted passes when absent, throws when present', () => {
    const fake = new BroadcastFake()
    fake.broadcast([new Channel('a')], 'e', {})
    expect(() => fake.assertNotBroadcasted('other')).not.toThrow()
    expect(fake.assertNotBroadcasted('other')).toBe(fake)
    expect(() => fake.assertNotBroadcasted('e')).toThrow(/not to have been broadcast/)
  })

  it('assertNothingBroadcasted passes when empty, throws otherwise', () => {
    const fake = new BroadcastFake()
    expect(fake.assertNothingBroadcasted()).toBe(fake)
    fake.broadcast([new Channel('a')], 'e', {})
    expect(() => fake.assertNothingBroadcasted()).toThrow(/Expected nothing to have been broadcast/)
  })

  it('assertBroadcastedOn matches by channel and optional event/predicate', () => {
    const fake = new BroadcastFake()
    fake.broadcast([new PrivateChannel('orders.1')], 'order.shipped', { id: 1 })
    expect(fake.assertBroadcastedOn('private-orders.1')).toBe(fake)
    expect(() => fake.assertBroadcastedOn('private-orders.1', 'order.shipped')).not.toThrow()
    expect(() =>
      fake.assertBroadcastedOn('private-orders.1', (b) => b.payload['id'] === 1),
    ).not.toThrow()
    expect(() => fake.assertBroadcastedOn('other-channel')).toThrow(/on channel \[other-channel\]/)
    expect(() => fake.assertBroadcastedOn('private-orders.1', 'wrong.event')).toThrow(
      /matching \[wrong.event\]/,
    )
  })

  it('ArrayBroadcaster is the BroadcastFake recording driver', () => {
    const arr = new ArrayBroadcaster()
    expect(arr).toBeInstanceOf(BroadcastFake)
    arr.broadcast([new Channel('a')], 'e', {})
    expect(arr.broadcasts()).toHaveLength(1)
  })
})

describe('ChannelRegistry', () => {
  it('authorizes a matching pattern and extracts params (truthy -> true)', () => {
    const registry = new ChannelRegistry()
    let seen: Record<string, string> | undefined
    registry.channel('orders.{orderId}', (_user, params) => {
      seen = params
      return true
    })
    expect(registry.authorize('private-orders.42', { id: 1 })).toBe(true)
    expect(seen).toEqual({ orderId: '42' })
  })

  it('returns presence data when the callback returns an object', () => {
    const registry = new ChannelRegistry()
    registry.channel('room.{roomId}', (user, params) => ({
      id: (user as { id: number }).id,
      room: params['roomId']!,
    }))
    const result = registry.authorize('presence-room.7', { id: 5 })
    expect(result).toEqual({ id: 5, room: '7' })
  })

  it('denies when the callback is falsy or no pattern matches', () => {
    const registry = new ChannelRegistry()
    registry.channel('orders.{id}', () => false)
    expect(registry.authorize('private-orders.1', {})).toBeNull()
    expect(registry.authorize('private-nope.1', {})).toBeNull()
    registry.channel('maybe.{id}', () => null)
    expect(registry.authorize('private-maybe.1', {})).toBeNull()
  })

  it('has() reports whether a pattern matches (prefix-insensitive)', () => {
    const registry = new ChannelRegistry()
    registry.channel('orders.{id}', () => true)
    expect(registry.has('private-orders.5')).toBe(true)
    expect(registry.has('orders.5')).toBe(true)
    expect(registry.has('teams.5')).toBe(false)
  })

  it('channel() returns this for chaining', () => {
    const registry = new ChannelRegistry()
    expect(registry.channel('a', () => true)).toBe(registry)
  })
})

describe('BroadcastManager', () => {
  it('resolves the built-in null and array drivers', () => {
    const manager = new BroadcastManager()
    expect(manager.driver('null')).toBeInstanceOf(NullBroadcaster)
    expect(manager.driver('array')).toBeInstanceOf(BroadcastFake)
  })

  it('uses and reports the default driver', () => {
    const def = new BroadcastManager()
    expect(def.getDefaultDriver()).toBe('null')
    expect(def.driver()).toBeInstanceOf(NullBroadcaster)

    const arrayDefault = new BroadcastManager({ default: 'array' })
    expect(arrayDefault.getDefaultDriver()).toBe('array')
    expect(arrayDefault.driver()).toBeInstanceOf(BroadcastFake)
  })

  it('caches a resolved driver and aliases connection()', () => {
    const manager = new BroadcastManager()
    const first = manager.driver('array')
    expect(manager.driver('array')).toBe(first)
    expect(manager.connection('array')).toBe(first)
  })

  it('extend registers a custom driver and resets the cache', () => {
    const manager = new BroadcastManager()
    const custom = new BroadcastFake()
    expect(manager.extend('custom', () => custom)).toBe(manager)
    expect(manager.driver('custom')).toBe(custom)

    const replacement = new NullBroadcaster()
    manager.extend('custom', () => replacement)
    expect(manager.driver('custom')).toBe(replacement)
  })

  it('throws for an unknown driver', () => {
    const manager = new BroadcastManager()
    expect(() => manager.driver('redis')).toThrow(/Broadcast driver \[redis\] is not defined/)
  })

  it('resolves the log driver only when a sink was supplied', () => {
    const lines: string[] = []
    const withSink = new BroadcastManager({ logSink: (line) => lines.push(line) })
    expect(withSink.driver('log')).toBeInstanceOf(LogBroadcaster)

    const noSink = new BroadcastManager()
    expect(() => noSink.driver('log')).toThrow(/requires a `logSink`/)
  })
})

describe('broadcast()', () => {
  it('drives an event through a broadcaster (channels + name + payload)', async () => {
    const fake = new BroadcastFake()
    await broadcast(new OrderShipped(11), fake)
    const recorded = fake.broadcasts()
    expect(recorded).toHaveLength(1)
    expect(recorded[0]!.channels).toEqual(['private-orders.11'])
    expect(recorded[0]!.event).toBe('order.shipped')
    expect(recorded[0]!.payload).toEqual({ id: 11 })
  })

  it('defaults to a discarding NullBroadcaster when none is given', async () => {
    await expect(broadcast(new BareEvent())).resolves.toBeUndefined()
  })

  it('resolves once an async broadcaster has published', async () => {
    const published: string[] = []
    const asyncBroadcaster = {
      async broadcast(_channels: Channel[], event: string): Promise<void> {
        published.push(event)
      },
    }
    await broadcast(new BareEvent(), asyncBroadcaster)
    expect(published).toEqual(['BareEvent'])
  })
})

describe('package', () => {
  it('exports a VERSION', () => {
    expect(VERSION).toBe('0.1.0')
    expect(typeof VERSION).toBe('string')
  })
})
