/** The `jobs` console commands. */
import { setTimeout as sleep } from 'node:timers/promises'
import { inspect } from 'node:util'

import { Command } from '@plinthjs/console'

import { DurableQueue, jobName } from './durable-queue'
import { WorkerControl } from './worker-control'

import type { JobProgress } from './durable-queue'
import type { DatabaseFailedJobs } from './failed-jobs'
import type { CommandClass } from '@plinthjs/console'

/** What {@link queueCommands} works on. Each function is called when a command runs. */
export interface QueueCommandsOptions {
  /** The application's queue. One that is not a {@link DurableQueue} has nothing to work. */
  queue: () => object
  /** Where jobs that ran out of attempts are kept. */
  failed: () => DatabaseFailedJobs
  /** The file workers on this server watch for `jobs pause` and `jobs restart`. */
  controlFile?: string
  /** What `jobs run` does when its options do not say, read when the command runs. */
  worker?: () => WorkerDefaults
}

/** The defaults of `jobs run`. */
export interface WorkerDefaults {
  /** The queues to work, first ones first. Default: the connection's own queue. */
  queues?: string[]
  /** Seconds to wait when nothing is due. Default `1`. */
  sleep?: number
  /** Exit after this many jobs. Default: never. */
  maxJobs?: number
}

/**
 * The `jobs` commands: run, status, pause, resume, restart, clear, failed, retry and discard. Ready to
 * register on a console kernel.
 */
