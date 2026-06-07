import { describe, expect, it } from 'vitest'

import { ArrayHandler } from './handler'
import { LOG_LEVELS } from './level'
import { Logger } from './logger'

import type { LogLevel } from './level'

/** A controllable fake clock so record timestamps are deterministic. `at` is mutated by tests. */
function fakeClock(start = 1000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

/** A logger on `test` whose sole handler is an ArrayHandler, returned for assertions. */
function makeLogger(now?: () => number): { logger: Logger; handler: ArrayHandler } {
  const handler = new ArrayHandler()
  const logger = new Logger('test', [handler], now === undefined ? {} : { now })
  return { logger, handler }
}

describe('Logger', () => {
  it('stamps the channel name onto records', () => {
    const handler = new ArrayHandler()
    const logger = new Logger('billing', [handler])
    expect(logger.channel).toBe('billing')
    logger.info('charged')
    expect(handler.records[0]!.channel).toBe('billing')
  })

  it('stamps the time from the injected clock', () => {
    const clock = fakeClock(5000)
    const { logger, handler } = makeLogger(clock.now)
    logger.info('first')
    clock.at = 9000
    logger.info('second')
    expect(handler.records.map((r) => r.time)).toEqual([5000, 9000])
  })

  describe('level methods', () => {
    const methods: LogLevel[] = [...LOG_LEVELS]

    for (const level of methods) {
      it(`${level}() logs at ${level}`, () => {
        const { logger, handler } = makeLogger()
        logger[level]('msg')
        expect(handler.records).toHaveLength(1)
        expect(handler.records[0]!.level).toBe(level)
        expect(handler.records[0]!.message).toBe('msg')
      })
    }

    it('log() takes an explicit level', () => {
      const { logger, handler } = makeLogger()
      logger.log('critical', 'down')
      expect(handler.records[0]!.level).toBe('critical')
    })

    it('forwards per-call context', () => {
      const { logger, handler } = makeLogger()
      logger.error('failed', { code: 500 })
      expect(handler.records[0]!.context).toEqual({ code: 500 })
    })

    it('defaults context to an empty object', () => {
      const { logger, handler } = makeLogger()
      logger.info('plain')
      expect(handler.records[0]!.context).toEqual({})
    })
  })

  describe('fan-out and handlers', () => {
    it('fans a record out to every handler in order', () => {
      const a = new ArrayHandler()
      const b = new ArrayHandler()
      const logger = new Logger('test', [a, b])
      logger.info('shared')
      expect(a.records).toHaveLength(1)
      expect(b.records).toHaveLength(1)
    })

    it('only records that pass a handler threshold reach it', () => {
      const all = new ArrayHandler('debug')
      const errorsOnly = new ArrayHandler('error')
      const logger = new Logger('test', [all, errorsOnly])
      logger.info('quiet')
      logger.error('loud')
      expect(all.records.map((r) => r.message)).toEqual(['quiet', 'loud'])
      expect(errorsOnly.records.map((r) => r.message)).toEqual(['loud'])
    })

    it('pushHandler adds a handler that sees later records', () => {
      const first = new ArrayHandler()
      const logger = new Logger('test', [first])
      logger.info('before')
      const second = new ArrayHandler()
      logger.pushHandler(second)
      logger.info('after')
      expect(first.records.map((r) => r.message)).toEqual(['before', 'after'])
      expect(second.records.map((r) => r.message)).toEqual(['after'])
    })

    it('getHandlers returns a snapshot copy', () => {
      const handler = new ArrayHandler()
      const logger = new Logger('test', [handler])
      const snapshot = logger.getHandlers()
      expect(snapshot).toEqual([handler])
      snapshot.push(new ArrayHandler())
      expect(logger.getHandlers()).toHaveLength(1)
    })
  })

  describe('withContext', () => {
    it('merges shared context into every record', () => {
      const { logger, handler } = makeLogger()
      const scoped = logger.withContext({ requestId: 'abc' })
      scoped.info('one')
      scoped.error('two', { code: 1 })
      expect(handler.records[0]!.context).toEqual({ requestId: 'abc' })
      expect(handler.records[1]!.context).toEqual({ requestId: 'abc', code: 1 })
    })

    it('lets per-call context override shared keys', () => {
      const { logger, handler } = makeLogger()
      const scoped = logger.withContext({ tenant: 'default' })
      scoped.info('switch', { tenant: 'acme' })
      expect(handler.records[0]!.context).toEqual({ tenant: 'acme' })
    })

    it('does not mutate the original logger', () => {
      const { logger, handler } = makeLogger()
      logger.withContext({ scoped: true })
      logger.info('bare')
      expect(handler.records[0]!.context).toEqual({})
    })

    it('shares handlers so the scoped logger writes to the same place', () => {
      const { logger, handler } = makeLogger()
      const scoped = logger.withContext({ a: 1 })
      scoped.info('via scoped')
      expect(handler.records).toHaveLength(1)
    })

    it('layers nested withContext calls', () => {
      const { logger, handler } = makeLogger()
      const scoped = logger.withContext({ a: 1 }).withContext({ b: 2 })
      scoped.info('nested')
      expect(handler.records[0]!.context).toEqual({ a: 1, b: 2 })
    })

    it('preserves the injected clock in the scoped logger', () => {
      const clock = fakeClock(42)
      const { logger, handler } = makeLogger(clock.now)
      logger.withContext({ a: 1 }).info('timed')
      expect(handler.records[0]!.time).toBe(42)
    })
  })

  describe('shareContext', () => {
    it('mutates the logger so every later record carries the context', () => {
      const { logger, handler } = makeLogger()
      logger.shareContext({ requestId: 'abc' })
      logger.info('one')
      logger.error('two', { code: 1 })
      expect(handler.records[0]!.context).toEqual({ requestId: 'abc' })
      expect(handler.records[1]!.context).toEqual({ requestId: 'abc', code: 1 })
    })

    it('returns the same logger for chaining', () => {
      const { logger } = makeLogger()
      expect(logger.shareContext({ a: 1 })).toBe(logger)
    })

    it('merges successive calls, later keys winning', () => {
      const { logger, handler } = makeLogger()
      logger.shareContext({ a: 1, b: 1 })
      logger.shareContext({ b: 2, c: 3 })
      logger.info('merged')
      expect(handler.records[0]!.context).toEqual({ a: 1, b: 2, c: 3 })
    })

    it('lets per-call context override shared keys', () => {
      const { logger, handler } = makeLogger()
      logger.shareContext({ tenant: 'default' })
      logger.info('switch', { tenant: 'acme' })
      expect(handler.records[0]!.context).toEqual({ tenant: 'acme' })
    })

    it('does not retroactively change already-emitted records', () => {
      const { logger, handler } = makeLogger()
      logger.info('before')
      logger.shareContext({ added: true })
      expect(handler.records[0]!.context).toEqual({})
    })
  })

  describe('flushSharedContext', () => {
    it('drops the shared context from later records', () => {
      const { logger, handler } = makeLogger()
      logger.shareContext({ requestId: 'abc' })
      logger.flushSharedContext()
      logger.info('clean')
      expect(handler.records[0]!.context).toEqual({})
    })

    it('returns the same logger for chaining', () => {
      const { logger } = makeLogger()
      expect(logger.flushSharedContext()).toBe(logger)
    })

    it('leaves per-call context intact', () => {
      const { logger, handler } = makeLogger()
      logger.shareContext({ a: 1 }).flushSharedContext()
      logger.info('still here', { b: 2 })
      expect(handler.records[0]!.context).toEqual({ b: 2 })
    })
  })
})
