import { describe, expect, it } from 'vitest'

import { Job } from './job'
import { ArrayQueue, SyncQueue } from './queue'

/** A job that records run order via a shared log and optionally fails a number of times first. */
class TrackingJob extends Job {
  ran = 0
  constructor(
    private readonly log: string[],
    private readonly label: string,
    private failuresBeforeSuccess = 0,
    tries = 1,
  ) {
    super()
    this.tries = tries
  }
  override async handle(): Promise<void> {
    this.ran += 1
    this.log.push(this.label)
    if (this.ran <= this.failuresBeforeSuccess) {
      throw new Error(`${this.label} attempt ${this.ran} failed`)
    }
  }
}

/** A job that always throws the given error. */
class AlwaysFails extends Job {
  attempts = 0
  constructor(
    private readonly error: Error,
    tries = 1,
  ) {
    super()
    this.tries = tries
  }
  override async handle(): Promise<void> {
    this.attempts += 1
    throw this.error
  }
}

describe('SyncQueue', () => {
  it('runs a job immediately on push', async () => {
    const log: string[] = []
    const queue = new SyncQueue()
    const job = new TrackingJob(log, 'a')
    await queue.push(job)
    expect(job.ran).toBe(1)
    expect(log).toEqual(['a'])
  })

  it('runs immediately via later too, ignoring the delay', async () => {
    const log: string[] = []
    const queue = new SyncQueue()
    const job = new TrackingJob(log, 'a')
    await queue.later(120, job)
    expect(job.ran).toBe(1)
  })

  it('size is always 0 and pop is always undefined', async () => {
    const queue = new SyncQueue()
    await queue.push(new TrackingJob([], 'a'))
    expect(queue.size()).toBe(0)
    expect(queue.pop()).toBeUndefined()
  })

  it('retries up to tries then succeeds', async () => {
    const log: string[] = []
    const queue = new SyncQueue()
    const job = new TrackingJob(log, 'a', 2, 3) // fails twice, succeeds on the 3rd
    await queue.push(job)
    expect(job.ran).toBe(3)
    expect(queue.failed).toHaveLength(0)
  })

  it('records a failed job once tries are exhausted', async () => {
    const queue = new SyncQueue()
    const err = new Error('boom')
    const job = new AlwaysFails(err, 2)
    await queue.push(job)
    expect(job.attempts).toBe(2)
    expect(queue.failed).toHaveLength(1)
    expect(queue.failed[0]!.job).toBe(job)
    expect(queue.failed[0]!.error).toBe(err)
    expect(queue.failed[0]!.attempts).toBe(2)
  })

  it('attempts a job at least once even when tries is 0', async () => {
    const queue = new SyncQueue()
    const job = new AlwaysFails(new Error('x'), 0)
    await queue.push(job)
    expect(job.attempts).toBe(1)
    expect(queue.failed).toHaveLength(1)
  })

  it('does not record successful jobs', async () => {
    const queue = new SyncQueue()
    await queue.push(new TrackingJob([], 'ok'))
    expect(queue.failed).toHaveLength(0)
  })

  it('rethrows on final failure when configured', async () => {
    const queue = new SyncQueue({ rethrow: true })
    const err = new Error('explode')
    await expect(queue.push(new AlwaysFails(err, 1))).rejects.toBe(err)
    expect(queue.failed).toHaveLength(0)
  })

  it('rethrow still retries before throwing', async () => {
    const queue = new SyncQueue({ rethrow: true })
    const job = new AlwaysFails(new Error('e'), 3)
    await expect(queue.push(job)).rejects.toThrow('e')
    expect(job.attempts).toBe(3)
  })
})

describe('ArrayQueue', () => {
  it('defers jobs instead of running them on push', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    const job = new TrackingJob(log, 'a')
    await queue.push(job)
    expect(job.ran).toBe(0)
    expect(queue.size()).toBe(1)
    expect(log).toEqual([])
  })

  it('records the delay on later without running', async () => {
    const queue = new ArrayQueue()
    await queue.later(90, new TrackingJob([], 'a'))
    expect(queue.size()).toBe(1)
    const queued = queue.pop()
    expect(queued?.delaySeconds).toBe(90)
  })

  it('push records a zero delay', async () => {
    const queue = new ArrayQueue()
    await queue.push(new TrackingJob([], 'a'))
    expect(queue.pop()?.delaySeconds).toBe(0)
  })

  it('pop returns jobs FIFO and undefined when empty', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    const a = new TrackingJob(log, 'a')
    const b = new TrackingJob(log, 'b')
    await queue.push(a)
    await queue.push(b)
    expect(queue.pop()?.job).toBe(a)
    expect(queue.pop()?.job).toBe(b)
    expect(queue.pop()).toBeUndefined()
  })

  it('work() processes all queued jobs FIFO', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    await queue.push(new TrackingJob(log, 'a'))
    await queue.push(new TrackingJob(log, 'b'))
    await queue.push(new TrackingJob(log, 'c'))
    const summary = await queue.work()
    expect(log).toEqual(['a', 'b', 'c'])
    expect(summary).toEqual({ processed: 3, failed: 0 })
    expect(queue.size()).toBe(0)
  })

  it('process() is an alias for work()', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    await queue.push(new TrackingJob(log, 'a'))
    const summary = await queue.process()
    expect(summary).toEqual({ processed: 1, failed: 0 })
    expect(log).toEqual(['a'])
  })

  it('retries a job during work then counts it as processed', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    const job = new TrackingJob(log, 'a', 1, 2) // fails once, succeeds on retry
    await queue.push(job)
    const summary = await queue.work()
    expect(job.ran).toBe(2)
    expect(summary).toEqual({ processed: 1, failed: 0 })
    expect(queue.failed).toHaveLength(0)
  })

  it('records exhausted jobs as failed and keeps draining', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    const bad = new AlwaysFails(new Error('boom'), 2)
    await queue.push(bad)
    await queue.push(new TrackingJob(log, 'ok'))
    const summary = await queue.work()
    expect(summary).toEqual({ processed: 1, failed: 1 })
    expect(queue.failed).toHaveLength(1)
    expect(queue.failed[0]!.attempts).toBe(2)
    expect(log).toEqual(['ok']) // the good job after the bad one still ran
  })

  it('work() drains jobs enqueued during the drain', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    class Enqueuer extends Job {
      override async handle(): Promise<void> {
        log.push('enqueuer')
        await queue.push(new TrackingJob(log, 'child'))
      }
    }
    await queue.push(new Enqueuer())
    const summary = await queue.work()
    expect(log).toEqual(['enqueuer', 'child'])
    expect(summary.processed).toBe(2)
  })

  it('stops and rethrows on first failure when configured', async () => {
    const log: string[] = []
    const queue = new ArrayQueue({ rethrow: true })
    const err = new Error('stop')
    await queue.push(new AlwaysFails(err, 1))
    await queue.push(new TrackingJob(log, 'never'))
    await expect(queue.work()).rejects.toBe(err)
    expect(log).toEqual([]) // never reached the second job
  })

  it('work() on an empty queue returns zeroed summary', async () => {
    const queue = new ArrayQueue()
    expect(await queue.work()).toEqual({ processed: 0, failed: 0 })
  })
})
