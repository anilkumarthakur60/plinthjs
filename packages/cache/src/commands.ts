/** The `cache:*` console commands. */
import { Command } from '@plinthjs/console'

import type { CacheManager } from './manager'
import type { CommandClass } from '@plinthjs/console'

/** `cache:clear` and `cache:forget`, ready to register. `manager` is called when a command runs. */
export function cacheCommands(manager: () => CacheManager): CommandClass[] {
  return [
    class extends Command {
      static override signature = 'cache:clear {store? : A store from config/cache.ts}'
      static override description = 'Delete everything in the cache'

      override async handle(): Promise<number> {
        const store = this.argument('store')
        const name = typeof store === 'string' ? store : manager().getDefaultStore()
        await manager().store(name).flush()
        this.info(`Cache store [${name}] cleared.`)
        return 0
      }
    },
    class extends Command {
      static override signature =
        'cache:forget {key : The key to delete} {--store= : A store from config/cache.ts}'
      static override description = 'Delete one key from the cache'

      override async handle(): Promise<number> {
        const key = String(this.argument('key'))
        const store = this.option('store')
        await manager()
          .store(typeof store === 'string' ? store : undefined)
          .forget(key)
        this.info(`[${key}] is no longer in the cache.`)
        return 0
      }
    },
  ]
}
