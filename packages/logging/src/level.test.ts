import { describe, expect, it } from 'vitest'

import { isLogLevel, LEVEL_SEVERITY, LOG_LEVELS, meetsThreshold, severityOf } from './level'

import type { LogLevel } from './level'

describe('log levels', () => {
  it('lists the eight PSR-3 levels in ascending severity', () => {
    expect(LOG_LEVELS).toEqual([
      'debug',
      'info',
      'notice',
      'warning',
      'error',
      'critical',
      'alert',
      'emergency',
    ])
  })

  it('assigns a strictly increasing severity to each level', () => {
    const severities = LOG_LEVELS.map((level) => LEVEL_SEVERITY[level])
    for (let i = 1; i < severities.length; i++) {
      expect(severities[i]!).toBeGreaterThan(severities[i - 1]!)
    }
  })

  it('exposes severityOf matching the map', () => {
    for (const level of LOG_LEVELS) {
      expect(severityOf(level)).toBe(LEVEL_SEVERITY[level])
    }
    expect(severityOf('debug')).toBe(100)
    expect(severityOf('emergency')).toBe(600)
  })

  describe('meetsThreshold', () => {
    it('passes a level at or above the threshold', () => {
      expect(meetsThreshold('error', 'warning')).toBe(true)
      expect(meetsThreshold('warning', 'warning')).toBe(true)
      expect(meetsThreshold('emergency', 'debug')).toBe(true)
    })

    it('rejects a level below the threshold', () => {
      expect(meetsThreshold('info', 'warning')).toBe(false)
      expect(meetsThreshold('debug', 'info')).toBe(false)
    })

    it('treats debug as the floor and emergency as the ceiling', () => {
      for (const level of LOG_LEVELS) {
        expect(meetsThreshold(level, 'debug')).toBe(true)
      }
      for (const level of LOG_LEVELS) {
        const expected = level === 'emergency'
        expect(meetsThreshold(level, 'emergency')).toBe(expected)
      }
    })
  })

  describe('isLogLevel', () => {
    it('accepts each real level', () => {
      for (const level of LOG_LEVELS) {
        expect(isLogLevel(level)).toBe(true)
      }
    })

    it('rejects non-levels', () => {
      expect(isLogLevel('verbose')).toBe(false)
      expect(isLogLevel('')).toBe(false)
      expect(isLogLevel()).toBe(false)
      expect(isLogLevel(300)).toBe(false)
      expect(isLogLevel(null)).toBe(false)
    })

    it('narrows the type for downstream use', () => {
      const value: unknown = 'critical'
      if (isLogLevel(value)) {
        const level: LogLevel = value
        expect(severityOf(level)).toBe(500)
      } else {
        throw new Error('expected critical to be a log level')
      }
    })
  })
})
