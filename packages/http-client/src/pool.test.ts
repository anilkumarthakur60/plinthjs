import { describe, expect, it } from 'vitest'

import { Http } from './client'
import { FakeHttp } from './fake'
import { pool, poolValues } from './pool'

/** A thunk that rejects with a bare string (not an Error) to exercise the wrapping branch. */
const rejectWithString = (): Promise<number> =>
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- deliberately rejecting with a non-Error to test poolValues' Error wrapping
  Promise.reject('string failure')

/** A promise that resolves with `value` after `ms`, recording start/finish on the trackers. */
function deferred<T>(
  value: T,
  ms: number,
  onStart: () => void,
  onFinish: () => void,
): () => Promise<T> {
  return () =>
    new Promise<T>((resolve) => {
      onStart()
      setTimeout(() => {
        onFinish()
        resolve(value)
      }, ms)
    })
}

describe('pool — ordering and results', () => {
  it('returns settled results in the original order regardless of finish order', async () => {
    // Later items resolve sooner; results must still be ordered by input index.
    const requests = [
      () => new Promise<string>((r) => setTimeout(() => r('a'), 30)),
      () => new Promise<string>((r) => setTimeout(() => r('b'), 10)),
      () => new Promise<string>((r) => setTimeout(() => r('c'), 20)),
    ]
    const results = await pool(requests)
    expect(results.map((r) => (r.status === 'fulfilled' ? r.value : r.reason))).toEqual([
      'a',
      'b',
      'c',
    ])
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true)
  })

  it('captures a rejected request as a rejected result without failing the batch', async () => {
    const requests = [
      () => Promise.resolve('ok'),
      () => Promise.reject(new Error('boom')),
      () => Promise.resolve('done'),
    ]
    const results = await pool(requests)
    expect(results[0]).toEqual({ status: 'fulfilled', value: 'ok' })
    expect(results[1]?.status).toBe('rejected')
    expect((results[1] as { reason: Error }).reason.message).toBe('boom')
    expect(results[2]).toEqual({ status: 'fulfilled', value: 'done' })
  })

  it('returns an empty array for no requests', async () => {
    expect(await pool([])).toEqual([])
  })
})

describe('pool — concurrency limiting', () => {
  it('runs everything concurrently by default', async () => {
    let active = 0
    let peak = 0
    const make = (value: number): (() => Promise<number>) =>
      deferred(
        value,
        10,
        () => {
          active += 1
          peak = Math.max(peak, active)
        },
        () => {
          active -= 1
        },
      )
    await pool([make(1), make(2), make(3), make(4)])
    expect(peak).toBe(4)
  })

  it('never exceeds the configured concurrency limit', async () => {
    let active = 0
    let peak = 0
    const make = (value: number): (() => Promise<number>) =>
      deferred(
        value,
        10,
        () => {
          active += 1
          peak = Math.max(peak, active)
        },
        () => {
          active -= 1
        },
      )
    const results = await pool([make(1), make(2), make(3), make(4), make(5)], { concurrency: 2 })
    expect(peak).toBe(2)
    expect(results.map((r) => (r.status === 'fulfilled' ? r.value : null))).toEqual([1, 2, 3, 4, 5])
  })

  it('treats a concurrency below 1 as 1 (serial)', async () => {
    let active = 0
    let peak = 0
    const make = (value: number): (() => Promise<number>) =>
      deferred(
        value,
        5,
        () => {
          active += 1
          peak = Math.max(peak, active)
        },
        () => {
          active -= 1
        },
      )
    await pool([make(1), make(2), make(3)], { concurrency: 0 })
    expect(peak).toBe(1)
  })
})

describe('poolValues — fail-fast unwrapping', () => {
  it('resolves to the ordered values when all succeed', async () => {
    const values = await poolValues([
      () => Promise.resolve(1),
      () => Promise.resolve(2),
      () => Promise.resolve(3),
    ])
    expect(values).toEqual([1, 2, 3])
  })

  it('throws the first rejection reason', async () => {
    await expect(
      poolValues([() => Promise.resolve(1), () => Promise.reject(new Error('nope'))]),
    ).rejects.toThrow('nope')
  })

  it('wraps a non-Error rejection in an Error', async () => {
    await expect(poolValues([rejectWithString])).rejects.toThrow('string failure')
  })
})

describe('pool — with the HTTP client and fake', () => {
  it('dispatches multiple HTTP requests and returns ordered responses', async () => {
    const fake = new FakeHttp().handle((req) => ({ status: 200, body: { url: req.url } }))
    const client = Http({ fetch: fake.fetch })
    const results = await pool([
      () => client.get('https://x.test/1'),
      () => client.get('https://x.test/2'),
      () => client.get('https://x.test/3'),
    ])
    expect(results.map((r) => (r.status === 'fulfilled' ? r.value.status() : null))).toEqual([
      200, 200, 200,
    ])
    expect(
      results.map((r) => (r.status === 'fulfilled' ? r.value.json<{ url: string }>().url : null)),
    ).toEqual(['https://x.test/1', 'https://x.test/2', 'https://x.test/3'])
    expect(fake.count()).toBe(3)
  })

  it('returns HttpResponse values via poolValues with the fake', async () => {
    const fake = new FakeHttp().respond({ status: 201, body: 'created' })
    const client = Http({ fetch: fake.fetch })
    const responses = await poolValues([
      () => client.post('https://x.test/a', { n: 1 }),
      () => client.post('https://x.test/b', { n: 2 }),
    ])
    expect(responses.map((r) => r.status())).toEqual([201, 201])
    expect(responses.map((r) => r.body())).toEqual(['created', 'created'])
  })
})
