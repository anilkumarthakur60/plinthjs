import { Container } from '@plinthjs/core'
import { describe, expect, it, vi } from 'vitest'

import { HttpKernel } from './kernel'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

import type { Middleware, TerminableMiddleware } from './middleware'

const get = (url: string): Request => new Request({ method: 'GET', url })
const block: Middleware = () => Promise.resolve(Response.make('blocked', 403))
// A middleware that invokes its inner chain twice; a cached pipeline must behave identically.
const retry: Middleware = async (req, next) => {
  await next(req)
  return next(req)
}

describe('HttpKernel — dispatch', () => {
  it('runs a closure route and returns its response', async () => {
    const router = new Router()
    router.get('/ping', () => Response.json({ pong: true }))
    const kernel = new HttpKernel(router)
    const res = await kernel.handle(get('/ping'))
    expect(res.status).toBe(200)
    expect(res.body).toBe('{"pong":true}')
  })

  it('passes route parameters through on the request', async () => {
    const router = new Router()
    router.get('/users/{id}', (req) => Response.make(req.param('id') ?? ''))
    const kernel = new HttpKernel(router)
    const res = await kernel.handle(get('/users/77'))
    expect(res.body).toBe('77')
  })

  it('resolves a controller action via the container', async () => {
    class UserController {
      show(req: Request): Response {
        return Response.json({ id: req.param('id') })
      }
    }
    const container = new Container()
    const router = new Router()
    router.get('/users/{id}', [UserController, 'show'])
    const kernel = new HttpKernel(router, { container })
    const res = await kernel.handle(get('/users/5'))
    expect(res.body).toBe('{"id":"5"}')
  })

  it('throws when a controller action is not callable', async () => {
    class NoActions {
      ping(): string {
        return 'pong'
      }
    }
    const router = new Router()
    router.get('/x', [NoActions, 'missing'])
    const kernel = new HttpKernel(router, { container: new Container() })
    const res = await kernel.handle(get('/x'))
    // rendered by the exception handler as a 500
    expect(res.status).toBe(500)
  })
})

describe('HttpKernel — middleware', () => {
  it('runs global then route middleware around the handler, outermost first', async () => {
    const log: string[] = []
    const tag =
      (name: string): Middleware =>
      async (req, next) => {
        log.push(`${name}:before`)
        const res = await next(req)
        log.push(`${name}:after`)
        return res
      }
    const router = new Router()
    router.get('/x', () => {
      log.push('handler')
      return Response.make('ok')
    })
    const match = router.match('GET', '/x')
    if (match.type === 'matched') match.route.middleware(tag('route'))
    const kernel = new HttpKernel(router, { middleware: [tag('global')] })
    await kernel.handle(get('/x'))
    expect(log).toEqual(['global:before', 'route:before', 'handler', 'route:after', 'global:after'])
  })

  it('short-circuits when middleware returns without calling next', async () => {
    let reached = false
    const router = new Router()
    router.get('/x', () => {
      reached = true
      return Response.make('ok')
    })
    const kernel = new HttpKernel(router, { middleware: [block] })
    const res = await kernel.handle(get('/x'))
    expect(res.status).toBe(403)
    expect(reached).toBe(false)
  })

  it('runs terminable middleware after the response is produced', async () => {
    const terminate = vi.fn()
    const mw: TerminableMiddleware = { handle: (req, next) => next(req), terminate }
    const router = new Router()
    router.get('/x', () => Response.make('ok'))
    const kernel = new HttpKernel(router, { middleware: [mw] })
    const res = await kernel.handle(get('/x'))
    expect(terminate).toHaveBeenCalledExactlyOnceWith(expect.any(Request), res)
  })
})

describe('HttpKernel — errors', () => {
  it('renders a 404 for an unmatched route', async () => {
    const kernel = new HttpKernel(new Router())
    const res = await kernel.handle(get('/missing'))
    expect(res.status).toBe(404)
  })

  it('renders a 405 with an Allow header for a method mismatch', async () => {
    const router = new Router()
    router.get('/users', () => Response.make('ok'))
    const kernel = new HttpKernel(router)
    const res = await kernel.handle(new Request({ method: 'POST', url: '/users' }))
    expect(res.status).toBe(405)
    expect(res.headers['Allow']).toContain('GET')
  })

  it('renders a thrown HttpException-free error as a 500', async () => {
    const router = new Router()
    router.get('/boom', () => {
      throw new Error('kaboom')
    })
    const kernel = new HttpKernel(router)
    const res = await kernel.handle(get('/boom'))
    expect(res.status).toBe(500)
  })

  it('negotiates a JSON error body when the client wants JSON', async () => {
    const router = new Router()
    const kernel = new HttpKernel(router)
    const res = await kernel.handle(
      new Request({ method: 'GET', url: '/missing', headers: { accept: 'application/json' } }),
    )
    expect(res.headers['Content-Type']).toContain('application/json')
    expect(JSON.parse(res.body ?? '{}')).toMatchObject({ status: 404 })
  })
})

