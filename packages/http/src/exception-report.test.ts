import { describe, expect, it } from 'vitest'

import { ExceptionHandler, HttpException, NotFoundHttpException } from './exceptions'
import { Request } from './request'
import { Response } from './response'

const jsonReq = (): Request => new Request({ headers: { accept: 'application/json' } })

class DomainError extends Error {}

describe('ExceptionHandler - reportable callbacks', () => {
  it('runs reportable callbacks in order and reaches the sink', () => {
    const seen: string[] = []
    const handler = new ExceptionHandler()
    handler.reportable((error) => {
      seen.push(`a:${(error as Error).message}`)
    })
    handler.reportable(() => {
      seen.push('b')
    })
    handler.reportUsing(() => {
      seen.push('sink')
    })
    handler.report(new Error('boom'))
    expect(seen).toEqual(['a:boom', 'b', 'sink'])
  })

  it('stops further reporting when a callback returns false', () => {
    const seen: string[] = []
    const handler = new ExceptionHandler()
    handler.reportable(() => {
      seen.push('first')
      return false
    })
    handler.reportable(() => {
      seen.push('second')
    })
    handler.reportUsing(() => {
      seen.push('sink')
    })
    handler.report(new Error('halt'))
    expect(seen).toEqual(['first'])
    expect(seen).not.toContain('sink')
  })
})

describe('ExceptionHandler - ignore list', () => {
  it('does not report ignored error classes (and covers subclasses by default)', () => {
    const reported: unknown[] = []
    const handler = new ExceptionHandler()
    handler.reportUsing((error) => {
      reported.push(error)
    })
    // HttpException and its subclasses are ignored by default.
    handler.report(new HttpException(400, 'Bad'))
    handler.report(new NotFoundHttpException())
    expect(reported).toHaveLength(0)
    expect(handler.shouldReport(new NotFoundHttpException())).toBe(false)
  })

  it('reports a custom class until it is ignored, then again after stopIgnoring', () => {
    const reported: unknown[] = []
    const handler = new ExceptionHandler()
    handler.reportUsing((error) => {
      reported.push(error)
    })

    handler.report(new DomainError('one'))
    expect(reported).toHaveLength(1)

    handler.ignore(DomainError)
    expect(handler.shouldReport(new DomainError('two'))).toBe(false)
    handler.report(new DomainError('two'))
    expect(reported).toHaveLength(1)

    handler.stopIgnoring(DomainError)
    expect(handler.shouldReport(new DomainError('three'))).toBe(true)
    handler.report(new DomainError('three'))
    expect(reported).toHaveLength(2)
  })

  it('dontReport is an alias for ignore', () => {
    const handler = new ExceptionHandler()
    handler.dontReport(DomainError)
    expect(handler.shouldReport(new DomainError('x'))).toBe(false)
    expect(handler.shouldReport(new Error('y'))).toBe(true)
  })
})

describe('ExceptionHandler - withoutDuplicates', () => {
  it('reports the same instance only once', () => {
    const reported: unknown[] = []
    const handler = new ExceptionHandler().withoutDuplicates()
    handler.reportUsing((error) => {
      reported.push(error)
    })
    const error = new Error('dup')
    handler.report(error)
    handler.report(error)
    handler.report(error)
    expect(reported).toHaveLength(1)
    expect(reported[0]).toBe(error)
  })

  it('still reports distinct instances when de-duplicating', () => {
    const reported: unknown[] = []
    const handler = new ExceptionHandler().withoutDuplicates()
    handler.reportUsing((error) => {
      reported.push(error)
    })
    handler.report(new Error('a'))
    handler.report(new Error('b'))
    expect(reported).toHaveLength(2)
  })
})

describe('ExceptionHandler - renderable callbacks', () => {
  it('uses a renderable callback response instead of the default', () => {
    const handler = new ExceptionHandler()
    handler.renderable((error) => {
      if (error instanceof DomainError) return Response.json({ custom: error.message }, 418)
      return
    })
    const res = handler.render(jsonReq(), new DomainError('teapot'))
    expect(res.status).toBe(418)
    expect(JSON.parse(res.body ?? '{}')).toEqual({ custom: 'teapot' })
  })

  it('falls through to the default rendering when no callback returns a response', () => {
    const handler = new ExceptionHandler()
    handler.renderable((error) => {
      // Only handles DomainError; an HttpException falls through to the default rendering.
      if (error instanceof DomainError) return Response.make('never')
      return
    })
    const res = handler.render(jsonReq(), new HttpException(404, 'Nope'))
    expect(res.status).toBe(404)
    expect(JSON.parse(res.body ?? '{}')).toMatchObject({ status: 404, message: 'Nope' })
  })

  it('passes the request to the renderable callback', () => {
    const handler = new ExceptionHandler()
    let receivedPath: string | undefined
    handler.renderable((_error, request) => {
      receivedPath = request?.path()
      return Response.make('handled')
    })
    const res = handler.render(new Request({ method: 'GET', url: '/widgets' }), new Error('x'))
    expect(receivedPath).toBe('/widgets')
    expect(res.body).toBe('handled')
  })
})

describe('ExceptionHandler - context hook', () => {
  it('merges the overridable context into the report sink', () => {
    let captured: Record<string, unknown> = {}
    class ContextHandler extends ExceptionHandler {
      override context(): Record<string, unknown> {
        return { service: 'billing' }
      }
    }
    const handler = new ContextHandler()
    handler.reportUsing((_error, context) => {
      captured = context
    })
    handler.report(new Error('with-context'))
    // The context always carries the report `level` (default 'error') alongside the hook's data.
    expect(captured).toEqual({ level: 'error', service: 'billing' })
  })
})
