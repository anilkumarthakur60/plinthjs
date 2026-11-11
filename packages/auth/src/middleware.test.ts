import { Hasher } from '@plinthjs/encryption'
import { HttpKernel, Request, Response, Router } from '@plinthjs/http'
import { ArraySessionStore, Session, SessionManager, startSession } from '@plinthjs/session'
import { describe, expect, it } from 'vitest'

import { PASSWORD_HASH_SESSION_KEY } from './guards'
import {
  authenticateSession,
  authenticateToken,
  confirmPassword,
  getUser,
  PASSWORD_CONFIRMED_AT_SESSION_KEY,
  redirectIfAuthenticated,
  requirePassword,
} from './middleware'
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
      new Request({ method: 'GET', url: '/me', headers: { cookie: 'plinth_session=known' } }),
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

describe('authenticateSession - password-hash check (AuthenticateSession)', () => {
  it('stamps the password hash into the session on first sight', async () => {
    const store = new ArraySessionStore()
    await store.write('known', { 'auth.id': 1 })
    const manager = new SessionManager(store, { generateId: () => 'fresh' })
    const users = provider()
    const router = new Router()
    router.get('/me', () => Response.make('ok'))
    const kernel = new HttpKernel(router, {
      middleware: [startSession(manager), authenticateSession(users)],
    })
    const res = await kernel.handle(
      new Request({ method: 'GET', url: '/me', headers: { cookie: 'plinth_session=known' } }),
    )
    expect(res.status).toBe(200)
    const persisted = await store.read('known')
    const user = await users.retrieveById(1)
    expect(persisted?.[PASSWORD_HASH_SESSION_KEY]).toBe(user!.getAuthPassword())
  })

  it('logs out a session whose stored password hash is stale', async () => {
    const store = new ArraySessionStore()
    await store.write('known', { 'auth.id': 1, [PASSWORD_HASH_SESSION_KEY]: 'stale-hash' })
    const manager = new SessionManager(store, { generateId: () => 'fresh' })
    const router = new Router()
    router.get('/me', () => Response.make('ok'))
    const kernel = new HttpKernel(router, {
      middleware: [startSession(manager), authenticateSession(provider())],
    })
    const res = await kernel.handle(
      new Request({ method: 'GET', url: '/me', headers: { cookie: 'plinth_session=known' } }),
    )
    expect(res.status).toBe(401)
  })
})

describe('redirectIfAuthenticated middleware', () => {
  it('redirects an authenticated session to the home route', async () => {
    const store = new ArraySessionStore()
    await store.write('known', { 'auth.id': 1 })
    const manager = new SessionManager(store, { generateId: () => 'fresh' })
    const router = new Router()
    router.get('/login', () => Response.make('login form'))
    const kernel = new HttpKernel(router, {
      middleware: [startSession(manager), redirectIfAuthenticated(provider())],
    })
    const res = await kernel.handle(
      new Request({ method: 'GET', url: '/login', headers: { cookie: 'plinth_session=known' } }),
    )
    expect(res.status).toBe(302)
    expect(res.headers['Location']).toBe('/home')
  })

  it('lets guests through to the page', async () => {
    const manager = new SessionManager(new ArraySessionStore(), { generateId: () => 'fresh' })
    const router = new Router()
    router.get('/login', () => Response.make('login form'))
    const kernel = new HttpKernel(router, {
      middleware: [startSession(manager), redirectIfAuthenticated(provider())],
    })
    const res = await kernel.handle(new Request({ method: 'GET', url: '/login' }))
    expect(res.status).toBe(200)
    expect(res.body).toBe('login form')
  })

  it('passes through when no session middleware ran', async () => {
    const router = new Router()
    router.get('/login', () => Response.make('login form'))
    const kernel = new HttpKernel(router, { middleware: [redirectIfAuthenticated(provider())] })
    const res = await kernel.handle(new Request({ method: 'GET', url: '/login' }))
    expect(res.status).toBe(200)
  })
})

const NOW_SECONDS = 1_000_000

/** A kernel whose `/secure` route sits behind `requirePassword` at a frozen clock. */
function passwordProtectedKernel(store: ArraySessionStore): HttpKernel {
  const manager = new SessionManager(store, { generateId: () => 'fresh' })
  const router = new Router()
  router.get('/secure', () => Response.make('secret'))
  return new HttpKernel(router, {
    middleware: [
      startSession(manager),
      requirePassword('/confirm-password', 10_800, () => new Date(NOW_SECONDS * 1000)),
    ],
  })
}

describe('requirePassword middleware', () => {
  it('redirects browsers without a recent confirmation', async () => {
    const kernel = passwordProtectedKernel(new ArraySessionStore())
    const res = await kernel.handle(new Request({ method: 'GET', url: '/secure' }))
    expect(res.status).toBe(302)
    expect(res.headers['Location']).toBe('/confirm-password')
  })

  it('renders 423 Locked for JSON clients', async () => {
    const kernel = passwordProtectedKernel(new ArraySessionStore())
    const res = await kernel.handle(
      new Request({ method: 'GET', url: '/secure', headers: { accept: 'application/json' } }),
    )
    expect(res.status).toBe(423)
  })

  it('passes when the confirmation timestamp is fresh', async () => {
    const store = new ArraySessionStore()
    await store.write('known', { [PASSWORD_CONFIRMED_AT_SESSION_KEY]: NOW_SECONDS - 60 })
    const kernel = passwordProtectedKernel(store)
    const res = await kernel.handle(
      new Request({ method: 'GET', url: '/secure', headers: { cookie: 'plinth_session=known' } }),
    )
    expect(res.status).toBe(200)
    expect(res.body).toBe('secret')
  })

  it('redirects once the confirmation has expired', async () => {
    const store = new ArraySessionStore()
    await store.write('known', { [PASSWORD_CONFIRMED_AT_SESSION_KEY]: NOW_SECONDS - 10_801 })
    const kernel = passwordProtectedKernel(store)
    const res = await kernel.handle(
      new Request({ method: 'GET', url: '/secure', headers: { cookie: 'plinth_session=known' } }),
    )
    expect(res.status).toBe(302)
  })
})

describe('confirmPassword', () => {
  it('stamps the confirmation timestamp when the password matches', async () => {
    const users = provider()
    const user = (await users.retrieveById(1))!
    const session = new Session('s', {})
    const confirmed = await confirmPassword(
      users,
      session,
      user,
      'secret',
      () => new Date(NOW_SECONDS * 1000),
    )
    expect(confirmed).toBe(true)
    expect(session.get(PASSWORD_CONFIRMED_AT_SESSION_KEY)).toBe(NOW_SECONDS)
  })

  it('returns false and leaves the session untouched on a wrong password', async () => {
    const users = provider()
    const user = (await users.retrieveById(1))!
    const session = new Session('s', {})
    expect(await confirmPassword(users, session, user, 'wrong')).toBe(false)
    expect(session.get(PASSWORD_CONFIRMED_AT_SESSION_KEY)).toBeNull()
  })
})
