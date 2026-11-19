import { describe, expect, it, vi } from 'vitest'

import { Batch } from './batch'
import { Dispatcher } from './dispatcher'
import { Job } from './job'
import { skipIfBatchCancelled } from './middleware'
import { ArrayQueue, SyncQueue } from './queue'

import type { JobMiddleware } from './job'

/** A job that appends its label to a shared log; can be told to throw. */
class LabelJob extends Job {
  ran = 0
  constructor(
    private readonly log: string[],
    private readonly label: string,
    private readonly fail = false,
  ) {
    super()
  }
  override async handle(): Promise<void> {
    this.ran += 1
    this.log.push(this.label)
    if (this.fail) throw new Error(`${this.label} failed`)
  }
}

describe('Dispatcher.dispatch', () => {
  it('runs the job inline through the default sync queue', async () => {
    const log: string[] = []
    const dispatcher = new Dispatcher()
    await dispatcher.dispatch(new LabelJob(log, 'a'))
    expect(log).toEqual(['a'])
  })

  it('dispatches onto an explicit queue when provided', async () => {
    const log: string[] = []
    const array = new ArrayQueue()
    const dispatcher = new Dispatcher()
    await dispatcher.dispatch(new LabelJob(log, 'a'), array)
    expect(log).toEqual([]) // deferred onto the array queue, not run
    expect(array.size()).toBe(1)
    await array.work()
    expect(log).toEqual(['a'])
  })

  it('uses an injected default queue', async () => {
    const sync = new SyncQueue()
    const log: string[] = []
    const dispatcher = new Dispatcher(sync)
    await dispatcher.dispatch(new LabelJob(log, 'x'))
    expect(log).toEqual(['x'])
  })
})

describe('Dispatcher.dispatchChain', () => {
  it('runs jobs sequentially in order', async () => {
    const log: string[] = []
    const dispatcher = new Dispatcher()
    const result = await dispatcher.dispatchChain([
      new LabelJob(log, 'a'),
      new LabelJob(log, 'b'),
      new LabelJob(log, 'c'),
    ])
    expect(log).toEqual(['a', 'b', 'c'])
    expect(result.completed).toBe(true)
    expect(result.ran).toBe(3)
    expect(result.error).toBeUndefined()
  })

  it('stops at the first failure and skips the rest', async () => {
    const log: string[] = []
    const dispatcher = new Dispatcher()
    const result = await dispatcher.dispatchChain([
      new LabelJob(log, 'a'),
      new LabelJob(log, 'b', true), // fails
      new LabelJob(log, 'c'),
    ])
    expect(log).toEqual(['a', 'b']) // c never runs
    expect(result.completed).toBe(false)
    expect(result.ran).toBe(1)
    expect(result.error).toBeInstanceOf(Error)
    expect((result.error as Error).message).toBe('b failed')
  })

  it('an empty chain completes immediately', async () => {
    const dispatcher = new Dispatcher()
    const result = await dispatcher.dispatchChain([])
    expect(result).toEqual({ completed: true, ran: 0 })
  })

  it('a chain failing on the first job runs nothing else', async () => {
    const log: string[] = []
    const dispatcher = new Dispatcher()
    const result = await dispatcher.dispatchChain([
      new LabelJob(log, 'a', true),
      new LabelJob(log, 'b'),
    ])
    expect(log).toEqual(['a'])
    expect(result.ran).toBe(0)
    expect(result.completed).toBe(false)
  })
})

