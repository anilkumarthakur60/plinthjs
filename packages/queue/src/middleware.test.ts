import { describe, expect, it, vi } from 'vitest'

import { Batch } from './batch'
import { Job } from './job'
import {
  rateLimited,
  skip,
  skipIfBatchCancelled,
  throttlesExceptions,
  withoutOverlapping,
} from './middleware'
import { ArrayQueue, SyncQueue } from './queue'

import type { JobMiddleware } from './job'
import type { LockProvider, RateLimiterLike } from './middleware'

/** A job that counts its runs and applies whatever pipeline the test hands it. */
class PipelineJob extends Job {
  ran = 0
  constructor(
    private readonly pipeline: JobMiddleware[],
    private readonly fail = false,
  ) {
    super()
  }
  override async handle(): Promise<void> {
    this.ran += 1
    if (this.fail) throw new Error('job failed')
  }
  override middleware(): JobMiddleware[] {
    return this.pipeline
  }
}

/** An in-memory {@link LockProvider} recording every acquire/release. */
class FakeLock implements LockProvider {
  readonly held = new Set<string>()
  readonly acquires: [string, number][] = []
  readonly releases: string[] = []

  acquire(key: string, ttlSeconds: number): boolean {
    this.acquires.push([key, ttlSeconds])
    if (this.held.has(key)) return false
    this.held.add(key)
    return true
  }

  release(key: string): void {
    this.releases.push(key)
    this.held.delete(key)
  }
}

const keyFor = (job: Job, key?: string): string =>
  `plinth-queue-overlap:${job.constructor.name}${key === undefined ? '' : `:${key}`}`

describe('withoutOverlapping', () => {
  it('acquires the lock, runs the job, and releases the lock again', async () => {
    const lock = new FakeLock()
    const job = new PipelineJob([withoutOverlapping('order-1', { lock })])
    const queue = new ArrayQueue()
    await queue.push(job)
    await queue.work()
    expect(job.ran).toBe(1)
    expect(lock.acquires).toEqual([[keyFor(job, 'order-1'), 0]])
    expect(lock.releases).toEqual([keyFor(job, 'order-1')])
    expect(lock.held.size).toBe(0)
  })

  it('forwards expireAfter as the lock ttl', async () => {
    const lock = new FakeLock()
    const job = new PipelineJob([withoutOverlapping({ lock, expireAfter: 30 })])
    await new SyncQueue().push(job)
    expect(lock.acquires).toEqual([[keyFor(job), 30]])
  })

  it('releases an overlapping job back onto the queue after releaseAfter seconds', async () => {
    let now = 0
    const lock = new FakeLock()
    const queue = new ArrayQueue({ now: () => now })
    const job = new PipelineJob([withoutOverlapping('order-1', { lock, releaseAfter: 5 })])
    lock.held.add(keyFor(job, 'order-1')) // held elsewhere

    await queue.push(job)
    const summary = await queue.work()
    expect(job.ran).toBe(0)
    expect(summary).toEqual({ processed: 0, failed: 0 }) // released, neither processed nor failed
    expect(queue.size()).toBe(1)

    now = 4999
    await queue.work()
    expect(job.ran).toBe(0) // still deferred

    lock.held.clear()
    now = 5000
    const retried = await queue.work()
    expect(job.ran).toBe(1)
    expect(retried).toEqual({ processed: 1, failed: 0 })
  })

  it('dontRelease() drops the overlapping job instead of re-queueing it', async () => {
    const lock = new FakeLock()
    const queue = new ArrayQueue()
    const job = new PipelineJob([withoutOverlapping('order-1', { lock }).dontRelease()])
    lock.held.add(keyFor(job, 'order-1'))

    const pushed = queue.push(job)
    await pushed
    const summary = await queue.work()
    expect(job.ran).toBe(0)
    expect(queue.size()).toBe(0) // dropped, not released
    expect(summary).toEqual({ processed: 1, failed: 0 }) // completed without running
  })

  it('releases the lock even when the job throws', async () => {
    const lock = new FakeLock()
    const queue = new ArrayQueue()
    const job = new PipelineJob([withoutOverlapping('order-1', { lock })], true)
    await queue.push(job)
    const summary = await queue.work()
    expect(summary).toEqual({ processed: 0, failed: 1 })
    expect(lock.held.size).toBe(0)
    expect(lock.releases).toEqual([keyFor(job, 'order-1')])
  })

  it('scopes the lock per key: different keys do not contend', async () => {
    const lock = new FakeLock()
    const queue = new ArrayQueue()
    const blocked = new PipelineJob([withoutOverlapping('order-1', { lock })])
    const free = new PipelineJob([withoutOverlapping('order-2', { lock })])
    lock.held.add(keyFor(blocked, 'order-1'))
    await queue.push(blocked)
    await queue.push(free)
    await queue.work()
    expect(blocked.ran).toBe(0)
    expect(free.ran).toBe(1)
  })
})

