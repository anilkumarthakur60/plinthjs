import { describe, expect, it } from 'vitest'

import { abort, abortIf, abortUnless, ExceptionHandler, HttpException } from './exceptions'
import { HttpKernel } from './kernel'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

import type { IncomingMessage } from 'node:http'

const deny = (): Promise<Response> => Promise.resolve(Response.make('no', 401))

const get = (url: string, init: ConstructorParameters<typeof Request>[0] = {}): Request =>
  new Request({ method: 'GET', url, ...init })

describe('client IP and proxy trust', () => {
  it('returns the socket address and ignores forwarding headers by default', () => {
    const req = get('/', {
      remoteAddress: '203.0.113.9',
      headers: { 'x-forwarded-for': '1.1.1.1', 'x-real-ip': '2.2.2.2' },
    })
    expect(req.ip()).toBe('203.0.113.9')
  })

  it('strips the IPv4-mapped prefix', () => {
    expect(get('/', { remoteAddress: '::ffff:10.0.0.5' }).ip()).toBe('10.0.0.5')
  })

  it('reads X-Forwarded-For from a trusted proxy list, skipping trusted hops from the right', () => {
    const req = get('/', {
      remoteAddress: '10.0.0.1',
      headers: { 'x-forwarded-for': '6.6.6.6, 198.51.100.7, 10.0.0.2' },
      trustedProxies: ['10.0.0.1', '10.0.0.2'],
    })
    expect(req.ip()).toBe('198.51.100.7')
  })

  it('ignores forwarding headers from a peer that is not in the list', () => {
    const req = get('/', {
      remoteAddress: '192.0.2.50',
      headers: { 'x-forwarded-for': '6.6.6.6' },
      trustedProxies: ['10.0.0.1'],
    })
    expect(req.ip()).toBe('192.0.2.50')
  })

  it('supports true (leftmost hop), X-Real-IP, and a predicate', () => {
    const all = get('/', {
      remoteAddress: '10.0.0.1',
      headers: { 'x-forwarded-for': '198.51.100.7, 10.0.0.1' },
      trustedProxies: true,
    })
    expect(all.ip()).toBe('198.51.100.7')
    const real = get('/', {
      remoteAddress: '10.0.0.1',
      headers: { 'x-real-ip': '198.51.100.8' },
      trustedProxies: true,
    })
    expect(real.ip()).toBe('198.51.100.8')
    const predicate = get('/', {
      remoteAddress: '10.9.9.9',
      headers: { 'x-forwarded-for': '198.51.100.9' },
      trustedProxies: (address) => address?.startsWith('10.') === true,
    })
    expect(predicate.ip()).toBe('198.51.100.9')
  })

  it('applies the same rule to isSecure and the forwarded host', () => {
    const headers = {
      host: 'internal',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'app.test',
    }
    const untrusted = get('/p?q=1', { remoteAddress: '192.0.2.1', headers })
    expect(untrusted.isSecure()).toBe(false)
    expect(untrusted.fullUrl()).toBe('http://internal/p?q=1')
    const trusted = get('/p?q=1', {
      remoteAddress: '10.0.0.1',
      headers,
      trustedProxies: ['10.0.0.1'],
    })
    expect(trusted.isSecure()).toBe(true)
    expect(trusted.fullUrl()).toBe('https://app.test/p?q=1')
  })

  it('survives clones (route params, attributes)', () => {
    const req = get('/', { remoteAddress: '203.0.113.9' })
      .withParams({ a: '1' })
      .withAttribute('k', 1)
    expect(req.ip()).toBe('203.0.113.9')
  })

  it('fromNode records the socket address and the trust option', async () => {
    const node = Object.assign(Object.create(null) as object, {
      headers: { 'x-forwarded-for': '198.51.100.1' },
      method: 'GET',
      url: '/',
      socket: { remoteAddress: '::ffff:10.0.0.1' },
    }) as unknown as IncomingMessage
    const plain = await Request.fromNode(node)
    expect(plain.ip()).toBe('10.0.0.1')
    const trusted = await Request.fromNode(node, { trustedProxies: ['10.0.0.1'] })
    expect(trusted.ip()).toBe('198.51.100.1')
  })
})

describe('binding runs after route middleware', () => {
  it('does not call the resolver when a middleware rejects', async () => {
    let resolved = 0
    const router = new Router()
    router.bind('user', () => {
      resolved++
      return { id: 1 }
    })
    router.get('/users/{user}', (req) => Response.json(req.route('user'))).middleware(deny)
    const res = await new HttpKernel(router).handle(get('/users/1'))
    expect(res.status).toBe(401)
    expect(resolved).toBe(0)
  })

  it('still 404s for a missing model once middleware has passed', async () => {
    const order: string[] = []
    const router = new Router()
    router.bind('user', () => {
      order.push('bind')
      return null
    })
    const pass = async (
      req: Request,
      next: (r: Request) => Promise<Response>,
    ): Promise<Response> => {
      order.push('mw')
      return next(req)
    }
    router.get('/users/{user}', () => Response.make('ok')).middleware(pass)
    const res = await new HttpKernel(router).handle(get('/users/9'))
    expect(res.status).toBe(404)
    expect(order).toEqual(['mw', 'bind'])
  })
})

