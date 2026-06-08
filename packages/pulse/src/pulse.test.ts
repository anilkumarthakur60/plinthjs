import { describe, expect, it } from 'vitest'

import { Pulse } from './pulse'
import {
  cacheInteraction,
  DEFAULT_SLOW_THRESHOLD,
  exceptionEntry,
  PulseType,
  queueEntry,
  slowQuery,
  slowRequest,
  userRequest,
} from './recorders'
import { ArrayPulseStore } from './store'

import type { PulseEntry } from './entry'
import type { PulseStore } from './store'

/** A {@link Pulse} wired to a fixed clock and a fresh array store, returning both for assertions. */
function makePulse(at = 1000, lazy = false): { pulse: Pulse; store: ArrayPulseStore } {
  const store = new ArrayPulseStore()
  const pulse = new Pulse({ store, now: () => at, lazy })
  return { pulse, store }
}

/** A store spy counting how many times {@link PulseStore.record} is called, to prove batched writes. */
class CountingStore implements PulseStore {
  readonly inner = new ArrayPulseStore()
  recordCalls = 0
  lastBatchSize = 0

  record(entries: PulseEntry[]): void {
    this.recordCalls += 1
    this.lastBatchSize = entries.length
    this.inner.record(entries)
  }

  entries(filter?: Parameters<PulseStore['entries']>[0]): PulseEntry[] {
    return this.inner.entries(filter)
  }

  aggregate(
    type: string,
    options: Parameters<PulseStore['aggregate']>[1],
  ): ReturnType<PulseStore['aggregate']> {
    return this.inner.aggregate(type, options)
  }

  prune(before: number): number {
    return this.inner.prune(before)
  }

  clear(): void {
    this.inner.clear()
  }
}

describe('Pulse.record', () => {
  it('stamps the clock instant and stores type/key/value/tags', () => {
    const { pulse } = makePulse(4242)
    const entry = pulse.record('slow_query', 'select 1', 12, ['db'])

    expect(entry).toEqual({
      type: 'slow_query',
      key: 'select 1',
      value: 12,
      timestamp: 4242,
      tags: ['db'],
    })
    expect(pulse.entries()).toHaveLength(1)
  })

  it('omits value and tags when not supplied and copies the tags array', () => {
    const { pulse } = makePulse()
    const tags = ['t']
    const withTags = pulse.record('exception', 'TypeError', undefined, tags)
    const bare = pulse.record('cache_hit', 'user:1')

    expect(bare).toStrictEqual({ type: 'cache_hit', key: 'user:1', timestamp: 1000 })
    // Mutating the caller's array must not affect the stored entry.
    tags.push('mutated')
    expect(withTags?.tags).toEqual(['t'])
  })
})

describe('Pulse.aggregate by key', () => {
  it('computes count/min/max grouped by key', () => {
    const { pulse } = makePulse()
    pulse.record('q', 'a', 10)
    pulse.record('q', 'a', 30)
    pulse.record('q', 'b', 50)

    const counts = pulse.aggregate('q', { aggregate: 'count' })
    expect(counts).toContainEqual({ key: 'a', value: 2, count: 2 })
    expect(counts).toContainEqual({ key: 'b', value: 1, count: 1 })

    const a = (agg: 'min' | 'max'): number =>
      pulse.aggregate('q', { aggregate: agg }).find((r) => r.key === 'a')!.value
    expect(a('min')).toBe(10)
    expect(a('max')).toBe(30)
  })

  it('computes sum/avg/p95 grouped by key', () => {
    const { pulse } = makePulse()
    for (const v of [10, 20, 30, 40]) pulse.record('q', 'a', v)

    const value = (agg: 'sum' | 'avg' | 'p95'): number =>
      pulse.aggregate('q', { aggregate: agg }).find((r) => r.key === 'a')!.value
    expect(value('sum')).toBe(100)
    expect(value('avg')).toBe(25)
    // Nearest-rank p95 over 4 sorted values picks the largest.
    expect(value('p95')).toBe(40)
  })

  it('computes the 95th percentile by nearest rank over a larger sample', () => {
    const { pulse } = makePulse()
    for (let i = 1; i <= 100; i++) pulse.record('q', 'a', i)

    const p95 = pulse.aggregate('q', { aggregate: 'p95' }).find((r) => r.key === 'a')!.value
    expect(p95).toBe(95)
    const max = pulse.aggregate('q', { aggregate: 'max' }).find((r) => r.key === 'a')!.value
    expect(max).toBe(100)
  })

  it('defaults to count when no aggregate is given', () => {
    const { pulse } = makePulse()
    pulse.record('hit', 'k')
    pulse.record('hit', 'k')

    const rows = pulse.aggregate('hit')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({ key: 'k', value: 2, count: 2 })
  })
})

