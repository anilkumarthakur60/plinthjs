import { describe, expect, it } from 'vitest'

import { WorkerDriver, workerJob } from '.'

// Worker spin-up + teardown is real I/O; give these a generous ceiling so CI machines don't flake.
const WORKER_TEST_TIMEOUT = 20_000

describe('WorkerDriver.run', () => {
  it(
    'computes a pure arithmetic task in a worker and returns its value',
    async () => {
      const driver = new WorkerDriver()
      const results = await driver.run([workerJob((n: number) => n * n, 7)])
      expect(results).toStrictEqual([49])
      expect(results[0]).toBe(49)
    },
    WORKER_TEST_TIMEOUT,
  )

  it(
    'runs multiple jobs in parallel, returning results in positional order',
    async () => {
      const driver = new WorkerDriver()
      const results = await driver.run([
        workerJob((n: number) => n + 1, 10),
        workerJob((n: number) => n + 1, 20),
        workerJob((n: number) => n + 1, 30),
      ])
      expect(results).toStrictEqual([11, 21, 31])
      expect(results).toHaveLength(3)
    },
    WORKER_TEST_TIMEOUT,
  )

  it(
    'returns a keyed record for the record form',
    async () => {
      const driver = new WorkerDriver()
      const results = await driver.run({
        sum: workerJob((p: { a: number; b: number }) => p.a + p.b, { a: 2, b: 3 }),
        product: workerJob((p: { a: number; b: number }) => p.a * p.b, { a: 2, b: 3 }),
      })
      expect(results).toStrictEqual({ sum: 5, product: 6 })
      expect(Object.keys(results)).toStrictEqual(['sum', 'product'])
    },
    WORKER_TEST_TIMEOUT,
  )

  it(
    'round-trips a structured-cloneable object payload and result',
    async () => {
      const driver = new WorkerDriver()
      const results = await driver.run([
        workerJob((items: number[]) => ({ total: items.reduce((a, b) => a + b, 0) }), [1, 2, 3, 4]),
      ])
      expect(results[0]).toStrictEqual({ total: 10 })
      expect(results).toHaveLength(1)
    },
    WORKER_TEST_TIMEOUT,
  )

  it(
    'propagates a worker-side throw as a rejection carrying the message',
    async () => {
      const driver = new WorkerDriver()
      const run = driver.run([
        workerJob(() => {
          throw new Error('worker boom')
        }, null),
      ])
      await expect(run).rejects.toThrow('worker boom')
      await expect(run).rejects.toBeInstanceOf(Error)
    },
    WORKER_TEST_TIMEOUT,
  )

  it(
    'rejects a task that captures outer scope (closures cannot cross the thread boundary)',
    async () => {
      const captured = 5
      const driver = new WorkerDriver()
      // Referencing `captured` inside the worker is a ReferenceError there.
      const run = driver.run([workerJob(() => captured * 2, null)])
      await expect(run).rejects.toThrow(/captured is not defined|ReferenceError/)
    },
    WORKER_TEST_TIMEOUT,
  )

  it(
    'enforces a per-job timeout',
    async () => {
      const driver = new WorkerDriver({ timeoutMs: 50 })
      const run = driver.run([
        workerJob(
          () =>
            new Promise((resolve) => {
              setTimeout(resolve, 10_000)
            }),
          null,
        ),
      ])
      await expect(run).rejects.toThrow(/timed out after 50ms/)
    },
    WORKER_TEST_TIMEOUT,
  )
})

describe('WorkerDriver.defer', () => {
  it(
    'invoke() forces the deferred worker run and awaits completion',
    async () => {
      const driver = new WorkerDriver()
      const handle = driver.defer([workerJob((n: number) => n * 3, 4)])
      const settled = await handle.invoke()
      // Deferred results are discarded; invoke() resolves to void without throwing.
      expect(settled).toBeUndefined()
      await expect(handle.invoke()).resolves.toBeUndefined()
    },
    WORKER_TEST_TIMEOUT,
  )

  it(
    'swallows errors from deferred worker tasks',
    async () => {
      const driver = new WorkerDriver()
      const handle = driver.defer([
        workerJob(() => {
          throw new Error('deferred worker boom')
        }, null),
      ])
      await expect(handle.invoke()).resolves.toBeUndefined()
      await expect(handle.invoke()).resolves.toBeUndefined()
    },
    WORKER_TEST_TIMEOUT,
  )
})
