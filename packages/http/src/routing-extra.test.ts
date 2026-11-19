import { describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

import type { Middleware } from './middleware'

const ok: () => Response = () => Response.make('ok')
const noop: Middleware = (req, next) => next(req)

/** A controller used by the route-cache round-trip tests. */
class AccountController {
  show(req: Request): Response {
    return Response.json({ account: req.param('account') ?? null, id: req.param('id') ?? null })
  }
}

describe('Router - domain routing', () => {
  it('extracts a subdomain parameter and merges it ahead of path params', () => {
    const router = new Router()
    router.group({ domain: '{account}.myapp.com' }, (r) => {
      r.get('/users/{id}', ok)
    })
    const match = router.match('GET', '/users/42', 'acme.myapp.com')
    expect(match.type).toBe('matched')
    if (match.type === 'matched') {
      expect(match.params).toEqual({ account: 'acme', id: '42' })
    }
  })

  it('does not match when the host fails the domain pattern', () => {
    const router = new Router()
    router.group({ domain: '{account}.myapp.com' }, (r) => {
      r.get('/users/{id}', ok)
    })
    expect(router.match('GET', '/users/42', 'acme.other.com').type).toBe('not-found')
    expect(router.match('GET', '/users/42', 'myapp.com').type).toBe('not-found')
  })

  it('skips a domain route when no host is supplied', () => {
    const router = new Router()
    router.get('/dash', ok).domain('admin.myapp.com')
    expect(router.match('GET', '/dash').type).toBe('not-found')
    expect(router.match('GET', '/dash', 'admin.myapp.com').type).toBe('matched')
  })

  it('matches a domain-less route regardless of host (current behavior preserved)', () => {
    const router = new Router()
    router.get('/anywhere', ok)
    expect(router.match('GET', '/anywhere').type).toBe('matched')
    expect(router.match('GET', '/anywhere', 'whatever.example.com').type).toBe('matched')
    expect(router.match('GET', '/anywhere', 'acme.myapp.com').type).toBe('matched')
  })

  it('lets the innermost nested group domain win', () => {
    const router = new Router()
    router.group({ domain: '{tenant}.myapp.com' }, (outer) => {
      outer.group({ domain: 'admin.myapp.com' }, (inner) => {
        inner.get('/panel', ok)
      })
    })
    expect(router.match('GET', '/panel', 'admin.myapp.com').type).toBe('matched')
    expect(router.match('GET', '/panel', 'acme.myapp.com').type).toBe('not-found')
  })

  it('exposes the configured domain on the route via Route.domain()/getDomain()', () => {
    const router = new Router()
    const route = router.get('/x', ok).domain('{account}.myapp.com')
    expect(route.getDomain()).toBe('{account}.myapp.com')
    const undomained = router.get('/y', ok)
    expect(undomained.getDomain()).toBeUndefined()
  })

  it('matches the domain case-insensitively', () => {
    const router = new Router()
    router.get('/p', ok).domain('{account}.myapp.com')
    const match = router.match('GET', '/p', 'ACME.MyApp.com')
    expect(match.type).toBe('matched')
    if (match.type === 'matched') expect(match.params).toEqual({ account: 'ACME' })
  })

  it('reads the host from the request through the kernel', async () => {
    const router = new Router()
    router.group({ domain: '{account}.myapp.com' }, (r) => {
      r.get('/me', (req) => Response.make(req.param('account') ?? 'none'))
    })
    const kernel = new HttpKernel(router)
    const matched = await kernel.handle(
      new Request({ method: 'GET', url: '/me', host: 'acme.myapp.com' }),
    )
    expect(matched.body).toBe('acme')
    const missed = await kernel.handle(
      new Request({ method: 'GET', url: '/me', host: 'evil.example.com' }),
    )
    expect(missed.status).toBe(404)
  })
})

describe('Router - route caching', () => {
  it('round-trips a controller-action route through a cache snapshot', async () => {
    const router = new Router()
    router.group({ domain: '{account}.myapp.com', middleware: noop }, (r) => {
      r.get('/users/{id}', [AccountController, 'show']).name('users.show')
    })

    const snapshot = router.toCache()
    expect(snapshot.routes).toHaveLength(1)
    const cached = snapshot.routes[0]!
    expect(cached.action).toEqual(['AccountController', 'show'])
    expect(cached.name).toBe('users.show')
    expect(cached.domain).toBe('{account}.myapp.com')

    // Snapshot must survive JSON serialization (the on-disk cache form).
    const serialized = JSON.stringify(snapshot)
    const reparsed = JSON.parse(serialized) as typeof snapshot

    const rebuilt = Router.fromCache(reparsed, (name) => {
      if (name === 'AccountController') return AccountController
      throw new Error(`Unknown controller [${name}].`)
    })
    const match = rebuilt.match('GET', '/users/7', 'acme.myapp.com')
    expect(match.type).toBe('matched')

    const res = await new HttpKernel(rebuilt).handle(
      new Request({ method: 'GET', url: '/users/7', host: 'acme.myapp.com' }),
    )
    expect(JSON.parse(res.body ?? '{}')).toEqual({ account: 'acme', id: '7' })
  })

  it('records middleware names and reattaches them with a middleware resolver', () => {
    const router = new Router()
    router.get('/secure', [AccountController, 'show']).middleware(noop)
    const snapshot = router.toCache()
    expect(snapshot.routes[0]!.middleware).toEqual(['noop'])

    const rebuilt = new Router().loadCache(snapshot, {
      controller: () => AccountController,
      middleware: () => noop,
    })
    const route = rebuilt.getRoutes()[0]!
    expect(route.getMiddleware()).toHaveLength(1)
  })

  it('omits middleware when no middleware resolver is supplied but still dispatches the action', async () => {
    const router = new Router()
    router.get('/plain', [AccountController, 'show']).middleware(noop)
    const snapshot = router.toCache()

    const rebuilt = Router.fromCache(snapshot, () => AccountController)
    expect(rebuilt.getRoutes()[0]!.getMiddleware()).toHaveLength(0)
    const res = await new HttpKernel(rebuilt).handle(new Request({ method: 'GET', url: '/plain' }))
    expect(res.status).toBe(200)
  })

  it('throws when caching a closure-handler route', () => {
    const router = new Router()
    router.get('/closure', ok).name('closure')
    expect(() => router.toCache()).toThrow(/Closure/)
    expect(() => router.toCache()).toThrow(/closure/)
  })
})

describe('Router - dispatch behavior under interleaved registration and matching', () => {
  it('matches routes registered after a previous match resolved', () => {
    const router = new Router()
    router.get('/first', ok)
    expect(router.match('GET', '/first').type).toBe('matched')

    router.get('/second/{id}', ok)
    const match = router.match('GET', '/second/9')
    expect(match.type).toBe('matched')
    if (match.type === 'matched') expect(match.params).toEqual({ id: '9' })
    expect(router.match('GET', '/first').type).toBe('matched')
  })

  it('keeps registration-order precedence between parametric and static routes', () => {
    const router = new Router()
    const dynamic = router.get('/users/{slug}', ok)
    router.get('/users/list', ok)
    const match = router.match('GET', '/users/list')
    expect(match.type).toBe('matched')
    if (match.type === 'matched') {
      expect(match.route).toBe(dynamic)
      expect(match.params).toEqual({ slug: 'list' })
    }
  })

  it('falls through a failing where() constraint to a later static route', () => {
    const router = new Router()
    router.get('/posts/{id}', ok).whereNumber('id')
    const fallback = router.get('/posts/new', ok)
    const match = router.match('GET', '/posts/new')
    expect(match.type).toBe('matched')
    if (match.type === 'matched') expect(match.route).toBe(fallback)
  })

  it('enforces a domain attached after the route was already matched once', () => {
    const router = new Router()
    const route = router.get('/tenant', ok)
    expect(router.match('GET', '/tenant', 'anything.test').type).toBe('matched')

    route.domain('{account}.myapp.com')
    expect(router.match('GET', '/tenant', 'elsewhere.test').type).toBe('not-found')
    const match = router.match('GET', '/tenant', 'acme.myapp.com')
    expect(match.type).toBe('matched')
    if (match.type === 'matched') expect(match.params).toEqual({ account: 'acme' })
  })

  it('reports 405 allowed methods across static and parametric routes on the same path', () => {
    const router = new Router()
    router.get('/users/{slug}', ok)
    router.put('/users/list', ok)
    const match = router.match('POST', '/users/list')
    expect(match.type).toBe('method-not-allowed')
    if (match.type === 'method-not-allowed') {
      expect(match.allowed).toEqual(['GET', 'PUT'])
    }
  })

  it('keeps precedence between parameter-first and literal-first routes of the same shape', () => {
    const router = new Router()
    const parameterFirst = router.get('/{section}/latest', ok)
    const literalFirst = router.get('/news/{slug}', ok)

    // Registration order wins when both can match.
    const both = router.match('GET', '/news/latest')
    expect(both.type).toBe('matched')
    if (both.type === 'matched') expect(both.route).toBe(parameterFirst)

    // A path only the literal-first route accepts falls through to it.
    const only = router.match('GET', '/news/today')
    expect(only.type).toBe('matched')
    if (only.type === 'matched') {
      expect(only.route).toBe(literalFirst)
      expect(only.params).toEqual({ slug: 'today' })
    }
  })

  it('matches an optional-parameter route at both segment counts after a first match', () => {
    const router = new Router()
    router.get('/archive/{year?}', ok)
    const without = router.match('GET', '/archive')
    expect(without.type).toBe('matched')
    if (without.type === 'matched') expect(without.params).toEqual({})
    const withYear = router.match('GET', '/archive/2026')
    expect(withYear.type).toBe('matched')
    if (withYear.type === 'matched') expect(withYear.params).toEqual({ year: '2026' })
  })
})

async function auth(req: Request, next: (r: Request) => Promise<Response>): Promise<Response> {
  return next(req)
}

describe('Router.toCache with anonymous middleware', () => {
  class C {
    index(): Response {
      return Response.make('x')
    }
  }

  it('fails loudly instead of recording an empty name', () => {
    const router = new Router()
    router.get('/a', [C, 'index']).middleware(async (req, next) => next(req))
    expect(() => router.toCache()).toThrow(/anonymous middleware/)
  })

  it('records named functions and string aliases', () => {
    const router = new Router()
    router.get('/a', [C, 'index']).middleware(auth).middleware('alias')
    expect(router.toCache().routes[0]?.middleware).toEqual(['auth', 'alias'])
  })
})
