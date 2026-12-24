import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { BufferedOutput, Kernel } from '@plinthjs/console'
import { sqliteConnection } from '@plinthjs/database'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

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

const controlFile = path.join(tmpdir(), `plinth-workers-${String(process.pid)}.json`)

let broken = true

class Fragile extends Job {
  handle(): void {
    if (broken) throw new Error('no luck')
  }
}

class Stubborn extends Job {
  override tries = 2

  handle(): void {
    throw new Error('still no luck\nwith details')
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
    registry: new JobRegistry([Fragile, Stubborn]),
    failed,
  })
  out = new BufferedOutput()
  kernel = new Kernel().registerAll(
    queueCommands({ queue: () => queue, failed: () => failed, controlFile }),
  )
})

afterEach(async () => {
  await db.close()
  rmSync(controlFile, { force: true })
})

it('works, lists, retries and forgets', async () => {
  await queue.push(new Fragile())
  expect(await run('jobs', 'run', '--stop-when-empty')).toBe(0)
  await run('jobs', 'failed')
  expect(out.lines.join('\n')).toContain('no luck')

  expect(await run('jobs', 'retry', 'nope')).toBe(1)
  broken = false
  expect(await run('jobs', 'retry', 'all')).toBe(0)
  expect(await failed.all()).toHaveLength(0)
  expect(await run('jobs', 'run', '--stop-when-empty')).toBe(0)
  expect(await failed.all()).toHaveLength(0)

  broken = true
  await queue.push(new Fragile())
  await run('jobs', 'run', '--stop-when-empty')
  const [row] = await failed.all()
  expect(await run('jobs', 'discard', row!.uuid)).toBe(0)
  expect(await run('jobs', 'discard', row!.uuid)).toBe(1)
})

it('shows each job as it runs', async () => {
  broken = false
  await queue.push(new Fragile())
  await queue.on('mail').push(new Stubborn())
  await queue.pushRaw('{"job":"Gone","data":{}}')
  await run('jobs', 'run', '--queue=default,mail', '--stop-when-empty')
  await sleep(1100) // the retry is due in the next second
  await run('jobs', 'run', '--queue=mail', '--stop-when-empty')
  const lines = out.lines.map((line) => line.replace(/^\d\d:\d\d:\d\d {2}/, ''))
  expect(lines).toEqual([
    'Fragile  running',
    expect.stringMatching(/^Fragile {2}done in \d+ms$/),
    expect.stringMatching(/^Gone {2}failed after \d+ms: .*Gone/),
    'Stubborn (mail)  running',
    'Stubborn (mail)  attempt 1 failed, trying again: still no luck',
    'Processed 1, failed 1.',
    'Stubborn (mail)  running, attempt 2',
    expect.stringMatching(/^Stubborn \(mail\) {2}failed after \d+ms: still no luck$/),
    'Processed 0, failed 1.',
  ])
})

it('works the configured queues unless --queue names others', async () => {
  broken = false
  kernel = new Kernel().registerAll(
    queueCommands({
      queue: () => queue,
      failed: () => failed,
      controlFile,
      worker: () => ({ queues: ['mail'], maxJobs: 1 }),
    }),
  )
  await queue.push(new Fragile())
  await queue.on('mail').push(new Fragile())
  await queue.on('mail').push(new Fragile())
  await run('jobs', 'run', '--stop-when-empty')
  expect(await queue.size('mail')).toBe(1)
  expect(await queue.size('default')).toBe(1)
  await run('jobs', 'run', '--queue=default', '--stop-when-empty')
  expect(await queue.size('default')).toBe(0)
})

it('jobs clear keeps the jobs unless it is confirmed', async () => {
  await queue.push(new Fragile())
  expect(await run('jobs', 'clear')).toBe(1)
  expect(await run('jobs', 'clear', '--force')).toBe(0)
  await run('jobs', 'run', '--stop-when-empty')
  expect(await failed.all()).toHaveLength(0)
})

it('counts jobs, and stops a worker that is asked to restart', async () => {
  broken = false
  await queue.push(new Fragile())
  await run('jobs', 'status')
  expect(out.lines.join('\n')).toMatch(/default\s*\|\s*1/)

  await run('jobs', 'pause')
  const worker = run('jobs', 'run', '--sleep=0')
  await sleep(300)
  expect(await queue.size()).toBe(1) // paused, so the job waits
  await run('jobs', 'resume')
  await vi.waitFor(async () => expect(await queue.size()).toBe(0), 3000)
  await run('jobs', 'restart')
  expect(await worker).toBe(0)
}, 10_000)

it('restarts a paused worker without running a job first', async () => {
  await queue.push(new Fragile())
  await run('jobs', 'pause')
  const worker = run('jobs', 'run', '--sleep=0')
  await sleep(100)
  await run('jobs', 'restart')
  expect(await worker).toBe(0)
  expect(await queue.size()).toBe(1)
}, 10_000)

it('refuses to work a queue that stores nothing', async () => {
  kernel = new Kernel().registerAll(queueCommands({ queue: () => ({}), failed: () => failed }))
  expect(await run('jobs', 'run')).toBe(1)
  expect(await run('jobs', 'run', '--max-jobs=x')).toBe(1)
})
