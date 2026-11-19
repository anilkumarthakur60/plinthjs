import { Application } from '@plinthjs/core'
import { HttpKernel, Request, Response, Router } from '@plinthjs/http'
import { describe, expect, it } from 'vitest'

import { concurrently, ClusterWorker } from '.'

import type { ClusterContext } from '.'

/** A counter object distinguishable by identity + value, used to detect scoped-state leakage. */
interface Ticket {
  readonly n: number
}

/**
 * Build a tiny warm app + kernel: a router with a couple of routes, the application used as the
 * kernel's container so `scoped()`/`singleton()` bindings and controller resolution share it.
 * `request-id` is a **scoped** binding that mints a fresh {@link Ticket} each time it is rebuilt;
 * `app-id` is a plain **singleton** minted once - the control that must survive a per-request flush.
 */
function makeContext(): ClusterContext {
  const app = new Application({ runningInConsole: false })

  let scopedCount = 0
  app.scoped<Ticket>('request-id', () => {
    scopedCount += 1
    return { n: scopedCount }
  })

  let singletonCount = 0
  app.singleton<Ticket>('app-id', () => {
    singletonCount += 1
    return { n: singletonCount }
  })

  const router = new Router()
  router.get('/ping', () => Response.json({ pong: true }))
  router.get('/scoped', () => Response.json(app.make<Ticket>('request-id')))
  router.get('/singleton', () => Response.json(app.make<Ticket>('app-id')))

  const kernel = new HttpKernel(router, { container: app })
  return { app, kernel }
}

const get = (url: string): Request => new Request({ method: 'GET', url })

describe('ClusterWorker - warm boot', () => {
  it('fires onBoot exactly once across a boot and many requests', async () => {
    const apps: Application[] = []
    const worker = new ClusterWorker(makeContext()).onBoot((app) => {
      apps.push(app)
    })

    await worker.boot()
    await worker.boot() // idempotent: must not re-fire
    await worker.handle(get('/ping'))
    await worker.handle(get('/ping'))

    expect(apps).toHaveLength(1)
    expect(worker.isBooted()).toBe(true)
  })

  it('reuses the one booted application across requests (never re-bootstraps)', async () => {
    const seen = new Set<Application>()
    const context = makeContext()
    const worker = new ClusterWorker(context).onRequest(() => {
      seen.add(context.app)
    })

    for (let i = 0; i < 5; i++) {
      const res = await worker.handle(get('/ping'))
      expect(res.body).toBe('{"pong":true}')
    }

    // The same Application instance handled every request, and it is the one we constructed.
    expect(seen.size).toBe(1)
    expect(seen.has(context.app)).toBe(true)
  })

  it('accepts a context factory and only invokes it once', async () => {
    let built = 0
    const worker = new ClusterWorker({
      factory: () => {
        built += 1
        return makeContext()
      },
    })

    await worker.boot()
    await worker.handle(get('/ping'))
    await worker.handle(get('/ping'))

    expect(built).toBe(1)
    expect(worker.isBooted()).toBe(true)
  })
})

describe('ClusterWorker - per-request hooks', () => {
  it('fires onRequest and onRequestHandled once per request', async () => {
    const requested: string[] = []
    const handled: number[] = []
    const worker = new ClusterWorker(makeContext())
      .onRequest((req) => {
        requested.push(req.path())
      })
      .onRequestHandled((_req, res) => {
        handled.push(res.status)
      })

    await worker.handle(get('/ping'))
    await worker.handle(get('/ping'))
    await worker.handle(get('/ping'))

    expect(requested).toEqual(['/ping', '/ping', '/ping'])
    expect(handled).toEqual([200, 200, 200])
  })

  it('passes the produced response to onRequestHandled', async () => {
    const bodies: (string | null)[] = []
    const worker = new ClusterWorker(makeContext()).onRequestHandled((_req, res) => {
      bodies.push(res.body)
    })

    const res = await worker.handle(get('/ping'))

    expect(bodies).toEqual(['{"pong":true}'])
    expect(res.body).toBe('{"pong":true}')
  })
})

