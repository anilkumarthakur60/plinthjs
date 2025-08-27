import { describe, expect, it } from 'vitest'
import * as events from './index'
import { Dispatcher } from './index'

describe('@mason/events barrel', () => {
  it('exports the version', () => {
    expect(events.VERSION).toBe('0.1.0')
  })

  it('exports the Dispatcher class', () => {
    expect(typeof Dispatcher).toBe('function')
    expect(new Dispatcher()).toBeInstanceOf(Dispatcher)
  })

  it('round-trips a dispatch through the public surface', async () => {
    const dispatcher = new Dispatcher()
    dispatcher.listen('ping', () => 'pong')
    expect(await dispatcher.dispatch('ping')).toEqual(['pong'])
  })
})
