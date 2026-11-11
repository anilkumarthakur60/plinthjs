import { describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

import type { Middleware, MiddlewareEntry, TerminableMiddleware } from './middleware'

const ok: () => Response = () => Response.make('ok')

/** A request builder shared across the kernel integration tests. */
const get = (url: string): Request => new Request({ method: 'GET', url })

/** A pass-through middleware that captures nothing; reused wherever identity behavior suffices. */
const pass: Middleware = (req, next) => next(req)

/** A no-op `terminate` for building a {@link TerminableMiddleware} in tests. */
function noop(): void {
  // intentionally empty
}

/** A distinctly-named pass-through entry, so `toCache()` records the name `"concrete"`. */
const concrete: Middleware = (req, next) => next(req)

/** A tagging middleware that records its name into `log` before continuing inward. */
const tag =
  (name: string, log: string[]): Middleware =>
  (req, next) => {
    log.push(name)
    return next(req)
  }

describe('Router - middleware aliases', () => {
  it('resolves a string alias on a route to its concrete entry', () => {
    const router = new Router()
    router.aliasMiddleware('auth', pass)
    router.get('/dashboard', ok).middleware('auth')
    const match = router.match('GET', '/dashboard')
    expect(match.type).toBe('matched')
    if (match.type !== 'matched') return
    const resolved = router.resolveMiddleware(match.route.getMiddleware())
    expect(resolved).toEqual([pass])
    expect(resolved).toHaveLength(1)
  })

  it('exposes a registered alias and leaves unknown names absent', () => {
    const router = new Router()
    router.aliasMiddleware('auth', pass)
    expect(router.getMiddlewareAlias('auth')).toBe(pass)
    expect(router.getMiddlewareAlias('nope')).toBeUndefined()
  })

  it('leaves concrete function/class entries untouched while resolving', () => {
    const router = new Router()
    const log: string[] = []
    const fn = tag('fn', log)
    const obj: TerminableMiddleware = { handle: tag('obj', log), terminate: noop }
    router.aliasMiddleware('a', fn)
    const resolved = router.resolveMiddleware(['a', obj])
    expect(resolved).toEqual([fn, obj])
    expect(resolved).toHaveLength(2)
  })
})

describe('Router - middleware groups', () => {
  it('expands a group name to its member entries in order', () => {
    const router = new Router()
    const log: string[] = []
    const a = tag('a', log)
    const b = tag('b', log)
    router.middlewareGroup('web', [a, b])
    const resolved = router.resolveMiddleware(['web'])
    expect(resolved).toEqual([a, b])
    expect(resolved).toHaveLength(2)
  })

  it('expands aliases referenced from within a group', () => {
    const router = new Router()
    const log: string[] = []
    const auth = tag('auth', log)
    const throttle = tag('throttle', log)
    router.aliasMiddleware('auth', auth)
    router.middlewareGroup('api', ['auth', throttle])
    const resolved = router.resolveMiddleware(['api'])
    expect(resolved).toEqual([auth, throttle])
    expect(resolved).toHaveLength(2)
  })

  it('expands nested groups recursively, preserving order', () => {
    const router = new Router()
    const log: string[] = []
    const a = tag('a', log)
    const b = tag('b', log)
    const c = tag('c', log)
    router.middlewareGroup('inner', [b, c])
    router.middlewareGroup('outer', [a, 'inner'])
    const resolved = router.resolveMiddleware(['outer'])
    expect(resolved).toEqual([a, b, c])
    expect(resolved).toHaveLength(3)
  })

  it('returns a copy of a registered group and undefined for unknown names', () => {
    const router = new Router()
    router.middlewareGroup('web', [pass])
    const group = router.getMiddlewareGroup('web')
    expect(group).toEqual([pass])
    group?.push('mutated')
    expect(router.getMiddlewareGroup('web')).toEqual([pass])
    expect(router.getMiddlewareGroup('missing')).toBeUndefined()
  })

  it('allows the same group to appear on independent branches (diamond reuse)', () => {
    const router = new Router()
    const log: string[] = []
    const shared = tag('shared', log)
    router.middlewareGroup('shared', [shared])
    router.middlewareGroup('left', ['shared'])
    router.middlewareGroup('right', ['shared'])
    const resolved = router.resolveMiddleware(['left', 'right'])
    expect(resolved).toEqual([shared, shared])
    expect(resolved).toHaveLength(2)
  })
})

describe('Router - middleware resolution errors', () => {
  it('throws on an unknown middleware name', () => {
    const router = new Router()
    expect(() => router.resolveMiddleware(['ghost'])).toThrow(/\[ghost]/)
    expect(() => router.resolveMiddleware(['ghost'])).toThrow(/not a registered alias or group/)
  })

  it('throws on a directly self-referential group (cycle)', () => {
    const router = new Router()
    router.middlewareGroup('loop', ['loop'])
    expect(() => router.resolveMiddleware(['loop'])).toThrow(/loop/)
    expect(() => router.resolveMiddleware(['loop'])).toThrow(/cycle/)
  })

  it('throws on a transitively cyclic group', () => {
    const router = new Router()
    router.middlewareGroup('a', ['b'])
    router.middlewareGroup('b', ['a'])
    expect(() => router.resolveMiddleware(['a'])).toThrow(/references itself/)
    expect(() => router.resolveMiddleware(['a'])).toThrow(/a -> b -> a/)
  })
})

describe('Router - group() with named middleware', () => {
  it('accepts string references in group options and resolves them per route', () => {
    const router = new Router()
    const log: string[] = []
    const auth = tag('auth', log)
    router.aliasMiddleware('auth', auth)
    router.group({ prefix: '/admin', middleware: 'auth' }, (r) => {
      r.get('/users', ok)
    })
    const match = router.match('GET', '/admin/users')
    expect(match.type).toBe('matched')
    if (match.type !== 'matched') return
    expect(router.resolveMiddleware(match.route.getMiddleware())).toEqual([auth])
  })
})

describe('Router - caching records middleware by name', () => {
  class AccountController {
    show(): Response {
      return Response.make('ok')
    }
  }

  it('records alias/group string names verbatim in the cache snapshot', () => {
    const router = new Router()
    router.aliasMiddleware('auth', concrete)
    router.middlewareGroup('web', [concrete])
    router.get('/p', [AccountController, 'show']).middleware('auth', 'web', concrete)
    const snapshot = router.toCache()
    expect(snapshot.routes[0]?.middleware).toEqual(['auth', 'web', 'concrete'])
    expect(snapshot.routes[0]?.middleware).toHaveLength(3)
  })

  it('round-trips cached middleware names back to entries via a resolver', () => {
    const router = new Router()
    router.aliasMiddleware('auth', pass)
    router.get('/p', [AccountController, 'show']).middleware('auth')
    const snapshot = router.toCache()
    const rebuilt = Router.fromCache(snapshot, {
      controller: () => AccountController,
      middleware: (name): MiddlewareEntry => {
        if (name === 'auth') return pass
        throw new Error(`unexpected ${name}`)
      },
    })
    const route = rebuilt.getRoutes()[0]
    expect(route?.getMiddleware()).toEqual([pass])
    expect(route?.getMiddleware()).toHaveLength(1)
  })
})

describe('HttpKernel - named middleware end to end', () => {
  it('runs an expanded middleware group around the handler in order', async () => {
    const log: string[] = []
    const router = new Router()
    router.aliasMiddleware('auth', tag('auth', log))
    router.middlewareGroup('web', ['auth', tag('cookies', log)])
    router.get('/x', () => {
      log.push('handler')
      return Response.make('ok')
    })
    const match = router.match('GET', '/x')
    if (match.type === 'matched') match.route.middleware('web')
    const res = await new HttpKernel(router).handle(get('/x'))
    expect(res.status).toBe(200)
    expect(log).toEqual(['auth', 'cookies', 'handler'])
  })

  it('renders an error when a route references an unknown middleware name', async () => {
    const router = new Router()
    router.get('/x', ok)
    const match = router.match('GET', '/x')
    if (match.type === 'matched') match.route.middleware('ghost')
    const res = await new HttpKernel(router).handle(get('/x'))
    expect(res.status).toBe(500)
  })
})
