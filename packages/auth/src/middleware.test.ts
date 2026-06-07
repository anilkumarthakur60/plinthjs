import { Hasher } from '@mason/encryption'
import { HttpKernel, Request, Response, Router } from '@mason/http'
import { ArraySessionStore, SessionManager, startSession } from '@mason/session'
import { describe, expect, it } from 'vitest'

import { authenticateSession, authenticateToken, getUser } from './middleware'
import { ArrayUserProvider, GenericUser } from './providers'

const hasher = new Hasher({ cost: 16 })

function provider(): ArrayUserProvider {
  return new ArrayUserProvider(
    [
      new GenericUser({
        id: 1,
        email: 'a@b.c',
        password: hasher.make('secret'),
        api_token: 'tok-123',
      }),
    ],
    hasher,
  )
}

describe('authenticateToken middleware', () => {
  it('attaches the user on a valid token', async () => {
    const router = new Router()
    router.get('/me', (req) => Response.json({ id: getUser(req)?.getAuthIdentifier() ?? null }))
    const kernel = new HttpKernel(router, { middleware: [authenticateToken(provider())] })
    const res = await kernel.handle(
      new Request({ method: 'GET', url: '/me', headers: { authorization: 'Bearer tok-123' } }),
    )
    expect(res.status).toBe(200)
    expect(res.body).toBe('{"id":1}')
  })

  it('returns 401 without a token', async () => {
    const router = new Router()
    router.get('/me', () => Response.make('ok'))
    const kernel = new HttpKernel(router, { middleware: [authenticateToken(provider())] })
    const res = await kernel.handle(new Request({ method: 'GET', url: '/me' }))
    expect(res.status).toBe(401)
  })
})

async function loggedInKernel(): Promise<HttpKernel> {
  const store = new ArraySessionStore()
  await store.write('known', { 'auth.id': 1 })
  const manager = new SessionManager(store, { generateId: () => 'fresh' })
  const router = new Router()
  router.get('/me', (req) => Response.json({ id: getUser(req)?.getAuthIdentifier() ?? null }))
  return new HttpKernel(router, {
    middleware: [startSession(manager), authenticateSession(provider())],
  })
}

describe('authenticateSession middleware', () => {
  it('allows a logged-in session and attaches the user', async () => {
    const kernel = await loggedInKernel()
    const res = await kernel.handle(
      new Request({ method: 'GET', url: '/me', headers: { cookie: 'mason_session=known' } }),
    )
    expect(res.status).toBe(200)
    expect(res.body).toBe('{"id":1}')
  })

  it('returns 401 for a guest session', async () => {
    const manager = new SessionManager(new ArraySessionStore(), { generateId: () => 'fresh' })
    const router = new Router()
    router.get('/me', () => Response.make('ok'))
    const kernel = new HttpKernel(router, {
      middleware: [startSession(manager), authenticateSession(provider())],
    })
    const res = await kernel.handle(new Request({ method: 'GET', url: '/me' }))
    expect(res.status).toBe(401)
  })

  it('returns 500 when the session middleware did not run', async () => {
    const router = new Router()
    router.get('/me', () => Response.make('ok'))
    const kernel = new HttpKernel(router, { middleware: [authenticateSession(provider())] })
    const res = await kernel.handle(new Request({ method: 'GET', url: '/me' }))
    expect(res.status).toBe(500)
  })
})
