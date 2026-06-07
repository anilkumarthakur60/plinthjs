import { describe, expect, it } from 'vitest'

import { Dispatcher } from './dispatcher'

import type { Subscriber } from './dispatcher'

describe('Dispatcher — listen / dispatch', () => {
  it('invokes a single listener with payload and event name', async () => {
    const events = new Dispatcher()
    const seen: [unknown, unknown][] = []
    events.listen('user.created', (payload, name) => {
      seen.push([payload, name])
    })

    await events.dispatch('user.created', { id: 1 })

    expect(seen).toEqual([[{ id: 1 }, 'user.created']])
  })

  it('does nothing (no error) when there are no listeners', async () => {
    const events = new Dispatcher()
    await expect(events.dispatch('nope')).resolves.toEqual([])
  })

  it('dispatches with an undefined payload by default', async () => {
    const events = new Dispatcher()
    let received: unknown = 'untouched'
    events.listen('ping', (payload) => {
      received = payload
    })

    await events.dispatch('ping')

    expect(received).toBeUndefined()
  })

  it('collects listener return values', async () => {
    const events = new Dispatcher()
    events.listen('calc', () => 1)
    events.listen('calc', () => 2)

    const results = await events.dispatch('calc')

    expect(results).toEqual([1, 2])
  })

  it('returns this from listen for chaining', () => {
    const events = new Dispatcher()
    expect(events.listen('a', () => {})).toBe(events)
  })
})

describe('Dispatcher — multiple listeners and order', () => {
  it('invokes multiple listeners in registration order', async () => {
    const events = new Dispatcher()
    const order: number[] = []
    events.listen('e', () => {
      order.push(1)
    })
    events.listen('e', () => {
      order.push(2)
    })
    events.listen('e', () => {
      order.push(3)
    })

    await events.dispatch('e')

    expect(order).toEqual([1, 2, 3])
  })

  it('registers the same listener for several events via an array', async () => {
    const events = new Dispatcher()
    const hits: unknown[] = []
    events.listen(['a', 'b', 'c'], (_payload, name) => {
      hits.push(name)
    })

    await events.dispatch('a')
    await events.dispatch('b')
    await events.dispatch('c')

    expect(hits).toEqual(['a', 'b', 'c'])
  })

  it('keeps listeners for different events independent', async () => {
    const events = new Dispatcher()
    const hits: string[] = []
    events.listen('a', () => {
      hits.push('a')
    })
    events.listen('b', () => {
      hits.push('b')
    })

    await events.dispatch('a')

    expect(hits).toEqual(['a'])
  })
})

describe('Dispatcher — async listeners', () => {
  it('awaits async listeners and collects resolved values', async () => {
    const events = new Dispatcher()
    events.listen('async', async () => {
      await Promise.resolve()
      return 'a'
    })
    events.listen('async', () => 'b')

    const results = await events.dispatch('async')

    expect(results).toEqual(['a', 'b'])
  })

  it('runs listeners sequentially, not interleaved', async () => {
    const events = new Dispatcher()
    const order: string[] = []
    events.listen('seq', async () => {
      order.push('start-1')
      await Promise.resolve()
      order.push('end-1')
    })
    events.listen('seq', async () => {
      order.push('start-2')
      await Promise.resolve()
      order.push('end-2')
    })

    await events.dispatch('seq')

    expect(order).toEqual(['start-1', 'end-1', 'start-2', 'end-2'])
  })

  it('propagates a rejected async listener', async () => {
    const events = new Dispatcher()
    events.listen('boom', async () => {
      throw new Error('kaboom')
    })

    await expect(events.dispatch('boom')).rejects.toThrow('kaboom')
  })
})

