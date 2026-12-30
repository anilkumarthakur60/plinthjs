import { once } from 'node:events'
import { request } from 'node:http'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { HttpKernel } from './kernel'
import { requestLogger } from './request-log'
import { Response } from './response'
import { Router } from './router'
import { serve } from './server'

import type { HandledRequest } from './request-log'
import type { ServerOptions } from './server'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

let server: Server | undefined

afterEach(async () => {
  const closing = server
  server = undefined
  if (closing) await new Promise((resolve) => closing.close(resolve))
})

async function start(router: Router, options: ServerOptions): Promise<string> {
  server = await serve(new HttpKernel(router), 0, '127.0.0.1', options)
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
}

/** Make a request, read the whole response and return its status. */
async function visit(url: string, init?: RequestInit): Promise<number> {
  const response = await fetch(url, init)
  await response.text()
  return response.status
}

describe('onRequest', () => {
  it('reports each request once, without its query string', async () => {
    const seen: HandledRequest[] = []
    const router = new Router()
    router.get('/hello', () => Response.text('hi'))
    router.post('/hello', () => Response.text('made', 201))
    const url = await start(router, { onRequest: (handled) => seen.push(handled) })

    await visit(`${url}/hello?token=secret`)
    await visit(`${url}/hello`, { method: 'POST' })
    await visit(`${url}/missing`)

    await vi.waitFor(() => {
      expect(seen).toHaveLength(3)
    })
    expect(seen.map(({ method, path, status }) => [method, path, status])).toEqual([
      ['GET', '/hello', 200],
      ['POST', '/hello', 201],
      ['GET', '/missing', 404],
    ])
    expect(seen.every(({ aborted, duration }) => !aborted && duration >= 0)).toBe(true)
  })

  it('reports a body that is too large', async () => {
    const seen: HandledRequest[] = []
    const url = await start(new Router(), {
      maxBodyBytes: 4,
      onRequest: (handled) => seen.push(handled),
    })
    await visit(url, { method: 'POST', body: 'too large' })
    await vi.waitFor(() => {
      expect(seen.map(({ status }) => status)).toEqual([413])
    })
  })

  it('reports a visitor who leaves before the response', async () => {
    const seen: HandledRequest[] = []
    const router = new Router()
    const arrived = new EventTarget()
    const held = new EventTarget()
    router.get('/slow', async () => {
      arrived.dispatchEvent(new Event('go'))
      await once(held, 'go')
      return Response.text('late')
    })
    const url = await start(router, { onRequest: (handled) => seen.push(handled) })

    const visitor = request(`${url}/slow`)
    visitor.on('error', () => {
      // Leaving early is the point.
    })
    const waiting = once(arrived, 'go')
    visitor.end()
    await waiting
    visitor.destroy()

    await vi.waitFor(() => {
      expect(seen).toMatchObject([{ path: '/slow', aborted: true }])
    })
    held.dispatchEvent(new Event('go'))
  })

  it('keeps serving when the listener throws', async () => {
    const router = new Router()
    router.get('/', () => Response.text('hi'))
    const warned = once(process, 'warning')
    const url = await start(router, {
      onRequest: () => {
        throw new Error('listener broke')
      },
    })
    await visit(url)
    const [warning] = (await warned) as [Error]
    expect(warning.message).toContain('listener broke')
    expect(await visit(url)).toBe(200)
  })
})

describe('requestLogger', () => {
  const handled = { method: 'GET', path: '/a', status: 200, duration: 12.4, aborted: false }

  function lineFor(changes: Partial<HandledRequest>, color = false): string {
    const lines: string[] = []
    requestLogger({ write: (line) => lines.push(line), color })({ ...handled, ...changes })
    return lines.join('\n')
  }

  it('prints the time, method, status, duration and path', () => {
    expect(lineFor({})).toMatch(/^\d\d:\d\d:\d\d {2}GET {5}200 {5}12 ms {2}\/a$/)
    expect(lineFor({ duration: 1534 })).toContain('  1.53 s  /a')
    expect(lineFor({ aborted: true })).toMatch(/---.*\(closed early\)$/)
  })

  it.each([
    [200, 32],
    [302, 36],
    [404, 33],
    [500, 31],
  ])('colours %i', (status, code) => {
    expect(lineFor({ status }, true)).toContain(`\u001B[${String(code)}m${String(status)}\u001B[0m`)
  })

  it('escapes control characters in the path', () => {
    expect(lineFor({ path: '/\u001B[2J\u009B' })).toContain('/%1B[2J%9B')
  })
})
