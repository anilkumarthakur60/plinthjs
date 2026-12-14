import { RedisConnection } from '@plinthjs/redis'
import { it } from 'vitest'

import { RedisStore } from './redis-store'
import { contract } from './store-contract'

const host = process.env['REDIS_HOST']
if (host !== undefined && host !== '') {
  contract('redis (live)', async () => {
    const connection = new RedisConnection({
      host,
      port: Number(process.env['REDIS_PORT'] ?? 6379),
    })
    await connection.connect()
    return {
      store: new RedisStore(connection, { prefix: `plinth_test_${String(process.pid)}_` }),
      stop: async () => {
        await connection.quit()
      },
    }
  })
} else {
  it.skip('live Redis contract (set REDIS_HOST to run it)', () => {})
}