describe('Dispatcher — wildcards', () => {
  it('matches a trailing-segment wildcard', async () => {
    const events = new Dispatcher()
    const hits: [unknown, unknown][] = []
    events.listen('user.*', (name, payload) => {
      hits.push([name, payload])
    })

    await events.dispatch('user.created', { id: 1 })
    await events.dispatch('user.deleted', { id: 2 })

    expect(hits).toEqual([
      ['user.created', { id: 1 }],
      ['user.deleted', { id: 2 }],
    ])
  })

  it('passes (eventName, payload) to wildcard listeners', async () => {
    const events = new Dispatcher()
    let captured: [unknown, unknown] | undefined
    events.listen('order.*', (name, payload) => {
      captured = [name, payload]
    })

    await events.dispatch('order.shipped', 42)

    expect(captured).toEqual(['order.shipped', 42])
  })

  it('does not match events outside the pattern', async () => {
    const events = new Dispatcher()
    let called = false
    events.listen('user.*', () => {
      called = true
    })

    await events.dispatch('post.created')

    expect(called).toBe(false)
  })

  it('matches a leading-segment wildcard', async () => {
    const events = new Dispatcher()
    const hits: unknown[] = []
    events.listen('*.created', (name) => {
      hits.push(name)
    })

    await events.dispatch('user.created')
    await events.dispatch('post.created')
    await events.dispatch('user.deleted')

    expect(hits).toEqual(['user.created', 'post.created'])
  })

  it('a bare * matches every event', async () => {
    const events = new Dispatcher()
    const hits: unknown[] = []
    events.listen('*', (name) => {
      hits.push(name)
    })

    await events.dispatch('anything')
    await events.dispatch('a.b.c')

    expect(hits).toEqual(['anything', 'a.b.c'])
  })

  it('fires concrete listeners before wildcard listeners', async () => {
    const events = new Dispatcher()
    const order: string[] = []
    events.listen('user.*', () => {
      order.push('wildcard')
    })
    events.listen('user.created', () => {
      order.push('concrete')
    })

    await events.dispatch('user.created')

    expect(order).toEqual(['concrete', 'wildcard'])
  })

  it('treats regex metacharacters in a pattern literally', async () => {
    const events = new Dispatcher()
    let called = false
    events.listen('a.b+c.*', () => {
      called = true
    })

    await events.dispatch('a.b+c.done')

    expect(called).toBe(true)
  })

  it('does not let . in a pattern match arbitrary characters', async () => {
    const events = new Dispatcher()
    let called = false
    events.listen('user.created', () => {
      called = true
    })

    await events.dispatch('userXcreated')

    expect(called).toBe(false)
  })
})

describe('Dispatcher — once', () => {
  it('invokes a once listener exactly one time', async () => {
    const events = new Dispatcher()
    let count = 0
    events.once('boot', () => {
      count++
    })

    await events.dispatch('boot')
    await events.dispatch('boot')
    await events.dispatch('boot')

    expect(count).toBe(1)
  })

  it('removes the once listener so hasListeners reports false after firing', async () => {
    const events = new Dispatcher()
    events.once('boot', () => {})

    expect(events.hasListeners('boot')).toBe(true)
    await events.dispatch('boot')
    expect(events.hasListeners('boot')).toBe(false)
  })

  it('keeps non-once listeners alongside a once listener', async () => {
    const events = new Dispatcher()
    let onceCount = 0
    let everyCount = 0
    events.once('e', () => {
      onceCount++
    })
    events.listen('e', () => {
      everyCount++
    })

    await events.dispatch('e')
    await events.dispatch('e')

    expect(onceCount).toBe(1)
    expect(everyCount).toBe(2)
  })

  it('supports once on wildcard patterns', async () => {
    const events = new Dispatcher()
    let count = 0
    events.once('cache.*', () => {
      count++
    })

    await events.dispatch('cache.cleared')
    await events.dispatch('cache.hit')

    expect(count).toBe(1)
  })
})

describe('Dispatcher — until', () => {
  it('returns the first non-null result and stops', async () => {
    const events = new Dispatcher()
    const order: number[] = []
    events.listen('q', () => {
      order.push(1)
      return null
    })
    events.listen('q', () => {
      order.push(2)
      return 'answer'
    })
    events.listen('q', () => {
      order.push(3)
      return 'never'
    })

    const result = await events.until('q')

    expect(result).toBe('answer')
    expect(order).toEqual([1, 2])
  })

  it('skips undefined results', async () => {
    const events = new Dispatcher()
    events.listen('q', () => {})
    events.listen('q', () => 'hit')

    expect(await events.until('q')).toBe('hit')
  })

  it('returns undefined when no listener yields a value', async () => {
    const events = new Dispatcher()
    events.listen('q', () => null)
    events.listen('q', () => {})

    expect(await events.until('q')).toBeUndefined()
  })

  it('stops at the first non-null value including falsy values like 0', async () => {
    const events = new Dispatcher()
    const order: number[] = []
    events.listen('q', () => {
      order.push(1)
      return 0
    })
    events.listen('q', () => {
      order.push(2)
      return 99
    })

    expect(await events.until('q')).toBe(0)
    expect(order).toEqual([1])
  })

  it('awaits async listeners in until', async () => {
    const events = new Dispatcher()
    events.listen('q', async () => {
      await Promise.resolve()
      return null
    })
    events.listen('q', async () => 'async-answer')

    expect(await events.until('q')).toBe('async-answer')
  })
})

