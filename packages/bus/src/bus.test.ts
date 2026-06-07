import { describe, expect, it, vi } from 'vitest'

import { Bus } from './bus'

import type { CommandQueue, HasMiddleware, Middleware, SelfHandling } from './bus'

class CreateUser {
  constructor(public readonly name: string) {}
}

class DeleteUser {
  constructor(public readonly id: number) {}
}

describe('Bus.register / dispatch', () => {
  it('resolves the handler by the command constructor and returns its result', async () => {
    const bus = new Bus()
    bus.register(CreateUser, (command) => `created ${command.name}`)
    expect(await bus.dispatch(new CreateUser('ada'))).toBe('created ada')
  })

  it('awaits async handlers', async () => {
    const bus = new Bus()
    bus.register(CreateUser, async (command) => {
      await Promise.resolve()
      return command.name.toUpperCase()
    })
    expect(await bus.dispatch(new CreateUser('ada'))).toBe('ADA')
  })

  it('passes the exact command instance to the handler', async () => {
    const bus = new Bus()
    const command = new CreateUser('grace')
    const handler = vi.fn(() => 'ok')
    bus.register(CreateUser, handler)
    await bus.dispatch(command)
    expect(handler).toHaveBeenCalledWith(command)
  })

  it('routes different command classes to their own handlers', async () => {
    const bus = new Bus()
    bus.register(CreateUser, (c) => `create:${c.name}`)
    bus.register(DeleteUser, (c) => `delete:${c.id}`)
    expect(await bus.dispatch(new CreateUser('ada'))).toBe('create:ada')
    expect(await bus.dispatch(new DeleteUser(9))).toBe('delete:9')
  })

  it('re-registering a command replaces its handler', async () => {
    const bus = new Bus()
    bus.register(CreateUser, () => 'first')
    bus.register(CreateUser, () => 'second')
    expect(await bus.dispatch(new CreateUser('ada'))).toBe('second')
  })

  it('register returns the bus for chaining', () => {
    const bus = new Bus()
    expect(bus.register(CreateUser, () => null)).toBe(bus)
  })

  it('preserves falsy handler results (0, false, null, undefined)', async () => {
    const bus = new Bus()
    bus.register(CreateUser, () => 0)
    expect(await bus.dispatch(new CreateUser('x'))).toBe(0)
    bus.register(CreateUser, () => false)
    expect(await bus.dispatch(new CreateUser('x'))).toBe(false)
    bus.register(CreateUser, () => null)
    expect(await bus.dispatch(new CreateUser('x'))).toBeNull()
    bus.register(CreateUser, () => {})
    expect(await bus.dispatch(new CreateUser('x'))).toBeUndefined()
  })

  it('propagates errors thrown by the handler', async () => {
    const bus = new Bus()
    bus.register(CreateUser, () => {
      throw new Error('boom')
    })
    await expect(bus.dispatch(new CreateUser('x'))).rejects.toThrow('boom')
  })
})

describe('Bus.map', () => {
  it('registers many command/handler pairs at once', async () => {
    const bus = new Bus()
    bus.map([
      [CreateUser, (c) => `create:${(c as CreateUser).name}`],
      [DeleteUser, (c) => `delete:${(c as DeleteUser).id}`],
    ])
    expect(await bus.dispatch(new CreateUser('ada'))).toBe('create:ada')
    expect(await bus.dispatch(new DeleteUser(3))).toBe('delete:3')
  })

  it('lets later entries win on duplicate command classes', async () => {
    const bus = new Bus()
    bus.map([
      [CreateUser, () => 'first'],
      [CreateUser, () => 'last'],
    ])
    expect(await bus.dispatch(new CreateUser('ada'))).toBe('last')
  })

  it('returns the bus for chaining', () => {
    const bus = new Bus()
    expect(bus.map([])).toBe(bus)
  })

  it('reflects mappings in hasHandler', () => {
    const bus = new Bus()
    bus.map([[CreateUser, () => null]])
    expect(bus.hasHandler(CreateUser)).toBe(true)
    expect(bus.hasHandler(DeleteUser)).toBe(false)
  })
})

