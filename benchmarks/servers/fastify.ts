/** The Fastify contender - same scenarios as plinth.ts. */
import Fastify from 'fastify'

import { PORTS, ROUTE_COUNT } from './shared.js'

const app = Fastify({ logger: false })

app.get('/hello', async () => ({ hello: 'world' }))

for (let index = 0; index < ROUTE_COUNT; index += 1) {
  app.get(`/r${String(index)}/:id`, async (req) => ({
    route: `r${String(index)}`,
    id: (req.params as { id: string }).id,
  }))
}

const passThrough = async (): Promise<void> => {
  /* pass-through */
}
app.get(
  '/mw',
  { preHandler: [passThrough, passThrough, passThrough, passThrough, passThrough] },
  async () => ({ ok: true }),
)

app.post('/echo', async (req) => req.body)

await app.listen({ port: PORTS.fastify, host: '127.0.0.1' })
console.log(`fastify ready on ${String(PORTS.fastify)}`)
