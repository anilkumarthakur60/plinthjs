/* eslint-disable @typescript-eslint/no-inferrable-types -- isolatedDeclarations needs the type on interpolated templates */
/** Generated files for Redis, the queue, its jobs and its console commands. */

export const redisServiceProvider: string = `/**
 * Binds the {@link RedisManager} under {@link REDIS}, built from config/redis.ts. A connection opens
 * the first time something uses it, so an app that does not use Redis never needs a server.
 */
import { ServiceProvider } from '@plinthjs/core'
import { RedisManager } from '@plinthjs/redis'

import { onShutdown } from './app-service-provider.js'

import type { RedisConnectionConfig } from '@plinthjs/redis'

/** The container token the {@link RedisManager} is bound under. */
export const REDIS = Symbol.for('app.redis')

export class RedisServiceProvider extends ServiceProvider {
  override register(): void {
    this.app.singleton(REDIS, (): RedisManager => this.makeManager())
  }

  private makeManager(): RedisManager {
    const config = this.app.config
    const connections: Record<string, RedisConnectionConfig> = {}
    const raw = config.get<Record<string, Record<string, unknown>>>('redis.connections', {})
    for (const [name, entry] of Object.entries(raw)) {
      const password = entry['password']
      const username = entry['username']
      connections[name] = {
        host: String(entry['host'] ?? '127.0.0.1'),
        port: Number(entry['port'] ?? 6379),
        db: Number(entry['db'] ?? 0),
        ...(typeof password === 'string' && password !== '' ? { password } : {}),
        ...(typeof username === 'string' && username !== '' ? { username } : {}),
      }
    }
    const manager = new RedisManager({ default: config.string('redis.default', 'default'), connections })
    onShutdown(() => manager.disconnectAll())
    return manager
  }
}
`

export const configQueue: string = `/**
 * Queue configuration. QUEUE_CONNECTION picks the connection:
 *
 *   sync      run each job at once, inside the request (no worker needed)
 *   database  store jobs in the jobs table
 *   redis     store jobs in Redis (config/redis.ts)
 *
 * With database or redis, run a worker: npx plinth jobs run
 */
import { env } from '@plinthjs/core'

// Seconds before a job whose worker died is handed out again. Keep it above your slowest job.
const retryAfter = env('QUEUE_RETRY_AFTER', 90)

// The queue a job goes to when it does not name one.
const queue = env('QUEUE_NAME', 'default')

export default {
  default: env('QUEUE_CONNECTION', 'sync'),

  connections: {
    sync: { driver: 'sync' },
    database: { driver: 'database', table: 'jobs', queue, retryAfter },
    redis: {
      driver: 'redis',
      connection: 'default',
      queue,
      prefix: env('QUEUE_PREFIX', '{{name}}:queues:'),
      retryAfter,
    },
  },

  // The queues "plinth jobs run" works, first ones first, and the seconds it waits when they are empty.
  // Add the names you use yourself, such as 'emails' for mail().to(user).onQueue('emails').
  names: [queue],
  sleep: env('QUEUE_SLEEP', 1),

  // Jobs that ran out of attempts. See jobs failed and jobs retry.
  failed: { table: 'failed_jobs' },

  // Every attempt a worker finished. "plinth app clean" deletes the ones older than this many days.
  history: { table: 'job_runs', days: 7 },
}
`

