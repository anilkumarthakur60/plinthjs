import { request } from 'node:http'

import { afterEach, describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Response } from './response'
import { Router } from './router'
import { createServer, serve } from './server'

import type { IncomingMessage, Server } from 'node:http'
import type { AddressInfo } from 'node:net'

let server: Server | undefined

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server?.close(() => resolve()))
    server = undefined
  }
})

function portOf(s: Server): number {
  const address = s.address() as AddressInfo
  return address.port
}

describe('createServer / serve', () => {
  it('serves a JSON response over real HTTP', async () => {
    const router = new Router()
    router.get('/ping', () => Response.json({ pong: true }))
    server = await serve(new HttpKernel(router), 0, '127.0.0.1')

    const res = await fetch(`http://127.0.0.1:${portOf(server)}/ping`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ pong: true })
  })

  it('reads a POSTed JSON body and echoes the merged input', async () => {
    const router = new Router()
    router.post('/echo', (req) => Response.json(req.all()))
    server = await serve(new HttpKernel(router), 0, '127.0.0.1')

    const res = await fetch(`http://127.0.0.1:${portOf(server)}/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'plinth' }),
    })
    expect(await res.json()).toEqual({ name: 'plinth' })
  })

  it('binds route parameters from the URL', async () => {
    const router = new Router()
    router.get('/users/{id}', (req) => Response.json({ id: req.param('id') }))
    server = await serve(new HttpKernel(router), 0, '127.0.0.1')

    const res = await fetch(`http://127.0.0.1:${portOf(server)}/users/123`)
    expect(await res.json()).toEqual({ id: '123' })
  })

  it('returns a 404 for an unmatched route', async () => {
    server = await serve(new HttpKernel(new Router()), 0, '127.0.0.1')
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/nope`)
    expect(res.status).toBe(404)
  })

  it('createServer produces a server that is not yet listening', () => {
    const built = createServer(new HttpKernel(new Router()))
    expect(built.listening).toBe(false)
    built.close()
  })
})

/** A router echoing the parsed input at POST /echo plus the raw body size at POST /size. */
function echoRouter(): Router {
  const router = new Router()
  router.post('/echo', (req) => Response.json(req.all()))
  router.post('/size', (req) => Response.json({ size: req.body().length }))
  return router
}

/**
 * Issue a raw `node:http` POST (fetch refuses to fabricate `Content-Length` or stream past a
 * server's early refusal) and resolve with the response status. `write` may send less than the
 * declared length — the server is expected to answer from the headers alone in that case.
 */
function rawPost(
  port: number,
  headers: Record<string, string>,
  write: (req: ReturnType<typeof request>) => void,
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let settled = false
    const creq = request(
      { host: '127.0.0.1', port, method: 'POST', path: '/echo', headers },
      (res: IncomingMessage) => {
        if (settled) return
        settled = true
        res.resume()
        resolve(res.statusCode ?? 0)
        creq.destroy()
      },
    )
    creq.on('error', (error) => {
      // The server may sever the socket right after the early 413; only a pre-response failure
      // should fail the test.
      if (settled) return
      settled = true
      reject(error)
    })
    write(creq)
  })
}

describe('request body size limit', () => {
  it('accepts a body under the configured limit', async () => {
    server = await serve(new HttpKernel(echoRouter()), 0, '127.0.0.1', { maxBodyBytes: 1024 })
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ok: true }),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })

  it('rejects an oversized Content-Length with 413 before reading the body', async () => {
    server = await serve(new HttpKernel(echoRouter()), 0, '127.0.0.1', { maxBodyBytes: 1024 })
    const status = await rawPost(
      portOf(server),
      { 'content-type': 'application/json', 'content-length': '4096' },
      (creq) => {
        // Send headers only: the refusal must come from the declared length, not the body.
        creq.flushHeaders()
      },
    )
    expect(status).toBe(413)
  })

  it('aborts a chunked body that crosses the limit with 413', async () => {
    server = await serve(new HttpKernel(echoRouter()), 0, '127.0.0.1', { maxBodyBytes: 1024 })
    const status = await rawPost(
      portOf(server),
      { 'content-type': 'application/octet-stream' }, // no Content-Length → chunked encoding
      (creq) => {
        const chunk = Buffer.alloc(512, 0x61)
        for (let i = 0; i < 4; i++) creq.write(chunk)
        creq.end()
      },
    )
    expect(status).toBe(413)
  })

  it('enforces the 1 MiB default when no limit is configured', async () => {
    server = await serve(new HttpKernel(echoRouter()), 0, '127.0.0.1')
    const status = await rawPost(
      portOf(server),
      { 'content-type': 'application/json', 'content-length': String(2 * 1024 * 1024) },
      (creq) => {
        creq.flushHeaders()
      },
    )
    expect(status).toBe(413)
  })

  it('the limit is configurable above the default', async () => {
    server = await serve(new HttpKernel(echoRouter()), 0, '127.0.0.1', {
      maxBodyBytes: 4 * 1024 * 1024,
    })
    const body = 'x'.repeat(2 * 1024 * 1024)
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/size`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body,
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ size: body.length })
  })
})
