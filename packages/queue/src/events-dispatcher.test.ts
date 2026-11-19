import { Dispatcher } from '@plinthjs/events'
import { describe, expect, it } from 'vitest'

import { ArrayQueue, Job, JobProcessed, JobQueued } from '.'

class Noop extends Job {
  override handle(): void {}
}

describe('ArrayQueue with a real events Dispatcher', () => {
  it('accepts a Dispatcher directly as its events seam', async () => {
    const dispatcher = new Dispatcher()
    const seen: string[] = []
    dispatcher.listen(JobQueued, () => seen.push('queued'))
    dispatcher.listen(JobProcessed, () => seen.push('processed'))
    const queue = new ArrayQueue({ events: dispatcher })

    await queue.push(new Noop())
    await queue.work()

    expect(seen).toEqual(['queued', 'processed'])
  })
})