describe('Bus missing handler', () => {
  it('throws a clear error naming the command when none is registered', async () => {
    const bus = new Bus()
    await expect(bus.dispatch(new CreateUser('ada'))).rejects.toThrow(
      /No handler registered for \[CreateUser\]/,
    )
  })

  it('throws synchronously-rejecting for dispatch of an unregistered command', async () => {
    const bus = new Bus()
    await expect(bus.dispatch(new DeleteUser(1))).rejects.toThrow(/DeleteUser/)
  })
})

describe('Bus.pipeThrough middleware', () => {
  it('runs middleware in order around the handler', async () => {
    const bus = new Bus()
    const order: string[] = []
    bus.register(CreateUser, () => {
      order.push('handler')
      return 'done'
    })
    bus.pipeThrough([
      async (command, next) => {
        order.push('before:a')
        const result = await next(command)
        order.push('after:a')
        return result
      },
      async (command, next) => {
        order.push('before:b')
        const result = await next(command)
        order.push('after:b')
        return result
      },
    ])
    expect(await bus.dispatch(new CreateUser('ada'))).toBe('done')
    expect(order).toEqual(['before:a', 'before:b', 'handler', 'after:b', 'after:a'])
  })

  it('a middleware can short-circuit by not calling next', async () => {
    const bus = new Bus()
    const handler = vi.fn(() => 'handler ran')
    bus.register(CreateUser, handler)
    bus.pipeThrough([() => 'short-circuited'])
    expect(await bus.dispatch(new CreateUser('ada'))).toBe('short-circuited')
    expect(handler).not.toHaveBeenCalled()
  })

  it('a middleware can transform the handler result', async () => {
    const bus = new Bus()
    bus.register(CreateUser, () => 2)
    bus.pipeThrough([
      async (command, next) => {
        const result = (await next(command)) as number
        return result * 21
      },
    ])
    expect(await bus.dispatch(new CreateUser('ada'))).toBe(42)
  })

  it('a middleware can replace the command passed downstream', async () => {
    const bus = new Bus()
    bus.register(CreateUser, (c) => `created ${c.name}`)
    bus.pipeThrough([(_command, next) => next(new CreateUser('replaced'))])
    expect(await bus.dispatch(new CreateUser('original'))).toBe('created replaced')
  })

  it('runs no middleware when none is set', async () => {
    const bus = new Bus()
    bus.register(CreateUser, () => 'plain')
    expect(await bus.dispatch(new CreateUser('ada'))).toBe('plain')
  })

  it('pipeThrough replaces the previous middleware list', async () => {
    const bus = new Bus()
    const calls: string[] = []
    bus.register(CreateUser, () => 'ok')
    bus.pipeThrough([
      (c, next) => {
        calls.push('first')
        return next(c)
      },
    ])
    bus.pipeThrough([
      (c, next) => {
        calls.push('second')
        return next(c)
      },
    ])
    await bus.dispatch(new CreateUser('ada'))
    expect(calls).toEqual(['second'])
  })

  it('copies the middleware array so later mutation does not leak in', async () => {
    const bus = new Bus()
    bus.register(CreateUser, () => 'ok')
    const middleware: Middleware[] = []
    bus.pipeThrough(middleware)
    middleware.push(() => 'injected')
    expect(await bus.dispatch(new CreateUser('ada'))).toBe('ok')
  })

  it('a throwing middleware rejects the dispatch', async () => {
    const bus = new Bus()
    bus.register(CreateUser, () => 'ok')
    bus.pipeThrough([
      () => {
        throw new Error('middleware boom')
      },
    ])
    await expect(bus.dispatch(new CreateUser('ada'))).rejects.toThrow('middleware boom')
  })

  it('returns the bus for chaining', () => {
    const bus = new Bus()
    expect(bus.pipeThrough([])).toBe(bus)
  })
})