describe('Dispatcher.batch', () => {
  it('returns a Batch with correct initial counters', () => {
    const dispatcher = new Dispatcher()
    const log: string[] = []
    const batch = dispatcher.batch([new LabelJob(log, 'a'), new LabelJob(log, 'b')])
    expect(batch).toBeInstanceOf(Batch)
    expect(batch.totalJobs).toBe(2)
    expect(batch.pendingJobs).toBe(2)
    expect(batch.processedJobs).toBe(0)
    expect(batch.failedJobs).toBe(0)
  })

  it('does not run jobs until dispatch is called', async () => {
    const log: string[] = []
    const dispatcher = new Dispatcher()
    dispatcher.batch([new LabelJob(log, 'a')])
    expect(log).toEqual([])
  })

  it('runs all jobs and tracks counters on success', async () => {
    const log: string[] = []
    const dispatcher = new Dispatcher()
    const then = vi.fn()
    const fin = vi.fn()
    const batch = await dispatcher
      .batch([new LabelJob(log, 'a'), new LabelJob(log, 'b'), new LabelJob(log, 'c')])
      .onSuccess(then)
      .onFinally(fin)
      .dispatch()
    expect(log).toEqual(['a', 'b', 'c'])
    expect(batch.totalJobs).toBe(3)
    expect(batch.processedJobs).toBe(3)
    expect(batch.failedJobs).toBe(0)
    expect(batch.pendingJobs).toBe(0)
    expect(batch.successful).toBe(true)
    expect(batch.cancelled()).toBe(false)
    expect(then).toHaveBeenCalledTimes(1)
    expect(then).toHaveBeenCalledWith(batch)
    expect(fin).toHaveBeenCalledTimes(1)
  })

  it('invokes onFailure (not onSuccess) when a job fails, with the first error', async () => {
    const log: string[] = []
    const dispatcher = new Dispatcher()
    const then = vi.fn()
    const caught = vi.fn()
    const fin = vi.fn()
    const batch = await dispatcher
      .batch([new LabelJob(log, 'a'), new LabelJob(log, 'b', true), new LabelJob(log, 'c', true)])
      .onSuccess(then)
      .onFailure(caught)
      .onFinally(fin)
      .dispatch()
    // The batch keeps running after a failure (all jobs attempted).
    expect(log).toEqual(['a', 'b', 'c'])
    expect(batch.processedJobs).toBe(1)
    expect(batch.failedJobs).toBe(2)
    expect(batch.pendingJobs).toBe(0)
    expect(batch.successful).toBe(false)
    expect(batch.cancelled()).toBe(true)
    expect(then).not.toHaveBeenCalled()
    expect(caught).toHaveBeenCalledTimes(1)
    const [batchArg, errorArg] = caught.mock.calls[0]!
    expect(batchArg).toBe(batch)
    expect((errorArg as Error).message).toBe('b failed') // first failure's error
    expect(fin).toHaveBeenCalledTimes(1)
  })

  it('runs onFinally even with no other callbacks registered', async () => {
    const log: string[] = []
    const fin = vi.fn()
    const batch = await new Batch([new LabelJob(log, 'a')]).onFinally(fin).dispatch()
    expect(fin).toHaveBeenCalledWith(batch)
  })

  it('drains pendingJobs to zero across processed and failed jobs', async () => {
    const log: string[] = []
    const batch = new Batch([
      new LabelJob(log, 'a'),
      new LabelJob(log, 'b', true),
      new LabelJob(log, 'c'),
    ])
    expect(batch.pendingJobs).toBe(3)
    await batch.dispatch()
    expect(batch.pendingJobs).toBe(0)
    expect(batch.processedJobs).toBe(2)
    expect(batch.failedJobs).toBe(1)
  })

  it('an empty batch invokes onSuccess and onFinally with zero counters', async () => {
    const then = vi.fn()
    const fin = vi.fn()
    const batch = await new Batch([]).onSuccess(then).onFinally(fin).dispatch()
    expect(batch.totalJobs).toBe(0)
    expect(batch.pendingJobs).toBe(0)
    expect(batch.successful).toBe(true)
    expect(then).toHaveBeenCalledTimes(1)
    expect(fin).toHaveBeenCalledTimes(1)
  })

  it('awaits async callbacks', async () => {
    const order: string[] = []
    const log: string[] = []
    await new Batch([new LabelJob(log, 'a')])
      .onSuccess(async () => {
        await Promise.resolve()
        order.push('then')
      })
      .onFinally(() => {
        order.push('finally')
      })
      .dispatch()
    expect(order).toEqual(['then', 'finally'])
  })

  it('successful is false before dispatch', () => {
    const batch = new Batch([])
    expect(batch.successful).toBe(false)
  })
})

