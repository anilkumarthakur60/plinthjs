import { describe, expect, it } from 'vitest'

import { fake, FakeBus } from './fake'

class CreateUser {
  constructor(public readonly name: string) {}
}

class DeleteUser {
  constructor(public readonly id: number) {}
}

describe('FakeBus recording', () => {
  it('records commands from dispatch without running a handler', async () => {
    const bus = new FakeBus()
    const command = new CreateUser('ada')
    expect(await bus.dispatch(command)).toBeUndefined()
    expect(bus.dispatched).toEqual([command])
  })

  it('records commands from dispatchNow, dispatchSync and dispatchToQueue', async () => {
    const bus = new FakeBus()
    const a = new CreateUser('a')
    const b = new CreateUser('b')
    const c = new CreateUser('c')
    await bus.dispatchNow(a)
    bus.dispatchSync(b)
    await bus.dispatchToQueue(c)
    expect(bus.dispatched).toEqual([a, b, c])
  })

  it('records each command of a chain in order', async () => {
    const bus = new FakeBus()
    const a = new CreateUser('a')
    const b = new DeleteUser(2)
    await bus.chain([a, b]).dispatch()
    expect(bus.dispatched).toEqual([a, b])
  })

  it('useQueue is a no-op returning the fake for parity', () => {
    const bus = new FakeBus()
    expect(bus.useQueue({ push: () => {} })).toBe(bus)
  })

  it('starts with an empty recording', () => {
    expect(new FakeBus().dispatched).toEqual([])
  })
})

describe('FakeBus.assertDispatched', () => {
  it('passes when a command of the type was dispatched', async () => {
    const bus = new FakeBus()
    await bus.dispatch(new CreateUser('ada'))
    expect(() => bus.assertDispatched(CreateUser)).not.toThrow()
  })

  it('throws naming the command when none was dispatched', () => {
    const bus = new FakeBus()
    expect(() => bus.assertDispatched(CreateUser)).toThrow(/\[CreateUser\] to have been dispatched/)
  })

  it('matches only the requested type', async () => {
    const bus = new FakeBus()
    await bus.dispatch(new DeleteUser(1))
    expect(() => bus.assertDispatched(CreateUser)).toThrow(/\[CreateUser\]/)
    expect(() => bus.assertDispatched(DeleteUser)).not.toThrow()
  })

  it('honours a predicate', async () => {
    const bus = new FakeBus()
    await bus.dispatch(new CreateUser('ada'))
    expect(() => bus.assertDispatched(CreateUser, (c) => c.name === 'ada')).not.toThrow()
    expect(() => bus.assertDispatched(CreateUser, (c) => c.name === 'grace')).toThrow(
      /matching the given predicate/,
    )
  })
})

describe('FakeBus.assertNotDispatched', () => {
  it('passes when no command of the type was dispatched', async () => {
    const bus = new FakeBus()
    await bus.dispatch(new DeleteUser(1))
    expect(() => bus.assertNotDispatched(CreateUser)).not.toThrow()
  })

  it('throws with the count when one was dispatched', async () => {
    const bus = new FakeBus()
    await bus.dispatch(new CreateUser('ada'))
    expect(() => bus.assertNotDispatched(CreateUser)).toThrow(
      /not to have been dispatched, but it was 1 time/,
    )
  })

  it('honours a predicate', async () => {
    const bus = new FakeBus()
    await bus.dispatch(new CreateUser('ada'))
    expect(() => bus.assertNotDispatched(CreateUser, (c) => c.name === 'grace')).not.toThrow()
    expect(() => bus.assertNotDispatched(CreateUser, (c) => c.name === 'ada')).toThrow(
      /matching the given predicate/,
    )
  })
})

describe('FakeBus.assertDispatchedTimes', () => {
  it('passes when the count matches', async () => {
    const bus = new FakeBus()
    await bus.dispatch(new CreateUser('a'))
    await bus.dispatch(new CreateUser('b'))
    expect(() => bus.assertDispatchedTimes(CreateUser, 2)).not.toThrow()
  })

  it('counts only the requested type', async () => {
    const bus = new FakeBus()
    await bus.dispatch(new CreateUser('a'))
    await bus.dispatch(new DeleteUser(1))
    expect(() => bus.assertDispatchedTimes(CreateUser, 1)).not.toThrow()
  })

  it('throws when the count differs', async () => {
    const bus = new FakeBus()
    await bus.dispatch(new CreateUser('a'))
    expect(() => bus.assertDispatchedTimes(CreateUser, 2)).toThrow(
      /dispatched 2 time\(s\), but it was 1 time/,
    )
  })

  it('asserts zero dispatches', () => {
    const bus = new FakeBus()
    expect(() => bus.assertDispatchedTimes(CreateUser, 0)).not.toThrow()
  })
})

describe('FakeBus.assertNothingDispatched', () => {
  it('passes when nothing was dispatched', () => {
    expect(() => new FakeBus().assertNothingDispatched()).not.toThrow()
  })

  it('throws listing the dispatched commands', async () => {
    const bus = new FakeBus()
    await bus.dispatch(new CreateUser('a'))
    await bus.dispatch(new DeleteUser(1))
    expect(() => bus.assertNothingDispatched()).toThrow(
      /2 command\(s\) were: \[CreateUser, DeleteUser\]/,
    )
  })
})

describe('fake()', () => {
  it('returns a usable FakeBus', () => {
    const bus = fake()
    expect(bus).toBeInstanceOf(FakeBus)
  })
})
