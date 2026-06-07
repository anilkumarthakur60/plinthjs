import { describe, expect, it } from 'vitest'

import { Response } from './response'

describe('Response', () => {
  describe('allow', () => {
    it('is allowed and not denied', () => {
      const response = Response.allow()
      expect(response.allowed()).toBe(true)
      expect(response.denied()).toBe(false)
    })

    it('has a null message and code by default', () => {
      const response = Response.allow()
      expect(response.message()).toBeNull()
      expect(response.code()).toBeNull()
    })

    it('preserves a message when given', () => {
      const response = Response.allow('Welcome aboard.')
      expect(response.allowed()).toBe(true)
      expect(response.message()).toBe('Welcome aboard.')
    })
  })

  describe('deny', () => {
    it('is denied and not allowed', () => {
      const response = Response.deny()
      expect(response.denied()).toBe(true)
      expect(response.allowed()).toBe(false)
    })

    it('preserves a message', () => {
      const response = Response.deny('Nope.')
      expect(response.message()).toBe('Nope.')
    })

    it('preserves a string code', () => {
      const response = Response.deny('Nope.', 'NOT_OWNER')
      expect(response.code()).toBe('NOT_OWNER')
    })

    it('preserves a numeric code', () => {
      const response = Response.deny('Nope.', 403)
      expect(response.code()).toBe(403)
    })

    it('has a null message and code by default', () => {
      const response = Response.deny()
      expect(response.message()).toBeNull()
      expect(response.code()).toBeNull()
    })
  })
})
