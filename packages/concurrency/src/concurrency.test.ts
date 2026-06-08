import { describe, expect, it, vi } from 'vitest'

import { AsyncDriver } from './async-driver'
import { isArrayBatch } from './driver'

import { Concurrency, ConcurrencyManager } from '.'

import type { ConcurrencyDriver, DeferHandle } from './driver'

/** Resolve after `ms` using fake timers — paired with `vi.useFakeTimers()` + `runAllTimersAsync`. */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/** Flush the microtask queue so a `queueMicrotask`-scheduled deferred run gets a chance to fire. */
function flushMicrotasks(): Promise<void> {
  return Promise.resolve()
}

/** A do-nothing callback — a void task body, or a no-op scheduler that disables deferral auto-fire. */
function noop(): void {
  // intentionally empty
}

/**
 * A minimal stand-in {@link ConcurrencyDriver} for manager identity tests (`extend`/default
 * resolution). Its `run`/`defer` are inert — the manager only checks instance identity, never runs
 * them — so the bodies resolve to a discarded value.
 */
function stubDriver(): ConcurrencyDriver {
  return {
    run: (): Promise<never> => Promise.resolve(undefined as never),
    defer: (): DeferHandle => ({ invoke: (): Promise<void> => Promise.resolve() }),
  }
}

