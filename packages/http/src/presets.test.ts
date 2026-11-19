import { describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { cors, securityHeaders, throttle } from './presets'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

import type { Middleware } from './middleware'
import type { RateLimiterSeam } from './presets'

const get = (url: string, headers: Record<string, string> = {}): Request =>
  new Request({ method: 'GET', url, headers })

function kernelWith(middleware: Middleware[]): HttpKernel {
  const router = new Router()
  router.get('/x', () => Response.json({ ok: true }))
  router.post('/x', () => Response.json({ ok: true }))
  return new HttpKernel(router, { middleware })
}

/** A scriptable limiter that counts hits per key against a fixed cap (the cap comes from throttle's max). */
function countingLimiter(): RateLimiterSeam {
  const hits = new Map<string, number>()
  return {
    hit: (key) => {
      const next = (hits.get(key) ?? 0) + 1
      hits.set(key, next)
      return next
    },
    tooManyAttempts: (key, max) => (hits.get(key) ?? 0) >= max,
    availableIn: () => 42,
  }
}

describe('securityHeaders', () => {
  it('sets the baseline headers and omits HSTS over plain http', async () => {
    const kernel = kernelWith([securityHeaders()])
    const res = await kernel.handle(get('/x'))
    expect(res.headers['X-Content-Type-Options']).toBe('nosniff')
    expect(res.headers['X-Frame-Options']).toBe('SAMEORIGIN')
    expect(res.headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin')
    expect(res.headers['Strict-Transport-Security']).toBeUndefined()
  })

  it('adds HSTS only when the request is secure (X-Forwarded-Proto)', async () => {
    const kernel = kernelWith([securityHeaders({ hsts: true })])
    const trusted = new Request({
      url: '/x',
      headers: { 'x-forwarded-proto': 'https' },
      trustedProxies: true,
    })
    const res = await kernel.handle(trusted)
    expect(res.headers['Strict-Transport-Security']).toContain('max-age=31536000')
    // A client cannot claim TLS through an untrusted peer.
    const forged = await kernel.handle(get('/x', { 'x-forwarded-proto': 'https' }))
    expect(forged.headers['Strict-Transport-Security']).toBeUndefined()
  })

  it('never overwrites a header a route already set', async () => {
    const router = new Router()
    router.get('/x', () => Response.json({}).withHeaders({ 'X-Frame-Options': 'DENY' }))
    const kernel = new HttpKernel(router, { middleware: [securityHeaders()] })
    const res = await kernel.handle(get('/x'))
    expect(res.headers['X-Frame-Options']).toBe('DENY')
  })
})

describe('cors', () => {
  it('answers a preflight OPTIONS with the negotiated headers', async () => {
    const router = new Router()
    router.get('/x', () => Response.json({ ok: true }))
    const kernel = new HttpKernel(router, { middleware: [cors({ origin: 'https://app.test' })] })
    const res = await kernel.handle(
      new Request({
        method: 'OPTIONS',
        url: '/x',
        headers: {
          origin: 'https://app.test',
          'access-control-request-headers': 'content-type, authorization',
        },
      }),
    )
    expect(res.status).toBe(204)
    expect(res.headers['Access-Control-Allow-Origin']).toBe('https://app.test')
    expect(res.headers['Access-Control-Allow-Methods']).toContain('POST')
    expect(res.headers['Access-Control-Allow-Headers']).toBe('content-type, authorization')
  })

  it('stamps actual responses and denies a disallowed origin', async () => {
    const kernel = kernelWith([cors({ origin: ['https://app.test'] })])
    const allowed = await kernel.handle(get('/x', { origin: 'https://app.test' }))
    expect(allowed.headers['Access-Control-Allow-Origin']).toBe('https://app.test')
    const denied = await kernel.handle(get('/x', { origin: 'https://evil.test' }))
    expect(denied.headers['Access-Control-Allow-Origin']).toBeUndefined()
  })

  it('echoes any origin with *', async () => {
    const kernel = kernelWith([cors()])
    const res = await kernel.handle(get('/x', { origin: 'https://anything.test' }))
    expect(res.headers['Access-Control-Allow-Origin']).toBe('*')
  })
})

describe('throttle', () => {
  it('allows requests under the limit and 429s once exceeded', async () => {
    const kernel = kernelWith([throttle({ limiter: countingLimiter(), max: 2 })])
    const first = await kernel.handle(get('/x'))
    expect(first.status).toBe(200)
    const second = await kernel.handle(get('/x'))
    expect(second.status).toBe(200)
    const blocked = await kernel.handle(get('/x'))
    expect(blocked.status).toBe(429)
    expect(blocked.headers['Retry-After']).toBe('42')
    expect(blocked.headers['X-RateLimit-Remaining']).toBe('0')
  })

  it('scopes by the custom key so different keys do not contend', async () => {
    const kernel = kernelWith([
      throttle({ limiter: countingLimiter(), max: 1, key: (req) => req.string('u', 'anon') }),
    ])
    const a1 = await kernel.handle(get('/x?u=a'))
    expect(a1.status).toBe(200)
    const b1 = await kernel.handle(get('/x?u=b'))
    expect(b1.status).toBe(200)
    const a2 = await kernel.handle(get('/x?u=a'))
    expect(a2.status).toBe(429)
  })
})
