import { describe, expect, it } from 'vitest'

import { Job } from './job'

/** A trivial job that records when it ran. */
class RecordingJob extends Job {
  ran = false
  override async handle(): Promise<void> {
    this.ran = true
  }
}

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
})
