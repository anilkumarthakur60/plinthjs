import { describe, expect, it } from 'vitest'

import { Job } from './job'

import type { JobMiddleware } from './job'

/** A trivial job that records when it ran. */
class RecordingJob extends Job {
  ran = false
  override async handle(): Promise<void> {
    this.ran = true
  }
}

/** A pass-through middleware used to assert a subclass can declare its pipeline. */
const passThrough: JobMiddleware = (_job, next) => next()

describe('Job', () => {
  it('defaults tries to 1', () => {
    const job = new RecordingJob()
    expect(job.tries).toBe(1)
  })

  it('allows subclasses to override tries', () => {
    class Thrice extends Job {
      override tries = 3
      override handle(): void {}
    }
    expect(new Thrice().tries).toBe(3)
  })

  it('runs its handle when invoked directly', async () => {
    const job = new RecordingJob()
    await job.handle()
    expect(job.ran).toBe(true)
  })

  it('supports a synchronous handle', () => {
    let ran = false
    class SyncJob extends Job {
      override handle(): void {
        ran = true
      }
    }
    new SyncJob().handle()
    expect(ran).toBe(true)
  })

  it('leaves uniqueId undefined by default and lets subclasses set it', () => {
    expect(new RecordingJob().uniqueId).toBeUndefined()
    class Unique extends Job {
      override uniqueId = 'invoice:1'
      override handle(): void {}
    }
    expect(new Unique().uniqueId).toBe('invoice:1')
  })

  it('returns an empty middleware pipeline by default', () => {
    expect(new RecordingJob().middleware()).toEqual([])
  })

  it('lets subclasses declare a middleware pipeline', () => {
    class WithMiddleware extends Job {
      override handle(): void {}
      override middleware(): JobMiddleware[] {
        return [passThrough]
      }
    }
    expect(new WithMiddleware().middleware()).toEqual([passThrough])
  })

  it('has a no-op failed hook by default', () => {
    expect(new RecordingJob().failed(new Error('x'))).toBeUndefined()
  })

  it('lets subclasses override the failed hook', async () => {
    const seen: unknown[] = []
    class Reactive extends Job {
      override handle(): void {}
      override async failed(error: unknown): Promise<void> {
        await Promise.resolve()
        seen.push(error)
      }
    }
    const err = new Error('boom')
    await new Reactive().failed(err)
    expect(seen).toEqual([err])
  })
})
