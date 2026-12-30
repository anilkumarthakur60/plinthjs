import { describe, expect, it, vi } from 'vitest'

import { Job } from './job'
import { ArrayFailedJobStore, ArrayQueue, SyncQueue } from './queue'

import type { FailedJobStore, JobMiddleware } from './job'

/** A controllable epoch-ms clock for deterministic delay tests - the injected-clock test seam. */
function fakeClock(start = 1_000_000): { now: () => number; advance: (seconds: number) => void } {
  let current = start
  return {
    now: () => current,
    advance: (seconds: number) => {
      current += seconds * 1000
    },
  }
}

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

  it('runs a job meant for another queue too', async () => {
    const job = new TrackingJob([], 'a')
    await new SyncQueue().on('emails').push(job)
    expect(job.ran).toBe(1)
    const queue = new ArrayQueue()
    await queue.on('emails').push(job)
    expect(queue.size()).toBe(1)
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
    // A fixed clock: due-ness is measured at the instant the drain started, so a job pushed a
    // millisecond later on the real clock would not be due (and the test would be flaky).
    const queue = new ArrayQueue({ now: () => 1000 })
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

describe('ArrayQueue delayed jobs', () => {
  it('records an absolute availableAt from the injected clock on later', async () => {
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    await queue.later(60, new TrackingJob([], 'a'))
    const queued = queue.pop()
    expect(queued?.delaySeconds).toBe(60)
    expect(queued?.availableAt).toBe(clock.now() + 60 * 1000)
  })

  it('push records an availableAt of now and a zero delay', async () => {
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    await queue.push(new TrackingJob([], 'a'))
    const queued = queue.pop()
    expect(queued?.delaySeconds).toBe(0)
    expect(queued?.availableAt).toBe(clock.now())
  })

  it('does not release a delayed job to work() before it is due', async () => {
    const log: string[] = []
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    await queue.later(60, new TrackingJob(log, 'later'))
    const summary = await queue.work()
    expect(summary).toEqual({ processed: 0, failed: 0 })
    expect(log).toEqual([]) // not yet due
    expect(queue.size()).toBe(1) // still waiting
  })

  it('releases a delayed job only after the clock advances past availableAt', async () => {
    const log: string[] = []
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    await queue.later(60, new TrackingJob(log, 'later'))

    clock.advance(59) // still one second short
    expect(await queue.work()).toEqual({ processed: 0, failed: 0 })
    expect(log).toEqual([])
    expect(queue.size()).toBe(1)

    clock.advance(1) // now exactly due
    expect(await queue.work()).toEqual({ processed: 1, failed: 0 })
    expect(log).toEqual(['later'])
    expect(queue.size()).toBe(0)
  })

  it('works due jobs while leaving not-yet-due ones queued', async () => {
    const log: string[] = []
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    await queue.push(new TrackingJob(log, 'now'))
    await queue.later(120, new TrackingJob(log, 'soon'))
    const summary = await queue.work()
    expect(summary).toEqual({ processed: 1, failed: 0 })
    expect(log).toEqual(['now'])
    expect(queue.size()).toBe(1) // the delayed one remains

    clock.advance(120)
    await queue.work()
    expect(log).toEqual(['now', 'soon'])
  })

  it('releases due delayed jobs in FIFO order', async () => {
    const log: string[] = []
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    await queue.later(10, new TrackingJob(log, 'a'))
    await queue.later(10, new TrackingJob(log, 'b'))
    clock.advance(10)
    await queue.work()
    expect(log).toEqual(['a', 'b'])
  })
})

describe('ArrayQueue unique jobs', () => {
  /** A job carrying a fixed uniqueId so duplicates can be deduplicated. */
  class UniqueJob extends Job {
    constructor(
      private readonly log: string[],
      private readonly label: string,
      id: string,
    ) {
      super()
      this.uniqueId = id
    }
    override async handle(): Promise<void> {
      this.log.push(this.label)
    }
  }

  it('ignores a second push with an identical uniqueId while one is queued', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    await queue.push(new UniqueJob(log, 'first', 'invoice:1'))
    await queue.push(new UniqueJob(log, 'second', 'invoice:1'))
    expect(queue.size()).toBe(1)
    await queue.work()
    expect(log).toEqual(['first'])
  })

  it('dedupes across push and later by uniqueId', async () => {
    const queue = new ArrayQueue()
    await queue.push(new UniqueJob([], 'a', 'dup'))
    await queue.later(60, new UniqueJob([], 'b', 'dup'))
    expect(queue.size()).toBe(1)
  })

  it('allows distinct uniqueIds to coexist', async () => {
    const queue = new ArrayQueue()
    await queue.push(new UniqueJob([], 'a', 'a'))
    await queue.push(new UniqueJob([], 'b', 'b'))
    expect(queue.size()).toBe(2)
  })

  it('does not dedupe jobs without a uniqueId', async () => {
    const queue = new ArrayQueue()
    await queue.push(new TrackingJob([], 'a'))
    await queue.push(new TrackingJob([], 'a'))
    expect(queue.size()).toBe(2)
  })

  it('lets the same uniqueId be queued again once the first has been worked', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    await queue.push(new UniqueJob(log, 'first', 'invoice:1'))
    await queue.work() // drains it, freeing the id
    await queue.push(new UniqueJob(log, 'second', 'invoice:1'))
    expect(queue.size()).toBe(1)
    await queue.work()
    expect(log).toEqual(['first', 'second'])
  })
})

