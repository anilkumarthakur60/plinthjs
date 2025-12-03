import { describe, expect, it } from 'vitest'
import { ArrayHandler } from './handler'
import { LogManager } from './manager'

/** A controllable fake clock so record timestamps are deterministic. */
function fakeClock(start = 1_000): { now: () => number; at: number } {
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
      const clock = fakeClock(7_777)
      const handler = new ArrayHandler()
      const manager = new LogManager({ now: clock.now, channels: { single: () => [handler] } })
      manager.channel('single').info('timed')
      expect(handler.records[0]!.time).toBe(7_777)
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
  })
})
