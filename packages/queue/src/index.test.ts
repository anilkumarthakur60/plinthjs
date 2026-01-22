import { describe, expect, it } from 'vitest'
import * as queue from './index'

describe('@mason/queue barrel', () => {
  it('exposes the version', () => {
    expect(queue.VERSION).toBe('0.1.0')
  })

  it('re-exports the public API', () => {
    expect(typeof queue.Job).toBe('function')
    expect(typeof queue.SyncQueue).toBe('function')
    expect(typeof queue.ArrayQueue).toBe('function')
    expect(typeof queue.Dispatcher).toBe('function')
    expect(typeof queue.Batch).toBe('function')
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
