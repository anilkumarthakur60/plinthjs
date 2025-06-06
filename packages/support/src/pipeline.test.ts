import { describe, expect, it } from 'vitest'
import { type Pipe, Pipeline, pipeline } from './pipeline'

describe('Pipeline', () => {
  it('passes through pipes in order to the destination', async () => {
    const result = await pipeline<number>()
      .send(1)
      .through([(n, next) => next(n + 1), (n, next) => next(n * 10)])
      .then((n) => `value: ${n}`)
    expect(result).toBe('value: 20')
  })

  it('supports async pipes', async () => {
    const asyncDouble: Pipe<number> = async (n, next) => next((await Promise.resolve(n)) * 2)
    const result = await new Pipeline<number>().send(5).pipe(asyncDouble).thenReturn()
    expect(result).toBe(10)
  })

  it('a pipe can short-circuit by not calling next', async () => {
    const result = await pipeline<string>()
      .send('start')
      .through([(_s, _next) => 'halted', (_s, next) => next('never reached')])
      .thenReturn()
    expect(result).toBe('halted')
  })

  it('runs the destination on the unmodified passable when there are no pipes', async () => {
    const result = await pipeline<number>().send(42).thenReturn()
    expect(result).toBe(42)
  })
})
