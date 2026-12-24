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
 * With database or redis, run a worker: npx plinth queue:work
 */
import { env } from '@plinthjs/core'

// Seconds before a job whose worker died is handed out again. Keep it above your slowest job.
const retryAfter = env('QUEUE_RETRY_AFTER', 90)

export default {
  default: env('QUEUE_CONNECTION', 'sync'),

  connections: {
    sync: { driver: 'sync' },
    database: { driver: 'database', table: 'jobs', queue: 'default', retryAfter },
    redis: { driver: 'redis', connection: 'default', queue: 'default', retryAfter },
  },

  // Jobs that ran out of attempts. See queue:failed and queue:retry.
  failed: { table: 'failed_jobs' },
}
`

export const queueServiceProvider: string = `/**
 * Binds the queue under {@link QUEUE}, built from config/queue.ts, and the failed jobs table under
 * {@link FAILED_JOBS}. Dispatch with \`dispatch()\` from support/queue.ts.
 */
import { ServiceProvider } from '@plinthjs/core'
import {
  DatabaseFailedJobs,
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
          { prefix: '{{name}}:queues:' },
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

export const bootstrapJobs: string = `${bootstrapJobsHeader}import type { JobClass } from '@plinthjs/queue'

export const jobs: JobClass[] = []
`

export const bootstrapJobsHtml: string = `${bootstrapJobsHeader}import { SendWelcomeEmail } from '../jobs/send-welcome-email.js'

import type { JobClass } from '@plinthjs/queue'

export const jobs: JobClass[] = [SendWelcomeEmail]
`

export const sendWelcomeEmailJob: string = String.raw`/**
 * Emails a new user. Dispatched by RegisteredUserController. It is given an id rather than the user,
 * because a job is stored as JSON and the row may change before the job runs.
 */
import { Mailable } from '@plinthjs/mail'
import { Job } from '@plinthjs/queue'

import { MAIL } from '../providers/mail-service-provider.js'
import { app, db } from '../support/container.js'

import type { MailManager } from '@plinthjs/mail'

export class SendWelcomeEmail extends Job {
  override tries = 3

  constructor(readonly userId: number) {
    super()
  }

  /** Seconds to wait before the second and third attempt. */
  override backoff(): number[] {
    return [10, 60]
  }

  override async handle(): Promise<void> {
    const user = await db().table('users').where('id', this.userId).first()
    if (user === null) return

    const appName = app().config.string('app.name', '{{name}}')
    const url = app().config.string('app.url', 'http://localhost:3000') + '/dashboard'
    const name = String(user['name'])
    await app()
      .make<MailManager>(MAIL)
      .mailer()
      .send(
        new Mailable()
          .to(String(user['email']))
          .subject('Welcome to ' + appName)
          .text(
            'Hi ' + name + ',\n\nYour ' + appName + ' account is ready.\n\nOpen your dashboard: ' + url +
              '\n\nIf you did not create this account, you can ignore this email.\n',
          )
          .html(html(name, appName, url)),
      )
  }
}

function escape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

/** Inline styles and a single column: email clients support little else. */
function html(name: string, appName: string, url: string): string {
  return (
    '<div style="max-width:480px;margin:0 auto;padding:32px 24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:16px;line-height:1.6;color:#15191b">' +
    '<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">Your account is ready</h1>' +
    '<p style="margin:0 0 24px">Hi ' + escape(name) + ', your ' + escape(appName) + ' account has been created.</p>' +
    '<p style="margin:0 0 24px"><a href="' + escape(url) + '" style="display:inline-block;padding:11px 18px;border-radius:8px;background:#0b6e4f;color:#ffffff;font-weight:600;text-decoration:none">Open your dashboard</a></p>' +
    '<p style="margin:0;font-size:14px;color:#5c666b">If you did not create this account, you can ignore this email.</p>' +
    '</div>'
  )
}
`

export const queueWorkCommand: string = `import { Command } from '@plinthjs/console'
import { DurableQueue } from '@plinthjs/queue'

import { queue } from '../support/queue.js'

/** \`plinth queue:work\` - run queued jobs until stopped. Run as many workers as you need. */
export class QueueWorkCommand extends Command {
  static override signature = 'queue:work {--queue=} {--stop-when-empty} {--max-jobs=} {--sleep=1}'
  static override description = 'Run the jobs on the queue'

  override async handle(): Promise<number> {
    const connection = queue()
    if (!(connection instanceof DurableQueue)) {
      this.warn('QUEUE_CONNECTION is sync: jobs already run as they are dispatched, so there is nothing to work.')
      this.line('Set QUEUE_CONNECTION=database or QUEUE_CONNECTION=redis in .env to use a worker.')
      return 1
    }

    const names = this.option('queue')
    const maxJobs = Number(this.option('max-jobs') ?? 0)
    const stop = new AbortController()
    const options = {
      signal: stop.signal,
      ...(typeof names === 'string' && names !== '' ? { queues: names.split(',').map((name) => name.trim()) } : {}),
      ...(maxJobs > 0 ? { maxJobs } : {}),
    }

    if (this.option('stop-when-empty') === true) {
      const { processed, failed } = await connection.work(options)
      this.info('Processed ' + String(processed) + ', failed ' + String(failed) + '.')
      return 0
    }

    // Finish the job in hand before exiting, so a deploy does not cut it short.
    process.on('SIGINT', () => stop.abort())
    process.on('SIGTERM', () => stop.abort())
    this.info('Waiting for jobs. Press Ctrl+C to stop.')
    await connection.listen({
      ...options,
      sleep: Number(this.option('sleep') ?? 1),
      onError: (error) => this.error(error instanceof Error ? error.message : String(error)),
    })
    this.info('Worker stopped.')
    return 0
  }
}
`

export const queueFailedCommand: string = `import { Command } from '@plinthjs/console'

import { FAILED_JOBS } from '../providers/queue-service-provider.js'
import { app } from '../support/container.js'

import type { DatabaseFailedJobs } from '@plinthjs/queue'

/** \`plinth queue:failed\` - list the jobs that ran out of attempts. */
export class QueueFailedCommand extends Command {
  static override signature = 'queue:failed'
  static override description = 'List failed jobs'

  override async handle(): Promise<number> {
    const failed = await app().make<DatabaseFailedJobs>(FAILED_JOBS).all()
    if (failed.length === 0) {
      this.info('No failed jobs.')
      return 0
    }
    this.table(
      ['ID', 'Queue', 'Job', 'Failed at', 'Error'],
      failed.map((row) => [row.uuid, row.queue, jobName(row.payload), row.failedAt, row.exception.split('\\n')[0] ?? '']),
    )
    return 0
  }
}

function jobName(payload: string): string {
  try {
    return String((JSON.parse(payload) as { job?: string }).job ?? 'unknown')
  } catch {
    return 'unknown'
  }
}
`

export const queueRetryCommand: string = `import { Command } from '@plinthjs/console'
import { DurableQueue } from '@plinthjs/queue'

import { FAILED_JOBS } from '../providers/queue-service-provider.js'
import { app } from '../support/container.js'
import { queue } from '../support/queue.js'

import type { DatabaseFailedJobs } from '@plinthjs/queue'

/** \`plinth queue:retry {id}\` - put one failed job, or \`all\` of them, back on the queue. */
export class QueueRetryCommand extends Command {
  static override signature = 'queue:retry {id}'
  static override description = 'Retry a failed job by its ID, or all of them'

  override async handle(): Promise<number> {
    const connection = queue()
    if (!(connection instanceof DurableQueue)) {
      this.error('Set QUEUE_CONNECTION to database or redis to retry failed jobs.')
      return 1
    }
    const failed = app().make<DatabaseFailedJobs>(FAILED_JOBS)
    const id = String(this.argument('id'))
    const rows = (await failed.all()).filter((row) => id === 'all' || row.uuid === id)
    if (rows.length === 0 && id !== 'all') {
      this.error('No failed job has the ID [' + id + '].')
      return 1
    }
    for (const row of rows) {
      await connection.pushRaw(row.payload, row.queue)
      await failed.forget(row.uuid)
    }
    this.info(String(rows.length) + (rows.length === 1 ? ' job' : ' jobs') + ' put back on the queue.')
    return 0
  }
}
`

export const makeJobCommand: string = `import { GeneratorCommand } from '@plinthjs/console'
import { Str } from '@plinthjs/support'

const STUB = \`import { Job } from '@plinthjs/queue'

export class {{ class }} extends Job {
  override tries = 3

  // Pass ids and other plain values: a queued job is stored as JSON.
  // constructor(readonly userId: number) {
  //   super()
  // }

  override async handle(): Promise<void> {
    // ...
  }
}
\`

/** \`plinth make:job {name}\` - generate a queued job. */
export class MakeJobCommand extends GeneratorCommand {
  static override signature = 'make:job {name} {--force}'
  static override description = 'Create a new job class'

  override handle(): number {
    const code = super.handle()
    if (code === 0) this.line('Add it to the list in src/bootstrap/jobs.ts so a worker can run it.')
    return code
  }

  protected override stub(): string {
    return STUB
  }

  protected override getPath(name: string): string {
    return 'src/jobs/' + Str.kebab(name) + '.ts'
  }

  protected override replacements(name: string): Record<string, string> {
    return { class: Str.studly(name) }
  }

  protected override type(): string {
    return 'Job'
  }
}
`