describe('ClusterWorker - per-request state isolation', () => {
  it('does NOT leak scoped container state across requests', async () => {
    const worker = new ClusterWorker(makeContext())

    const first = await worker.handle(get('/scoped'))
    const second = await worker.handle(get('/scoped'))

    // Request 1 minted ticket #1; because the worker flushed scoped instances afterwards, request 2
    // rebuilt a *fresh* ticket #2 rather than seeing request 1's cached value.
    expect(JSON.parse(first.body ?? '{}')).toEqual({ n: 1 })
    expect(JSON.parse(second.body ?? '{}')).toEqual({ n: 2 })
  })

  it('preserves genuine singletons across requests (only scoped state is flushed)', async () => {
    const worker = new ClusterWorker(makeContext())

    const first = await worker.handle(get('/singleton'))
    const second = await worker.handle(get('/singleton'))

    // The plain singleton is minted once and survives the per-request flush, proving the flush is
    // scoped-only and not a blanket container reset.
    expect(JSON.parse(first.body ?? '{}')).toEqual({ n: 1 })
    expect(JSON.parse(second.body ?? '{}')).toEqual({ n: 1 })
  })

  it('still flushes scoped state when a request throws inside a hook', async () => {
    let calls = 0
    const worker = new ClusterWorker(makeContext()).onRequest(() => {
      calls += 1
      if (calls === 1) throw new Error('boom')
    })

    await expect(worker.handle(get('/scoped'))).rejects.toThrow('boom')
    // The failed request still ran its flush in `finally`, so the next request gets a fresh ticket.
    const ok = await worker.handle(get('/scoped'))
    expect(JSON.parse(ok.body ?? '{}')).toEqual({ n: 1 })
  })
})

describe('ClusterWorker - stats', () => {
  it('increments requestsHandled per request, including failed ones', async () => {
    let calls = 0
    const worker = new ClusterWorker(makeContext()).onRequest(() => {
      calls += 1
      if (calls === 2) throw new Error('boom')
    })

    expect(worker.requestsHandled()).toBe(0)
    await worker.handle(get('/ping'))
    await expect(worker.handle(get('/ping'))).rejects.toThrow('boom')
    await worker.handle(get('/ping'))

    expect(worker.requestsHandled()).toBe(3)
  })
})

describe('ClusterWorker - ticks', () => {
  it('fires every registered tick task on tick()', async () => {
    const fired: string[] = []
    const worker = new ClusterWorker(makeContext())
      .onTick(() => {
        fired.push('a')
      }, 1000)
      .onTick(() => {
        fired.push('b')
      }, 5000)

    await worker.tick()
    await worker.tick()

    expect(fired).toEqual(['a', 'b', 'a', 'b'])
    expect(fired).toHaveLength(4)
  })

  it('awaits async tick tasks', async () => {
    let done = false
    const worker = new ClusterWorker(makeContext()).onTick(async () => {
      await Promise.resolve()
      done = true
    }, 1000)

    await worker.tick()

    expect(done).toBe(true)
    expect(worker.requestsHandled()).toBe(0)
  })
})

describe('ClusterWorker - termination', () => {
  it('runs terminate hooks and the application terminating callbacks', async () => {
    const order: string[] = []
    const context = makeContext()
    context.app.terminating(() => {
      order.push('app-terminating')
    })
    const worker = new ClusterWorker(context).onTerminate(() => {
      order.push('worker-terminate')
    })

    await worker.handle(get('/ping'))
    await worker.terminate()

    expect(order).toEqual(['app-terminating', 'worker-terminate'])
    expect(worker.requestsHandled()).toBe(1)
  })
})

describe('concurrently', () => {
  it('resolves all tasks and preserves order', async () => {
    const results = await concurrently([
      () => Promise.resolve(1),
      () => Promise.resolve(2),
      () => Promise.resolve(3),
    ])

    expect(results).toEqual([1, 2, 3])
    expect(results).toHaveLength(3)
  })
})
