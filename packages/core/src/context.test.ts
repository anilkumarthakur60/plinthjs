import { describe, expect, it } from 'vitest'

import { Context } from './context'

describe('Context', () => {
  it('sets, gets, checks, forgets, and snapshots within a run scope', () => {
    Context.run({ requestId: 'abc' }, () => {
      expect(Context.get('requestId')).toBe('abc')
      expect(Context.has('requestId')).toBe(true)

      Context.set('user', 7)
      expect(Context.get<number>('user')).toBe(7)
      expect(Context.all()).toEqual({ requestId: 'abc', user: 7 })

      Context.forget('user')
      expect(Context.has('user')).toBe(false)
      expect(Context.get('user')).toBeUndefined()
    })
  })

  it('returns the result of fn (sync and async)', async () => {
    expect(Context.run({}, () => 42)).toBe(42)
    await expect(
      Context.run({}, async () => {
        await Promise.resolve()
        return 'done'
      }),
    ).resolves.toBe('done')
  })

  it('propagates values to nested async calls in the same scope', async () => {
    const seen = await Context.run({ trace: 'xyz' }, async () => {
      await Promise.resolve()
      const nested = async (): Promise<string | undefined> => {
        await Promise.resolve()
        Context.set('depth', 2)
        return Context.get<string>('trace')
      }
      const trace = await nested()
      // a sibling set deep in the chain is visible back at the top of the scope
      expect(Context.get<number>('depth')).toBe(2)
      return trace
    })
    expect(seen).toBe('xyz')
  })

  it('isolates two interleaved async run scopes', async () => {
    const one = Context.run({ name: 'one' }, async () => {
      await Promise.resolve()
      Context.set('value', 1)
      // yield to let the other scope run and set its own value in between
      await new Promise((resolve) => setTimeout(resolve, 5))
      return { name: Context.get<string>('name'), value: Context.get<number>('value') }
    })
    const two = Context.run({ name: 'two' }, async () => {
      await Promise.resolve()
      Context.set('value', 2)
      await new Promise((resolve) => setTimeout(resolve, 5))
      return { name: Context.get<string>('name'), value: Context.get<number>('value') }
    })

    const [a, b] = await Promise.all([one, two])
    expect(a).toEqual({ name: 'one', value: 1 })
    expect(b).toEqual({ name: 'two', value: 2 })
  })

  it('is empty/no-op outside a run scope', () => {
    expect(Context.get('anything')).toBeUndefined()
    expect(Context.has('anything')).toBe(false)
    expect(Context.all()).toEqual({})
    // setters and forget are safe no-ops with no active scope
    expect(() => {
      Context.set('x', 1)
      Context.forget('x')
    }).not.toThrow()
    expect(Context.get('x')).toBeUndefined()
  })
})