describe('Bus self-handling commands', () => {
  it("calls the command's own handle() when no handler is registered", async () => {
    class Ping implements SelfHandling {
      handle() {
        return 'pong'
      }
    }
    const bus = new Bus()
    expect(await bus.dispatch(new Ping())).toBe('pong')
  })

  it('awaits an async self-handling handle()', async () => {
    class AsyncPing implements SelfHandling {
      async handle() {
        await Promise.resolve()
        return 'pong'
      }
    }
    const bus = new Bus()
    expect(await bus.dispatch(new AsyncPing())).toBe('pong')
  })

  it('prefers a registered handler over the self-handling handle()', async () => {
    class Hybrid {
      handle() {
        return 'self'
      }
    }
    const bus = new Bus()
    bus.register(Hybrid, () => 'registered')
    expect(await bus.dispatch(new Hybrid())).toBe('registered')
  })

  it('runs self-handling commands through the middleware pipeline', async () => {
    class Ping {
      handle() {
        return 1
      }
    }
    const bus = new Bus()
    bus.pipeThrough([async (command, next) => ((await next(command)) as number) + 1])
    expect(await bus.dispatch(new Ping())).toBe(2)
  })

  it('still throws when handle is not a function', async () => {
    class NotReallyHandling {
      handle = 'not a function'
    }
    const bus = new Bus()
    await expect(bus.dispatch(new NotReallyHandling())).rejects.toThrow(/NotReallyHandling/)
  })
})

describe('Bus.dispatchSync', () => {
  it('returns the handler result without awaiting', () => {
    const bus = new Bus()
    bus.register(CreateUser, (c) => `sync:${c.name}`)
    expect(bus.dispatchSync(new CreateUser('ada'))).toBe('sync:ada')
  })

  it('runs sync middleware around the handler', () => {
    const bus = new Bus()
    bus.register(CreateUser, () => 2)
    bus.pipeThrough([(command, next) => (next(command) as unknown as number) * 10])
    expect(bus.dispatchSync(new CreateUser('ada'))).toBe(20)
  })

  it('throws when the handler returns a promise', () => {
    const bus = new Bus()
    bus.register(CreateUser, async () => 'async')
    expect(() => bus.dispatchSync(new CreateUser('ada'))).toThrow(/synchronous/)
  })

  it('runs self-handling commands synchronously', () => {
    class Ping {
      handle() {
        return 'pong'
      }
    }
    const bus = new Bus()
    expect(bus.dispatchSync(new Ping())).toBe('pong')
  })

  it('throws for an unregistered, non-self-handling command', () => {
    const bus = new Bus()
    expect(() => bus.dispatchSync(new CreateUser('ada'))).toThrow(/No handler registered/)
  })
})

describe('Bus.dispatchToQueue', () => {
  it('records the command onto the public queued array without running a handler', async () => {
    const bus = new Bus()
    const handler = vi.fn()
    bus.register(CreateUser, handler)
    const command = new CreateUser('ada')
    await bus.dispatchToQueue(command)
    expect(bus.queued).toEqual([command])
    expect(handler).not.toHaveBeenCalled()
  })

  it('queues multiple commands in order', async () => {
    const bus = new Bus()
    const a = new CreateUser('a')
    const b = new DeleteUser(2)
    await bus.dispatchToQueue(a)
    await bus.dispatchToQueue(b)
    expect(bus.queued).toEqual([a, b])
  })

  it('starts with an empty queue', () => {
    const bus = new Bus()
    expect(bus.queued).toEqual([])
  })

  it('does not require a registered handler to queue', async () => {
    const bus = new Bus()
    await expect(bus.dispatchToQueue(new CreateUser('ada'))).resolves.toBeUndefined()
  })
})

describe('Bus.dispatchNow', () => {
  it('runs the handler inline and resolves with its result, like dispatch', async () => {
    const bus = new Bus()
    bus.register(CreateUser, (c) => `now:${c.name}`)
    expect(await bus.dispatchNow(new CreateUser('ada'))).toBe('now:ada')
  })

  it('runs middleware and self-handling commands like dispatch', async () => {
    class Ping {
      handle() {
        return 1
      }
    }
    const bus = new Bus()
    bus.pipeThrough([async (command, next) => ((await next(command)) as number) + 1])
    expect(await bus.dispatchNow(new Ping())).toBe(2)
  })

  it('throws for an unregistered, non-self-handling command', async () => {
    const bus = new Bus()
    await expect(bus.dispatchNow(new DeleteUser(1))).rejects.toThrow(/No handler registered/)
  })
})

