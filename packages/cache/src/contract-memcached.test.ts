import { startFakeMemcached } from './fake-memcached'
import { MemcachedStore } from './memcached-store'
import { contract } from './store-contract'

contract('memcached (fake server)', async () => {
  const server = await startFakeMemcached()
  const store = new MemcachedStore({ servers: [{ host: '127.0.0.1', port: server.port }] })
  return {
    store,
    stop: async () => {
      store.close()
      await server.close()
    },
  }
})