describe('Pulse.aggregate period bucketing', () => {
  it('buckets entries into fixed windows aligned to the epoch', () => {
    const store = new ArrayPulseStore()
    let clock = 0
    const pulse = new Pulse({ store, now: () => clock })

    clock = 1000 // window [0, 60_000)
    pulse.record('q', 'a', 5)
    clock = 59_000 // same window
    pulse.record('q', 'a', 15)
    clock = 61_000 // window [60_000, 120_000)
    pulse.record('q', 'a', 100)

    const rows = pulse.aggregate('q', { aggregate: 'sum', period: 60 })
    expect(rows).toHaveLength(2)
    expect(rows).toContainEqual({ key: 'a', value: 20, count: 2, bucket: 0 })
    expect(rows).toContainEqual({ key: 'a', value: 100, count: 1, bucket: 60_000 })
  })

  it('omits the bucket field entirely when no period is given', () => {
    const { pulse } = makePulse(1000)
    pulse.record('q', 'a', 5)

    const [row] = pulse.aggregate('q', { aggregate: 'sum' })
    expect(row).toBeDefined()
    expect(row && 'bucket' in row).toBe(false)
  })
})

describe('Pulse.aggregate top-N (orderBy + limit)', () => {
  it('orders rows by aggregated value descending by default and applies limit', () => {
    const { pulse } = makePulse()
    pulse.record('q', 'a', 10)
    pulse.record('q', 'b', 50)
    pulse.record('q', 'c', 30)

    const top2 = pulse.aggregate('q', { aggregate: 'max', orderBy: 'desc', limit: 2 })
    expect(top2.map((r) => r.key)).toEqual(['b', 'c'])
    expect(top2).toHaveLength(2)
  })

  it('orders ascending when orderBy is asc', () => {
    const { pulse } = makePulse()
    pulse.record('q', 'a', 10)
    pulse.record('q', 'b', 50)
    pulse.record('q', 'c', 30)

    const rows = pulse.aggregate('q', { aggregate: 'max', orderBy: 'asc' })
    expect(rows.map((r) => r.key)).toEqual(['a', 'c', 'b'])
    expect(rows.map((r) => r.value)).toEqual([10, 30, 50])
  })
})

describe('Pulse.values', () => {
  it('returns the recorded values of a type, skipping value-less entries', () => {
    const { pulse } = makePulse()
    pulse.record('q', 'a', 10)
    pulse.record('q', 'b', 20)
    pulse.record('q', 'c') // no value

    // Newest-first: c has no value (skipped), then b=20, then a=10.
    expect(pulse.values('q')).toEqual([20, 10])
    expect(pulse.values('other')).toEqual([])
  })
})

describe('Pulse buffering (flush / ingest / lazy)', () => {
  it('lazy mode buffers until flush, which writes the whole batch in one store call', () => {
    const store = new CountingStore()
    const pulse = new Pulse({ store, now: () => 1, lazy: true })

    pulse.record('q', 'a', 1)
    pulse.record('q', 'b', 2)
    expect(store.recordCalls).toBe(0) // nothing written yet
    expect(pulse.pending()).toBe(2)

    const flushed = pulse.flush()
    expect(flushed).toBe(2)
    expect(store.recordCalls).toBe(1) // single batched write
    expect(store.lastBatchSize).toBe(2)
  })

  it('eager mode flushes through on each record and ingest is an alias of flush', () => {
    const store = new CountingStore()
    const pulse = new Pulse({ store, now: () => 1 })

    pulse.record('q', 'a', 1)
    expect(store.recordCalls).toBe(1)
    expect(pulse.pending()).toBe(0)
    // Nothing buffered, so ingest is a no-op returning 0.
    expect(pulse.ingest()).toBe(0)
  })
})

