import { Dispatcher } from '@plinthjs/events'
import { describe, expect, it } from 'vitest'

import { ArrayStore, CacheMissed, KeyWritten, Repository } from '.'

describe('Repository with a real events Dispatcher', () => {
  it('accepts a Dispatcher directly as its event dispatcher', async () => {
    const dispatcher = new Dispatcher()
    const seen: unknown[] = []
    dispatcher.listen(KeyWritten, (event) => seen.push(event))
    dispatcher.listen(CacheMissed, (event) => seen.push(event))
    const repo = new Repository(new ArrayStore(), { events: dispatcher })

    await repo.get('nope')
    await repo.put('k', 'v', 60)
    await Promise.resolve()

    expect(new Set(seen.map((e) => (e as object).constructor.name))).toEqual(
      new Set(['CacheMissed', 'KeyWritten']),
    )
  })
})