export const queueServiceProvider: string = `/**
 * Binds the queue under {@link QUEUE}, built from config/queue.ts, the failed jobs table under
 * {@link FAILED_JOBS} and the finished attempts under {@link JOB_HISTORY}. Dispatch with \`dispatch()\` from support/queue.ts.
 */
import { ServiceProvider } from '@plinthjs/core'
import {
  DatabaseFailedJobs,
  DatabaseJobHistory,
  DatabaseQueueStore,
  DurableQueue,
  JobRegistry,
  RedisQueueStore,
  SyncQueue,
} from '@plinthjs/queue'

import { DB, LOGGER } from './app-service-provider.js'
import { CACHE } from './cache-service-provider.js'
import { REDIS } from './redis-service-provider.js'
import { jobs } from '../bootstrap/jobs.js'

import type { CacheManager } from '@plinthjs/cache'
import type { Connection } from '@plinthjs/database'
import type { Logger } from '@plinthjs/logging'
import type { QueueStore } from '@plinthjs/queue'
import type { RedisManager } from '@plinthjs/redis'

/** The container token the queue is bound under. */
export const QUEUE = Symbol.for('app.queue')

/** The container token the {@link DatabaseFailedJobs} is bound under. */
export const FAILED_JOBS = Symbol.for('app.queue.failed')

/** The container token the {@link DatabaseJobHistory} is bound under. */
export const JOB_HISTORY = Symbol.for('app.queue.history')

export class QueueServiceProvider extends ServiceProvider {
  override register(): void {
    this.app.singleton(QUEUE, () => this.makeQueue())
    this.app.singleton(
      FAILED_JOBS,
      () =>
        new DatabaseFailedJobs(this.app.make<Connection>(DB), {
          table: this.app.config.string('queue.failed.table', 'failed_jobs'),
        }),
    )
    this.app.singleton(
      JOB_HISTORY,
      () =>
        new DatabaseJobHistory(this.app.make<Connection>(DB), {
          table: this.app.config.string('queue.history.table', 'job_runs'),
        }),
    )
  }

  private makeQueue(): SyncQueue | DurableQueue {
    const config = this.app.config
    const name = config.string('queue.default', 'sync')
    const connection = config.get<Record<string, unknown> | null>('queue.connections.' + name, null)
    if (connection === null) throw new Error('Queue connection [' + name + '] is not in config/queue.ts.')
    if (connection['driver'] === 'sync') {
      const logger = this.app.make<Logger>(LOGGER)
      return new SyncQueue({
        failer: {
          log: (job, error) =>
            logger.error('Job ' + job.constructor.name + ' failed', {
              error: error instanceof Error ? (error.stack ?? error.message) : String(error),
            }),
        },
      })
    }

    return new DurableQueue({
      store: this.makeStore(name, connection),
      registry: new JobRegistry(jobs),
      connection: name,
      queue: String(connection['queue'] ?? 'default'),
      retryAfter: Number(connection['retryAfter'] ?? 90),
      failed: this.app.make<DatabaseFailedJobs>(FAILED_JOBS),
      history: this.app.make<DatabaseJobHistory>(JOB_HISTORY),
      locks: this.app.make<CacheManager>(CACHE).store(),
    })
  }

  private makeStore(name: string, connection: Record<string, unknown>): QueueStore {
    switch (connection['driver']) {
      case 'database':
        return new DatabaseQueueStore(this.app.make<Connection>(DB), {
          table: String(connection['table'] ?? 'jobs'),
        })
      case 'redis':
        return new RedisQueueStore(
          this.app.make<RedisManager>(REDIS).connection(String(connection['connection'] ?? 'default')),
          { prefix: String(connection['prefix'] ?? 'queues:') },
        )
      default:
        throw new Error('Queue connection [' + name + '] has an unknown driver. Use sync, database or redis.')
    }
  }
}
`

export const supportQueue: string = `/**
 * Queue helpers: \`dispatch(new SomeJob(...))\` from anywhere in the app.
 */
import { Dispatcher } from '@plinthjs/queue'

import { QUEUE } from '../providers/queue-service-provider.js'
import { app } from './container.js'

import type { DurableQueue, Job, SyncQueue } from '@plinthjs/queue'

/** The queue picked by QUEUE_CONNECTION. */
export function queue(): SyncQueue | DurableQueue {
  return app().make<SyncQueue | DurableQueue>(QUEUE)
}

/** Put a job on the queue. */
export async function dispatch(job: Job): Promise<void> {
  await queue().push(job)
}

/** Run jobs one after another, stopping if one fails. */
export async function dispatchChain(jobs: readonly Job[]): Promise<void> {
  await new Dispatcher(queue()).dispatchChain(jobs)
}
`

const bootstrapJobsHeader = `/**
 * The jobs a worker may run. Add every class you dispatch: the database and redis queues store a job
 * by name and look its class up here.
 */
`

export const bootstrapJobsHtml: string = `${bootstrapJobsHeader}import { SendPasswordResetEmail } from '../jobs/send-password-reset-email.js'
import { SendQueuedMail } from '../jobs/send-queued-mail.js'
import { SendVerificationEmail } from '../jobs/send-verification-email.js'

import type { JobClass } from '@plinthjs/queue'

export const jobs: JobClass[] = [SendPasswordResetEmail, SendQueuedMail, SendVerificationEmail]
`

/** The HTML starter's config, with the settings of its /jobs page. */
export const configQueueHtml: string = configQueue.replace(
  "  history: { table: 'job_runs', days: 7 },\n",
  `  history: { table: 'job_runs', days: 7 },

  // The email addresses that may open the /jobs page, which shows the queues in names.
  admins: env('JOBS_ADMINS', ''),
`,
)