describe('Pulse enable / disable', () => {
  it('disable halts recording and enable resumes it', () => {
    const { pulse } = makePulse()
    expect(pulse.recording()).toBe(true)

    pulse.disable()
    expect(pulse.recording()).toBe(false)
    expect(pulse.record('q', 'a', 1)).toBeUndefined()
    expect(pulse.entries()).toHaveLength(0)

    pulse.enable()
    expect(pulse.record('q', 'a', 1)).toBeDefined()
    expect(pulse.entries()).toHaveLength(1)
  })
})

describe('Pulse.filter gate', () => {
  it('rejects entries when a filter returns false', () => {
    const { pulse } = makePulse()
    pulse.filter((entry) => entry.key !== 'blocked')

    expect(pulse.record('q', 'blocked', 1)).toBeUndefined()
    expect(pulse.record('q', 'allowed', 1)).toBeDefined()
    expect(pulse.entries()).toHaveLength(1)
  })

  it('records only when every registered filter passes', () => {
    const { pulse } = makePulse()
    pulse.filter((entry) => (entry.value ?? 0) >= 10)
    pulse.filter((entry) => entry.type === 'q')

    expect(pulse.record('q', 'a', 5)).toBeUndefined() // fails first filter
    expect(pulse.record('other', 'a', 50)).toBeUndefined() // fails second filter
    expect(pulse.record('q', 'a', 50)).toBeDefined()
    expect(pulse.entries()).toHaveLength(1)
  })
})

describe('Pulse.prune (fixed clock)', () => {
  it('removes entries recorded strictly before the cutoff and returns the count', () => {
    const store = new ArrayPulseStore()
    let clock = 100
    const pulse = new Pulse({ store, now: () => clock })

    pulse.record('q', 'a', 1) // timestamp 100
    clock = 200
    pulse.record('q', 'a', 2) // timestamp 200

    expect(pulse.prune(150)).toBe(1)
    expect(pulse.entries()).toHaveLength(1)
  })

  it('keeps entries recorded exactly at the cutoff', () => {
    const { pulse } = makePulse(500)
    pulse.record('q', 'a', 1)

    expect(pulse.prune(500)).toBe(0)
    expect(pulse.entries()).toHaveLength(1)
  })
})

describe('Pulse.clear', () => {
  it('discards buffered entries and empties the store', () => {
    const { pulse } = makePulse(1, true)
    pulse.record('q', 'a', 1) // buffered (lazy)
    pulse.clear()

    expect(pulse.pending()).toBe(0)
    expect(pulse.entries()).toHaveLength(0)
  })
})

describe('Pulse.entries filtering', () => {
  it('narrows by type and key', () => {
    const { pulse } = makePulse()
    pulse.record('q', 'a', 1)
    pulse.record('q', 'b', 2)
    pulse.record('r', 'a', 3)

    expect(pulse.entries({ type: 'q' })).toHaveLength(2)
    expect(pulse.entries({ type: 'q', key: 'a' })).toHaveLength(1)
  })

  it('narrows by tag and time window and honours limit (newest first)', () => {
    const store = new ArrayPulseStore()
    let clock = 100
    const pulse = new Pulse({ store, now: () => clock })
    pulse.record('q', 'a', 1, ['x'])
    clock = 200
    pulse.record('q', 'b', 2, ['y'])
    clock = 300
    pulse.record('q', 'c', 3, ['x'])

    expect(pulse.entries({ tag: 'x' }).map((e) => e.key)).toEqual(['c', 'a'])
    expect(pulse.entries({ since: 200 }).map((e) => e.key)).toEqual(['c', 'b'])
    expect(pulse.entries({ limit: 1 })[0]?.key).toBe('c')
  })
})

