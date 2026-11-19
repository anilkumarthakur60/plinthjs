import { describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

describe('Request input presence helpers', () => {
  const req = new Request({
    method: 'POST',
    url: '/submit',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'plinth', empty: '', age: 7 }),
  })

  it('anyFilled is true when at least one key is present and not blank', () => {
    expect(req.anyFilled(['missing', 'name'])).toBe(true)
    expect(req.anyFilled(['missing', 'empty'])).toBe(false)
    expect(req.anyFilled([])).toBe(false)
  })

  it('whenMissing runs the callback only for an absent key', () => {
    expect(req.whenMissing('nope', () => 'ran')).toBe('ran')
    expect(req.whenMissing('name', () => 'ran')).toBeUndefined()
    expect(req.whenMissing('name', () => 'ran', 'fallback')).toBe('fallback')
  })
})

describe('Request.is - path wildcard matching', () => {
  it('matches the path without its leading slash', () => {
    const req = new Request({ url: '/admin/users/5' })
    expect(req.is('admin/users/5')).toBe(true)
    expect(req.is('admin/*')).toBe(true)
    expect(req.is('admin/*/5')).toBe(true)
    expect(req.is('api/*')).toBe(false)
  })

  it('any of several patterns may match', () => {
    const req = new Request({ url: '/reports/2026' })
    expect(req.is('admin/*', 'reports/*')).toBe(true)
    expect(req.is('admin/*', 'api/*')).toBe(false)
  })
})

describe('Request.routeIs - matched route name', () => {
  it('matches the name the kernel attached after routing', async () => {
    const router = new Router()
    router
      .get('/users/{id}', (req) =>
        Response.json({
          exact: req.routeIs('users.show'),
          wild: req.routeIs('users.*'),
          other: req.routeIs('posts.*'),
        }),
      )
      .name('users.show')
    const res = await new HttpKernel(router).handle(new Request({ url: '/users/3' }))
    expect(JSON.parse(res.body ?? '')).toEqual({ exact: true, wild: true, other: false })
  })

  it('is false before routing or for an unnamed route', async () => {
    expect(new Request({ url: '/x' }).routeIs('*')).toBe(false)
    const router = new Router()
    router.get('/anon', (req) => Response.json({ named: req.routeIs('*') }))
    const res = await new HttpKernel(router).handle(new Request({ url: '/anon' }))
    expect(JSON.parse(res.body ?? '')).toEqual({ named: false })
  })
})

describe('Request host/scheme accessors', () => {
  it('httpHost keeps the port while host strips it', () => {
    const req = new Request({ url: '/x', headers: { host: 'acme.test:8080' } })
    expect(req.httpHost()).toBe('acme.test:8080')
    expect(req.host()).toBe('acme.test')
  })

  it('schemeAndHttpHost defaults to http and honors X-Forwarded-Proto', () => {
    const plain = new Request({ url: '/x', headers: { host: 'acme.test' } })
    expect(plain.schemeAndHttpHost()).toBe('http://acme.test')
    const proxied = new Request({
      url: '/x',
      headers: { host: 'acme.test', 'x-forwarded-proto': 'https' },
      trustedProxies: true,
    })
    expect(proxied.schemeAndHttpHost()).toBe('https://acme.test')
    const forged = new Request({
      url: '/x',
      headers: { host: 'acme.test', 'x-forwarded-proto': 'https' },
    })
    expect(forged.schemeAndHttpHost()).toBe('http://acme.test')
    expect(forged.isSecure()).toBe(false)
  })

  it('host accessors are undefined without a Host header', () => {
    const req = new Request({ url: '/x' })
    expect(req.httpHost()).toBeUndefined()
    expect(req.schemeAndHttpHost()).toBeUndefined()
  })
})

describe('Request full-URL helpers', () => {
  const req = new Request({
    url: '/search?q=plinth&page=2',
    headers: { host: 'acme.test' },
  })

  it('fullUrl includes scheme, host, path, and query', () => {
    expect(req.fullUrl()).toBe('http://acme.test/search?q=plinth&page=2')
  })

  it('fullUrl falls back to the path form when no host is known', () => {
    const hostless = new Request({ url: '/search?q=1' })
    expect(hostless.fullUrl()).toBe('/search?q=1')
  })

  it('fullUrlWithQuery merges and overrides query parameters', () => {
    expect(req.fullUrlWithQuery({ page: 3, sort: 'name' })).toBe(
      'http://acme.test/search?q=plinth&page=3&sort=name',
    )
  })

  it('fullUrlWithoutQuery drops the given keys', () => {
    expect(req.fullUrlWithoutQuery(['page'])).toBe('http://acme.test/search?q=plinth')
    expect(req.fullUrlWithoutQuery(['q', 'page'])).toBe('http://acme.test/search')
  })

  it('fullUrlIs matches with wildcards', () => {
    expect(req.fullUrlIs('http://acme.test/search*')).toBe(true)
    expect(req.fullUrlIs('http://acme.test/search?q=plinth&page=2')).toBe(true)
    expect(req.fullUrlIs('https://*')).toBe(false)
  })

  it('host and route name survive request cloning', () => {
    const cloned = req.merge({ extra: 1 })
    expect(cloned.fullUrl()).toBe('http://acme.test/search?q=plinth&page=2')
    const named = req.withRouteName('search.index').merge({ extra: 1 })
    expect(named.routeIs('search.*')).toBe(true)
  })
})
