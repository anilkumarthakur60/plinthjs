import { describe, expect, it } from 'vitest'

import { AuthorizationError } from './authorization-error'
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

  describe('authorize', () => {
    it('returns the same response when allowed', () => {
      const response = Response.allow('ok')
      expect(response.authorize()).toBe(response)
    })

    it('throws an AuthorizationError when denied', () => {
      expect(() => Response.deny('nope').authorize()).toThrow(AuthorizationError)
    })

    it('carries the denying message, code, and 403 status on the error', () => {
      const response = Response.deny('not yours', 'NOT_OWNER')
      try {
        response.authorize()
        expect.unreachable('authorize should have thrown')
      } catch (error) {
        expect(error).toBeInstanceOf(AuthorizationError)
        const authError = error as AuthorizationError
        expect(authError.message).toBe('not yours')
        expect(authError.code).toBe('NOT_OWNER')
        expect(authError.status).toBe(403)
        expect(authError.response).toBe(response)
      }
    })

    it('uses a default message when the denial has none', () => {
      try {
        Response.deny().authorize()
        expect.unreachable('authorize should have thrown')
      } catch (error) {
        expect((error as AuthorizationError).message).toBe('This action is unauthorized.')
      }
    })
  })
})
