/** The Express contender - same scenarios as plinth.ts. */
import express from 'express'

import { PORTS, ROUTE_COUNT } from './shared.js'

import type { NextFunction, Request, Response } from 'express'

const app = express()
app.use(express.json())

app.get('/hello', (_req, res) => res.json({ hello: 'world' }))

for (let index = 0; index < ROUTE_COUNT; index += 1) {
  app.get(`/r${String(index)}/:id`, (req, res) =>
    res.json({ route: `r${String(index)}`, id: req.params['id'] }),
  )
}

const passThrough = (_req: Request, _res: Response, next: NextFunction): void => {
  next()
}
app.get('/mw', passThrough, passThrough, passThrough, passThrough, passThrough, (_req, res) =>
  res.json({ ok: true }),
)

app.post('/echo', (req, res) => res.json(req.body))

app.listen(PORTS.express, '127.0.0.1', () => {
  console.log(`express ready on ${String(PORTS.express)}`)
})