describe('nested input', () => {
  it('reads dotted paths from JSON, literal dotted keys winning', () => {
    const req = new Request({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        user: { name: 'Ada', tags: ['x', 'y'] },
        'a.b': 'literal',
        a: { b: 'nested' },
      }),
    })
    expect(req.input('user.name')).toBe('Ada')
    expect(req.input('user.tags.1')).toBe('y')
    expect(req.input('a.b')).toBe('literal')
    expect(req.input('user.missing', 'd')).toBe('d')
    expect(req.has('user.name')).toBe(true)
    expect(req.input('__proto__.toString')).toBeUndefined()
  })

  it('reads dotted paths from bracketed query strings', () => {
    expect(get('/?a[b]=1').input('a.b')).toBe('1')
  })

  it('parses bracket keys in query strings and form bodies', () => {
    const q = get('/?c[]=3&c[]=4&a[b]=1&a[d][e]=2&plain=x')
    expect(q.all()).toEqual({ c: ['3', '4'], a: { b: '1', d: { e: '2' } }, plain: 'x' })
    const form = new Request({
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'c%5B%5D=3&c%5B%5D=4&a%5Bb%5D=1',
    })
    expect(form.all()).toEqual({ c: ['3', '4'], a: { b: '1' } })
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
    get('/?__proto__[polluted]=1').all()
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })
})

describe('Response.make and Response.back', () => {
  it('defaults Content-Type by body type and lets headers override', () => {
    expect(Response.make('hi').headers['Content-Type']).toBe('text/html; charset=utf-8')
    const obj = Response.make({ a: 1 }, 201)
    expect(obj.headers['Content-Type']).toBe('application/json; charset=utf-8')
    expect(obj.body).toBe('{"a":1}')
    expect(obj.status).toBe(201)
    expect(Response.make(null).headers['Content-Type']).toBeUndefined()
    const custom = Response.make('x', 200, { 'content-type': 'text/plain' })
    expect(custom.headers).toEqual({ 'content-type': 'text/plain' })
  })

  it('back(request) follows a same-origin Referer and rejects foreign ones', () => {
    const same = get('/', {
      headers: { host: 'app.test', referer: 'http://app.test/posts?page=2' },
    })
    expect(Response.back(same, '/home').headers['Location']).toBe('/posts?page=2')
    const foreign = get('/', { headers: { host: 'app.test', referer: 'http://evil.test/x' } })
    expect(Response.back(foreign, '/home').headers['Location']).toBe('/home')
    const protocolRelative = get('/', { headers: { host: 'app.test', referer: '//evil.test/x' } })
    expect(Response.back(protocolRelative, '/home').headers['Location']).toBe('/home')
    expect(Response.back(get('/'), '/home').headers['Location']).toBe('/home')
  })

  it('keeps the old back(fallback, status) signature', () => {
    const res = Response.back('/x', 303)
    expect(res.status).toBe(303)
    expect(res.headers['Location']).toBe('/x')
    expect(Response.back().headers['Location']).toBe('/')
  })
})

describe('invokable detection', () => {
  it('dispatches a class with an inherited __invoke and a function-style constructor', async () => {
    class Base {
      __invoke(): Response {
        return Response.make('base')
      }
    }
    class Child extends Base {}
    const router = new Router()
    router.get('/c', Child)
    router.get('/f', () => Response.make('closure'))
    const kernel = new HttpKernel(router)
    const viaClass = await kernel.handle(get('/c'))
    const viaClosure = await kernel.handle(get('/f'))
    expect(viaClass.body).toBe('base')
    expect(viaClosure.body).toBe('closure')
  })
})

describe('abort helpers', () => {
  it('abort throws an HttpException with the reason phrase by default', () => {
    expect(() => abort(404)).toThrow(HttpException)
    try {
      abort(419)
    } catch (error) {
      expect((error as HttpException).status).toBe(419)
      expect((error as HttpException).message).toBe('Page Expired')
    }
    expect(() => abort(403, 'nope')).toThrow('nope')
  })

  it('abortIf and abortUnless gate on the condition', () => {
    expect(() => abortIf(true, 403)).toThrow(HttpException)
    expect(() => abortIf(false, 403)).not.toThrow()
    expect(() => abortUnless(false, 401, 'login')).toThrow('login')
    expect(() => abortUnless(true, 401)).not.toThrow()
  })

  it('renders through the kernel', async () => {
    const router = new Router()
    router.get('/x', () => abort(418))
    const res = await new HttpKernel(router).handle(get('/x'))
    expect(res.status).toBe(418)
    expect(res.body).toContain('418 I&#39;m a teapot'.replace('&#39;', "'"))
  })
})

describe('exception handler defaults', () => {
  it('does not report validation failures (structural match), but reports other errors', () => {
    const handler = new ExceptionHandler()
    class ValidationError extends Error {
      status = 422
      errors = { a: ['bad'] }
    }
    expect(handler.shouldReport(new ValidationError())).toBe(false)
    expect(handler.shouldReport(Object.assign(new Error('x'), { status: 422, errors: {} }))).toBe(
      false,
    )
    expect(handler.shouldReport(Object.assign(new Error('x'), { status: 500 }))).toBe(true)
    handler.stopIgnoring(ValidationError)
    expect(handler.shouldReport(new ValidationError())).toBe(true)
  })

  it('renders page titles for 419 and 418', () => {
    const handler = new ExceptionHandler()
    const html = (status: number): string =>
      handler.render(new Request(), new HttpException(status)).body ?? ''
    expect(html(419)).toContain('<title>419 Page Expired</title>')
    expect(html(418)).toContain('<title>418 I')
    expect(html(429)).toContain('Too Many Requests')
    expect(html(503)).toContain('Service Unavailable')
    expect(html(451)).toContain('Unavailable For Legal Reasons')
  })
})
