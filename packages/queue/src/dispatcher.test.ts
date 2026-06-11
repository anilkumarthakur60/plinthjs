import { describe, expect, it, vi } from 'vitest'

import { Batch } from './batch'
import { Dispatcher } from './dispatcher'
import { Job } from './job'
import { ArrayQueue, SyncQueue } from './queue'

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
