import { afterEach, describe, expect, it } from 'vitest'

import { Sleep } from './sleep'

describe('Sleep', () => {
  afterEach(() => {
    Sleep.restore()
  })

  it('records faked sleeps instead of waiting', async () => {
    Sleep.fake()

    const start = performance.now()
    await Sleep.for(2).seconds()
    expect(performance.now() - start).toBeLessThan(1000)

    Sleep.assertSleptTimes(1)
    Sleep.assertSlept((milliseconds) => milliseconds === 2000)
  })

  it('converts every unit to milliseconds', async () => {
    Sleep.fake()

    await Sleep.for(3).minutes()
    await Sleep.for(2).seconds()
    await Sleep.for(150).milliseconds()
    await Sleep.for(500).microseconds()
    await Sleep.for(1).minute()
    await Sleep.for(1).second()
    await Sleep.for(1).millisecond()
    await Sleep.for(1000).microsecond()

    Sleep.assertSequence([180_000, 2000, 150, 0.5, 60_000, 1000, 1, 1])
  })

  it('supports the sleep()/usleep() shorthands', async () => {
    Sleep.fake()

    await Sleep.sleep(1)
    await Sleep.usleep(2000)

    Sleep.assertSequence([1000, 2])
  })

  it('sleeps until a moment in time', async () => {
    Sleep.fake()

    await Sleep.until(new Date(Date.now() + 5000))
    Sleep.assertSlept((milliseconds) => milliseconds > 4900 && milliseconds <= 5000)

    await Sleep.until(Date.now() - 1000)
    Sleep.assertSlept((milliseconds) => milliseconds === 0)
  })

  it('clamps negative durations to zero', async () => {
    Sleep.fake()

    await Sleep.for(-5).seconds()
    Sleep.assertSequence([0])
  })

  it('asserts on the recorded sequence', async () => {
    Sleep.fake()
    Sleep.assertNeverSlept()

    await Sleep.for(10).milliseconds()

    expect(() => {
      Sleep.assertNeverSlept()
    }).toThrow('Expected [0] sleeps but found [1].')
    expect(() => {
      Sleep.assertSleptTimes(5)
    }).toThrow('Expected [5] sleeps but found [1].')
    expect(() => {
      Sleep.assertSlept((milliseconds) => milliseconds === 99)
    }).toThrow('The expected sleep was found [0] times instead of [1].')
    expect(() => {
      Sleep.assertSequence([20])
    }).toThrow('Expected sleep duration of [20ms] but actually slept for [10ms].')
  })

  it('counts matching sleeps for assertSlept', async () => {
    Sleep.fake()

    await Sleep.for(5).milliseconds()
    await Sleep.for(5).milliseconds()
    await Sleep.for(7).milliseconds()

    Sleep.assertSlept((milliseconds) => milliseconds === 5, 2)
    Sleep.assertSlept((milliseconds) => milliseconds === 7)
  })

  it('re-faking clears the previous sequence', async () => {
    Sleep.fake()
    await Sleep.for(1).second()

    Sleep.fake()
    Sleep.assertNeverSlept()
  })

  it('really sleeps through the injectable timer seam when not faking', async () => {
    const requested: number[] = []
    Sleep.useTimer((milliseconds) => {
      requested.push(milliseconds)
      return Promise.resolve()
    })

    await Sleep.for(5).milliseconds()
    await Sleep.for(1).seconds()

    expect(requested).toEqual([5, 1000])
  })

  it('restore() returns to the default timer and stops faking', async () => {
    Sleep.fake()
    await Sleep.for(1).second()
    Sleep.restore()

    const start = performance.now()
    await Sleep.for(15).milliseconds()
    expect(performance.now() - start).toBeGreaterThanOrEqual(10)

    expect(() => {
      Sleep.assertSleptTimes(1)
    }).toThrow()
  })
})
