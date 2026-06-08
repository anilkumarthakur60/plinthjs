import { describe, expect, it } from 'vitest'

import { Job } from './job'
import { ArrayFailedJobStore, ArrayQueue } from './queue'

/** A controllable epoch-ms clock for deterministic delay/backoff tests — the injected-clock seam. */
function fakeClock(start = 1_000_000): { now: () => number; advance: (seconds: number) => void } {
  let current = start
  return {
    now: () => current,
    advance: (seconds: number) => {
      current += seconds * 1000
    },
  }
}

describe('ArrayQueue job-level delay', () => {
  /** A job that defers itself via the `delay` property and records when it runs. */
  class DelayedJob extends Job {
    constructor(
      private readonly log: string[],
      delaySeconds: number,
    ) {
      super()
      this.delay = delaySeconds
    }
    override handle(): void {
      this.log.push('ran')
    }
  }

  it('records the job delay as availableAt on push without running it', async () => {
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    await queue.push(new DelayedJob([], 30))
    const queued = queue.pop()
    expect(queued?.delaySeconds).toBe(30)
    expect(queued?.availableAt).toBe(clock.now() + 30_000)
  })

  it('does not process a delayed job before it is due', async () => {
    const log: string[] = []
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    await queue.push(new DelayedJob(log, 30))
    expect(await queue.work()).toEqual({ processed: 0, failed: 0 })
    expect(log).toEqual([])
    expect(queue.size()).toBe(1)
  })

  it('processes a delayed job once the clock reaches its due time', async () => {
    const log: string[] = []
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    await queue.push(new DelayedJob(log, 30))

    clock.advance(29)
    expect(await queue.work()).toEqual({ processed: 0, failed: 0 })
    expect(log).toEqual([])

    clock.advance(1) // now exactly due
    expect(await queue.work()).toEqual({ processed: 1, failed: 0 })
    expect(log).toEqual(['ran'])
    expect(queue.size()).toBe(0)
  })
})

describe('ArrayQueue retry with backoff', () => {
  /** A job that throws until `succeedOnAttempt`, recording each attempt, with a configurable backoff. */
  class BackoffJob extends Job {
    attempts = 0
    constructor(
      private readonly log: number[],
      tries: number,
      private readonly backoffValue: number | number[],
      private readonly succeedOnAttempt = Number.POSITIVE_INFINITY,
    ) {
      super()
      this.tries = tries
    }
    override handle(): void {
      this.attempts += 1
      this.log.push(this.attempts)
      if (this.attempts < this.succeedOnAttempt) throw new Error(`attempt ${this.attempts}`)
    }
    override backoff(): number | number[] {
      return this.backoffValue
    }
  }

  it('re-queues a failed job with the backoff delay instead of retrying inline', async () => {
    const runs: number[] = []
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    // 3 tries, 10s backoff, succeeds on the 3rd attempt.
    const job = new BackoffJob(runs, 3, 10, 3)
    await queue.push(job)

    // First drain makes exactly one attempt, then re-queues (no inline retry).
    expect(await queue.work()).toEqual({ processed: 0, failed: 0 })
    expect(job.attempts).toBe(1)
    expect(queue.size()).toBe(1) // re-queued, waiting for backoff

    // Not yet due 9s later.
    clock.advance(9)
    expect(await queue.work()).toEqual({ processed: 0, failed: 0 })
    expect(job.attempts).toBe(1)

    // Due at 10s: second attempt runs, fails, re-queued again.
    clock.advance(1)
    expect(await queue.work()).toEqual({ processed: 0, failed: 0 })
    expect(job.attempts).toBe(2)
    expect(queue.size()).toBe(1)

    // Third attempt at +10s succeeds.
    clock.advance(10)
    expect(await queue.work()).toEqual({ processed: 1, failed: 0 })
    expect(job.attempts).toBe(3)
    expect(runs).toEqual([1, 2, 3])
    expect(queue.size()).toBe(0)
    expect(queue.failed).toHaveLength(0)
  })

  it('moves the job to the failed store once tries are exhausted across re-queues', async () => {
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    const job = new BackoffJob([], 2, 5) // always fails, 2 tries
    await queue.push(job)

    await queue.work() // attempt 1, re-queued
    expect(queue.failed).toHaveLength(0)
    expect(job.attempts).toBe(1)

    clock.advance(5)
    await queue.work() // attempt 2 — exhausted, recorded as failed
    expect(job.attempts).toBe(2)
    expect(queue.size()).toBe(0)
    expect(queue.failed).toHaveLength(1)
    expect(queue.failed[0]!.attempts).toBe(2)
    expect((queue.failer as ArrayFailedJobStore).jobs).toHaveLength(1)
  })

  it('uses per-attempt backoff values from an array', async () => {
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    const job = new BackoffJob([], 3, [5, 20]) // first retry waits 5s, second 20s
    await queue.push(job)

    await queue.work() // attempt 1
    clock.advance(5) // first backoff
    await queue.work() // attempt 2
    expect(job.attempts).toBe(2)
    expect(queue.size()).toBe(1)

    clock.advance(19) // 1s short of the 20s second backoff
    await queue.work()
    expect(job.attempts).toBe(2) // still not due

    clock.advance(1)
    await queue.work() // attempt 3 — exhausted
    expect(job.attempts).toBe(3)
    expect(queue.failed).toHaveLength(1)
  })

  it('honours maxExceptions to fail before tries are exhausted', async () => {
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    class Capped extends Job {
      attempts = 0
      override tries = 5
      override maxExceptions = 2
      override handle(): void {
        this.attempts += 1
        throw new Error('always')
      }
      override backoff(): number {
        return 10
      }
    }
    const job = new Capped()
    await queue.push(job)
    await queue.work() // attempt 1, re-queued
    clock.advance(10)
    await queue.work() // attempt 2 — hits maxExceptions, failed despite tries=5
    expect(job.attempts).toBe(2)
    expect(queue.failed).toHaveLength(1)
    expect(queue.failed[0]!.attempts).toBe(2)
  })
})

