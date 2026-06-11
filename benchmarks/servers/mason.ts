/** The Mason contender — kernel + router over @mason/http, scenarios from shared.ts. */
import { HttpKernel, Response, Router, serve } from '@mason/http'

import { PORTS, ROUTE_COUNT } from './shared.js'

import type { Middleware } from '@mason/http'

const router = new Router()

router.get('/hello', () => Response.json({ hello: 'world' }))

for (let index = 0; index < ROUTE_COUNT; index += 1) {
  router.get(`/r${String(index)}/{id}`, (req) =>
    Response.json({ route: `r${String(index)}`, id: req.param('id') }),
  )
}

const passThrough: Middleware = (req, next) => next(req)
router
  .get('/mw', () => Response.json({ ok: true }))
  .middleware(passThrough, passThrough, passThrough, passThrough, passThrough)

router.post('/echo', (req) => Response.json(req.all()))

const kernel = new HttpKernel(router)
await serve(kernel, PORTS.mason, '127.0.0.1')
console.log(`mason ready on ${String(PORTS.mason)}`)
