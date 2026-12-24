import { sqliteConnection } from '@plinthjs/database'
import { RedisConnection } from '@plinthjs/redis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Dispatcher } from './dispatcher'
import { DurableQueue } from './durable-queue'
import { DatabaseFailedJobs } from './failed-jobs'
import { Job } from './job'
import { DatabaseJobHistory } from './job-history'
import { JobRegistry } from './serializer'
import { DatabaseQueueStore, RedisQueueStore } from './stores'

import type { DurableQueueOptions, UniqueLocks } from './durable-queue'
import type { QueueStore } from './stores'
import type { Connection } from '@plinthjs/database'

const ran: string[] = []

class Record extends Job {
  constructor(
    readonly label: string,
    readonly details: { tags: string[] } = { tags: [] },
  ) {
    super()
  }

  handle(): void {
    ran.push([this.label, ...this.details.tags].join(':'))
  }
}

class Flaky extends Job {
  override tries = 3
  handle(): void {
    ran.push('flaky')
    throw new Error('not today')
  }
  override backoff(): number[] {
    return [10, 60]
  }
  override failed(error: unknown): void {
    ran.push(`gave up: ${(error as Error).message}`)
  }
}

class Releases extends Job {
  handle(): void {
    ran.push('releases')
    this.release()
  }
}

class Unique extends Job {
  override uniqueId = 'only-one'
  handle(): void {
    ran.push('unique')
  }
}

class Holder extends Job {
  constructor(readonly value: unknown) {
    super()
  }
  handle(): void {
    // Only its field matters.
  }
}

const registry = new JobRegistry([Record, Flaky, Releases, Unique, Holder])

function memoryLocks(): UniqueLocks {
  const held = new Set<string>()
  return {
    add: async (key) => (held.has(key) ? false : (held.add(key), true)),
    forget: async (key) => held.delete(key),
  }
}

async function createTables(db: Connection): Promise<void> {
  await db.statement(
    'create table jobs (id integer primary key autoincrement, queue text, payload text, attempts integer, reserved_at integer, available_at integer, created_at integer)',
  )
  await db.statement(
    'create table failed_jobs (id integer primary key autoincrement, uuid text, connection text, queue text, payload text, exception text, failed_at text)',
  )
}

