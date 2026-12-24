/** The `schedule:*` console commands. */
import { Command } from '@plinthjs/console'

import type { Schedule } from './schedule'
import type { CommandClass } from '@plinthjs/console'

/**
 * `schedule list`, `schedule tick` and `schedule watch`, ready to register. `schedule` is called when a
 * command runs.
 */
export function scheduleCommands(schedule: () => Schedule): CommandClass[] {
  return [
    class extends Command {
      static override signature = 'schedule list'
      static override description = 'List the scheduled tasks and when each runs next'

      override handle(): number {
        const events = schedule().events()
        if (events.length === 0) {
          this.info('No tasks are scheduled.')
          return 0
        }
        const now = new Date()
        this.table(
          ['Task', 'Cron', 'Next run'],
          events.map((event) => [
            event.description ?? 'unnamed',
            event.expression,
            event.nextRunDate(now).toLocaleString('sv-SE', { timeZone: event.getTimezone() }),
          ]),
        )
        return 0
      }
    },

    class extends Command {
      static override signature = 'schedule tick'
      static override description = 'Run the tasks that are due this minute (call it from cron)'

      override async handle(): Promise<number> {
        const now = new Date()
        const due = schedule().dueEvents(now)
        if (due.length === 0) {
          this.info('No tasks are due.')
          return 0
        }
        await schedule().runDueEvents(now)
        this.info(`Ran ${String(due.length)} ${due.length === 1 ? 'task' : 'tasks'}.`)
        return 0
      }
    },

    class extends Command {
      static override signature = 'schedule try {task* : The name shown by "schedule list"}'
      static override description = 'Run one task now, whatever its schedule'

      override async handle(): Promise<number> {
        const name = (this.argument('task') as string[]).join(' ')
        const event = schedule()
          .events()
          .find((each) => each.description === name)
        if (event === undefined) {
          this.error(`There is no task named "${name}".`)
          return 1
        }
        await event.run()
        this.info(`Ran ${name}.`)
        return 0
      }
    },

    class extends Command {
      static override signature = 'schedule watch'
      static override description = 'Keep running and start each task when it is due'

      override async handle(): Promise<number> {
        const stop = new AbortController()
        const onSignal = (): void => {
          stop.abort()
        }
        process.on('SIGINT', onSignal)
        process.on('SIGTERM', onSignal)
        this.info('Running the schedule every minute. Press Ctrl+C to stop.')
        const running = new Set<Promise<void>>()
        try {
          while (await untilNextMinute(stop.signal)) {
            // Not awaited: a long task must not make the next minute late.
            const run = schedule()
              .runDueEvents(new Date())
              .catch((error: unknown) => {
                this.error(error instanceof Error ? error.message : String(error))
              })
              .finally(() => running.delete(run))
            running.add(run)
          }
          await Promise.all(running)
        } finally {
          process.off('SIGINT', onSignal)
          process.off('SIGTERM', onSignal)
        }
        this.info('Scheduler stopped.')
        return 0
      }
    },
  ]
}

/** Wait for the clock to reach the next minute: `true` then, `false` if the signal aborts first. */
function untilNextMinute(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      resolve(false)
    }
    const timer = setTimeout(
      () => {
        signal.removeEventListener('abort', onAbort)
        resolve(true)
      },
      // A little past the minute, since a timer may fire a moment early.
      60_000 - (Date.now() % 60_000) + 50,
    )
    signal.addEventListener('abort', onAbort, { once: true })
  })
}