describe('recorder thresholds', () => {
  it('slowQuery records only when the duration reaches the threshold', () => {
    expect(slowQuery('select 1', 50, { threshold: 100 })).toBeUndefined()
    expect(slowQuery('select 1', 100, { threshold: 100 })).toEqual({
      type: 'slow_query',
      key: 'select 1',
      value: 100,
    })
    // Default threshold is the Pulse 1s default.
    expect(slowQuery('select 1', DEFAULT_SLOW_THRESHOLD - 1)).toBeUndefined()
    expect(slowQuery('select 1', DEFAULT_SLOW_THRESHOLD)?.value).toBe(DEFAULT_SLOW_THRESHOLD)
  })

  it('slowRequest records only when over the threshold', () => {
    expect(slowRequest('GET /', 10, { threshold: 500 })).toBeUndefined()
    const drafted = slowRequest('GET /', 700, { threshold: 500 })
    expect(drafted).toEqual({ type: 'slow_request', key: 'GET /', value: 700 })
  })

  it('only over-threshold slow queries reach the store when ingested', () => {
    const { pulse } = makePulse()
    const below = slowQuery('select 1', 5, { threshold: 100 })
    const above = slowQuery('select 2', 250, { threshold: 100 })
    if (below) pulse.ingestDraft(below)
    if (above) pulse.ingestDraft(above)

    expect(pulse.entries({ type: PulseType.SlowQuery })).toHaveLength(1)
    expect(pulse.entries({ type: PulseType.SlowQuery })[0]?.key).toBe('select 2')
  })
})

describe('recorder entry builders', () => {
  it('exceptionEntry keys by class and tags by class, carrying no value', () => {
    const draft = exceptionEntry(new TypeError('bad'))
    expect(draft).toEqual({ type: 'exception', key: 'TypeError', tags: ['TypeError'] })
    expect(draft.value).toBeUndefined()
  })

  it('cacheInteraction picks hit vs miss type', () => {
    expect(cacheInteraction('user:1', true)).toEqual({ type: 'cache_hit', key: 'user:1' })
    expect(cacheInteraction('user:1', false)).toEqual({ type: 'cache_miss', key: 'user:1' })
  })

  it('userRequest stringifies the user id; queueEntry carries the duration', () => {
    expect(userRequest(42)).toEqual({ type: 'user_request', key: '42' })
    expect(userRequest('u1')).toEqual({ type: 'user_request', key: 'u1' })
    expect(queueEntry('emails', 250)).toEqual({ type: 'queue', key: 'emails', value: 250 })
  })
})

describe('ArrayPulseStore', () => {
  it('records and returns entries most-recent-first', () => {
    const store = new ArrayPulseStore()
    store.record([
      { type: 'q', key: 'a', value: 1, timestamp: 1 },
      { type: 'q', key: 'b', value: 2, timestamp: 2 },
    ])

    expect(store.entries().map((e) => e.key)).toEqual(['b', 'a'])
    expect(store.entries({ key: 'a' })).toHaveLength(1)
  })

  it('aggregates value-less entries with count but skips them in value folds', () => {
    const store = new ArrayPulseStore()
    store.record([
      { type: 'hit', key: 'k', timestamp: 1 },
      { type: 'hit', key: 'k', timestamp: 2 },
    ])

    expect(store.aggregate('hit', { aggregate: 'count' })).toEqual([
      { key: 'k', value: 2, count: 2 },
    ])
    // No values present, so a value fold yields 0 but the count still reflects both entries.
    expect(store.aggregate('hit', { aggregate: 'sum' })).toEqual([{ key: 'k', value: 0, count: 2 }])
  })

  it('clear empties the store and prune reports removals', () => {
    const store = new ArrayPulseStore()
    store.record([{ type: 'q', key: 'a', value: 1, timestamp: 1 }])

    expect(store.prune(5)).toBe(1)
    store.record([{ type: 'q', key: 'a', value: 1, timestamp: 9 }])
    store.clear()
    expect(store.entries()).toHaveLength(0)
  })
})
