import { HttpKernel, Request, Response, Router } from '@plinthjs/http'
import { describe, expect, it } from 'vitest'

import { SessionManager } from './manager'
import { startSession, verifyCsrfToken } from './middleware'
import { ArraySessionStore } from './store'

import type { CsrfOptions } from './middleware'

async function kernelWith(options: CsrfOptions): Promise<HttpKernel> {
  const store = new ArraySessionStore()
  await store.write('known', { _token: 'TOKEN' })
  const manager = new SessionManager(store, { generateId: () => 'fresh' })
  const router = new Router()
  router.get('/form', () => Response.make('ok'))
  router.post('/submit', () => Response.json({ ok: true }))
  router.post('/webhooks/stripe', () => Response.json({ hook: true }))
  return new HttpKernel(router, { middleware: [startSession(manager), verifyCsrfToken(options)] })
}

const post = (url: string): Request =>
  new Request({ method: 'POST', url, headers: { cookie: 'plinth_session=known' } })

const get = (url: string): Request =>
  new Request({ method: 'GET', url, headers: { cookie: 'plinth_session=known' } })

const xsrfCookie = (res: Response): string | undefined =>
  res.cookies().find((c) => c.startsWith('XSRF-TOKEN='))

describe('verifyCsrfToken except exclusions', () => {
  it('bypasses verification for an excepted wildcard path', async () => {
    const kernel = await kernelWith({ except: ['webhooks/*'] })
    const res = await kernel.handle(post('/webhooks/stripe'))
    expect(res.status).toBe(200)
    expect(res.body).toBe('{"hook":true}')
  })

  it('still enforces the token on non-excepted paths', async () => {
    const kernel = await kernelWith({ except: ['webhooks/*'] })
    const res = await kernel.handle(post('/submit'))
    expect(res.status).toBe(419)
  })

  it('ignores leading slashes in patterns', async () => {
    const kernel = await kernelWith({ except: ['/webhooks/stripe'] })
    const res = await kernel.handle(post('/webhooks/stripe'))
    expect(res.status).toBe(200)
  })

  it('a bare "*" exempts every path', async () => {
    const kernel = await kernelWith({ except: ['*'] })
    const submit = await kernel.handle(post('/submit'))
    const hook = await kernel.handle(post('/webhooks/stripe'))
    expect(submit.status).toBe(200)
    expect(hook.status).toBe(200)
  })

  it('with no except, all state-changing requests require a token', async () => {
    const kernel = await kernelWith({})
    const hook = await kernel.handle(post('/webhooks/stripe'))
    const submit = await kernel.handle(post('/submit'))
    expect(hook.status).toBe(419)
    expect(submit.status).toBe(419)
  })
})

describe('verifyCsrfToken cookie options', () => {
  it('applies sameSite, secure, path, and domain to the published cookie', async () => {
    const kernel = await kernelWith({
      sameSite: 'Strict',
      secure: true,
      path: '/app',
      domain: 'example.com',
    })
    const cookie = xsrfCookie(await kernel.handle(get('/form')))
    expect(cookie).toBeDefined()
    expect(cookie).toContain('SameSite=Strict')
    expect(cookie).toContain('Secure')
    expect(cookie).toContain('Path=/app')
    expect(cookie).toContain('Domain=example.com')
  })

  it('defaults to Path=/ and SameSite=Lax', async () => {
    const kernel = await kernelWith({})
    const cookie = xsrfCookie(await kernel.handle(get('/form')))
    expect(cookie).toContain('Path=/')
    expect(cookie).toContain('SameSite=Lax')
  })
})
