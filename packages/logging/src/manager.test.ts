import { describe, expect, it } from 'vitest'

import { ArrayHandler } from './handler'
import { LogManager } from './manager'

/** A controllable fake clock so record timestamps are deterministic. */
function fakeClock(start = 1000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

describe('LogManager', () => {
  describe('channels', () => {
    it('resolves a configured channel to a logger', () => {
      const handler = new ArrayHandler()
      const manager = new LogManager({ channels: { single: () => [handler] } })
      const logger = manager.channel('single')
      expect(logger.channel).toBe('single')
      logger.info('hi')
      expect(handler.records).toHaveLength(1)
    })

    it('caches a channel so the factory runs once', () => {
      let built = 0
      const manager = new LogManager({
        channels: {
          single: () => {
            built++
            return [new ArrayHandler()]
          },
        },
      })
      const a = manager.channel('single')
      const b = manager.channel('single')
      expect(a).toBe(b)
      expect(built).toBe(1)
    })

    it('throws for an unknown channel', () => {
      const manager = new LogManager()
      expect(() => manager.channel('ghost')).toThrow(/Log channel \[ghost\] is not defined/)
    })

    it('forwards the injected clock to resolved loggers', () => {
      const clock = fakeClock(7777)
      const handler = new ArrayHandler()
      const manager = new LogManager({ now: clock.now, channels: { single: () => [handler] } })
      manager.channel('single').info('timed')
      expect(handler.records[0]!.time).toBe(7777)
    })
  })

  describe('default channel', () => {
    it('defaults to "stack" when not configured', () => {
      const manager = new LogManager()
      expect(manager.getDefaultChannel()).toBe('stack')
    })

    it('resolves the default channel when channel() is called with no name', () => {
      const handler = new ArrayHandler()
      const manager = new LogManager({ default: 'app', channels: { app: () => [handler] } })
      expect(manager.getDefaultChannel()).toBe('app')
      const logger = manager.channel()
      expect(logger.channel).toBe('app')
      logger.info('default')
      expect(handler.records).toHaveLength(1)
    })
  })

  describe('extend', () => {
    it('registers a channel after construction', () => {
      const handler = new ArrayHandler()
      const manager = new LogManager()
      manager.extend('late', () => [handler])
      manager.channel('late').info('registered')
      expect(handler.records).toHaveLength(1)
    })

    it('replacing a channel invalidates the cached logger', () => {
      const first = new ArrayHandler()
      const second = new ArrayHandler()
      const manager = new LogManager({ channels: { c: () => [first] } })
      manager.channel('c')
      manager.extend('c', () => [second])
      manager.channel('c').info('fresh')
      expect(first.records).toHaveLength(0)
      expect(second.records).toHaveLength(1)
    })
  })

  describe('build', () => {
    it('creates an on-the-fly logger from explicit handlers', () => {
      const handler = new ArrayHandler()
      const manager = new LogManager()
      const logger = manager.build('adhoc', [handler])
      expect(logger.channel).toBe('adhoc')
      logger.info('built')
      expect(handler.records).toHaveLength(1)
    })

    it('caches the built logger under its name', () => {
      const handler = new ArrayHandler()
      const manager = new LogManager()
      const built = manager.build('adhoc', [handler])
      expect(manager.channel('adhoc')).toBe(built)
    })

    it('forwards the injected clock to a built logger', () => {
      const clock = fakeClock(123)
      const handler = new ArrayHandler()
      const manager = new LogManager({ now: clock.now })
      manager.build('adhoc', [handler]).info('built')
      expect(handler.records[0]!.time).toBe(123)
    })
  })

  describe('stack', () => {
    it('combines the handlers of several channels', () => {
      const a = new ArrayHandler()
      const b = new ArrayHandler()
      const manager = new LogManager({
        channels: { alpha: () => [a], beta: () => [b] },
      })
      const stacked = manager.stack(['alpha', 'beta'])
      stacked.info('broadcast')
      expect(a.records).toHaveLength(1)
      expect(b.records).toHaveLength(1)
    })

    it('names the combined logger "stack" by default', () => {
      const manager = new LogManager({ channels: { alpha: () => [new ArrayHandler()] } })
      expect(manager.stack(['alpha']).channel).toBe('stack')
    })

    it('accepts a custom stack name', () => {
      const manager = new LogManager({ channels: { alpha: () => [new ArrayHandler()] } })
      expect(manager.stack(['alpha'], 'emergency-stack').channel).toBe('emergency-stack')
    })

    it('respects each channel handler threshold within the stack', () => {
      const everything = new ArrayHandler('debug')
      const errorsOnly = new ArrayHandler('error')
      const manager = new LogManager({
        channels: { all: () => [everything], errs: () => [errorsOnly] },
      })
      const stacked = manager.stack(['all', 'errs'])
      stacked.info('quiet')
      stacked.error('loud')
      expect(everything.records.map((r) => r.message)).toEqual(['quiet', 'loud'])
      expect(errorsOnly.records.map((r) => r.message)).toEqual(['loud'])
    })

    it('forwards the injected clock to the stacked logger', () => {
      const clock = fakeClock(555)
      const handler = new ArrayHandler()
      const manager = new LogManager({ now: clock.now, channels: { alpha: () => [handler] } })
      manager.stack(['alpha']).info('stacked')
      expect(handler.records[0]!.time).toBe(555)
    })

    it('applies the shared context to a stacked logger', () => {
      const handler = new ArrayHandler()
      const manager = new LogManager({ channels: { alpha: () => [handler] } })
      manager.shareContext({ env: 'prod' })
      manager.stack(['alpha']).info('stacked')
      expect(handler.records.at(-1)!.context).toEqual({ env: 'prod' })
    })
  })

  describe('shareContext', () => {
    it('shares context into channels resolved after the call', () => {
      const handler = new ArrayHandler()
      const manager = new LogManager({ channels: { single: () => [handler] } })
      manager.shareContext({ requestId: 'abc' })
      manager.channel('single').info('hi')
      expect(handler.records[0]!.context).toEqual({ requestId: 'abc' })
    })

    it('shares context into channels resolved before the call', () => {
      const handler = new ArrayHandler()
      const manager = new LogManager({ channels: { single: () => [handler] } })
      const logger = manager.channel('single')
      manager.shareContext({ requestId: 'abc' })
      logger.info('hi')
      expect(handler.records[0]!.context).toEqual({ requestId: 'abc' })
    })

    it('shares the same context across every channel', () => {
      const a = new ArrayHandler()
      const b = new ArrayHandler()
      const manager = new LogManager({ channels: { alpha: () => [a], beta: () => [b] } })
      manager.shareContext({ trace: 't1' })
      manager.channel('alpha').info('one')
      manager.channel('beta').info('two')
      expect(a.records[0]!.context).toEqual({ trace: 't1' })
      expect(b.records[0]!.context).toEqual({ trace: 't1' })
    })

    it('applies shared context to a built logger', () => {
      const handler = new ArrayHandler()
      const manager = new LogManager()
      manager.shareContext({ app: 'plinth' })
      manager.build('adhoc', [handler]).info('built')
      expect(handler.records[0]!.context).toEqual({ app: 'plinth' })
    })

    it('merges successive calls and returns the manager for chaining', () => {
      const handler = new ArrayHandler()
      const manager = new LogManager({ channels: { single: () => [handler] } })
      expect(manager.shareContext({ a: 1 })).toBe(manager)
      manager.shareContext({ b: 2 })
      manager.channel('single').info('merged')
      expect(handler.records[0]!.context).toEqual({ a: 1, b: 2 })
    })

    it('exposes a snapshot of the shared context', () => {
      const manager = new LogManager()
      manager.shareContext({ a: 1 })
      const snapshot = manager.sharedChannelContext()
      expect(snapshot).toEqual({ a: 1 })
      snapshot['b'] = 2
      expect(manager.sharedChannelContext()).toEqual({ a: 1 })
    })
  })

  describe('flushSharedContext', () => {
    it('clears the shared context for later channels', () => {
      const handler = new ArrayHandler()
      const manager = new LogManager({ channels: { single: () => [handler] } })
      manager.shareContext({ requestId: 'abc' })
      manager.flushSharedContext()
      manager.channel('single').info('clean')
      expect(handler.records[0]!.context).toEqual({})
    })

    it('flushes the shared context from already-resolved loggers', () => {
      const handler = new ArrayHandler()
      const manager = new LogManager({ channels: { single: () => [handler] } })
      const logger = manager.channel('single')
      manager.shareContext({ requestId: 'abc' })
      manager.flushSharedContext()
      logger.info('clean')
      expect(handler.records[0]!.context).toEqual({})
      expect(manager.sharedChannelContext()).toEqual({})
    })

    it('returns the manager for chaining', () => {
      const manager = new LogManager()
      expect(manager.flushSharedContext()).toBe(manager)
    })
  })
})
