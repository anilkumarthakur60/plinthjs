import { describe, expect, it } from 'vitest'

import { ArrayHandler } from './handler'
import { Logger } from './logger'
import { LogManager } from './manager'

/** A logger on `test` whose sole handler is an ArrayHandler, returned for assertions. */
function makeLogger(): { logger: Logger; handler: ArrayHandler } {
  const handler = new ArrayHandler()
  const logger = new Logger('test', [handler])
  return { logger, handler }
}

describe('Logger.withContext merging', () => {
  it('merges the shared context into every subsequent record', () => {
    const { logger, handler } = makeLogger()
    const scoped = logger.withContext({ requestId: 'r-1' })
    scoped.info('first')
    scoped.warning('second', { extra: true })
    expect(handler.records[0]!.context).toEqual({ requestId: 'r-1' })
    expect(handler.records[1]!.context).toEqual({ requestId: 'r-1', extra: true })
  })

  it('keeps the source logger free of the scoped context', () => {
    const { logger, handler } = makeLogger()
    const scoped = logger.withContext({ scoped: true })
    logger.info('bare')
    scoped.info('rich')
    expect(handler.records[0]!.context).toEqual({})
    expect(handler.records[1]!.context).toEqual({ scoped: true })
  })
})

describe('LogManager.shareContext propagation', () => {
  it('propagates shared context to channels resolved both before and after the call', () => {
    const before = new ArrayHandler()
    const after = new ArrayHandler()
    const manager = new LogManager({
      channels: { early: () => [before], late: () => [after] },
    })
    const early = manager.channel('early')
    manager.shareContext({ trace: 'abc' })
    const late = manager.channel('late')
    early.info('one')
    late.info('two')
    expect(before.records[0]!.context).toEqual({ trace: 'abc' })
    expect(after.records[0]!.context).toEqual({ trace: 'abc' })
  })

  it('propagates shared context onto stacked loggers too', () => {
    const a = new ArrayHandler()
    const b = new ArrayHandler()
    const manager = new LogManager({ channels: { alpha: () => [a], beta: () => [b] } })
    manager.shareContext({ env: 'prod' })
    manager.stack(['alpha', 'beta']).error('broadcast', { code: 9 })
    expect(a.records[0]!.context).toEqual({ env: 'prod', code: 9 })
    expect(b.records[0]!.context).toEqual({ env: 'prod', code: 9 })
  })

  it('flushSharedContext stops propagation to every resolved channel', () => {
    const handler = new ArrayHandler()
    const manager = new LogManager({ channels: { single: () => [handler] } })
    const logger = manager.channel('single')
    manager.shareContext({ requestId: 'abc' })
    manager.flushSharedContext()
    logger.info('clean')
    expect(handler.records[0]!.context).toEqual({})
    expect(manager.sharedChannelContext()).toEqual({})
  })
})