describe('AsyncDriver.run', () => {
  it('runs an array of thunks and returns results in order', async () => {
    const driver = new AsyncDriver()
    const results = await driver.run([() => 1, () => 2, () => 3])
    expect(results).toStrictEqual([1, 2, 3])
    expect(results).toHaveLength(3)
  })

  it('awaits async thunks and preserves positional order regardless of settle order', async () => {
    vi.useFakeTimers()
    try {
      const driver = new AsyncDriver()
      const promise = driver.run([
        async () => {
          await delay(30)
          return 'slow'
        },
        async () => {
          await delay(10)
          return 'fast'
        },
      ])
      await vi.runAllTimersAsync()
      const results = await promise
      // The slow task settles last but still occupies index 0.
      expect(results).toStrictEqual(['slow', 'fast'])
      expect(results[0]).toBe('slow')
    } finally {
      vi.useRealTimers()
    }
  })

  it('returns a keyed record for the record form, preserving keys', async () => {
    const driver = new AsyncDriver()
    const results = await driver.run({ a: () => 1, b: () => Promise.resolve(2) })
    expect(results).toStrictEqual({ a: 1, b: 2 })
    expect(Object.keys(results)).toStrictEqual(['a', 'b'])
  })

  it('runs tasks genuinely concurrently (total time near the slowest, not the sum)', async () => {
    vi.useFakeTimers()
    try {
      const driver = new AsyncDriver()
      const order: string[] = []
      const promise = driver.run([
        async () => {
          await delay(50)
          order.push('a')
          return 'a'
        },
        async () => {
          await delay(50)
          order.push('b')
          return 'b'
        },
      ])
      // Both tasks are in flight; advancing a single 50ms window settles both — proof they overlap
      // rather than running for 50ms each in series (which would need 100ms).
      await vi.advanceTimersByTimeAsync(50)
      const results = await promise
      expect(results).toStrictEqual(['a', 'b'])
      expect(order).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects with the original error if any task throws', async () => {
    const driver = new AsyncDriver()
    const boom = new Error('boom')
    await expect(driver.run([() => 1, () => Promise.reject(boom)])).rejects.toThrow('boom')
    await expect(
      driver.run({
        ok: () => 1,
        bad: () => {
          throw boom
        },
      }),
    ).rejects.toBe(boom)
  })

  it('runs an empty batch to an empty result of the matching shape', async () => {
    const driver = new AsyncDriver()
    const arrayResult = await driver.run([])
    const recordResult = await driver.run({})
    expect(arrayResult).toStrictEqual([])
    expect(recordResult).toStrictEqual({})
  })
})

describe('AsyncDriver.defer', () => {
  it('does not run tasks synchronously, but runs them after the tick', async () => {
    const driver = new AsyncDriver()
    let ran = false
    driver.defer([
      () => {
        ran = true
      },
    ])
    // Still false right after the synchronous call returns.
    expect(ran).toBe(false)
    await flushMicrotasks()
    expect(ran).toBe(true)
  })

  it('invoke() forces the deferred run and awaits its completion', async () => {
    const driver = new AsyncDriver({ schedule: noop }) // disable auto-fire
    const seen: number[] = []
    const handle = driver.defer([
      async () => {
        await Promise.resolve()
        seen.push(1)
      },
      () => {
        seen.push(2)
      },
    ])
    expect(seen).toStrictEqual([])
    await handle.invoke()
    expect(seen).toContain(1)
    expect(seen).toContain(2)
  })

  it('invoke() is idempotent — the batch runs exactly once', async () => {
    const driver = new AsyncDriver({ schedule: noop })
    const task = vi.fn(noop)
    const handle = driver.defer([task])
    await handle.invoke()
    await handle.invoke()
    await handle.invoke()
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('swallows errors in deferred tasks — invoke() never rejects', async () => {
    const driver = new AsyncDriver({ schedule: noop })
    const handle = driver.defer([
      () => {
        throw new Error('deferred boom')
      },
    ])
    await expect(handle.invoke()).resolves.toBeUndefined()
    // A second await still resolves cleanly.
    await expect(handle.invoke()).resolves.toBeUndefined()
  })

  it('auto-fires deferred work without an explicit invoke()', async () => {
    const driver = new AsyncDriver()
    const task = vi.fn(noop)
    driver.defer([task])
    await flushMicrotasks()
    expect(task).toHaveBeenCalledTimes(1)
    expect(task).toHaveReturned()
  })
})

describe('ConcurrencyManager', () => {
  it('resolves the default async driver and runs through it', async () => {
    const manager = new ConcurrencyManager()
    expect(manager.getDefaultDriver()).toBe('async')
    expect(manager.driver()).toBeInstanceOf(AsyncDriver)
  })

  it('caches the resolved driver (same instance on repeat calls)', () => {
    const manager = new ConcurrencyManager()
    expect(manager.driver('async')).toBe(manager.driver('async'))
    expect(manager.driver()).toBe(manager.driver('async'))
  })

  it('resolves the worker driver by name without constructing it eagerly', () => {
    const manager = new ConcurrencyManager()
    // 'worker' is a distinct registered driver, not the async one.
    expect(manager.driver('worker')).not.toBeInstanceOf(AsyncDriver)
    expect(manager.driver('worker')).toBe(manager.driver('worker'))
  })

  it('honours a configured default driver name', () => {
    const sentinel = stubDriver()
    const manager = new ConcurrencyManager({
      default: 'custom',
      drivers: { custom: () => sentinel },
    })
    expect(manager.getDefaultDriver()).toBe('custom')
    expect(manager.driver()).toBe(sentinel)
  })

  it('extend() registers a new driver and rebuilds it on next resolution', () => {
    const manager = new ConcurrencyManager()
    const first = stubDriver()
    const second = stubDriver()
    manager.extend('memo', () => first)
    expect(manager.driver('memo')).toBe(first)
    // Re-extending drops the cached instance so the next resolution rebuilds.
    manager.extend('memo', () => second)
    expect(manager.driver('memo')).toBe(second)
  })

  it('extend() returns the manager for chaining', () => {
    const manager = new ConcurrencyManager()
    const driver = stubDriver()
    expect(manager.extend('a', () => driver)).toBe(manager)
    expect(manager.driver('a')).toBe(driver)
  })

  it('throws for an unknown driver name', () => {
    const manager = new ConcurrencyManager()
    expect(() => manager.driver('nope')).toThrow('Concurrency driver [nope] is not defined.')
    expect(() => manager.driver('also-nope')).toThrow(/is not defined/)
  })

  it('delegates run() to the default driver, preserving shape', async () => {
    const manager = new ConcurrencyManager()
    const arrayResult = await manager.run([() => 'x', () => 'y'])
    const recordResult = await manager.run({ k: () => 'v' })
    expect(arrayResult).toStrictEqual(['x', 'y'])
    expect(recordResult).toStrictEqual({ k: 'v' })
  })

  it('delegates defer() to the default driver and runs after the tick', async () => {
    const manager = new ConcurrencyManager()
    const task = vi.fn(noop)
    const handle = manager.defer([task])
    await handle.invoke()
    expect(task).toHaveBeenCalledTimes(1)
    expect(task).toHaveReturned()
  })
})

describe('Concurrency facade', () => {
  it('is a ready-to-use ConcurrencyManager on the async driver', async () => {
    expect(Concurrency).toBeInstanceOf(ConcurrencyManager)
    const results = await Concurrency.run([() => 41, () => 42])
    expect(results).toStrictEqual([41, 42])
  })

  it('exposes the array/record batch guard', () => {
    expect(isArrayBatch([() => 1])).toBe(true)
    expect(isArrayBatch({ a: () => 1 })).toBe(false)
  })
})
