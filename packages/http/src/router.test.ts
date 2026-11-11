import { describe, expect, it } from 'vitest'

import { Response } from './response'
import { Router } from './router'

import type { Middleware } from './middleware'

const ok: () => Response = () => Response.make('ok')
const noop: Middleware = (req, next) => next(req)

describe('Router - matching', () => {
  it('matches a static route by method and path', () => {
    const router = new Router()
    router.get('/users', ok)
    expect(router.match('GET', '/users').type).toBe('matched')
    expect(router.match('GET', '/posts').type).toBe('not-found')
  })

  it('extracts a required path parameter', () => {
    const router = new Router()
    router.get('/users/{id}', ok)
    const match = router.match('GET', '/users/42')
    expect(match).toMatchObject({ type: 'matched', params: { id: '42' } })
    expect(router.match('GET', '/users').type).toBe('not-found')
  })

  it('extracts multiple parameters', () => {
    const router = new Router()
    router.get('/users/{user}/posts/{post}', ok)
    expect(router.match('GET', '/users/7/posts/3')).toMatchObject({
      params: { user: '7', post: '3' },
    })
  })

  it('supports optional parameters', () => {
    const router = new Router()
    router.get('/posts/{page?}', ok)
    expect(router.match('GET', '/posts')).toMatchObject({ type: 'matched', params: {} })
    expect(router.match('GET', '/posts/2')).toMatchObject({ params: { page: '2' } })
  })

  it('url-decodes parameter values', () => {
    const router = new Router()
    router.get('/tags/{name}', ok)
    expect(router.match('GET', '/tags/hello%20world')).toMatchObject({
      params: { name: 'hello world' },
    })
  })

  it('returns 405 with the allowed methods when only the verb mismatches', () => {
    const router = new Router()
    router.get('/users', ok)
    router.post('/users', ok)
    const match = router.match('DELETE', '/users')
    expect(match.type).toBe('method-not-allowed')
    if (match.type === 'method-not-allowed') {
      expect(match.allowed).toEqual(expect.arrayContaining(['GET', 'POST']))
    }
  })

  it('treats HEAD as GET', () => {
    const router = new Router()
    router.get('/health', ok)
    expect(router.match('HEAD', '/health').type).toBe('matched')
  })

  it('normalizes trailing slashes', () => {
    const router = new Router()
    router.get('/users', ok)
    expect(router.match('GET', '/users/').type).toBe('matched')
  })

  it('any() answers every standard verb', () => {
    const router = new Router()
    router.any('/wildcard', ok)
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      expect(router.match(method, '/wildcard').type).toBe('matched')
    }
  })

  it('on() registers an explicit set of verbs', () => {
    const router = new Router()
    router.on(['PUT', 'PATCH'], '/thing', ok)
    expect(router.match('PUT', '/thing').type).toBe('matched')
    expect(router.match('PATCH', '/thing').type).toBe('matched')
    expect(router.match('GET', '/thing').type).toBe('method-not-allowed')
  })

  it('does not confuse similar paths', () => {
    const router = new Router()
    router.get('/users/{id}', ok)
    router.get('/users/active', ok)
    expect(router.match('GET', '/users/active')).toMatchObject({ type: 'matched' })
    expect(router.match('GET', '/users/9')).toMatchObject({ params: { id: '9' } })
  })
})

describe('Router - groups', () => {
  it('applies a shared prefix', () => {
    const router = new Router()
    router.group({ prefix: '/api' }, (r) => {
      r.get('/users', ok)
    })
    expect(router.match('GET', '/api/users').type).toBe('matched')
    expect(router.match('GET', '/users').type).toBe('not-found')
  })

  it('applies shared middleware to grouped routes', () => {
    const router = new Router()
    let route = router.get('/x', ok)
    router.group({ middleware: noop }, (r) => {
      route = r.get('/y', ok)
    })
    const match = router.match('GET', '/y')
    expect(match.type).toBe('matched')
    if (match.type === 'matched') expect(match.route.getMiddleware()).toHaveLength(1)
    expect(route.path).toBe('/y')
  })

  it('nests groups, concatenating prefixes and merging middleware', () => {
    const router = new Router()
    router.group({ prefix: '/api', middleware: noop }, (r) => {
      r.group({ prefix: '/v1', middleware: noop }, (rr) => {
        rr.get('/users', ok)
      })
    })
    const match = router.match('GET', '/api/v1/users')
    expect(match.type).toBe('matched')
    if (match.type === 'matched') expect(match.route.getMiddleware()).toHaveLength(2)
  })
})

describe('Router - named routes & URL generation', () => {
  it('builds a URL for a named route with parameters', () => {
    const router = new Router()
    router.get('/users/{id}', ok).name('users.show')
    expect(router.url('users.show', { id: 42 })).toBe('/users/42')
  })

  it('omits an absent optional parameter', () => {
    const router = new Router()
    router.get('/posts/{page?}', ok).name('posts.index')
    expect(router.url('posts.index')).toBe('/posts')
    expect(router.url('posts.index', { page: 3 })).toBe('/posts/3')
  })

  it('appends a query string', () => {
    const router = new Router()
    router.get('/search', ok).name('search')
    expect(router.url('search', {}, { q: 'plinth', page: 2 })).toBe('/search?q=plinth&page=2')
  })

  it('encodes parameter values', () => {
    const router = new Router()
    router.get('/tags/{name}', ok).name('tags.show')
    expect(router.url('tags.show', { name: 'a b' })).toBe('/tags/a%20b')
  })

  it('throws for an unknown route name', () => {
    const router = new Router()
    expect(() => router.url('missing')).toThrow(/not defined/)
  })

  it('throws when a required parameter is missing', () => {
    const router = new Router()
    router.get('/users/{id}', ok).name('users.show')
    expect(() => router.url('users.show')).toThrow(/Missing parameter/)
  })
})

describe('Router - fallback', () => {
  it('uses the fallback handler when nothing matches', () => {
    const router = new Router()
    router.get('/known', ok)
    router.fallback(ok)
    expect(router.match('GET', '/anything').type).toBe('matched')
  })

  it('prefers a real match over the fallback', () => {
    const router = new Router()
    router.get('/known', ok)
    router.fallback(() => Response.make('fallback'))
    const match = router.match('GET', '/known')
    expect(match.type).toBe('matched')
    if (match.type === 'matched') expect(match.route.path).toBe('/known')
  })
})
