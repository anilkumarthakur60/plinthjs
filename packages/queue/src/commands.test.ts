import { BufferedOutput, Kernel } from '@plinthjs/console'
import { sqliteConnection } from '@plinthjs/database'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { queueCommands } from './commands'
import { DurableQueue } from './durable-queue'
import { DatabaseFailedJobs } from './failed-jobs'
import { Job } from './job'
import { JobRegistry } from './serializer'
import { DatabaseQueueStore } from './stores'

import type { Connection } from '@plinthjs/database'

async function createTables(db: Connection): Promise<void> {
  await db.statement(
    'create table jobs (id integer primary key autoincrement, queue text, payload text, attempts integer, reserved_at integer, available_at integer, created_at integer)',
  )
  await db.statement(
    'create table failed_jobs (id integer primary key autoincrement, uuid text, connection text, queue text, payload text, exception text, failed_at text)',
  )
}

let broken = true

class Fragile extends Job {
  handle(): void {
    if (broken) throw new Error('no luck')
  }
}

let db: Connection
let kernel: Kernel
let queue: DurableQueue
let failed: DatabaseFailedJobs
let out: BufferedOutput
const run = (...argv: string[]): Promise<number> => kernel.run(argv, out)

beforeEach(async () => {
  broken = true
  db = sqliteConnection()
  await createTables(db)
  failed = new DatabaseFailedJobs(db)
  queue = new DurableQueue({
    store: new DatabaseQueueStore(db),
    registry: new JobRegistry([Fragile]),
    failed,
  })
  out = new BufferedOutput()
  kernel = new Kernel().registerAll(queueCommands({ queue: () => queue, failed: () => failed }))
})

afterEach(async () => {
  await db.close()
})

it('works, lists, retries and forgets', async () => {
  await queue.push(new Fragile())
  expect(await run('queue:work', '--stop-when-empty')).toBe(0)
  await run('queue:failed')
  expect(out.lines.join('\n')).toContain('no luck')

  expect(await run('queue:retry', 'nope')).toBe(1)
  broken = false
  expect(await run('queue:retry', 'all')).toBe(0)
  expect(await failed.all()).toHaveLength(0)
  expect(await run('queue:work', '--stop-when-empty')).toBe(0)
  expect(await failed.all()).toHaveLength(0)

  broken = true
  await queue.push(new Fragile())
  await run('queue:work', '--stop-when-empty')
  const [row] = await failed.all()
  expect(await run('queue:forget', row!.uuid)).toBe(0)
  expect(await run('queue:forget', row!.uuid)).toBe(1)
})

it('queue:clear keeps the jobs unless it is confirmed', async () => {
  await queue.push(new Fragile())
  expect(await run('queue:clear')).toBe(1)
  expect(await run('queue:clear', '--force')).toBe(0)
  await run('queue:work', '--stop-when-empty')
  expect(await failed.all()).toHaveLength(0)
})

it('refuses to work a queue that stores nothing', async () => {
  kernel = new Kernel().registerAll(queueCommands({ queue: () => ({}), failed: () => failed }))
  expect(await run('queue:work')).toBe(1)
  expect(await run('queue:work', '--max-jobs=x')).toBe(1)
})
