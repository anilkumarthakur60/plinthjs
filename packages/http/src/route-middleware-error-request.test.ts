import { describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

import type { Middleware } from './middleware'

const forceJson: Middleware = (request, next) =>
  next(request.withHeader('accept', 'application/json'))

/** Something that renders as a 422 with a message, like a validation failure. */
class Unprocessable extends Error {
  readonly status = 422
}

const reject: Middleware = () => {
  throw new Unprocessable('nope')
}

describe('errors render against the request route middleware passed on', () => {
  it('a group-level forceJson makes an action error render as JSON', async () => {
    const router = new Router()
    router.group({ prefix: '/api', middleware: [forceJson] }, (r) => {
      r.get('/boom', () => {
        throw new Unprocessable('bad input')
      })
    })
    const res = await new HttpKernel(router).handle(
      new Request({ method: 'GET', url: '/api/boom' }),
    )
    expect(res.status).toBe(422)
    expect(res.headers['Content-Type'] ?? res.headers['content-type']).toMatch(/json/)
  })

  it('an error thrown by a later route middleware also renders as JSON', async () => {
    const router = new Router()
    router.get('/api/guarded', () => Response.make('ok')).middleware(forceJson, reject)
    const res = await new HttpKernel(router).handle(
      new Request({ method: 'GET', url: '/api/guarded' }),
    )
    expect(res.headers['Content-Type'] ?? res.headers['content-type']).toMatch(/json/)
  })

  it('without forceJson a browser request still gets HTML', async () => {
    const router = new Router()
    router.get('/boom', () => {
      throw new Unprocessable('bad input')
    })
    const res = await new HttpKernel(router).handle(
      new Request({ method: 'GET', url: '/boom', headers: { accept: 'text/html' } }),
    )
    expect(res.headers['Content-Type'] ?? res.headers['content-type']).toMatch(/html/)
  })
})