describe('chains through the queue worker', () => {
  class Flaky extends Job {
    override tries = 3
    calls = 0
    failedWith: unknown
    constructor(
      private readonly log: string[],
      private readonly label: string,
      private readonly failTimes: number,
    ) {
      super()
    }
    override handle(): void {
      this.calls += 1
      this.log.push(`${this.label}#${this.calls}`)
      if (this.calls <= this.failTimes) throw new Error('boom')
    }
    override failed(error: unknown): void {
      this.failedWith = error
    }
  }

  it('pushes only the first job; each next job is pushed when the previous succeeds', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    const dispatcher = new Dispatcher(queue)
    const result = await dispatcher.dispatchChain([
      new LabelJob(log, 'a'),
      new LabelJob(log, 'b'),
      new LabelJob(log, 'c'),
    ])

    expect(log).toEqual([])
    expect(queue.size()).toBe(1)
    expect(result.completed).toBe(false)

    const summary = await queue.work()

    expect(log).toEqual(['a', 'b', 'c'])
    expect(summary.processed).toBe(3)
    expect(result).toMatchObject({ completed: true, ran: 3 })
  })

  it('stops the chain when a job fails and runs the catch handler', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    const caught: unknown[] = []
    const failing = new LabelJob(log, 'b', true)
    const result = await new Dispatcher(queue).dispatchChain(
      [new LabelJob(log, 'a'), failing, new LabelJob(log, 'c')],
      { onFailure: (e) => void caught.push(e) },
    )

    await queue.work()

    expect(log).toEqual(['a', 'b'])
    expect(result).toMatchObject({ completed: false, ran: 1 })
    expect((caught[0] as Error).message).toBe('b failed')
    // Failed jobs reach the failed-job store, like any worker failure.
    expect(queue.failer).toBeDefined()
    expect(queue.failed).toHaveLength(1)
    expect(queue.failed[0]?.job).toBe(failing)
  })

  it('retries a chained job and calls its failed() hook after exhausting attempts', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    const flaky = new Flaky(log, 'a', 2)
    const next = new Flaky(log, 'b', 0)
    await new Dispatcher(queue).dispatchChain([flaky, next])
    await queue.work()
    expect(log).toEqual(['a#1', 'a#2', 'a#3', 'b#1'])

    const log2: string[] = []
    const dead = new Flaky(log2, 'x', 10)
    const never = new Flaky(log2, 'y', 0)
    const q2 = new ArrayQueue()
    await new Dispatcher(q2).dispatchChain([dead, never])
    await q2.work()
    expect(log2).toEqual(['x#1', 'x#2', 'x#3'])
    expect((dead.failedWith as Error).message).toBe('boom')
    expect(never.calls).toBe(0)
  })

  it('runs chained jobs through their middleware', async () => {
    const log: string[] = []
    class Wrapped extends LabelJob {
      override middleware(): JobMiddleware[] {
        return [
          async (_job, next) => {
            log.push('mw')
            await next()
          },
        ]
      }
    }
    const queue = new ArrayQueue()
    await new Dispatcher(queue).dispatchChain([new Wrapped(log, 'a'), new Wrapped(log, 'b')])
    await queue.work()
    expect(log).toEqual(['mw', 'a', 'mw', 'b'])
  })

  it('still resolves with a final result on the default sync queue', async () => {
    const log: string[] = []
    const result = await new Dispatcher().dispatchChain([
      new LabelJob(log, 'a'),
      new LabelJob(log, 'b', true),
      new LabelJob(log, 'c'),
    ])
    expect(log).toEqual(['a', 'b'])
    expect(result).toMatchObject({ completed: false, ran: 1 })
  })
})

