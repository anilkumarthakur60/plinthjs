import { describe, expect, it } from 'vitest'

import { ExceptionHandler, HttpException } from './exceptions'
import { Request } from './request'

const jsonReq = (): Request => new Request({ headers: { accept: 'application/json' } })
const htmlReq = (): Request => new Request({ headers: { accept: 'text/html' } })

describe('ExceptionHandler structural status/errors', () => {
  it('renders a carried numeric status with its errors bag as JSON', () => {
    const error = Object.assign(new Error('The given data was invalid.'), {
      status: 422,
      errors: { name: ['The name field is required.'] },
    })
    const res = new ExceptionHandler().render(jsonReq(), error)
    expect(res.status).toBe(422)
    expect(JSON.parse(res.body ?? '{}')).toEqual({
      message: 'The given data was invalid.',
      status: 422,
      errors: { name: ['The name field is required.'] },
    })
  })

  it('renders a carried 403', () => {
    const error = Object.assign(new Error('This action is unauthorized.'), { status: 403 })
    const res = new ExceptionHandler().render(jsonReq(), error)
    expect(res.status).toBe(403)
    expect(JSON.parse(res.body ?? '{}')).toMatchObject({ status: 403 })
  })

  it('falls back to 500 for a plain error', () => {
    const res = new ExceptionHandler().render(jsonReq(), new Error('boom'))
    expect(res.status).toBe(500)
  })

  it('still honours an HttpException status', () => {
    const res = new ExceptionHandler().render(jsonReq(), new HttpException(404, 'Nope'))
    expect(res.status).toBe(404)
  })

  it('omits the errors key when the error carries none', () => {
    const res = new ExceptionHandler().render(jsonReq(), new HttpException(400, 'Bad'))
    expect(JSON.parse(res.body ?? '{}')).not.toHaveProperty('errors')
  })

  it('renders HTML (with the carried status) when JSON is not requested', () => {
    const error = Object.assign(new Error('Invalid'), { status: 422 })
    const res = new ExceptionHandler().render(htmlReq(), error)
    expect(res.status).toBe(422)
    expect(res.body).toContain('<h1>422')
  })
})