export function queueCommands(options: QueueCommandsOptions): CommandClass[] {
  const control = new WorkerControl(options.controlFile)

  abstract class QueueCommand extends Command {
    /** The queue, or `undefined` (after saying why) when jobs are not stored. */
    protected durable(): DurableQueue | undefined {
      const queue = options.queue()
      if (queue instanceof DurableQueue) return queue
      this.warn('This queue runs jobs as they are dispatched, so none are stored.')
      this.line('Set QUEUE_CONNECTION=database or QUEUE_CONNECTION=redis in .env to store them.')
      return undefined
    }

    /** The queues named by `--queue=a,b`, when given. */
    protected queues(): string[] | undefined {
      const names = this.option('queue')
      if (typeof names !== 'string') return undefined
      return names
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name !== '')
    }

    /** A whole number option, or an error naming the option. */
    protected count(name: string, minimum: number): number | undefined {
      const text = this.option(name)
      if (text === undefined) return undefined
      const value = Number(text)
      if (!Number.isInteger(value) || value < minimum) {
        throw new Error(`--${name} must be a whole number of at least ${String(minimum)}.`)
      }
      return value
    }
  }

  return [
    class extends QueueCommand {
      static override signature =
        'jobs run {--queue= : Queues to work, first ones first, as in high,default} {--stop-when-empty : Exit once nothing is due} {--max-jobs= : Exit after this many jobs} {--sleep= : Seconds to wait when nothing is due}'
      static override description = 'Run the jobs on the queue'

      override async handle(): Promise<number> {
        const queue = this.durable()
        if (queue === undefined) return 1
        const defaults = options.worker?.() ?? {}
        const queues = this.queues() ?? defaults.queues
        const maxJobs = this.count('max-jobs', 1) ?? defaults.maxJobs
        const pause = this.count('sleep', 0) ?? defaults.sleep ?? 1
        const stop = new AbortController()
        const work = {
          signal: stop.signal,
          onProgress: (progress: JobProgress): void => {
            const text = describe(progress)
            if (progress.status === 'failed') this.error(text)
            else if (progress.status === 'released') this.warn(text)
            else this.line(text)
          },
          ...(queues === undefined ? {} : { queues }),
          ...(maxJobs === undefined ? {} : { maxJobs }),
        }

        // Finish the job in hand before exiting, so a deploy does not cut it short.
        const onSignal = (): void => {
          stop.abort()
        }
        process.on('SIGINT', onSignal)
        process.on('SIGTERM', onSignal)
        try {
          if (this.option('stop-when-empty') === true) {
            const { processed, failed } = await queue.work(work)
            this.info(`Processed ${String(processed)}, failed ${String(failed)}.`)
            return 0
          }
          this.info('Waiting for jobs. Press Ctrl+C to stop.')
          const started = Date.now()
          let left = maxJobs
          while (!stop.signal.aborted && left !== 0) {
            if (control.restartedSince(started)) break
            if (control.paused()) {
              await delay(1000, stop.signal)
              continue
            }
            // Ends after the job in hand when someone pauses or restarts the workers.
            const round = new AbortController()
            const watcher = setInterval(() => {
              if (control.restartedSince(started)) stop.abort()
              if (stop.signal.aborted || control.paused()) round.abort()
            }, 1000)
            const end = (): void => {
              round.abort()
            }
            stop.signal.addEventListener('abort', end)
            try {
              const ran = await queue.listen({
                ...work,
                ...(left === undefined ? {} : { maxJobs: left }),
                signal: round.signal,
                sleep: pause,
                onError: (error) => {
                  this.error(error instanceof Error ? error.message : String(error))
                },
              })
              if (left !== undefined) left -= ran
            } finally {
              clearInterval(watcher)
              stop.signal.removeEventListener('abort', end)
            }
          }
          this.info('Worker stopped.')
          return 0
        } finally {
          process.off('SIGINT', onSignal)
          process.off('SIGTERM', onSignal)
        }
      }
    },

    class extends QueueCommand {
      static override signature =
        'jobs clear {--queue= : Queues to clear, as in high,default} {--force : Do not ask first}'
      static override description = 'Delete every waiting job'

      override async handle(): Promise<number> {
        const queue = this.durable()
        if (queue === undefined) return 1
        if (
          this.option('force') !== true &&
          !this.confirm('Delete every waiting job? They cannot be brought back.')
        ) {
          this.line('Nothing was deleted. Add --force to skip this question.')
          return 1
        }
        const names = this.queues()
        if (names === undefined) await queue.clear()
        else for (const name of names) await queue.clear(name)
        this.info('Queue cleared.')
        return 0
      }
    },

    class extends QueueCommand {
      static override signature = 'jobs failed'
      static override description = 'List the jobs that ran out of attempts'

      override async handle(): Promise<number> {
        const rows = await options.failed().all()
        if (rows.length === 0) {
          this.info('No failed jobs.')
          return 0
        }
        this.table(
          ['ID', 'Queue', 'Job', 'Failed at', 'Error'],
          rows.map((row) => [
            row.uuid,
            row.queue,
            jobName(row.payload),
            row.failedAt,
            row.exception.split('\n')[0] ?? '',
          ]),
        )
        return 0
      }
    },

    class extends QueueCommand {
      static override signature = 'jobs retry {id : The ID from jobs failed, or all}'
      static override description = 'Put a failed job back on the queue'

      override async handle(): Promise<number> {
        const queue = this.durable()
        if (queue === undefined) return 1
        const failed = options.failed()
        const id = String(this.argument('id'))
        const all = await failed.all()
        const rows = all.filter((row) => id === 'all' || row.uuid === id)
        if (rows.length === 0 && id !== 'all') {
          this.error(`No failed job has the ID [${id}].`)
          return 1
        }
        for (const row of rows) {
          await failed.retry(row.uuid, queue)
        }
        const many = rows.length === 1 ? 'job' : 'jobs'
        this.info(`${String(rows.length)} ${many} put back on the queue.`)
        return 0
      }
    },

    class extends QueueCommand {
      static override signature = 'jobs discard {id : The ID from "jobs failed", or all}'
      static override description = 'Delete a failed job'

      override async handle(): Promise<number> {
        const id = String(this.argument('id'))
        if (id === 'all') {
          await options.failed().flush()
          this.info('All failed jobs deleted.')
          return 0
        }
        if (await options.failed().forget(id)) {
          this.info('Failed job deleted.')
          return 0
        }
        this.error(`No failed job has the ID [${id}].`)
        return 1
      }
    },

    class extends QueueCommand {
      static override signature =
        'jobs status {--queue=default : Queues to count, as in high,default}'
      static override description = 'Show how many jobs are waiting and have failed'

      override async handle(): Promise<number> {
        const queue = this.durable()
        if (queue === undefined) return 1
        const rows: string[][] = []
        for (const name of this.queues() ?? []) rows.push([name, String(await queue.size(name))])
        this.table(['Queue', 'Waiting'], rows)
        const failed = await options.failed().all()
        this.line(`Failed: ${String(failed.length)}`)
        this.line(`Workers on this server: ${control.paused() ? 'paused' : 'not paused'}`)
        return 0
      }
    },

    class extends QueueCommand {
      static override signature = 'jobs pause'
      static override description = 'Make the workers on this server wait, after the job in hand'

      override handle(): number {
        control.pause()
        this.info('Workers are paused. Continue with: plinth jobs resume')
        return 0
      }
    },

    class extends QueueCommand {
      static override signature = 'jobs resume'
      static override description = 'Let paused workers continue'

      override handle(): number {
        control.resume()
        this.info('Workers continue.')
        return 0
      }
    },

    class extends QueueCommand {
      static override signature = 'jobs restart'
      static override description = 'Stop the workers after the job in hand, so new code is used'

      override handle(): number {
        control.restart()
        this.info('Workers stop after their current job. Your process manager starts them again.')
        return 0
      }
    },
  ]
}

/** Wait `ms`, or less when the signal aborts. */
async function delay(ms: number, signal: AbortSignal): Promise<void> {
  try {
    await sleep(ms, undefined, { signal })
  } catch {
    // Aborted: the caller checks the signal.
  }
}

/** One line of `jobs run`: the time, the job and what happened to it. */
function describe({ status, job, queue, attempt, duration, error, retryIn }: JobProgress): string {
  const now = new Date()
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
  const took =
    duration < 1000 ? `${String(Math.round(duration))}ms` : `${(duration / 1000).toFixed(1)}s`
  const message = error instanceof Error ? error.message : inspect(error)
  const reason = error === undefined ? '' : `: ${message.split('\n')[0] ?? ''}`
  const label = `${time}  ${job}${queue === 'default' ? '' : ` (${queue})`}`
  switch (status) {
    case 'running': {
      return `${label}  running${attempt > 1 ? `, attempt ${String(attempt)}` : ''}`
    }
    case 'processed': {
      return `${label}  done in ${took}`
    }
    case 'released': {
      return `${label}  ${error === undefined ? 'put back' : `attempt ${String(attempt)} failed`}, ${retryIn === undefined || retryIn === 0 ? 'trying again' : `runs again in ${String(retryIn)}s`}${reason}`
    }
    case 'failed': {
      return `${label}  failed after ${took}${reason}`
    }
  }
}
