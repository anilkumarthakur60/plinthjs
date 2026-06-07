import { describe, expect, it } from 'vitest'

import { ArrayInput, Input } from './input'

describe('Input', () => {
  it('reads each line through the injected source', () => {
    const lines = ['a', 'b']
    const input = new Input({ source: () => lines.shift() })
    expect(input.readLine()).toBe('a')
    expect(input.readLine()).toBe('b')
  })

  it('returns undefined once the source is exhausted', () => {
    const input = new Input({ source: (): undefined => undefined })
    expect(input.readLine()).toBeUndefined()
  })

  it('defaults to an always-exhausted source', () => {
    const input = new Input()
    expect(input.readLine()).toBeUndefined()
    expect(input.readLine()).toBeUndefined()
  })
})

describe('ArrayInput', () => {
  it('returns queued answers in order', () => {
    const input = new ArrayInput(['first', 'second'])
    expect(input.readLine()).toBe('first')
    expect(input.readLine()).toBe('second')
  })

  it('yields undefined after the queue is drained', () => {
    const input = new ArrayInput(['only'])
    expect(input.readLine()).toBe('only')
    expect(input.readLine()).toBeUndefined()
  })

  it('reports how many answers remain', () => {
    const input = new ArrayInput(['a', 'b', 'c'])
    expect(input.remaining()).toBe(3)
    input.readLine()
    expect(input.remaining()).toBe(2)
  })

  it('treats an empty queue as immediately exhausted', () => {
    const input = new ArrayInput()
    expect(input.remaining()).toBe(0)
    expect(input.readLine()).toBeUndefined()
  })

  it('copies the answers so the caller array is not mutated', () => {
    const answers = ['x', 'y']
    const input = new ArrayInput(answers)
    input.readLine()
    expect(answers).toEqual(['x', 'y'])
  })

  it('keeps separate queues isolated between instances', () => {
    const a = new ArrayInput(['a1'])
    const b = new ArrayInput(['b1'])
    a.readLine()
    expect(b.remaining()).toBe(1)
    expect(b.readLine()).toBe('b1')
  })
})
