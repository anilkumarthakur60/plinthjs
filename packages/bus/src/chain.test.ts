import { describe, expect, it, vi } from 'vitest'

import { PendingChain } from './chain'

import type { ChainDispatcher } from './chain'

class A {
  constructor(public readonly tag: string) {}
}

/** A dispatcher recording the commands it receives and returning a per-command result. */
function recordingDispatcher(result?: (command: object) => unknown): {
  dispatcher: ChainDispatcher
  seen: object[]
} {
  const seen: object[] = []
  const dispatcher: ChainDispatcher = {
    async dispatch(command: object): Promise<unknown> {
      seen.push(command)
      return result ? result(command) : undefined
    },
  }
  return { dispatcher, seen }
}

describe('PendingChain.dispatch', () => {
  it('dispatches each command in order', async () => {
    const { dispatcher, seen } = recordingDispatcher()
    const a = new A('1')
    const b = new A('2')
    await new PendingChain(dispatcher, [a, b]).dispatch()
    expect(seen).toEqual([a, b])
  })

  it('awaits one command before dispatching the next', async () => {
    const order: string[] = []
    const dispatcher: ChainDispatcher = {
      async dispatch(command: object): Promise<unknown> {
        const tag = (command as A).tag
        order.push(`start:${tag}`)
        await Promise.resolve()
        order.push(`end:${tag}`)
        return undefined
      },
    }
    await new PendingChain(dispatcher, [new A('1'), new A('2')]).dispatch()
    expect(order).toEqual(['start:1', 'end:1', 'start:2', 'end:2'])
  })

  it('resolves with each command result in order', async () => {
    const { dispatcher } = recordingDispatcher((command) => (command as A).tag.toUpperCase())
    const results = await new PendingChain(dispatcher, [new A('a'), new A('b')]).dispatch()
    expect(results).toEqual(['A', 'B'])
  })

  it('resolves with an empty array for an empty chain', async () => {
    const { dispatcher, seen } = recordingDispatcher()
    expect(await new PendingChain(dispatcher, []).dispatch()).toEqual([])
    expect(seen).toEqual([])
  })

  it('stops at the first throw and rethrows the error', async () => {
    const seen: string[] = []
    const dispatcher: ChainDispatcher = {
      async dispatch(command: object): Promise<unknown> {
        const tag = (command as A).tag
        seen.push(tag)
        if (tag === '2') throw new Error('boom')
        return undefined
      },
    }
    await expect(
      new PendingChain(dispatcher, [new A('1'), new A('2'), new A('3')]).dispatch(),
    ).rejects.toThrow('boom')
    expect(seen).toEqual(['1', '2'])
  })
})

describe('PendingChain.catch', () => {
  it('runs the catch callback with the error before rethrowing', async () => {
    const dispatcher: ChainDispatcher = {
      async dispatch(): Promise<unknown> {
        throw new Error('boom')
      },
    }
    const onError = vi.fn()
    await expect(
      new PendingChain(dispatcher, [new A('1')]).catch(onError).dispatch(),
    ).rejects.toThrow('boom')
    expect(onError).toHaveBeenCalledOnce()
    expect((onError.mock.calls[0]?.[0] as Error).message).toBe('boom')
  })

  it('awaits an async catch callback', async () => {
    const events: string[] = []
    const dispatcher: ChainDispatcher = {
      async dispatch(): Promise<unknown> {
        throw new Error('boom')
      },
    }
    const chain = new PendingChain(dispatcher, [new A('1')]).catch(async () => {
      await Promise.resolve()
      events.push('caught')
    })
    await expect(chain.dispatch()).rejects.toThrow('boom')
    expect(events).toEqual(['caught'])
  })

  it('does not run the catch callback when the chain completes', async () => {
    const { dispatcher } = recordingDispatcher()
    const onError = vi.fn()
    await new PendingChain(dispatcher, [new A('1')]).catch(onError).dispatch()
    expect(onError).not.toHaveBeenCalled()
  })

  it('returns the chain for fluent registration', () => {
    const { dispatcher } = recordingDispatcher()
    const chain = new PendingChain(dispatcher, [])
    expect(chain.catch(() => {})).toBe(chain)
  })
})