function contract(
  name: string,
  open: () => Promise<{ store: QueueStore; stop: () => Promise<void> }>,
): void {
  describe(`DurableQueue on ${name}`, () => {
    let store: QueueStore
    let stop: () => Promise<void>
    let db: Connection
    let failed: DatabaseFailedJobs
    let clock: number

    const queue = (options: Partial<DurableQueueOptions> = {}): DurableQueue =>
      new DurableQueue({ store, registry, failed, now: () => clock, ...options })

    const lastException = async (): Promise<string | undefined> => {
      const rows = await failed.all()
      return rows.at(-1)?.exception
    }

    beforeEach(async () => {
      ran.length = 0
      clock = 1_800_000_000_000
      ;({ store, stop } = await open())
      db = sqliteConnection()
      await createTables(db)
      failed = new DatabaseFailedJobs(db)
    })

    afterEach(async () => {
      for (const each of ['default', 'high']) await store.clear(each)
      await stop()
      await db.close()
    })

    it('runs jobs in order, with their fields, from another instance', async () => {
      await queue().push(new Record('first', { tags: ['a', 'b'] }))
      await queue().push(new Record('second'))
      expect(await queue().size()).toBe(2)
      expect(await queue().work()).toEqual({ processed: 2, failed: 0 })
      expect(ran).toEqual(['first:a:b', 'second'])
      expect(await queue().size()).toBe(0)
    })

    it('lists what is running and waiting, without the data of the jobs', async () => {
      await queue().push(new Record('secret'))
      await queue().push(new Flaky())
      await queue().later(60, new Record('later'))
      const watcher = queue()
      expect(await queue().workNext()).toBe('processed')
      expect(await queue().workNext()).toBe('released') // waits 10 seconds for its next attempt
      const held = await store.reserve('default', clock + 10_000, clock + 100_000)
      let seen = await watcher.list()
      expect(seen.running).toEqual([{ job: 'Flaky', attempts: 2, at: new Date(clock + 10_000) }])
      expect(seen.waiting).toEqual([{ job: 'Record', attempts: 0, at: new Date(clock + 60_000) }])
      expect(JSON.stringify(seen)).not.toContain('later')

      // Its worker died: the job is waiting again once the reservation ends.
      clock += 100_000
      seen = await watcher.list('default', 1)
      expect(seen.running).toEqual([])
      expect(seen.waiting).toHaveLength(1)
      const { waiting } = await watcher.list()
      expect(waiting).toHaveLength(2)
      expect(held).toBeDefined()
    })

    it('keeps a history of attempts, and settles jobs without one', async () => {
      const history = new DatabaseJobHistory(db)
      await queue().push(new Record('fine'))
      await queue().push(new Flaky())
      const warnings: string[] = []
      const warn = vi.spyOn(process, 'emitWarning').mockImplementation((message) => {
        warnings.push(String(message))
      })
      expect(await queue({ history }).workNext()).toBe('processed') // there is no table yet
      expect(warnings).toEqual([expect.stringContaining('job_runs')])
      warn.mockRestore()

      await db.statement(
        'create table job_runs (id integer primary key autoincrement, job text, queue text, status text, attempt integer, duration integer, error text, finished_at integer)',
      )
      await queue({ history }).workNext()
      clock += 10_000
      await queue({ history }).workNext()
      const runs = await history.recent()
      expect(runs.map((run) => [run.job, run.status, run.attempt, run.error])).toEqual([
        ['Flaky', 'released', 2, 'not today'],
        ['Flaky', 'released', 1, 'not today'],
      ])
      expect(await history.recent(1)).toHaveLength(1)
      await history.prune(60)
      expect(await history.recent()).toHaveLength(2)
      await history.prune(-60)
      expect(await history.recent()).toHaveLength(0)
    })

    it('puts a failed job back once, however often it is asked', async () => {
      await queue().pushRaw('{"job":"Gone","data":{}}')
      await queue().workNext()
      const [row] = await failed.recent()
      expect(row!.failedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
      const broken = { pushRaw: () => Promise.reject(new Error('down')) }
      await expect(failed.retry(row!.uuid, broken)).rejects.toThrow('down')
      expect(await failed.recent()).toEqual([row])
      const answers = await Promise.all([1, 2, 3].map(() => failed.retry(row!.uuid, queue())))
      expect(answers.filter(Boolean)).toHaveLength(1)
      expect(await queue().size()).toBe(1)
      expect(await failed.count()).toBe(0)
    })

    it('holds a delayed job back until it is due', async () => {
      await queue().later(30, new Record('later'))
      expect(await queue().workNext()).toBeUndefined()
      clock += 30_000
      expect(await queue().workNext()).toBe('processed')
    })

    it('retries with backoff, then records the failure, which can be pushed again', async () => {
      await queue().push(new Flaky())
      expect(await queue().workNext()).toBe('released')
      expect(await queue().workNext()).toBeUndefined()
      clock += 10_000
      expect(await queue().workNext()).toBe('released')
      clock += 59_000
      expect(await queue().workNext()).toBeUndefined()
      clock += 1000
      expect(await queue().workNext()).toBe('failed')
      expect(ran).toEqual(['flaky', 'flaky', 'flaky', 'gave up: not today'])
      expect(await queue().size()).toBe(0)

      const [row] = await failed.all()
      expect(row).toMatchObject({ connection: 'default', queue: 'default' })
      expect(row?.exception).toContain('not today')
      await queue().pushRaw(row!.payload, row!.queue)
      expect(await queue().workNext()).toBe('released')
      expect(await failed.forget(row!.uuid)).toBe(true)
      expect(await failed.all()).toEqual([])
    })

    it('gives a job to one worker at a time', async () => {
      for (let i = 0; i < 20; i += 1) await queue().push(new Record(String(i)))
      const workers = Array.from({ length: 5 }, () => queue().work())
      await Promise.all(workers)
      expect(ran).toHaveLength(20)
      expect(new Set(ran).size).toBe(20)
    })

    it('hands out the job of a dead worker again, and ignores the late confirmation', async () => {
      await queue().push(new Record('survivor'))
      const lost = await store.reserve('default', clock, clock + 90_000)
      expect(lost?.attempts).toBe(1)
      expect(await store.reserve('default', clock + 1000, clock + 91_000)).toBeUndefined()

      const again = await store.reserve('default', clock + 91_000, clock + 181_000)
      expect(again).toMatchObject({ id: lost!.id, attempts: 2 })
      await store.delete('default', lost!)
      await store.release('default', lost!, clock, 0)
      expect(await store.size('default')).toBe(1)
      await store.delete('default', again!)
      expect(await store.size('default')).toBe(0)
    })

    it('fails a job whose last attempt never finished', async () => {
      await queue().push(new Record('crashes the worker'))
      await store.reserve('default', clock, clock + 90_000)
      clock += 91_000
      expect(await queue().workNext()).toBe('failed')
      expect(ran).toEqual([])
      expect(await lastException()).toContain('attempted too many times')
    })

    it('keeps the attempt when a job releases itself, and waits before running it again', async () => {
      await queue().push(new Releases())
      expect(await queue().work()).toEqual({ processed: 0, failed: 0 })
      clock += 1000
      expect(await queue().workNext()).toBe('released')
      expect(ran).toEqual(['releases', 'releases'])
      expect(await failed.all()).toEqual([])
    })

    it('runs a chain in order and stops it at the first failure', async () => {
      const dispatcher = new Dispatcher(queue())
      await dispatcher.dispatchChain([new Record('1'), new Record('2'), new Record('3')])
      expect(await queue().size()).toBe(1)
      expect(await queue().work()).toEqual({ processed: 3, failed: 0 })
      expect(ran).toEqual(['1', '2', '3'])

      ran.length = 0
      const stopping = new Flaky()
      stopping.tries = 1
      await dispatcher.dispatchChain([stopping, new Record('never')])
      expect(await queue().work()).toEqual({ processed: 0, failed: 1 })
      expect(ran).not.toContain('never')
    })

    it('reads named queues in order of priority', async () => {
      await queue().push(new Record('normal'))
      await queue().on('high').push(new Record('urgent'))
      await queue().work({ queues: ['high', 'default'] })
      expect(ran).toEqual(['urgent', 'normal'])
    })

    it('refuses a duplicate unique job until the first has finished', async () => {
      const locks = memoryLocks()
      await queue({ locks }).push(new Unique())
      await queue({ locks }).push(new Unique())
      expect(await queue().size()).toBe(1)
      await queue({ locks }).work()
      await queue({ locks }).push(new Unique())
      expect(await queue().size()).toBe(1)
      await expect(queue().push(new Unique())).rejects.toThrow(/locks/)
    })

    it('records a job whose class is gone instead of stopping', async () => {
      await queue().push(new Record('orphan'))
      const without = queue({ registry: new JobRegistry() })
      expect(await without.workNext()).toBe('failed')
      expect(await lastException()).toContain('Job [Record] is not registered')
    })

    it('listens until it is told to stop', async () => {
      const controller = new AbortController()
      const listening = queue().listen({ signal: controller.signal, sleep: 0.01 })
      await queue().push(new Record('heard'))
      while (ran.length === 0) await new Promise((resolve) => setTimeout(resolve, 5))
      controller.abort()
      await listening
      expect(ran).toEqual(['heard'])
    })
  })
}

contract('a database', async () => {
  const db = sqliteConnection()
  await createTables(db)
  return { store: new DatabaseQueueStore(db), stop: () => db.close() }
})

const host = process.env['REDIS_HOST']
if (host !== undefined && host !== '') {
  contract('Redis (live)', async () => {
    const port = Number(process.env['REDIS_PORT'] ?? 6379)
    const redis = new RedisConnection({ host, port })
    await redis.connect()
    const prefix = `plinth_test_${String(process.pid)}_`
    return {
      store: new RedisQueueStore(redis, { prefix }),
      stop: async () => {
        await redis.del(`${prefix}{default}:sequence`, `${prefix}{high}:sequence`)
        await redis.quit()
      },
    }
  })
}

async function refuse(job: Job): Promise<void> {
  const db = sqliteConnection()
  await createTables(db)
  await new DurableQueue({ store: new DatabaseQueueStore(db), registry }).push(job)
}

describe('what a durable queue refuses', () => {
  it.each([
    ['a Date', new Date(), 'Holder.value'],
    ['a nested function', { list: [() => 1] }, 'Holder.value.list[0]'],
    ['NaN', Number.NaN, 'Holder.value'],
  ])('a field holding %s', async (_name, value, path) => {
    await expect(refuse(new Holder(value))).rejects.toThrow(`Job field [${path}]`)
  })

  it('an unregistered job, a batch and a chain callback', async () => {
    class Stranger extends Record {}
    await expect(refuse(new Stranger('x'))).rejects.toThrow('Job [Stranger] is not registered')

    const db = sqliteConnection()
    await createTables(db)
    const dispatcher = new Dispatcher(
      new DurableQueue({ store: new DatabaseQueueStore(db), registry }),
    )
    await expect(dispatcher.batch([new Record('x')]).dispatch()).rejects.toThrow(/batch/i)
    await expect(
      dispatcher.dispatchChain([new Record('x')], { onFailure: () => {} }),
    ).rejects.toThrow(/onFailure/)
  })

  it('two classes with one name, and an unsafe table name', () => {
    class First extends Record {
      static override jobName = 'same'
    }
    class Second extends Record {
      static override jobName = 'same'
    }
    expect(() => new JobRegistry([First, Second])).toThrow(/Two job classes/)
    const database = sqliteConnection()
    expect(() => new DatabaseQueueStore(database, { table: 'jobs; drop' })).toThrow(/Invalid/)
  })
})
