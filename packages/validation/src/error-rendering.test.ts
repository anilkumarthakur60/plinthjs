import { ExceptionHandler, Request } from '@plinthjs/http'
import { describe, expect, it } from 'vitest'

import { AuthorizationError, FormRequest } from './form-request'
import { ValidationError } from './validator'

import type { RulesMap } from './validator'
import type { Response } from '@plinthjs/http'

const jsonRequest = (body: Record<string, unknown>): Request =>
  new Request({
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

class StoreRequest extends FormRequest {
  rules(): RulesMap {
    return { name: 'required' }
  }
}

class GuardedRequest extends FormRequest {
  override authorize(): boolean {
    return false
  }
  rules(): RulesMap {
    return {}
  }
}

describe('FormRequest errors render through the HTTP ExceptionHandler', () => {
  const handler = new ExceptionHandler()

  it('a failed FormRequest renders as 422 with its error bag', async () => {
    const req = jsonRequest({})
    let res: Response | undefined
    try {
      await new StoreRequest(req).validate()
    } catch (error) {
      res = handler.render(req, error)
    }
    expect(res?.status).toBe(422)
    const body: unknown = JSON.parse(res?.body ?? '{}')
    expect(body).toMatchObject({ status: 422, errors: { name: expect.any(Array) as unknown } })
  })

  it('an unauthorized FormRequest renders as 403', async () => {
    const req = jsonRequest({})
    let res: Response | undefined
    try {
      await new GuardedRequest(req).validate()
    } catch (error) {
      res = handler.render(req, error)
    }
    expect(res?.status).toBe(403)
  })

  it('carries the right status on the error objects', () => {
    expect(new ValidationError({ a: ['x'] }).status).toBe(422)
    expect(new AuthorizationError().status).toBe(403)
  })
})