describe('batches through the queue worker', () => {
  it('pushes jobs to the queue and fires callbacks from the worker when the last finishes', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    const events: string[] = []
    const batch = new Dispatcher(queue)
      .batch([new LabelJob(log, 'a'), new LabelJob(log, 'b')])
      .onSuccess(() => void events.push('success'))
      .onFinally(() => void events.push('finally'))

    await batch.dispatch()
    expect(log).toEqual([])
    expect(queue.size()).toBe(2)
    expect(batch.finished()).toBe(false)

    await queue.work()

    expect(log).toEqual(['a', 'b'])
    expect(events).toEqual(['success', 'finally'])
    expect(batch).toMatchObject({ processedJobs: 2, pendingJobs: 0, failedJobs: 0 })
    expect(batch.finished()).toBe(true)
  })

  it('applies retries and failed() to batch jobs and fires onFailure', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    class Retry extends LabelJob {
      override tries = 2
    }
    const events: string[] = []
    const batch = new Dispatcher(queue)
      .batch([new Retry(log, 'a', true), new LabelJob(log, 'b')])
      .onSuccess(() => void events.push('success'))
      .onFailure((_b, e) => void events.push(`failure:${(e as Error).message}`))
      .onFinally(() => void events.push('finally'))
    await batch.dispatch()
    await queue.work()

    expect(log).toEqual(['a', 'a', 'b'])
    expect(events).toEqual(['failure:a failed', 'finally'])
    expect(batch.cancelled()).toBe(true)
    expect(queue.failed).toHaveLength(1)
  })

  it('supports cancellation via skipIfBatchCancelled', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    class Skippable extends LabelJob {
      override middleware(): JobMiddleware[] {
        return [skipIfBatchCancelled()]
      }
    }
    class Canceller extends LabelJob {
      override async handle(): Promise<void> {
        await super.handle()
        this.batch()?.cancel()
      }
    }
    const batch = new Dispatcher(queue).batch([new Canceller(log, 'a'), new Skippable(log, 'b')])
    await batch.dispatch()
    await queue.work()
    expect(log).toEqual(['a'])
    expect(batch.cancelled()).toBe(true)
    expect(batch.finished()).toBe(true)
  })

  it('release() inside a batch job re-queues it without finishing the batch', async () => {
    let at = 1000
    const queue = new ArrayQueue({ now: () => at })
    const log: string[] = []
    class Releasing extends LabelJob {
      override tries = 1
      private released = false
      override middleware(): JobMiddleware[] {
        return [
          async (job, next) => {
            if (!this.released) {
              this.released = true
              job.release(5)
              return
            }
            await next()
          },
        ]
      }
    }
    const done: string[] = []
    const batch = new Dispatcher(queue)
      .batch([new Releasing(log, 'a')])
      .onFinally(() => void done.push('done'))
    await batch.dispatch()
    await queue.work()
    expect(log).toEqual([])
    expect(batch.finished()).toBe(false)
    expect(queue.size()).toBe(1)

    at += 5000
    await queue.work()
    expect(log).toEqual(['a'])
    expect(done).toEqual(['done'])
  })

  it('pushes jobs added after dispatch straight to the queue', async () => {
    const log: string[] = []
    const queue = new ArrayQueue()
    class Spawner extends LabelJob {
      override async handle(): Promise<void> {
        await super.handle()
        this.batch()?.add(new LabelJob(log, 'child'))
      }
    }
    const batch = new Dispatcher(queue).batch([new Spawner(log, 'a')])
    await batch.dispatch()
    await queue.work()
    expect(log).toEqual(['a', 'child'])
    expect(batch.totalJobs).toBe(2)
    expect(batch.finished()).toBe(true)
  })
})
