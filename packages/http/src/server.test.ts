import { afterEach, describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Response } from './response'
import { Router } from './router'
import { createServer, serve } from './server'

import type { Server } from 'node:http'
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
      body: JSON.stringify({ name: 'mason' }),
    })
    expect(await res.json()).toEqual({ name: 'mason' })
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
