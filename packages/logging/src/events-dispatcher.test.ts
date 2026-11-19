import { Dispatcher } from '@plinthjs/events'
import { describe, expect, it } from 'vitest'

import { arrayLogger, MessageLogged } from '.'

describe('Logger with a real events Dispatcher', () => {
  it('accepts a Dispatcher directly as its dispatcher', async () => {
    const dispatcher = new Dispatcher()
    const seen: MessageLogged[] = []
    dispatcher.listen(MessageLogged, (event) => seen.push(event))
    const { logger } = arrayLogger('app', { dispatcher })

    logger.info('hello', { a: 1 })
    await Promise.resolve()

    expect(seen).toHaveLength(1)
    expect(seen[0]?.message).toBe('hello')
    expect(seen[0]?.level).toBe('info')
  })
})
