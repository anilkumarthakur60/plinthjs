import { afterEach, describe, expect, it } from 'vitest'

import { Sleep } from './sleep'
import { Timebox } from './timebox'

describe('Timebox', () => {
  afterEach(() => {
    Sleep.restore()
  })

  it('pads a fast callback up to the minimum duration', async () => {
    Sleep.fake()

    const result = await new Timebox().call(() => 'done', 50_000)

    expect(result).toBe('done')
    Sleep.assertSleptTimes(1)
    Sleep.assertSlept((milliseconds) => milliseconds > 0 && milliseconds <= 50)
  })

  it('passes itself to the callback', async () => {
    Sleep.fake()
    const timebox = new Timebox()

    await timebox.call((received) => {
      expect(received).toBe(timebox)
    }, 1000)
  })

  it('skips the padding when returnEarly() is set', async () => {
    Sleep.fake()

    const result = await new Timebox().returnEarly().call(() => 42, 50_000)

    expect(result).toBe(42)
    Sleep.assertNeverSlept()
  })

  it('dontReturnEarly() re-enables the padding', async () => {
    Sleep.fake()

    await new Timebox()
      .returnEarly()
      .dontReturnEarly()
      .call(() => 'x', 50_000)

    Sleep.assertSleptTimes(1)
  })

  it('a callback can flip returnEarly mid-flight (the Laravel auth pattern)', async () => {
    Sleep.fake()

    await new Timebox().call((timebox) => {
      timebox.returnEarly()
    }, 50_000)

    Sleep.assertNeverSlept()
  })

  it('does not pad when the callback already took long enough', async () => {
    Sleep.fake()

    await new Timebox().call(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }, 1000)

    Sleep.assertNeverSlept()
  })

  it('still pads before re-throwing a callback exception', async () => {
    Sleep.fake()

    await expect(
      new Timebox().call(() => {
        throw new Error('boom')
      }, 50_000),
    ).rejects.toThrow('boom')

    Sleep.assertSleptTimes(1)
  })

  it('awaits async callbacks and returns their resolved value', async () => {
    Sleep.fake()

    const result = await new Timebox().call(() => Promise.resolve('async'), 10_000)

    expect(result).toBe('async')
    Sleep.assertSleptTimes(1)
  })
})
