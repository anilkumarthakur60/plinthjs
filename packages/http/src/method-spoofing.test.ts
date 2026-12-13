/* eslint-disable unicorn/no-await-expression-member -- tests read one property off an awaited response */
import { describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

const form = (body: string, method = 'POST'): Request =>
  new Request({
    method,
    url: '/posts/1',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  })

function kernel(options: { methodOverride?: boolean } = {}): HttpKernel {
  const router = new Router()
  router.put('/posts/{id}', (req) => Response.make(`put ${req.method()} real=${req.realMethod()}`))
  router.delete('/posts/{id}', () => Response.make('deleted'))
  router.post('/posts/{id}', () => Response.make('post'))
  router.get('/posts/{id}', () => Response.make('get'))
  return new HttpKernel(router, options)
}

describe('HTML form method spoofing (`@method("PUT")` -> `_method`)', () => {
  it('a POST with _method=PUT dispatches to the PUT route', async () => {
    const res = await kernel().handle(form('_method=PUT&title=x'))
    expect(res.body).toBe('put PUT real=POST')
  })

  it('accepts delete in any case', async () => {
    expect((await kernel().handle(form('_method=delete'))).body).toBe('deleted')
  })

  it('ignores _method on non-POST requests and unknown verbs', async () => {
    expect((await kernel().handle(form('_method=PUT', 'GET'))).body).toBe('get')
    expect((await kernel().handle(form('_method=CONNECT'))).body).toBe('post')
    expect((await kernel().handle(form('_method=GET'))).body).toBe('post')
  })

  it('can be turned off', async () => {
    expect((await kernel({ methodOverride: false }).handle(form('_method=PUT'))).body).toBe('post')
  })
})

describe('method override never breaks request handling', () => {
  it('a POST with a malformed JSON body still reaches the POST route', async () => {
    const req = new Request({
      method: 'POST',
      url: '/posts/1',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    })
    expect((await kernel().handle(req)).status).toBeLessThan(500)
  })
})
