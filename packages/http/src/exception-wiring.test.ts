import { Container } from '@plinthjs/core'
import { describe, expect, it } from 'vitest'

import { EXCEPTION_HANDLER, ExceptionHandler } from './exceptions'
import { HttpKernel } from './kernel'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

const get = (url: string): Request => new Request({ method: 'GET', url })

/** A route whose handler throws a non-HTTP error (so it is reported, not ignored). */
const boomRouter = (message = 'boom'): Router => {
  const router = new Router()
  router.get('/boom', () => {
    throw new Error(message)
  })
  return router
}

describe('HttpKernel - exception handler resolution', () => {
  it('resolves a container-bound handler under EXCEPTION_HANDLER', async () => {
    const reported: unknown[] = []
    const handler = new ExceptionHandler().reportUsing((error) => {
      reported.push(error)
    })
    const container = new Container()
    container.instance(EXCEPTION_HANDLER, handler)

    const kernel = new HttpKernel(boomRouter('from-container'), { container })
    expect(kernel.getExceptionHandler()).toBe(handler)

    const res = await kernel.handle(get('/boom'))
    expect(res.status).toBe(500)
    expect(reported).toHaveLength(1)
    expect((reported[0] as Error).message).toBe('from-container')
  })

  it('lets an explicit exceptionHandler option win over a container binding', () => {
    const bound = new ExceptionHandler()
    const explicit = new ExceptionHandler()
    const container = new Container()
    container.instance(EXCEPTION_HANDLER, bound)

    const kernel = new HttpKernel(new Router(), { container, exceptionHandler: explicit })
    expect(kernel.getExceptionHandler()).toBe(explicit)
    expect(kernel.getExceptionHandler()).not.toBe(bound)
  })

  it('falls back to a fresh handler when nothing is bound (default behavior unchanged)', async () => {
    const kernel = new HttpKernel(new Router())
    expect(kernel.getExceptionHandler()).toBeInstanceOf(ExceptionHandler)

    // A missing route still renders a 404 exactly as before.
    const res = await kernel.handle(get('/missing'))
    expect(res.status).toBe(404)
  })

  it('ignores a container with no EXCEPTION_HANDLER binding and uses a fresh handler', () => {
    const container = new Container()
    const kernel = new HttpKernel(new Router(), { container })
    expect(kernel.getExceptionHandler()).toBeInstanceOf(ExceptionHandler)
  })
})

describe('HttpKernel - report before render', () => {
  it('reports a thrown error (via reportable callback) and still renders it', async () => {
    const seen: string[] = []
    const handler = new ExceptionHandler()
    handler.reportable((error) => {
      seen.push((error as Error).message)
    })
    const kernel = new HttpKernel(boomRouter('reported'), { exceptionHandler: handler })

    const res = await kernel.handle(get('/boom'))
    expect(res.status).toBe(500)
    expect(seen).toEqual(['reported'])
  })

  it('reports through the sink as well as rendering the response', async () => {
    const sink: unknown[] = []
    const handler = new ExceptionHandler().reportUsing((error) => {
      sink.push(error)
    })
    const kernel = new HttpKernel(boomRouter('sunk'), { exceptionHandler: handler })

    const res = await kernel.handle(get('/boom'))
    expect(res.status).toBe(500)
    expect(sink).toHaveLength(1)
    expect((sink[0] as Error).message).toBe('sunk')
  })

  it('reports an error thrown by a global middleware before any response exists', async () => {
    const reported: unknown[] = []
    const handler = new ExceptionHandler().reportUsing((error) => {
      reported.push(error)
    })
    const middleware = (): Promise<Response> => {
      throw new Error('middleware-down')
    }
    const router = new Router()
    router.get('/ok', () => Response.make('ok'))
    const kernel = new HttpKernel(router, { exceptionHandler: handler, middleware: [middleware] })

    const res = await kernel.handle(get('/ok'))
    expect(res.status).toBe(500)
    expect(reported).toHaveLength(1)
    expect((reported[0] as Error).message).toBe('middleware-down')
  })
})

describe('HttpKernel - report failures cannot break rendering', () => {
  it('still renders the response when report() throws', async () => {
    const handler = new ExceptionHandler().reportUsing(() => {
      throw new Error('sink-exploded')
    })
    const kernel = new HttpKernel(boomRouter('render-me'), { exceptionHandler: handler })

    const res = await kernel.handle(
      new Request({ method: 'GET', url: '/boom', headers: { accept: 'application/json' } }),
    )
    expect(res.status).toBe(500)
    expect(JSON.parse(res.body ?? '{}')).toMatchObject({ status: 500 })
  })

  it('renders even when a reportable callback throws', async () => {
    const handler = new ExceptionHandler()
    handler.reportable(() => {
      throw new Error('callback-exploded')
    })
    const kernel = new HttpKernel(boomRouter(), { exceptionHandler: handler })

    const res = await kernel.handle(get('/boom'))
    expect(res.status).toBe(500)
    expect(res.body).not.toBeNull()
  })
})