describe('ArrayQueue unique jobs (release + uniqueFor)', () => {
  /** A job carrying a uniqueId (and optional uniqueFor) that records when it runs. */
  class UniqueJob extends Job {
    constructor(
      private readonly log: string[],
      private readonly label: string,
      id: string,
      uniqueFor?: number,
    ) {
      super()
      this.uniqueId = id
      if (uniqueFor !== undefined) this.uniqueFor = uniqueFor
    }
    override handle(): void {
      this.log.push(this.label)
    }
  }

  it('refuses a duplicate while one is queued, then allows it after the first is worked', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    await queue.push(new UniqueJob(log, 'first', 'invoice:1'))
    await queue.push(new UniqueJob(log, 'dupe', 'invoice:1'))
    expect(queue.size()).toBe(1) // duplicate refused

    await queue.work() // drains first, releasing the lock
    expect(log).toEqual(['first'])

    // The lock is now free: the same id can be enqueued again.
    await queue.push(new UniqueJob(log, 'second', 'invoice:1'))
    expect(queue.size()).toBe(1)
    await queue.work()
    expect(log).toEqual(['first', 'second'])
  })

  it('keeps the lock for uniqueFor seconds even after the job completes', async () => {
    const log: string[] = []
    const clock = fakeClock()
    const queue = new ArrayQueue({ now: clock.now })
    await queue.push(new UniqueJob(log, 'first', 'report', 60))
    await queue.work() // completes, but uniqueFor holds the lock
    expect(log).toEqual(['first'])

    // Still within the window: a duplicate is refused even though nothing is queued.
    await queue.push(new UniqueJob(log, 'tooSoon', 'report', 60))
    expect(queue.size()).toBe(0)

    // After the window elapses, the id is free again.
    clock.advance(60)
    await queue.push(new UniqueJob(log, 'later', 'report', 60))
    expect(queue.size()).toBe(1)
    await queue.work()
    expect(log).toEqual(['first', 'later'])
  })

  it('releases the lock when a unique job exhausts its attempts and fails', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    class FailingUnique extends Job {
      constructor(id: string) {
        super()
        this.uniqueId = id
      }
      override handle(): void {
        throw new Error('boom')
      }
    }
    await queue.push(new FailingUnique('x'))
    await queue.work() // fails -> lock released
    expect(queue.failed).toHaveLength(1)

    // A fresh job with the same id is accepted now that the lock is gone.
    await queue.push(new UniqueJob(log, 'after', 'x'))
    expect(queue.size()).toBe(1)
    await queue.work()
    expect(log).toEqual(['after'])
  })
})
