import { HttpKernel, Request, Response, Router } from '@plinthjs/http'
import { describe, expect, it } from 'vitest'

import { SessionManager } from './manager'
import { getSession, startSession, verifyCsrfToken } from './middleware'
import { ArraySessionStore } from './store'

import type { StartSessionOptions } from './middleware'

function sequentialIds(): () => string {
  let n = 0
  return () => {
    n += 1
    return `sess-${n}`
  }
}

const cookieValue = (header: string, name: string): string | undefined =>
  new RegExp(`${name}=([^;]+)`).exec(header)?.[1]

describe('startSession middleware', () => {
  it('attaches a session handlers can read/write and persists it across requests', async () => {
    const store = new ArraySessionStore()
    const manager = new SessionManager(store, { generateId: sequentialIds() })
    const router = new Router()
    router.get('/visit', (req) => {
      const session = getSession(req)
      if (!session) throw new Error('session missing')
      const count = (session.get<number>('count') ?? 0) + 1
      session.put('count', count)
      return Response.json({ count })
    })
    const kernel = new HttpKernel(router, { middleware: [startSession(manager)] })

    const first = await kernel.handle(new Request({ method: 'GET', url: '/visit' }))
    expect(first.body).toBe('{"count":1}')
    const setCookie = first.cookies().find((c) => c.startsWith('plinth_session='))
    expect(setCookie).toBeDefined()
    const id = cookieValue(setCookie ?? '', 'plinth_session') ?? ''

    const second = await kernel.handle(
      new Request({ method: 'GET', url: '/visit', headers: { cookie: `plinth_session=${id}` } }),
    )
    expect(second.body).toBe('{"count":2}')
  })

  it('mints a fresh session id when no cookie is present', async () => {
    const store = new ArraySessionStore()
    const manager = new SessionManager(store, { generateId: sequentialIds() })
    const router = new Router()
    router.get('/', () => Response.make('ok'))
    const kernel = new HttpKernel(router, { middleware: [startSession(manager)] })
    const res = await kernel.handle(new Request({ method: 'GET', url: '/' }))
    expect(res.cookies().some((c) => c.startsWith('plinth_session=sess-1'))).toBe(true)
  })

  it('can end the session with the browser and share the cookie with scripts', async () => {
    const router = new Router()
    router.get('/', () => Response.make('ok'))
    const cookie = async (options: StartSessionOptions): Promise<string> => {
      const manager = new SessionManager(new ArraySessionStore())
      const kernel = new HttpKernel(router, { middleware: [startSession(manager, options)] })
      const response = await kernel.handle(new Request({ method: 'GET', url: '/' }))
      return response.cookies().join('\n')
    }
    expect(await cookie({ lifetime: 60 })).toMatch(/Max-Age=60.*HttpOnly/)
    const open = await cookie({ lifetime: 60, expireOnClose: true, httpOnly: false })
    expect(open).not.toMatch(/Max-Age|HttpOnly/)
  })

  it('persists the session even when the handler throws', async () => {
    const store = new ArraySessionStore()
    const manager = new SessionManager(store, { generateId: () => 'sess-x' })
    const router = new Router()
    router.get('/boom', (req) => {
      getSession(req)?.put('touched', true)
      throw new Error('boom')
    })
    const kernel = new HttpKernel(router, { middleware: [startSession(manager)] })
    const res = await kernel.handle(new Request({ method: 'GET', url: '/boom' }))
    expect(res.status).toBe(500)
    expect(await store.read('sess-x')).toMatchObject({ touched: true })
  })
})

async function seeded(token: string): Promise<HttpKernel> {
  const store = new ArraySessionStore()
  await store.write('known', { _token: token })
  const manager = new SessionManager(store, { generateId: () => 'fresh' })
  const router = new Router()
  router.get('/form', () => Response.make('ok'))
  router.post('/submit', () => Response.json({ ok: true }))
  return new HttpKernel(router, { middleware: [startSession(manager), verifyCsrfToken()] })
}

function post(headers: Record<string, string>, body?: string): Request {
  return new Request({
    method: 'POST',
    url: '/submit',
    headers: { cookie: 'plinth_session=known', ...headers },
    ...(body === undefined ? {} : { body }),
  })
}

describe('verifyCsrfToken middleware', () => {
  it('allows safe methods and publishes an XSRF-TOKEN cookie', async () => {
    const kernel = await seeded('TOKEN')
    const res = await kernel.handle(
      new Request({ method: 'GET', url: '/form', headers: { cookie: 'plinth_session=known' } }),
    )
    expect(res.status).toBe(200)
    expect(res.cookies().some((c) => c.startsWith('XSRF-TOKEN=TOKEN'))).toBe(true)
  })

  it('publishes the new token when the request changes it, as logging in does', async () => {
    const store = new ArraySessionStore()
    await store.write('known', { _token: 'OLD' })
    const router = new Router()
    let current: string | undefined
    router.post('/submit', (req) => {
      getSession(req)?.regenerateToken()
      current = getSession(req)?.token()
      return Response.json({ ok: true })
    })
    const kernel = new HttpKernel(router, {
      middleware: [startSession(new SessionManager(store)), verifyCsrfToken()],
    })
    const res = await kernel.handle(post({ 'x-csrf-token': 'OLD' }))
    expect(res.status).toBe(200)
    expect(current).not.toBe('OLD')
    expect(res.cookies().some((c) => c.startsWith(`XSRF-TOKEN=${current ?? ''};`))).toBe(true)
  })

  it('rejects a POST without a token with 419', async () => {
    const kernel = await seeded('TOKEN')
    const res = await kernel.handle(post({}))
    expect(res.status).toBe(419)
  })

  it('accepts a POST with a matching _token field', async () => {
    const kernel = await seeded('TOKEN')
    const body = new URLSearchParams({ _token: 'TOKEN' }).toString()
    const res = await kernel.handle(
      post({ 'content-type': 'application/x-www-form-urlencoded' }, body),
    )
    expect(res.status).toBe(200)
  })

  it('accepts a POST with a matching X-CSRF-TOKEN header', async () => {
    const kernel = await seeded('TOKEN')
    const res = await kernel.handle(post({ 'x-csrf-token': 'TOKEN' }))
    expect(res.status).toBe(200)
  })

  it('rejects a POST with a wrong token with 419', async () => {
    const kernel = await seeded('TOKEN')
    const body = new URLSearchParams({ _token: 'WRONG' }).toString()
    const res = await kernel.handle(
      post({ 'content-type': 'application/x-www-form-urlencoded' }, body),
    )
    expect(res.status).toBe(419)
  })

  it('errors with 500 when the session middleware did not run', async () => {
    const router = new Router()
    router.post('/x', () => Response.make('ok'))
    const kernel = new HttpKernel(router, { middleware: [verifyCsrfToken()] })
    const res = await kernel.handle(new Request({ method: 'POST', url: '/x' }))
    expect(res.status).toBe(500)
  })
})
