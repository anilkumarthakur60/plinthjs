import { afterEach, describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Response } from './response'
import { Router } from './router'
import { serve } from './server'

import type { Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/** A minimal ServerResponse stand-in that records what a streamed response writes. */
interface FakeRes {
  res: ServerResponse
  chunks: string[]
  headers: Record<string, unknown>
  statusCode: () => number
  ended: () => boolean
}

function fakeServerResponse(): FakeRes {
  const chunks: string[] = []
  const headers: Record<string, unknown> = {}
  const state = { statusCode: 200, ended: false }
  const res = {
    setHeader(name: string, value: unknown) {
      headers[name] = value
    },
    write(chunk: string | Uint8Array) {
      chunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))
      return true
    },
    end() {
      state.ended = true
    },
    set statusCode(code: number) {
      state.statusCode = code
    },
    get statusCode() {
      return state.statusCode
    },
  } as unknown as ServerResponse
  return { res, chunks, headers, statusCode: () => state.statusCode, ended: () => state.ended }
}

async function* abSource(): AsyncGenerator<string> {
  yield 'a'
  yield 'b'
}

function* idRows(): Generator {
  yield { id: 1 }
  yield { id: 2 }
}

async function* nameUsers(): AsyncGenerator {
  yield { name: 'ada' }
  yield { name: 'grace' }
}

async function* asyncIdRows(): AsyncGenerator {
  yield { id: 1 }
  await Promise.resolve()
  yield { id: 2 }
}

describe('Response.stream - unit', () => {
  it('writes each chunk from a generator factory as it yields, then ends', async () => {
    const response = Response.stream(function* () {
      yield 'one'
      yield 'two'
      yield Buffer.from('three')
    })
    const fake = fakeServerResponse()
    await response.writeStreamTo(fake.res)
    expect(fake.chunks).toEqual(['one', 'two', 'three'])
    expect(fake.ended()).toBe(true)
  })

  it('accepts an async iterable and applies status/headers', async () => {
    const response = Response.stream(abSource(), 207, { 'X-Custom': 'yes' })
    const fake = fakeServerResponse()
    await response.writeStreamTo(fake.res)
    expect(fake.chunks).toEqual(['a', 'b'])
    expect(fake.statusCode()).toBe(207)
    expect(fake.headers['X-Custom']).toBe('yes')
  })

  it('isStream is true only for streamed responses', () => {
    expect(Response.stream([]).isStream()).toBe(true)
    expect(Response.make('plain').isStream()).toBe(false)
  })

  it('writeTo refuses a streamed response so the stream is never dropped', () => {
    const fake = fakeServerResponse()
    expect(() => {
      Response.stream(['x']).writeTo(fake.res)
    }).toThrow(/writeStreamTo/)
  })

  it('streamDownload sets attachment headers around the streamed chunks', async () => {
    const response = Response.streamDownload(['csv,data'], 'export.csv')
    const fake = fakeServerResponse()
    await response.writeStreamTo(fake.res)
    expect(fake.headers['Content-Disposition']).toBe('attachment; filename="export.csv"')
    expect(fake.headers['Content-Type']).toBe('application/octet-stream')
    expect(fake.chunks.join('')).toBe('csv,data')
  })

  it('streamDownload allows header overrides', async () => {
    const response = Response.streamDownload(['a'], 'a.txt', { 'Content-Type': 'text/plain' })
    const fake = fakeServerResponse()
    await response.writeStreamTo(fake.res)
    expect(fake.headers['Content-Type']).toBe('text/plain')
  })
})

describe('Response.streamJson - unit', () => {
  it('streams an iterable of rows as one JSON array', async () => {
    const response = Response.streamJson(idRows())
    const fake = fakeServerResponse()
    await response.writeStreamTo(fake.res)
    expect(fake.headers['Content-Type']).toContain('application/json')
    expect(JSON.parse(fake.chunks.join(''))).toEqual([{ id: 1 }, { id: 2 }])
  })

  it('streams an object with iterable values as arrays and plain values in place', async () => {
    const response = Response.streamJson({ meta: { page: 1 }, data: nameUsers() })
    const fake = fakeServerResponse()
    await response.writeStreamTo(fake.res)
    expect(JSON.parse(fake.chunks.join(''))).toEqual({
      meta: { page: 1 },
      data: [{ name: 'ada' }, { name: 'grace' }],
    })
  })

  it('streams an empty iterable as an empty array', async () => {
    const response = Response.streamJson([])
    const fake = fakeServerResponse()
    await response.writeStreamTo(fake.res)
    expect(fake.chunks.join('')).toBe('[]')
  })
})

describe('streaming - end-to-end over node:http', () => {
  let server: Server | undefined

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()))
      server = undefined
    }
  })

  function portOf(s: Server): number {
    return (s.address() as AddressInfo).port
  }

  it('delivers streamed chunks through the kernel and server adapter', async () => {
    const router = new Router()
    router.get('/stream', () =>
      Response.stream(function* () {
        yield 'hello '
        yield 'streamed '
        yield 'world'
      }),
    )
    server = await serve(new HttpKernel(router), 0, '127.0.0.1')
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/stream`)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('hello streamed world')
  })

  it('serves a streamed JSON payload', async () => {
    const router = new Router()
    router.get('/rows', () => Response.streamJson(asyncIdRows()))
    server = await serve(new HttpKernel(router), 0, '127.0.0.1')
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/rows`)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(await res.json()).toEqual([{ id: 1 }, { id: 2 }])
  })

  it('serves a streamed download with attachment headers', async () => {
    const router = new Router()
    router.get('/export', () => Response.streamDownload(['col\n', '1\n'], 'export.csv'))
    server = await serve(new HttpKernel(router), 0, '127.0.0.1')
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/export`)
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="export.csv"')
    expect(await res.text()).toBe('col\n1\n')
  })
})
