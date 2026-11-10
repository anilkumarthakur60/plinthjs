import { describe, expect, it } from 'vitest'

import * as queue from '.'

describe('@plinthjs/queue barrel', () => {
  it('exposes the version', () => {
    expect(queue.VERSION).toBe('0.1.0')
  })

  it('re-exports the public API', () => {
    expect(typeof queue.Job).toBe('function')
    expect(typeof queue.SyncQueue).toBe('function')
    expect(typeof queue.ArrayQueue).toBe('function')
    expect(typeof queue.Dispatcher).toBe('function')
    expect(typeof queue.Batch).toBe('function')
    expect(typeof queue.ArrayFailedJobStore).toBe('function')
  })

  it('wires delayed + unique + failed-store + middleware through the barrel', async () => {
    let current = 0
    const log: string[] = []
    class Reminder extends queue.Job {
      constructor() {
        super()
        this.uniqueId = 'reminder'
      }
      override handle(): void {
        log.push('reminded')
      }
      override middleware(): queue.JobMiddleware[] {
        return [
          (_job, next) => {
            log.push('wrapped')
            return next()
          },
        ]
      }
    }
    const failer: queue.FailedJobStore = { log: () => {} }
    const q = new queue.ArrayQueue({ now: () => current, failer })
    await q.later(60, new Reminder())
    await q.later(60, new Reminder()) // deduped by uniqueId
    expect(q.size()).toBe(1)
    expect(await q.work()).toEqual({ processed: 0, failed: 0 }) // not due yet
    current += 60_000
    expect(await q.work()).toEqual({ processed: 1, failed: 0 })
    expect(log).toEqual(['wrapped', 'reminded'])
  })

  it('wires together end-to-end: dispatch a batch through the API surface', async () => {
    const log: string[] = []
    class Greet extends queue.Job {
      constructor(private readonly name: string) {
        super()
      }
      override handle(): void {
        log.push(`hello ${this.name}`)
      }
    }
    const dispatcher = new queue.Dispatcher()
    const batch = await dispatcher.batch([new Greet('a'), new Greet('b')]).dispatch()
    expect(log).toEqual(['hello a', 'hello b'])
    expect(batch.processedJobs).toBe(2)
  })
})
