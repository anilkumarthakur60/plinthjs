import { describe, expect, it } from 'vitest'

import { AuthorizationError } from './authorization-error'
import { Response } from './response'

describe('AuthorizationError', () => {
  it('is an Error subclass with the right name', () => {
    const error = new AuthorizationError(Response.deny())
    expect(error).toBeInstanceOf(Error)
    expect(error).toBeInstanceOf(AuthorizationError)
    expect(error.name).toBe('AuthorizationError')
  })

  it('renders as a 403 for @plinthjs/http', () => {
    const error = new AuthorizationError(Response.deny())
    expect(error.status).toBe(403)
  })

  it('uses the response message and code', () => {
    const response = Response.deny('not yours', 'NOT_OWNER')
    const error = new AuthorizationError(response)
    expect(error.message).toBe('not yours')
    expect(error.code).toBe('NOT_OWNER')
    expect(error.response).toBe(response)
  })

  it('falls back to a default message and null code', () => {
    const error = new AuthorizationError(Response.deny())
    expect(error.message).toBe('This action is unauthorized.')
    expect(error.code).toBeNull()
  })
})
