import { describe, expect, it } from 'vitest'

import { Container } from './container'

class Logger {
  lines: string[] = []
  log(line: string) {
    this.lines.push(line)
  }
}

describe('Container.call()', () => {
  it('invokes a closure with params then the container', () => {
    const c = new Container()
    c.bind('answer', () => 42)
    const result = c.call(
      (params, container) => {
        const base = Number(params['base'] ?? 0)
        return base + container.make<number>('answer')
      },
      { base: 8 },
    )
    expect(result).toBe(50)
    expect(c.call(() => 'plain')).toBe('plain')
  })

  it('resolves a [Class, method] tuple from the container and calls the method', () => {
    const c = new Container()

    class Greeter {
      readonly prefix = 'Hi'
      greet(params: Record<string, unknown>): string {
        return `${this.prefix}, ${String(params['name'])}`
      }
    }

    // The class is make()-d (so `this` is wired) and the method receives the params record.
    expect(c.call<string>([Greeter, 'greet'], { name: 'Ada' })).toBe('Hi, Ada')

    // An already-constructed instance is used as-is.
    const g = new Greeter()
    expect(c.call<string>([g, 'greet'], { name: 'Bo' })).toBe('Hi, Bo')
  })

  it('honors param overrides and resolves singleton deps to the same instance', () => {
    const c = new Container()
    c.singleton('logger', () => new Logger())

    class Service {
      run(params: Record<string, unknown>, container: Container): Logger {
        const logger = container.make<Logger>('logger')
        logger.log(String(params['msg']))
        return logger
      }
    }

    const first = c.call<Logger>([Service, 'run'], { msg: 'a' })
    const second = c.call<Logger>([Service, 'run'], { msg: 'b' })
    expect(first).toBe(second)
    expect(first.lines).toEqual(['a', 'b'])
  })

  it('throws when the named method is not callable', () => {
    const c = new Container()
    const target = { nope: 1 }
    expect(() => c.call([target, 'nope'])).toThrow(TypeError)
    expect(() => c.call([target, 'missing'])).toThrow(/not callable/)
  })
})

describe('Container scoped instances', () => {
  it('returns the same instance within a scope, a fresh one after flush', () => {
    const c = new Container()
    c.scoped('request', () => new Logger())
    const a = c.make('request')
    expect(c.make('request')).toBe(a)

    c.forgetScopedInstances()
    const b = c.make('request')
    expect(b).not.toBe(a)
    expect(c.make('request')).toBe(b)
  })

  it('forgetScopedInstances leaves singletons untouched and keeps the binding', () => {
    const c = new Container()
    c.singleton('cache', () => new Logger())
    c.scoped('request', () => new Logger())
    const cache = c.make('cache')
    c.make('request')

    c.forgetScopedInstances()
    expect(c.make('cache')).toBe(cache)
    expect(c.bound('request')).toBe(true)
  })

  it('scopedIf only binds when nothing is registered yet', () => {
    const c = new Container()
    c.scopedIf('request', () => 'first')
    c.scopedIf('request', () => 'second')
    expect(c.make('request')).toBe('first')
  })
})

describe('Container.beforeResolving() / afterResolving()', () => {
  it('fires a per-token before callback with the params, ahead of resolution', () => {
    const c = new Container()
    const order: string[] = []
    let seenParams: Record<string, unknown> | undefined
    c.bind('svc', () => {
      order.push('build')
      return 'svc'
    })
    c.beforeResolving('svc', (params) => {
      order.push('before')
      seenParams = params
    })
    c.make('svc', { a: 1 })
    expect(order).toEqual(['before', 'build'])
    expect(seenParams).toEqual({ a: 1 })
  })

  it('fires a global before callback for every resolution', () => {
    const c = new Container()
    const ids: unknown[] = []
    c.bind('a', () => 'A')
    c.bind('b', () => 'B')
    c.beforeResolving((params) => ids.push(params['tag']))
    c.make('a', { tag: 'x' })
    c.make('b', { tag: 'y' })
    expect(ids).toEqual(['x', 'y'])
  })

  it('afterResolving fires after resolution (per-token and global)', () => {
    const c = new Container()
    const perToken: unknown[] = []
    const global: unknown[] = []
    c.bind('svc', () => 'value')
    c.afterResolving<string>('svc', (object) => perToken.push(object))
    c.afterResolving((object) => global.push(object))
    const made = c.make('svc')
    expect(perToken).toEqual([made])
    expect(global).toEqual(['value'])
  })
})

describe('Container.rebinding() / refresh()', () => {
  it('fires rebinding callbacks when an id is re-bound', () => {
    const c = new Container()
    const seen: unknown[] = []
    c.bind('config', () => ({ v: 1 }))
    c.rebinding('config', (object) => seen.push(object))
    // First bind already happened; re-binding should fire the callback with the new value.
    c.bind('config', () => ({ v: 2 }))
    expect(seen).toEqual([{ v: 2 }])

    // Re-registering via instance() also triggers it.
    c.instance('config', { v: 3 })
    expect(seen).toEqual([{ v: 2 }, { v: 3 }])
  })

  it('does not fire rebinding on the first bind', () => {
    const c = new Container()
    const seen: unknown[] = []
    c.rebinding('fresh', (object) => seen.push(object))
    c.bind('fresh', () => 'first')
    expect(seen).toEqual([])
  })

  it('refresh pushes the current value into a target and keeps it updated on rebind', () => {
    const c = new Container()
    c.bind('repo', () => 'repo-v1')

    class Consumer {
      repo: string | undefined
      setRepo(value: string) {
        this.repo = value
      }
    }
    const consumer = new Consumer()

    const current = c.refresh('repo', consumer, 'setRepo')
    expect(current).toBe('repo-v1')
    expect(consumer.repo).toBe('repo-v1')

    c.bind('repo', () => 'repo-v2')
    expect(consumer.repo).toBe('repo-v2')
  })

  it('refresh assigns to a plain property when the member is not a function', () => {
    const c = new Container()
    c.bind('value', () => 1)
    const target: { value?: number } = {}
    c.refresh('value', target, 'value')
    expect(target.value).toBe(1)
    c.bind('value', () => 2)
    expect(target.value).toBe(2)
  })
})

describe('Container.flush() clears the new state', () => {
  it('drops scoped, before-resolving, and rebinding registrations', () => {
    const c = new Container()
    let before = 0
    let rebound = 0
    c.scoped('s', () => new Logger())
    c.beforeResolving(() => {
      before++
    })
    c.bind('r', () => 1)
    c.rebinding('r', () => {
      rebound++
    })

    c.flush()

    c.bind('s', () => new Logger())
    c.make('s')
    c.bind('r', () => 2)
    c.bind('r', () => 3)
    expect(before).toBe(0)
    expect(rebound).toBe(0)
    expect(c.bound('s')).toBe(true)
  })
})