describe('Dispatcher — false stops propagation', () => {
  it('halts when a listener returns false and returns results so far', async () => {
    const events = new Dispatcher()
    const order: number[] = []
    events.listen('e', () => {
      order.push(1)
      return 'a'
    })
    events.listen('e', () => {
      order.push(2)
      return false
    })
    events.listen('e', () => {
      order.push(3)
      return 'c'
    })

    const results = await events.dispatch('e')

    expect(results).toEqual(['a'])
    expect(order).toEqual([1, 2])
  })

  it('does not halt on other falsy values like 0 or empty string', async () => {
    const events = new Dispatcher()
    events.listen('e', () => 0)
    events.listen('e', () => '')
    events.listen('e', () => 'done')

    const results = await events.dispatch('e')

    expect(results).toEqual([0, '', 'done'])
  })

  it('halts before reaching wildcard listeners when a concrete listener returns false', async () => {
    const events = new Dispatcher()
    let wildcardCalled = false
    events.listen('e.*', () => {
      wildcardCalled = true
    })
    events.listen('e.go', () => false)

    await events.dispatch('e.go')

    expect(wildcardCalled).toBe(false)
  })
})

describe('Dispatcher — forget / hasListeners / listenerCount', () => {
  it('forget removes all concrete listeners for an event', async () => {
    const events = new Dispatcher()
    events.listen('e', () => {})
    events.listen('e', () => {})

    expect(events.listenerCount('e')).toBe(2)
    events.forget('e')
    expect(events.hasListeners('e')).toBe(false)
    expect(await events.dispatch('e')).toEqual([])
  })

  it('forget removes a wildcard pattern by its exact string', () => {
    const events = new Dispatcher()
    events.listen('user.*', () => {})

    expect(events.hasListeners('user.created')).toBe(true)
    events.forget('user.*')
    expect(events.hasListeners('user.created')).toBe(false)
  })

  it('listenerCount counts concrete plus matching wildcard listeners', () => {
    const events = new Dispatcher()
    events.listen('user.created', () => {})
    events.listen('user.*', () => {})
    events.listen('*', () => {})

    expect(events.listenerCount('user.created')).toBe(3)
    expect(events.listenerCount('post.created')).toBe(1)
  })

  it('hasListeners is false for an unknown event', () => {
    const events = new Dispatcher()
    expect(events.hasListeners('unknown')).toBe(false)
    expect(events.listenerCount('unknown')).toBe(0)
  })

  it('forget on a non-wildcard event leaves wildcard listeners intact', () => {
    const events = new Dispatcher()
    events.listen('user.*', () => {})
    events.listen('user.created', () => {})

    events.forget('user.created')

    expect(events.listenerCount('user.created')).toBe(1)
  })
})

describe('Dispatcher — subscribers', () => {
  it('lets a subscriber register its own listeners', async () => {
    const events = new Dispatcher()
    const hits: string[] = []

    const subscriber: Subscriber = {
      subscribe(dispatcher) {
        dispatcher.listen('user.created', () => {
          hits.push('created')
        })
        dispatcher.listen('user.deleted', () => {
          hits.push('deleted')
        })
      },
    }

    events.subscribe(subscriber)
    await events.dispatch('user.created')
    await events.dispatch('user.deleted')

    expect(hits).toEqual(['created', 'deleted'])
  })

  it('returns this from subscribe for chaining', () => {
    const events = new Dispatcher()
    const subscriber: Subscriber = { subscribe() {} }
    expect(events.subscribe(subscriber)).toBe(events)
  })

  it('supports a class-based subscriber', async () => {
    const events = new Dispatcher()
    const hits: unknown[] = []

    class AuditSubscriber implements Subscriber {
      subscribe(dispatcher: Dispatcher): void {
        dispatcher.listen('*', (name) => {
          hits.push(name)
        })
      }
    }

    events.subscribe(new AuditSubscriber())
    await events.dispatch('a')
    await events.dispatch('b')

    expect(hits).toEqual(['a', 'b'])
  })
})