describe('failed-job handling', () => {
  /** A job that always throws and records whether its failed() hook ran. */
  class FailingJob extends Job {
    failedWith: unknown
    constructor(
      private readonly error: Error,
      tries = 1,
    ) {
      super()
      this.tries = tries
    }
    override async handle(): Promise<void> {
      throw this.error
    }
    override failed(error: unknown): void {
      this.failedWith = error
    }
  }

  it('SyncQueue calls failed() then routes to the default ArrayFailedJobStore', async () => {
    const queue = new SyncQueue()
    const err = new Error('boom')
    const job = new FailingJob(err)
    await queue.push(job)
    expect(job.failedWith).toBe(err)
    expect(queue.failed).toHaveLength(1)
    expect(queue.failer).toBeInstanceOf(ArrayFailedJobStore)
    const store = queue.failer as ArrayFailedJobStore
    expect(store.jobs).toEqual([{ job, error: err }])
  })

  it('ArrayQueue routes exhausted jobs to an injected failer with the final error', async () => {
    const recorded: { job: Job; error: unknown }[] = []
    const failer: FailedJobStore = {
      log: (job, error) => {
        recorded.push({ job, error })
      },
    }
    const queue = new ArrayQueue({ failer })
    const err = new Error('kaboom')
    const job = new FailingJob(err, 2)
    await queue.push(job)
    await queue.work()
    expect(job.failedWith).toBe(err)
    expect(recorded).toEqual([{ job, error: err }])
    expect(queue.failed[0]?.attempts).toBe(2) // both attempts counted
  })

  it('runs failed() only after attempts are truly exhausted', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    // fails once, succeeds on the retry -> failed() must NOT run
    const job = new TrackingJob(log, 'a', 1, 2)
    const failed = vi.fn()
    Object.assign(job, { failed })
    await queue.push(job)
    await queue.work()
    expect(failed).not.toHaveBeenCalled()
    expect(queue.failed).toHaveLength(0)
  })

  it('still fires failed() before rethrowing when rethrow is set (SyncQueue)', async () => {
    const queue = new SyncQueue({ rethrow: true })
    const err = new Error('explode')
    const job = new FailingJob(err)
    await expect(queue.push(job)).rejects.toBe(err)
    expect(job.failedWith).toBe(err)
    expect(queue.failed).toHaveLength(0) // rethrow path does not record
  })

  it('still fires failed() before rethrowing when rethrow is set (ArrayQueue)', async () => {
    const queue = new ArrayQueue({ rethrow: true })
    const err = new Error('explode')
    const job = new FailingJob(err)
    await queue.push(job)
    await expect(queue.work()).rejects.toBe(err)
    expect(job.failedWith).toBe(err)
  })

  it('ArrayFailedJobStore.flush forgets recorded failures', () => {
    const store = new ArrayFailedJobStore()
    store.log(new FailingJob(new Error('x')), new Error('x'))
    expect(store.jobs).toHaveLength(1)
    store.flush()
    expect(store.jobs).toHaveLength(0)
  })

  it('does not record or fail successful jobs', async () => {
    const queue = new ArrayQueue()
    await queue.push(new TrackingJob([], 'ok'))
    await queue.work()
    expect(queue.failed).toHaveLength(0)
    expect((queue.failer as ArrayFailedJobStore).jobs).toHaveLength(0)
  })
})

