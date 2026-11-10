import { Container } from '@plinthjs/core'
import { describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

/** A single-action (invokable) controller: the kernel calls its `__invoke`. */
class ShowDashboard {
  __invoke(req: Request): Response {
    return Response.json({ invoked: true, user: req.param('user') ?? null })
  }
}

/** An invokable resolved via a container binding (to prove resolution goes through make()). */
class GreetController {
  constructor(private readonly message: string) {}
  __invoke(): Response {
    return Response.make(this.message)
  }
}

const get = (url: string): Request => new Request({ method: 'GET', url })

describe('Invokable controllers — bare class handler', () => {
  it('dispatches a bare controller class to __invoke', async () => {
    const router = new Router()
    router.get('/dashboard', ShowDashboard)
    const kernel = new HttpKernel(router, { container: new Container() })
    const res = await kernel.handle(get('/dashboard'))
    expect(res.status).toBe(200)
    expect(res.body).toBe('{"invoked":true,"user":null}')
  })

  it('passes route parameters into __invoke', async () => {
    const router = new Router()
    router.get('/dashboard/{user}', ShowDashboard)
    const kernel = new HttpKernel(router, { container: new Container() })
    const res = await kernel.handle(get('/dashboard/7'))
    expect(res.body).toBe('{"invoked":true,"user":"7"}')
  })

  it('still treats a plain closure as a closure (not an invokable)', async () => {
    const router = new Router()
    router.get('/closure', () => Response.make('from-closure'))
    const kernel = new HttpKernel(router, { container: new Container() })
    const res = await kernel.handle(get('/closure'))
    expect(res.body).toBe('from-closure')
    expect(res.status).toBe(200)
  })
})

describe('Invokable controllers — [Controller] tuple handler', () => {
  it('dispatches a single-element [Controller] tuple to __invoke', async () => {
    const router = new Router()
    router.get('/single', [ShowDashboard])
    const kernel = new HttpKernel(router, { container: new Container() })
    const res = await kernel.handle(get('/single'))
    expect(res.status).toBe(200)
    expect(res.body).toBe('{"invoked":true,"user":null}')
  })

  it('resolves the invokable through the container binding', async () => {
    const router = new Router()
    router.get('/greet', GreetController)
    const container = new Container()
    container.bind(GreetController, () => new GreetController('hi'))
    const kernel = new HttpKernel(router, { container })
    const res = await kernel.handle(get('/greet'))
    expect(res.status).toBe(200)
    expect(res.body).toBe('hi')
  })
})