/** A scriptable {@link RateLimiterLike} seam. */
function fakeLimiter(options: { tooMany?: boolean; availableIn?: number } = {}): {
  limiter: RateLimiterLike
  hits: [string, number][]
} {
  const hits: [string, number][] = []
  const limiter: RateLimiterLike = {
    tooManyAttempts: () => options.tooMany ?? false,
    hit: (key, decaySeconds) => hits.push([key, decaySeconds]),
    availableIn: () => options.availableIn ?? 0,
  }
  return { limiter, hits }
}

describe('rateLimited', () => {
  it('hits the limiter and runs the job while under the limit', async () => {
    const { limiter, hits } = fakeLimiter()
    const job = new PipelineJob([rateLimited(limiter, { decaySeconds: 90 })])
    const queue = new ArrayQueue()
    await queue.push(job)
    await queue.work()
    expect(job.ran).toBe(1)
    expect(hits).toEqual([[`plinth-queue-rate:${job.constructor.name}`, 90]])
  })

  it('releases the job for availableIn seconds once the limit is hit', async () => {
    const { limiter, hits } = fakeLimiter({ tooMany: true, availableIn: 30 })
    const job = new PipelineJob([rateLimited(limiter)])
    let now = 0
    const queue = new ArrayQueue({ now: () => now })
    await queue.push(job)
    const summary = await queue.work()
    expect(job.ran).toBe(0)
    expect(hits).toEqual([]) // never hit while limited
    expect(summary).toEqual({ processed: 0, failed: 0 })
    expect(queue.size()).toBe(1)
    now = 29_999
    await queue.work()
    expect(job.ran).toBe(0) // the Laravel release-with-delay behaviour
  })

  it('dontRelease() drops the rate-limited job', async () => {
    const { limiter } = fakeLimiter({ tooMany: true, availableIn: 30 })
    const job = new PipelineJob([rateLimited(limiter).dontRelease()])
    const queue = new ArrayQueue()
    await queue.push(job)
    await queue.work()
    expect(job.ran).toBe(0)
    expect(queue.size()).toBe(0)
  })

  it('a limiter name resolves a shared in-memory limiter across middleware instances', async () => {
    let now = 0
    const clock = (): number => now
    const queue = new ArrayQueue({ now: clock })
    const options = { maxAttempts: 1, decaySeconds: 60, now: clock }
    const first = new PipelineJob([rateLimited('backups-shared', options)])
    const second = new PipelineJob([rateLimited('backups-shared', options)])
    await queue.push(first)
    await queue.push(second)
    await queue.work()
    expect(first.ran).toBe(1)
    expect(second.ran).toBe(0) // released: the named window is shared
    expect(queue.size()).toBe(1)

    now = 60_000
    await queue.work()
    expect(second.ran).toBe(1) // window decayed
  })
})

