import { describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

const ok: () => Response = () => Response.make('ok')
const KEY = 'base64:super-secret-app-key'

function router(): Router {
  const r = new Router({ key: KEY })
  r.get('/unsubscribe/{user}', ok).name('unsubscribe')
  r.get('/download', ok).name('download')
  return r
}

/** Build a synthetic GET request for a `path?query` URL. */
const get = (url: string): Request => new Request({ method: 'GET', url })

describe('Router - signedUrl', () => {
  it('appends a signature query parameter', () => {
    const url = router().signedUrl('unsubscribe', { user: 1 })
    expect(url).toMatch(/^\/unsubscribe\/1\?signature=[a-f0-9]{64}$/)
  })

  it('includes extra query parameters in the signed URL', () => {
    const url = router().signedUrl('download', {}, undefined, { file: 'invoice.pdf' })
    expect(url).toContain('file=invoice.pdf')
    expect(url).toContain('signature=')
  })

  it('includes an expires parameter when an expiry is given', () => {
    const expiresAt = new Date(Date.now() + 60_000)
    const url = router().signedUrl('download', {}, expiresAt)
    expect(url).toContain(`expires=${Math.floor(expiresAt.getTime() / 1000)}`)
    expect(url).toContain('signature=')
  })

  it('accepts a unix-seconds number as the expiry', () => {
    const expires = Math.floor(Date.now() / 1000) + 120
    const url = router().signedUrl('download', {}, expires)
    expect(url).toContain(`expires=${expires}`)
  })

  it('throws when no signing key is configured', () => {
    const r = new Router()
    r.get('/x', ok).name('x')
    expect(() => r.signedUrl('x')).toThrow(/signing key/)
  })

  it('temporarySignedUrl sets an expiry in the near future', () => {
    const url = router().temporarySignedUrl('download', 300)
    const expires = Number(new URL(url, 'http://localhost').searchParams.get('expires'))
    const now = Math.floor(Date.now() / 1000)
    expect(expires).toBeGreaterThanOrEqual(now + 299)
    expect(expires).toBeLessThanOrEqual(now + 301)
  })
})

describe('Router - hasValidSignature / validateSignature', () => {
  it('accepts a freshly signed URL', () => {
    const r = router()
    const url = r.signedUrl('unsubscribe', { user: 7 })
    expect(r.hasValidSignature(get(url))).toBe(true)
    expect(r.validateSignature(url)).toBe('valid')
  })

  it('rejects a request with no signature', () => {
    const r = router()
    expect(r.hasValidSignature(get('/unsubscribe/7'))).toBe(false)
    expect(r.validateSignature('/unsubscribe/7')).toBe('missing')
  })

  it('rejects a tampered path', () => {
    const r = router()
    const url = r.signedUrl('unsubscribe', { user: 7 })
    const tampered = url.replace('/unsubscribe/7', '/unsubscribe/8')
    expect(r.hasValidSignature(get(tampered))).toBe(false)
    expect(r.validateSignature(tampered)).toBe('invalid')
  })

  it('rejects a tampered query parameter', () => {
    const r = router()
    const url = r.signedUrl('download', {}, undefined, { file: 'invoice.pdf' })
    const tampered = url.replace('invoice.pdf', 'secret.pdf')
    expect(r.validateSignature(tampered)).toBe('invalid')
  })

  it('rejects a mutated signature', () => {
    const r = router()
    const url = r.signedUrl('unsubscribe', { user: 7 })
    const tampered = url.replace(
      /signature=([a-f0-9])/,
      (_m, c: string) => `signature=${c === 'a' ? 'b' : 'a'}`,
    )
    expect(r.validateSignature(tampered)).toBe('invalid')
  })

  it('verifies regardless of query-parameter order', () => {
    const r = router()
    const url = r.signedUrl('download', {}, undefined, { a: '1', b: '2' })
    const parsed = new URL(url, 'http://localhost')
    const sig = parsed.searchParams.get('signature')
    // Re-order the query: b before a, signature last.
    const reordered = `/download?b=2&a=1&signature=${sig ?? ''}`
    expect(r.validateSignature(reordered)).toBe('valid')
  })

  it('rejects an expired signature', () => {
    const r = router()
    const past = Math.floor(Date.now() / 1000) - 10
    const url = r.signedUrl('download', {}, past)
    expect(r.validateSignature(url)).toBe('expired')
    expect(r.hasValidSignature(get(url))).toBe(false)
  })

  it('accepts an unexpired signature', () => {
    const r = router()
    const future = Math.floor(Date.now() / 1000) + 600
    const url = r.signedUrl('download', {}, future)
    expect(r.validateSignature(url)).toBe('valid')
  })

  it('rejects when verified under a different key', () => {
    const signer = router()
    const url = signer.signedUrl('unsubscribe', { user: 7 })
    const verifier = new Router({ key: 'a-different-key' })
    verifier.get('/unsubscribe/{user}', ok).name('unsubscribe')
    expect(verifier.validateSignature(url)).toBe('invalid')
  })

  it('setSigningKey configures the key after construction', () => {
    const r = new Router()
    r.get('/x', ok).name('x')
    r.setSigningKey(KEY)
    const url = r.signedUrl('x')
    expect(r.validateSignature(url)).toBe('valid')
  })
})

describe('Router - signedMiddleware', () => {
  it('passes a validly signed request through the kernel', async () => {
    const r = router()
    const url = r.signedUrl('unsubscribe', { user: 9 })
    r.getRoutes()
    const match = r.match('GET', new URL(url, 'http://localhost').pathname)
    if (match.type === 'matched') match.route.middleware(r.signedMiddleware())
    const res = await new HttpKernel(r).handle(get(url))
    expect(res.status).toBe(200)
    expect(res.body).toBe('ok')
  })

  it('aborts an unsigned request with a 403', async () => {
    const r = router()
    const match = r.match('GET', '/unsubscribe/9')
    if (match.type === 'matched') match.route.middleware(r.signedMiddleware())
    const res = await new HttpKernel(r).handle(get('/unsubscribe/9'))
    expect(res.status).toBe(403)
  })

  it('aborts a tampered request with a 403', async () => {
    const r = router()
    const url = r.signedUrl('unsubscribe', { user: 9 })
    const tampered = url.replace('/unsubscribe/9', '/unsubscribe/10')
    const match = r.match('GET', '/unsubscribe/10')
    if (match.type === 'matched') match.route.middleware(r.signedMiddleware())
    const res = await new HttpKernel(r).handle(get(tampered))
    expect(res.status).toBe(403)
  })
})
