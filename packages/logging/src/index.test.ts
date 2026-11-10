import { describe, expect, it } from 'vitest'

import {
  arrayLogger,
  consoleLogger,
  JsonFormatter,
  LEVEL_SEVERITY,
  Logger,
  LogManager,
  StackHandler,
  VERSION,
} from '.'

describe('@plinthjs/logging barrel', () => {
  it('exports the package version', () => {
    expect(VERSION).toBe('0.1.0')
  })

  it('re-exports the public API', () => {
    expect(typeof Logger).toBe('function')
    expect(typeof LogManager).toBe('function')
    expect(typeof JsonFormatter).toBe('function')
    expect(typeof StackHandler).toBe('function')
    expect(LEVEL_SEVERITY.debug).toBe(100)
  })

  describe('arrayLogger', () => {
    it('returns a logger plus the capturing handler', () => {
      const { logger, handler } = arrayLogger('app', { now: () => 99 })
      logger.info('captured')
      expect(logger.channel).toBe('app')
      expect(handler.records).toHaveLength(1)
      expect(handler.records[0]!.time).toBe(99)
    })

    it('defaults the channel name to "array"', () => {
      const { logger } = arrayLogger()
      expect(logger.channel).toBe('array')
    })
  })

  describe('consoleLogger', () => {
    it('writes through the injected sink with a deterministic time', () => {
      const lines: string[] = []
      const logger = consoleLogger('web', { sink: (line) => lines.push(line), now: () => 0 })
      logger.info('served')
      expect(lines).toEqual(['[1970-01-01T00:00:00.000Z] web.INFO: served'])
    })

    it('honours an injected base context', () => {
      const lines: string[] = []
      const logger = consoleLogger('web', {
        sink: (line) => lines.push(line),
        now: () => 0,
        context: { app: 'plinth' },
      })
      logger.warning('careful')
      expect(lines[0]!).toContain('{"app":"plinth"}')
    })
  })
})