describe('job middleware', () => {
  /** A job whose handle pushes a label, wrapped by a configurable middleware pipeline. */
  class MiddlewareJob extends Job {
    constructor(
      private readonly log: string[],
      private readonly label: string,
      private readonly pipeline: JobMiddleware[],
      private readonly fail = false,
    ) {
      super()
    }
    override async handle(): Promise<void> {
      this.log.push(`handle:${this.label}`)
      if (this.fail) throw new Error(`${this.label} failed`)
    }
    override middleware(): JobMiddleware[] {
      return this.pipeline
    }
  }

  it('wraps handle() with middleware in outermost-first order', async () => {
    const log: string[] = []
    const outer: JobMiddleware = async (_job, next) => {
      log.push('outer:before')
      await next()
      log.push('outer:after')
    }
    const inner: JobMiddleware = async (_job, next) => {
      log.push('inner:before')
      await next()
      log.push('inner:after')
    }
    const queue = new ArrayQueue()
    await queue.push(new MiddlewareJob(log, 'x', [outer, inner]))
    await queue.work()
    expect(log).toEqual(['outer:before', 'inner:before', 'handle:x', 'inner:after', 'outer:after'])
  })

  it('a middleware that skips next() short-circuits handle()', async () => {
    const log: string[] = []
    const skip: JobMiddleware = () => {
      log.push('skipped')
      // never calls next -> handle does not run
    }
    const queue = new ArrayQueue()
    await queue.push(new MiddlewareJob(log, 'x', [skip]))
    const summary = await queue.work()
    expect(log).toEqual(['skipped'])
    expect(summary).toEqual({ processed: 1, failed: 0 }) // completed without throwing
  })

  it('receives the job instance as its first argument', async () => {
    const seen: Job[] = []
    const capture: JobMiddleware = async (job, next) => {
      seen.push(job)
      await next()
    }
    const queue = new SyncQueue()
    const job = new MiddlewareJob([], 'x', [capture])
    await queue.push(job)
    expect(seen).toEqual([job])
  })

  it('runs through middleware on every retry attempt', async () => {
    const log: string[] = []
    let calls = 0
    const counting: JobMiddleware = async (_job, next) => {
      calls += 1
      await next()
    }
    class Flaky extends Job {
      ran = 0
      override tries = 3
      override async handle(): Promise<void> {
        this.ran += 1
        if (this.ran < 3) throw new Error('retry me')
      }
      override middleware(): JobMiddleware[] {
        return [counting]
      }
    }
    const queue = new ArrayQueue()
    const job = new Flaky()
    await queue.push(job)
    await queue.work()
    expect(job.ran).toBe(3)
    expect(calls).toBe(3) // middleware wrapped each attempt
    expect(log).toEqual([])
  })

  it('a throw from middleware counts as a failed attempt', async () => {
    const blowUp: JobMiddleware = () => {
      throw new Error('middleware blew up')
    }
    const queue = new ArrayQueue()
    const job = new MiddlewareJob([], 'x', [blowUp])
    await queue.push(job)
    const summary = await queue.work()
    expect(summary).toEqual({ processed: 0, failed: 1 })
    expect(queue.failed[0]?.error).toBeInstanceOf(Error)
    expect((queue.failed[0]?.error as Error).message).toBe('middleware blew up')
  })

  it('supports a synchronous middleware that calls next', async () => {
    const log: string[] = []
    const syncMw: JobMiddleware = (_job, next) => {
      log.push('mw')
      return next()
    }
    const queue = new ArrayQueue()
    await queue.push(new MiddlewareJob(log, 'x', [syncMw]))
    await queue.work()
    expect(log).toEqual(['mw', 'handle:x'])
  })
})

describe('ArrayQueue - jobs pushed while a drain runs', () => {
  it('works a new zero-delay job in the same drain even when the clock moves on', async () => {
    const log: string[] = []
    let now = 0
    const queue = new ArrayQueue({ now: () => (now += 5) })
    class Enqueuer extends Job {
      override async handle(): Promise<void> {
        log.push('parent')
        await queue.push(new TrackingJob(log, 'child'))
      }
    }
    await queue.push(new Enqueuer())
    const summary = await queue.work()
    expect(log).toEqual(['parent', 'child'])
    expect(summary.processed).toBe(2)
    expect(queue.size()).toBe(0)
  })

  it('still leaves a delayed job pushed mid-drain for a later drain', async () => {
    const log: string[] = []
    let now = 0
    const queue = new ArrayQueue({ now: () => (now += 5) })
    class Enqueuer extends Job {
      override async handle(): Promise<void> {
        log.push('parent')
        await queue.later(60, new TrackingJob(log, 'later'))
      }
    }
    await queue.push(new Enqueuer())
    await queue.work()
    expect(log).toEqual(['parent'])
    expect(queue.size()).toBe(1)
  })
})
