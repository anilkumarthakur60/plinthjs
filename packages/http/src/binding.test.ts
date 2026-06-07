import { describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

interface User {
  id: string
  name: string
}

const USERS: Record<string, User> = { '1': { id: '1', name: 'Ada' } }
const get = (url: string): Request => new Request({ method: 'GET', url })

describe('route-model binding', () => {
  it('resolves a bound model and exposes it via req.route()', async () => {
    const router = new Router()
    router.bind('user', (id) => USERS[id] ?? null)
    router.get('/users/{user}', (req) => Response.json(req.route<User>('user') ?? null))

    const res = await new HttpKernel(router).handle(get('/users/1'))
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body ?? 'null')).toEqual({ id: '1', name: 'Ada' })
  })

  it('404s when the binding resolves to nothing', async () => {
    const router = new Router()
    router.bind('user', (id) => USERS[id] ?? null)
    router.get('/users/{user}', (req) => Response.json(req.route('user') ?? null))

    const res = await new HttpKernel(router).handle(get('/users/999'))
    expect(res.status).toBe(404)
  })

  it('supports async resolvers', async () => {
    const router = new Router()
    router.bind('user', (id) => Promise.resolve(USERS[id] ?? null))
    router.get('/users/{user}', (req) => Response.json(req.route<User>('user')?.name ?? null))

    const res = await new HttpKernel(router).handle(get('/users/1'))
    expect(res.body).toBe('"Ada"')
  })

  it('falls back to the raw route param when no binding is registered', async () => {
    const router = new Router()
    router.get('/users/{id}', (req) => Response.make(req.route<string>('id') ?? ''))

    const res = await new HttpKernel(router).handle(get('/users/42'))
    expect(res.body).toBe('42')
  })

  it('passes the request to the resolver', async () => {
    const router = new Router()
    router.bind('user', (id, req) => ({ id, method: req.method() }))
    router.get('/users/{user}', (req) => Response.json(req.route('user') ?? null))

    const res = await new HttpKernel(router).handle(get('/users/7'))
    expect(JSON.parse(res.body ?? 'null')).toEqual({ id: '7', method: 'GET' })
  })
})