describe('Bus injectable queue seam', () => {
  it('pushes onto an injected queue instead of the public queued array', async () => {
    const pushed: object[] = []
    const queue: CommandQueue = { push: (command) => void pushed.push(command) }
    const bus = new Bus({ queue })
    const command = new CreateUser('ada')
    await bus.dispatchToQueue(command)
    expect(pushed).toEqual([command])
    expect(bus.queued).toEqual([])
  })

  it('awaits an async queue push', async () => {
    const pushed: object[] = []
    const queue: CommandQueue = {
      async push(command) {
        await Promise.resolve()
        pushed.push(command)
      },
    }
    const bus = new Bus({ queue })
    await bus.dispatchToQueue(new CreateUser('ada'))
    expect(pushed).toHaveLength(1)
  })

  it('useQueue swaps the seam and returns the bus for chaining', async () => {
    const pushed: object[] = []
    const bus = new Bus()
    expect(bus.useQueue({ push: (command) => void pushed.push(command) })).toBe(bus)
    const command = new DeleteUser(7)
    await bus.dispatchToQueue(command)
    expect(pushed).toEqual([command])
    expect(bus.queued).toEqual([])
  })

  it('falls back to the public queued array when no queue is injected', async () => {
    const bus = new Bus()
    const command = new CreateUser('ada')
    await bus.dispatchToQueue(command)
    expect(bus.queued).toEqual([command])
  })
})

describe('Bus per-command middleware', () => {
  class Tracked implements HasMiddleware {
    constructor(public readonly log: string[]) {}
    middleware(): Middleware[] {
      return [
        (command, next) => {
          this.log.push('command-mw')
          return next(command)
        },
      ]
    }
  }

  it("runs a command's own middleware() inside the bus-wide middleware", async () => {
    const log: string[] = []
    const bus = new Bus()
    bus.register(Tracked, () => {
      log.push('handler')
      return 'ok'
    })
    bus.pipeThrough([
      (command, next) => {
        log.push('bus-mw')
        return next(command)
      },
    ])
    expect(await bus.dispatch(new Tracked(log))).toBe('ok')
    // Bus middleware is outermost; the command's own middleware wraps closest to the handler.
    expect(log).toEqual(['bus-mw', 'command-mw', 'handler'])
  })

  it('applies command middleware even when no bus middleware is set', async () => {
    const log: string[] = []
    const bus = new Bus()
    bus.register(Tracked, () => 'ok')
    await bus.dispatch(new Tracked(log))
    expect(log).toEqual(['command-mw'])
  })

  it('honours command middleware under dispatchSync', () => {
    const log: string[] = []
    const bus = new Bus()
    bus.register(Tracked, () => 'sync')
    expect(bus.dispatchSync(new Tracked(log))).toBe('sync')
    expect(log).toEqual(['command-mw'])
  })

  it('lets command middleware short-circuit the handler', async () => {
    class Short implements HasMiddleware {
      middleware(): Middleware[] {
        return [() => 'short']
      }
    }
    const bus = new Bus()
    const handler = vi.fn(() => 'handler')
    bus.register(Short, handler)
    expect(await bus.dispatch(new Short())).toBe('short')
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('Bus.chain', () => {
  it('runs commands in order through the bus and resolves with their results', async () => {
    const order: string[] = []
    const bus = new Bus()
    bus.register(CreateUser, (c) => {
      order.push(`create:${c.name}`)
      return c.name
    })
    bus.register(DeleteUser, (c) => {
      order.push(`delete:${c.id}`)
      return c.id
    })
    const results = await bus.chain([new CreateUser('ada'), new DeleteUser(9)]).dispatch()
    expect(order).toEqual(['create:ada', 'delete:9'])
    expect(results).toEqual(['ada', 9])
  })

  it('stops at the first throw and does not run later commands', async () => {
    const ran: string[] = []
    const bus = new Bus()
    bus.register(CreateUser, () => {
      ran.push('create')
      throw new Error('boom')
    })
    bus.register(DeleteUser, () => {
      ran.push('delete')
    })
    await expect(bus.chain([new CreateUser('ada'), new DeleteUser(1)]).dispatch()).rejects.toThrow(
      'boom',
    )
    expect(ran).toEqual(['create'])
  })
})