describe('HttpKernel — result coercion', () => {
  it('wraps a returned string as HTML', async () => {
    const router = new Router()
    router.get('/x', () => 'hello')
    const res = await new HttpKernel(router).handle(get('/x'))
    expect(res.headers['Content-Type']).toContain('text/html')
    expect(res.body).toBe('hello')
  })

  it('wraps a returned object as JSON', async () => {
    const router = new Router()
    router.get('/x', () => ({ a: 1 }))
    const res = await new HttpKernel(router).handle(get('/x'))
    expect(res.headers['Content-Type']).toContain('application/json')
    expect(res.body).toBe('{"a":1}')
  })

  it('treats a nullish return as 204 No Content', async () => {
    const router = new Router()
    router.get('/x', () => null)
    const res = await new HttpKernel(router).handle(get('/x'))
    expect(res.status).toBe(204)
    expect(res.body).toBeNull()
  })

  it('strips the body for a HEAD request', async () => {
    const router = new Router()
    router.get('/x', () => Response.html('<p>hi</p>'))
    const res = await new HttpKernel(router).handle(new Request({ method: 'HEAD', url: '/x' }))
    expect(res.status).toBe(200)
    expect(res.body).toBeNull()
  })
})

describe('HttpKernel — route pipeline caching', () => {
  it('reuses the composed pipeline across dispatches without leaking state', async () => {
    const log: string[] = []
    const mw: Middleware = (req, next) => {
      log.push('mw')
      return next(req)
    }
    const router = new Router()
    router.get('/x', () => Response.make('ok')).middleware(mw, mw)
    const kernel = new HttpKernel(router)
    await kernel.handle(get('/x'))
    await kernel.handle(get('/x'))
    expect(log).toEqual(['mw', 'mw', 'mw', 'mw'])
  })

  it('picks up middleware appended to a route after a prior dispatch', async () => {
    const log: string[] = []
    const tag =
      (name: string): Middleware =>
      (req, next) => {
        log.push(name)
        return next(req)
      }
    const router = new Router()
    const route = router.get('/x', () => Response.make('ok')).middleware(tag('first'))
    const kernel = new HttpKernel(router)
    await kernel.handle(get('/x'))
    route.middleware(tag('second'))
    await kernel.handle(get('/x'))
    expect(log).toEqual(['first', 'first', 'second'])
  })

  it('re-resolves a string alias re-registered between dispatches', async () => {
    const log: string[] = []
    const tag =
      (name: string): Middleware =>
      (req, next) => {
        log.push(name)
        return next(req)
      }
    const router = new Router()
    router.aliasMiddleware('auth', tag('v1'))
    router.get('/x', () => Response.make('ok')).middleware('auth')
    const kernel = new HttpKernel(router)
    await kernel.handle(get('/x'))
    router.aliasMiddleware('auth', tag('v2'))
    await kernel.handle(get('/x'))
    expect(log).toEqual(['v1', 'v2'])
  })

  it('runs a cached route pipeline inner chain twice when middleware calls next twice', async () => {
    let handlerRuns = 0
    const router = new Router()
    router
      .get('/x', () => {
        handlerRuns += 1
        return Response.make('ok')
      })
      .middleware(retry)
    const kernel = new HttpKernel(router)
    await kernel.handle(get('/x'))
    await kernel.handle(get('/x'))
    expect(handlerRuns).toBe(4)
  })

  it('still runs route terminable middleware on every dispatch when cached', async () => {
    const terminate = vi.fn()
    const mw: TerminableMiddleware = { handle: (req, next) => next(req), terminate }
    const router = new Router()
    router.get('/x', () => Response.make('ok')).middleware(mw)
    const kernel = new HttpKernel(router)
    await kernel.handle(get('/x'))
    await kernel.handle(get('/x'))
    expect(terminate).toHaveBeenCalledTimes(2)
  })
})