describe('throttlesExceptions', () => {
  it('opens the circuit after maxAttempts exceptions and releases for the window remainder', async () => {
    let now = 0
    let healthy = false
    const middleware = throttlesExceptions(2, 10, { now: () => now })
    class FlakyJob extends Job {
      ran = 0
      override async handle(): Promise<void> {
        this.ran += 1
        if (!healthy) throw new Error('upstream down')
      }
      override middleware(): JobMiddleware[] {
        return [middleware]
      }
    }
    const queue = new ArrayQueue({ now: () => now })
    const job = new FlakyJob()
    await queue.push(job)

    const summary = await queue.work()
    // Two throwing runs land two hits; the third pop finds the circuit open and defers the job
    // for the remainder of the 10s window. Nothing failed: exceptions were throttled, not fatal.
    expect(job.ran).toBe(2)
    expect(summary).toEqual({ processed: 0, failed: 0 })
    expect(queue.size()).toBe(1)
    expect(queue.failed).toEqual([])

    now = 5000
    await queue.work()
    expect(job.ran).toBe(2) // circuit still open mid-window

    healthy = true
    now = 10_001 // window decayed
    const recovered = await queue.work()
    expect(job.ran).toBe(3)
    expect(recovered).toEqual({ processed: 1, failed: 0 })
  })

  it('backoff(n) releases a throwing job for n seconds', async () => {
    let now = 0
    const queue = new ArrayQueue({ now: () => now })
    const job = new PipelineJob([throttlesExceptions(5, 60, { now: () => now }).backoff(7)], true)
    await queue.push(job)
    await queue.work()
    expect(job.ran).toBe(1)
    expect(queue.size()).toBe(1) // released, not failed
    now = 6999
    await queue.work()
    expect(job.ran).toBe(1)
    now = 7000
    await queue.work()
    expect(job.ran).toBe(2) // due again after the backoff
  })

  it('when(filter) lets unmatched exceptions fail the job normally', async () => {
    const middleware = throttlesExceptions(5, 60).when(
      (error) => error instanceof Error && error.message.includes('throttle me'),
    )
    const job = new PipelineJob([middleware], true) // throws 'job failed' — unmatched
    const queue = new ArrayQueue()
    const summary = await queue.work().then(async () => {
      await queue.push(job)
      return queue.work()
    })
    expect(summary).toEqual({ processed: 0, failed: 1 })
    expect((queue.failed[0]?.error as Error).message).toBe('job failed')
  })

  it('report(cb) observes each throttled exception', async () => {
    // maxAttempts 1 so the circuit opens after the single throw — the drain re-pops a
    // zero-backoff release, so a wider window would re-run (and re-report) the job.
    const reported = vi.fn()
    const job = new PipelineJob([throttlesExceptions(1, 60).report(reported)], true)
    const queue = new ArrayQueue()
    await queue.push(job)
    await queue.work()
    expect(reported).toHaveBeenCalledTimes(1)
    expect((reported.mock.calls[0]?.[0] as Error).message).toBe('job failed')
  })

  it('by(key) shares one circuit across job classes', async () => {
    const now = 0
    const middleware = throttlesExceptions(1, 60, { now: () => now }).by('shared-api')
    class FirstJob extends Job {
      override async handle(): Promise<void> {
        throw new Error('down')
      }
      override middleware(): JobMiddleware[] {
        return [middleware]
      }
    }
    class SecondJob extends Job {
      ran = 0
      override async handle(): Promise<void> {
        this.ran += 1
      }
      override middleware(): JobMiddleware[] {
        return [middleware]
      }
    }
    const queue = new ArrayQueue({ now: () => now })
    const second = new SecondJob()
    await queue.push(new FirstJob())
    await queue.push(second)
    await queue.work()
    expect(second.ran).toBe(0) // FirstJob's exception opened the shared circuit
    expect(queue.size()).toBe(2) // both released
  })

  it('accepts an injected shared-state seam', async () => {
    // The fake circuit opens after the first recorded hit; a never-opening seam would let the
    // always-throwing job re-release itself for the rest of the drain window.
    const hits: string[] = []
    const state: RateLimiterLike = {
      tooManyAttempts: () => hits.length > 0,
      hit: (key) => hits.push(key),
      availableIn: () => 42,
    }
    const job = new PipelineJob([throttlesExceptions(5, 60, { state })], true)
    const queue = new ArrayQueue()
    await queue.push(job)
    await queue.work()
    expect(hits).toEqual([`plinth-queue-throttle:${job.constructor.name}`])
    expect(queue.size()).toBe(1) // released for availableIn(key) seconds once the circuit opened
  })
})

describe('skip', () => {
  it('skip(true) deletes the job without executing it', async () => {
    const job = new PipelineJob([skip(true)])
    const queue = new ArrayQueue()
    await queue.push(job)
    const summary = await queue.work()
    expect(job.ran).toBe(0)
    expect(summary).toEqual({ processed: 1, failed: 0 })
  })

  it('skip(false) runs the job', async () => {
    const job = new PipelineJob([skip(false)])
    await new SyncQueue().push(job)
    expect(job.ran).toBe(1)
  })

  it('accepts an async condition receiving the job', async () => {
    const seen: Job[] = []
    const job = new PipelineJob([
      skip(async (candidate) => {
        seen.push(candidate)
        return true
      }),
    ])
    await new SyncQueue().push(job)
    expect(job.ran).toBe(0)
    expect(seen).toEqual([job])
  })
})

describe('skipIfBatchCancelled', () => {
  class CancellingJob extends Job {
    override async handle(): Promise<void> {
      this.batch()?.cancel()
    }
  }
  class SkippableJob extends Job {
    ran = 0
    override async handle(): Promise<void> {
      this.ran += 1
    }
    override middleware(): JobMiddleware[] {
      return [skipIfBatchCancelled()]
    }
  }

  it('skips jobs whose batch was cancelled mid-flight', async () => {
    const skippable = new SkippableJob()
    const batch = new Batch([new CancellingJob(), skippable])
    await batch.dispatch()
    expect(batch.cancelled()).toBe(true)
    expect(skippable.ran).toBe(0) // deleted without executing
    expect(batch.processedJobs).toBe(2) // both completed (one ran, one skipped)
    expect(batch.failedJobs).toBe(0)
    expect(batch.pendingJobs).toBe(0)
  })

  it('runs jobs whose batch is not cancelled', async () => {
    const skippable = new SkippableJob()
    await new Batch([skippable]).dispatch()
    expect(skippable.ran).toBe(1)
  })

  it('runs jobs that belong to no batch at all', async () => {
    const skippable = new SkippableJob()
    await new SyncQueue().push(skippable)
    expect(skippable.ran).toBe(1)
  })

  it('skips a queued job once its batch is cancelled', async () => {
    const skippable = new SkippableJob()
    const batch = new Batch([skippable])
    batch.cancel()
    const queue = new ArrayQueue()
    await queue.push(skippable)
    const summary = await queue.work()
    expect(skippable.ran).toBe(0)
    expect(summary).toEqual({ processed: 1, failed: 0 })
  })
})
