import { describe, expect, it } from 'vitest'

import * as events from '.'
import { Dispatcher, FakeDispatcher, queued, runInlineQueue, SHOULD_QUEUE } from '.'

describe('@plinthjs/events barrel', () => {
  it('exports the version', () => {
    expect(events.VERSION).toBe('0.1.0')
  })

  it('exports the Dispatcher class', () => {
    expect(typeof Dispatcher).toBe('function')
    expect(new Dispatcher()).toBeInstanceOf(Dispatcher)
  })

  it('exports the faking and queued-listener surface', () => {
    expect(typeof FakeDispatcher).toBe('function')
    expect(typeof queued).toBe('function')
    expect(typeof SHOULD_QUEUE).toBe('symbol')
    expect(typeof runInlineQueue.push).toBe('function')
  })

  it('round-trips a dispatch through the public surface', async () => {
    const dispatcher = new Dispatcher()
    dispatcher.listen('ping', () => 'pong')
    expect(await dispatcher.dispatch('ping')).toEqual(['pong'])
  })

  it('records through the public FakeDispatcher surface', async () => {
    const fake = new FakeDispatcher()
    await fake.dispatch('ping', 1)
    fake.assertDispatched('ping')
    expect(fake.dispatched('ping')).toEqual([1])
  })
})
