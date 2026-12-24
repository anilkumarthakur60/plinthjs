/** The `app routes`, `down` and `up` console commands. */
import { Command } from '@plinthjs/console'

import { enterMaintenance, leaveMaintenance } from './maintenance'

import type { RouteHandler, Router } from './router'
import type { CommandClass } from '@plinthjs/console'

/** `app routes`, `down` and `up`, ready to register. `router` is called when `app routes` runs. */
export function httpCommands(router: () => Router): CommandClass[] {
  return [
    class extends Command {
      static override signature =
        'app routes {--method= : Only this HTTP method} {--path= : Only paths containing this}'
      static override description = 'List all registered routes'

      override handle(): number {
        const method = this.option('method')
        const path = this.option('path')
        const routes = router()
          .getRoutes()
          .filter(
            (route) =>
              (typeof method !== 'string' || route.handlesMethod(method.toUpperCase())) &&
              (typeof path !== 'string' || route.path.includes(path)),
          )
        if (routes.length === 0) {
          this.info('No matching routes.')
          return 0
        }
        this.table(
          ['Method', 'URI', 'Name', 'Action'],
          routes.map((route) => [
            route.methods.join('|'),
            route.path,
            route.getName() ?? '',
            actionLabel(route.handler),
          ]),
        )
        return 0
      }
    },
    class extends Command {
      static override signature =
        'app pause {--message= : What to tell visitors} {--retry= : Seconds after which to try again}'
      static override description = 'Put the application into maintenance mode'

      override handle(): number {
        const message = this.option('message')
        const retry = this.option('retry')
        if (typeof retry === 'string' && !/^\d+$/.test(retry)) {
          this.error('--retry must be a number of seconds.')
          return 1
        }
        enterMaintenance({
          ...(typeof message === 'string' ? { message } : {}),
          ...(typeof retry === 'string' ? { retry: Number(retry) } : {}),
        })
        this.info('The application is down for maintenance. Bring it back with: plinth app resume')
        return 0
      }
    },
    class extends Command {
      static override signature = 'app resume'
      static override description = 'Bring the application out of maintenance mode'

      override handle(): number {
        leaveMaintenance()
        this.info('The application is up.')
        return 0
      }
    },
  ]
}

/** `Controller@method`, the function's name, or `Closure`. */
function actionLabel(handler: RouteHandler): string {
  if (Array.isArray(handler)) {
    const [controller, method] = handler as [{ name: string }, string?]
    return `${controller.name}@${method ?? '__invoke'}`
  }
  return typeof handler === 'function' && handler.name !== '' ? handler.name : 'Closure'
}
