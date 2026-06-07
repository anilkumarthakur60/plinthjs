import { describe, expect, it } from 'vitest'

import { HttpRequestError, HttpResponse } from './response'

function make(
  body: string | null,
  init: { status?: number; headers?: Record<string, string> } = {},
): Promise<HttpResponse> {
  return HttpResponse.fromResponse(new Response(body, init))
}

describe('HttpResponse — status predicates', () => {
  it('reports 2xx as ok/successful and not failed', async () => {
    const res = await make('{}', { status: 200 })
    expect(res.status()).toBe(200)
    expect(res.ok()).toBe(true)
    expect(res.successful()).toBe(true)
    expect(res.failed()).toBe(false)
    expect(res.clientError()).toBe(false)
    expect(res.serverError()).toBe(false)
  })

  it('reports 404 as a client error and failed', async () => {
    const res = await make('nope', { status: 404 })
    expect(res.successful()).toBe(false)
    expect(res.clientError()).toBe(true)
    expect(res.serverError()).toBe(false)
    expect(res.failed()).toBe(true)
  })

  it('reports 500 as a server error and failed', async () => {
    const res = await make('boom', { status: 500 })
    expect(res.clientError()).toBe(false)
    expect(res.serverError()).toBe(true)
    expect(res.failed()).toBe(true)
  })
})

describe('HttpResponse — body decoding', () => {
  it('decodes JSON with a typed shape', async () => {
    const res = await make(JSON.stringify({ id: 7, name: 'Ada' }), { status: 200 })
    expect(res.json<{ id: number; name: string }>()).toEqual({ id: 7, name: 'Ada' })
  })

  it('returns the raw text body', async () => {
    const res = await make('hello world', { status: 200 })
    expect(res.text()).toBe('hello world')
  })

  it('returns the raw body via body() matching text()', async () => {
    const res = await make('hello world', { status: 200 })
    expect(res.body()).toBe('hello world')
    expect(res.body()).toBe(res.text())
  })

  it('decodes an empty body to undefined', async () => {
    const res = await make('', { status: 200 })
    expect(res.json()).toBeUndefined()
  })
})

describe('HttpResponse — headers', () => {
  it('reads a single header case-insensitively', async () => {
    const res = await make('{}', { headers: { 'Content-Type': 'application/json' } })
    expect(res.header('content-type')).toBe('application/json')
    expect(res.header('missing')).toBeNull()
  })

  it('exposes all headers as a plain object', async () => {
    const res = await make('{}', { headers: { 'X-One': 'a', 'X-Two': 'b' } })
    const headers = res.headers()
    expect(headers['x-one']).toBe('a')
    expect(headers['x-two']).toBe('b')
  })
})

describe('HttpResponse — throw()', () => {
  it('returns this on a successful response', async () => {
    const res = await make('{}', { status: 201 })
    expect(res.throw()).toBe(res)
  })

  it('throws HttpRequestError on a 4xx response carrying the response', async () => {
    const res = await make('bad', { status: 422 })
    try {
      res.throw()
      expect.unreachable('throw() should have raised')
    } catch (error) {
      expect(error).toBeInstanceOf(HttpRequestError)
      expect((error as HttpRequestError).response).toBe(res)
      expect((error as HttpRequestError).name).toBe('HttpRequestError')
    }
  })

  it('throws HttpRequestError on a 5xx response', async () => {
    const res = await make('boom', { status: 503 })
    expect(() => res.throw()).toThrow(HttpRequestError)
  })
})
