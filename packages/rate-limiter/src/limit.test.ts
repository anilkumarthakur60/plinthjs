import { describe, expect, it } from 'vitest'

import { Limit } from './limit'

describe('Limit', () => {
  describe('constructor', () => {
    it('stores maxAttempts and decaySeconds', () => {
      const limit = new Limit(5, 120)
      expect(limit.maxAttempts).toBe(5)
      expect(limit.decaySeconds).toBe(120)
    })

    it('defaults decaySeconds to 60 (one minute)', () => {
      const limit = new Limit(10)
      expect(limit.decaySeconds).toBe(60)
    })
  })

  describe('perMinute', () => {
    it('builds a 60-second window with the given attempts', () => {
      const limit = Limit.perMinute(30)
      expect(limit.maxAttempts).toBe(30)
      expect(limit.decaySeconds).toBe(60)
    })
  })

  describe('perMinutes', () => {
    it('scales the window by the minute count', () => {
      const limit = Limit.perMinutes(5, 100)
      expect(limit.maxAttempts).toBe(100)
      expect(limit.decaySeconds).toBe(300)
    })
  })

  describe('perHour', () => {
    it('builds a 3600-second window by default', () => {
      const limit = Limit.perHour(1000)
      expect(limit.maxAttempts).toBe(1000)
      expect(limit.decaySeconds).toBe(3600)
    })

    it('scales the window by the hour count', () => {
      const limit = Limit.perHour(1000, 3)
      expect(limit.decaySeconds).toBe(10_800)
    })
  })

  describe('perDay', () => {
    it('builds an 86400-second window by default', () => {
      const limit = Limit.perDay(5000)
      expect(limit.maxAttempts).toBe(5000)
      expect(limit.decaySeconds).toBe(86_400)
    })

    it('scales the window by the day count', () => {
      const limit = Limit.perDay(5000, 2)
      expect(limit.decaySeconds).toBe(172_800)
    })
  })

  describe('none', () => {
    it('allows an infinite number of attempts', () => {
      const limit = Limit.none()
      expect(limit.maxAttempts).toBe(Number.POSITIVE_INFINITY)
    })

    it('still carries a finite decay window', () => {
      expect(Limit.none().decaySeconds).toBe(60)
    })
  })
})
