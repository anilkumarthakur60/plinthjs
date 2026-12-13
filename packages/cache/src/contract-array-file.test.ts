import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { ArrayStore, FileStore } from './store'
import { contract } from './store-contract'

contract('array', async () => ({ store: new ArrayStore() }))

contract('file', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'plinth-cache-'))
  return {
    store: new FileStore({ directory }),
    stop: () => rm(directory, { recursive: true, force: true }),
  }
})
