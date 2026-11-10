/* eslint-disable unicorn/no-array-callback-reference, unicorn/no-array-method-this-argument -- ExceptionHandler.map(ErrorClass, fn) is the Laravel map(), not Array#map */
import { describe, expect, it } from 'vitest'

import { ExceptionHandler, HttpException } from './exceptions'
import { Request } from './request'

const jsonReq = (): Request => new Request({ url: '/x', headers: { accept: 'application/json' } })

class UpstreamError extends Error {}
class OtherError extends Error {}

describe('ExceptionHandler.map', () => {
  it('renders the mapped exception instead of the original', () => {
    const handler = new ExceptionHandler()
    handler.map(UpstreamError, (error) => new HttpException(503, `mapped: ${error.message}`))
    const res = handler.render(jsonReq(), new UpstreamError('down'))
    expect(res.status).toBe(503)
    expect(JSON.parse(res.body ?? '')).toMatchObject({ message: 'mapped: down' })
  })

  it('reports the mapped exception (ignore lists see the mapped type)', () => {
    const handler = new ExceptionHandler()
    const seen: unknown[] = []
    handler.map(UpstreamError, () => new HttpException(502))
    handler.reportUsing((error) => seen.push(error))
    // HttpException is ignored by default, so the mapped error is never reported.
    handler.report(new UpstreamError('x'))
    expect(seen).toEqual([])
  })

  it('applies the first matching mapping only, leaving other errors untouched', () => {
    const handler = new ExceptionHandler()
    handler.map(UpstreamError, () => new HttpException(503, 'first'))
    handler.map(UpstreamError, () => new HttpException(504, 'second'))
    expect(handler.render(jsonReq(), new UpstreamError('x')).status).toBe(503)
    expect(handler.render(jsonReq(), new OtherError('y')).status).toBe(500)
  })

  it('mapException exposes the mapping (and passes unmapped errors through)', () => {
    const handler = new ExceptionHandler()
    handler.map(UpstreamError, () => 'converted')
    expect(handler.mapException(new UpstreamError('x'))).toBe('converted')
    const untouched = new OtherError('y')
    expect(handler.mapException(untouched)).toBe(untouched)
  })
})

describe('ExceptionHandler.level', () => {
  it('reports at the registered level via the sink context', () => {
    const handler = new ExceptionHandler()
    const levels: unknown[] = []
    handler.level(UpstreamError, 'warning')
    handler.reportUsing((_error, context) => levels.push(context['level']))
    handler.report(new UpstreamError('x'))
    handler.report(new OtherError('y'))
    expect(levels).toEqual(['warning', 'error'])
  })

  it('levelFor falls back to error and honors instanceof on subclasses', () => {
    class ChildError extends UpstreamError {}
    const handler = new ExceptionHandler().level(UpstreamError, 'critical')
    expect(handler.levelFor(new ChildError('x'))).toBe('critical')
    expect(handler.levelFor(new OtherError('y'))).toBe('error')
  })
})

describe('ExceptionHandler.dontFlash', () => {
  it('ships the Laravel defaults', () => {
    expect(new ExceptionHandler().getDontFlash()).toEqual([
      'current_password',
      'password',
      'password_confirmation',
    ])
  })

  it('replaces the list and returns copies', () => {
    const handler = new ExceptionHandler().dontFlash(['secret', 'token'])
    const list = handler.getDontFlash()
    expect(list).toEqual(['secret', 'token'])
    list.push('mutated')
    expect(handler.getDontFlash()).toEqual(['secret', 'token'])
  })
})

describe('ExceptionHandler — validation failures', () => {
  /** A structural validation error: a 422 carrying a field→messages bag (no @plinthjs/http import). */
  class FakeValidationError extends Error {
    readonly status = 422
    readonly errors = { email: ['The email field is required.'] }
  }

  it('redirects a browser back to the referer with errors and old input flashed', () => {
    const handler = new ExceptionHandler()
    const req = new Request({
      method: 'POST',
      url: '/login',
      headers: { referer: '/login', 'content-type': 'application/x-www-form-urlencoded' },
      body: 'email=&password=secret&remember=on',
    })
    const res = handler.render(req, new FakeValidationError())
    expect(res.status).toBe(302)
    expect(res.headers['Location']).toBe('/login')
    const flashes = res.flashes()
    expect(flashes['errors']).toEqual({ email: ['The email field is required.'] })
    // Old input is flashed for repopulation, minus the never-flash keys.
    expect(flashes['input']).toEqual({ email: '', remember: 'on' })
  })

  it('falls back to / when there is no referer', () => {
    const handler = new ExceptionHandler()
    const res = handler.render(
      new Request({ method: 'POST', url: '/login' }),
      new FakeValidationError(),
    )
    expect(res.headers['Location']).toBe('/')
  })

  it('still returns 422 JSON with the errors bag for API clients', () => {
    const handler = new ExceptionHandler()
    const req = new Request({ url: '/api/x', headers: { accept: 'application/json' } })
    const res = handler.render(req, new FakeValidationError())
    expect(res.status).toBe(422)
    expect(JSON.parse(res.body ?? '')).toMatchObject({
      errors: { email: ['The email field is required.'] },
    })
  })
})
