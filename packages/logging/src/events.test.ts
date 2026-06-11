import { describe, expect, it } from 'vitest'

import { Context } from './context'
import { ArrayHandler } from './handler'
import { Logger } from './logger'
import { LogManager } from './manager'

import type { MessageLogged } from './events'

/** A dispatcher spy capturing every fired event for assertions. */
function makeDispatcher(): { events: MessageLogged[]; dispatch: (event: MessageLogged) => void } {
  const events: MessageLogged[] = []
  return {
    events,
    dispatch: (event) => {
      events.push(event)
    },
  }
}

describe('MessageLogged dispatch', () => {
  it('fires one event per record with level, message, and merged context', () => {
    const dispatcher = makeDispatcher()
    const logger = new Logger('app', [new ArrayHandler()], { dispatcher })
    logger.shareContext({ requestId: 'r-1' })
    logger.error('boom', { code: 9 })
    logger.info('calm')

    expect(dispatcher.events).toHaveLength(2)
    expect(dispatcher.events[0]!.level).toBe('error')
    expect(dispatcher.events[0]!.message).toBe('boom')
    expect(dispatcher.events[0]!.context).toEqual({ requestId: 'r-1', code: 9 })
    expect(dispatcher.events[1]!.level).toBe('info')
    expect(dispatcher.events[1]!.context).toEqual({ requestId: 'r-1' })
  })

  it('fires even for records every handler filters out (the logger-level seam)', () => {
    const dispatcher = makeDispatcher()
    const handler = new ArrayHandler('error')
    const logger = new Logger('app', [handler], { dispatcher })
    logger.debug('quiet')
    expect(handler.records).toHaveLength(0)
    expect(dispatcher.events).toHaveLength(1)
    expect(dispatcher.events[0]!.level).toBe('debug')
  })

  it('fires after the handlers have run (Laravel writeLog ordering)', () => {
    const order: string[] = []
    const handler = new ArrayHandler()
    const originalHandle = handler.handle.bind(handler)
    handler.handle = (record) => {
      order.push('handler')
      originalHandle(record)
    }
    const logger = new Logger('app', [handler], {
      dispatcher: {
        dispatch: () => {
          order.push('dispatch')
        },
      },
    })
    logger.info('sequence')
    expect(order).toEqual(['handler', 'dispatch'])
  })

  it('includes attached Context repository data in the event context', () => {
    const dispatcher = makeDispatcher()
    const ctx = new Context().add('trace', 't-7').addHidden('token', 'secret')
    const logger = new Logger('app', [new ArrayHandler()], {
      dispatcher,
      contextRepository: ctx,
    })
    logger.info('with repo')
    expect(dispatcher.events[0]!.context).toEqual({ trace: 't-7' })
  })

  it('withContext clones keep dispatching through the same seam', () => {
    const dispatcher = makeDispatcher()
    const logger = new Logger('app', [new ArrayHandler()], { dispatcher })
    logger.withContext({ scoped: true }).notice('cloned')
    expect(dispatcher.events).toHaveLength(1)
    expect(dispatcher.events[0]!.context).toEqual({ scoped: true })
  })

  it('logs normally when no dispatcher is configured', () => {
    const handler = new ArrayHandler()
    const logger = new Logger('app', [handler])
    logger.info('plain')
    expect(handler.records).toHaveLength(1)
  })

  it('LogManager forwards the dispatcher to every channel it creates', () => {
    const dispatcher = makeDispatcher()
    const manager = new LogManager({
      dispatcher,
      channels: { alpha: () => [new ArrayHandler()], beta: () => [new ArrayHandler()] },
    })
    manager.channel('alpha').info('one')
    manager.stack(['alpha', 'beta'], 'combo').warning('two')
    expect(dispatcher.events.map((event) => event.level)).toEqual(['info', 'warning'])
  })
})
