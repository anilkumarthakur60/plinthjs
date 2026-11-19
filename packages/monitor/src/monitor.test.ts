import { describe, expect, it } from 'vitest'

import { Monitor } from './monitor'
import {
  cacheInteraction,
  DEFAULT_SLOW_THRESHOLD,
  exceptionEntry,
  MonitorType,
  queueEntry,
  slowQuery,
  slowRequest,
  userRequest,
} from './recorders'
import { ArrayMonitorStore } from './store'

import type { MonitorEntry } from './entry'
import type { MonitorStore } from './store'

/** A {@link Monitor} wired to a fixed clock and a fresh array store, returning both for assertions. */
function makeMonitor(at = 1000, lazy = false): { monitor: Monitor; store: ArrayMonitorStore } {
  const store = new ArrayMonitorStore()
  const monitor = new Monitor({ store, now: () => at, lazy })
  return { monitor, store }
}

/** A store spy counting how many times {@link MonitorStore.record} is called, to prove batched writes. */
class CountingStore implements MonitorStore {
  readonly inner = new ArrayMonitorStore()
  recordCalls = 0
  lastBatchSize = 0

  record(entries: MonitorEntry[]): void {
    this.recordCalls += 1
    this.lastBatchSize = entries.length
    this.inner.record(entries)
  }

  entries(filter?: Parameters<MonitorStore['entries']>[0]): MonitorEntry[] {
    return this.inner.entries(filter)
  }

  aggregate(
    type: string,
    options: Parameters<MonitorStore['aggregate']>[1],
  ): ReturnType<MonitorStore['aggregate']> {
    return this.inner.aggregate(type, options)
  }

  prune(before: number): number {
    return this.inner.prune(before)
  }

  clear(): void {
    this.inner.clear()
  }
}

describe('Monitor.record', () => {
  it('stamps the clock instant and stores type/key/value/tags', () => {
    const { monitor } = makeMonitor(4242)
    const entry = monitor.record('slow_query', 'select 1', 12, ['db'])

    expect(entry).toEqual({
      type: 'slow_query',
      key: 'select 1',
      value: 12,
      timestamp: 4242,
      tags: ['db'],
    })
    expect(monitor.entries()).toHaveLength(1)
  })

  it('omits value and tags when not supplied and copies the tags array', () => {
    const { monitor } = makeMonitor()
    const tags = ['t']
    const withTags = monitor.record('exception', 'TypeError', undefined, tags)
    const bare = monitor.record('cache_hit', 'user:1')

    expect(bare).toStrictEqual({ type: 'cache_hit', key: 'user:1', timestamp: 1000 })
    // Mutating the caller's array must not affect the stored entry.
    tags.push('mutated')
    expect(withTags?.tags).toEqual(['t'])
  })
})

describe('Monitor.aggregate by key', () => {
  it('computes count/min/max grouped by key', () => {
    const { monitor } = makeMonitor()
    monitor.record('q', 'a', 10)
    monitor.record('q', 'a', 30)
    monitor.record('q', 'b', 50)

    const counts = monitor.aggregate('q', { aggregate: 'count' })
    expect(counts).toContainEqual({ key: 'a', value: 2, count: 2 })
    expect(counts).toContainEqual({ key: 'b', value: 1, count: 1 })

    const a = (agg: 'min' | 'max'): number =>
      monitor.aggregate('q', { aggregate: agg }).find((r) => r.key === 'a')!.value
    expect(a('min')).toBe(10)
    expect(a('max')).toBe(30)
  })

  it('computes sum/avg/p95 grouped by key', () => {
    const { monitor } = makeMonitor()
    for (const v of [10, 20, 30, 40]) monitor.record('q', 'a', v)

    const value = (agg: 'sum' | 'avg' | 'p95'): number =>
      monitor.aggregate('q', { aggregate: agg }).find((r) => r.key === 'a')!.value
    expect(value('sum')).toBe(100)
    expect(value('avg')).toBe(25)
    // Nearest-rank p95 over 4 sorted values picks the largest.
    expect(value('p95')).toBe(40)
  })

  it('computes the 95th percentile by nearest rank over a larger sample', () => {
    const { monitor } = makeMonitor()
    for (let i = 1; i <= 100; i++) monitor.record('q', 'a', i)

    const p95 = monitor.aggregate('q', { aggregate: 'p95' }).find((r) => r.key === 'a')!.value
    expect(p95).toBe(95)
    const max = monitor.aggregate('q', { aggregate: 'max' }).find((r) => r.key === 'a')!.value
    expect(max).toBe(100)
  })

  it('defaults to count when no aggregate is given', () => {
    const { monitor } = makeMonitor()
    monitor.record('hit', 'k')
    monitor.record('hit', 'k')

    const rows = monitor.aggregate('hit')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({ key: 'k', value: 2, count: 2 })
  })
})

describe('Monitor.aggregate period bucketing', () => {
  it('buckets entries into fixed windows aligned to the epoch', () => {
    const store = new ArrayMonitorStore()
    let clock = 0
    const monitor = new Monitor({ store, now: () => clock })

    clock = 1000 // window [0, 60_000)
    monitor.record('q', 'a', 5)
    clock = 59_000 // same window
    monitor.record('q', 'a', 15)
    clock = 61_000 // window [60_000, 120_000)
    monitor.record('q', 'a', 100)

    const rows = monitor.aggregate('q', { aggregate: 'sum', period: 60 })
    expect(rows).toHaveLength(2)
    expect(rows).toContainEqual({ key: 'a', value: 20, count: 2, bucket: 0 })
    expect(rows).toContainEqual({ key: 'a', value: 100, count: 1, bucket: 60_000 })
  })

  it('omits the bucket field entirely when no period is given', () => {
    const { monitor } = makeMonitor(1000)
    monitor.record('q', 'a', 5)

    const [row] = monitor.aggregate('q', { aggregate: 'sum' })
    expect(row).toBeDefined()
    expect(row && 'bucket' in row).toBe(false)
  })
})

describe('Monitor.aggregate top-N (orderBy + limit)', () => {
  it('orders rows by aggregated value descending by default and applies limit', () => {
    const { monitor } = makeMonitor()
    monitor.record('q', 'a', 10)
    monitor.record('q', 'b', 50)
    monitor.record('q', 'c', 30)

    const top2 = monitor.aggregate('q', { aggregate: 'max', orderBy: 'desc', limit: 2 })
    expect(top2.map((r) => r.key)).toEqual(['b', 'c'])
    expect(top2).toHaveLength(2)
  })

  it('orders ascending when orderBy is asc', () => {
    const { monitor } = makeMonitor()
    monitor.record('q', 'a', 10)
    monitor.record('q', 'b', 50)
    monitor.record('q', 'c', 30)

    const rows = monitor.aggregate('q', { aggregate: 'max', orderBy: 'asc' })
    expect(rows.map((r) => r.key)).toEqual(['a', 'c', 'b'])
    expect(rows.map((r) => r.value)).toEqual([10, 30, 50])
  })
})

describe('Monitor.values', () => {
  it('returns the recorded values of a type, skipping value-less entries', () => {
    const { monitor } = makeMonitor()
    monitor.record('q', 'a', 10)
    monitor.record('q', 'b', 20)
    monitor.record('q', 'c') // no value

    // Newest-first: c has no value (skipped), then b=20, then a=10.
    expect(monitor.values('q')).toEqual([20, 10])
    expect(monitor.values('other')).toEqual([])
  })
})

describe('Monitor buffering (flush / ingest / lazy)', () => {
  it('lazy mode buffers until flush, which writes the whole batch in one store call', () => {
    const store = new CountingStore()
    const monitor = new Monitor({ store, now: () => 1, lazy: true })

    monitor.record('q', 'a', 1)
    monitor.record('q', 'b', 2)
    expect(store.recordCalls).toBe(0) // nothing written yet
    expect(monitor.pending()).toBe(2)

    const flushed = monitor.flush()
    expect(flushed).toBe(2)
    expect(store.recordCalls).toBe(1) // single batched write
    expect(store.lastBatchSize).toBe(2)
  })

  it('eager mode flushes through on each record and ingest is an alias of flush', () => {
    const store = new CountingStore()
    const monitor = new Monitor({ store, now: () => 1 })

    monitor.record('q', 'a', 1)
    expect(store.recordCalls).toBe(1)
    expect(monitor.pending()).toBe(0)
    // Nothing buffered, so ingest is a no-op returning 0.
    expect(monitor.ingest()).toBe(0)
  })
})

describe('Monitor enable / disable', () => {
  it('disable halts recording and enable resumes it', () => {
    const { monitor } = makeMonitor()
    expect(monitor.recording()).toBe(true)

    monitor.disable()
    expect(monitor.recording()).toBe(false)
    expect(monitor.record('q', 'a', 1)).toBeUndefined()
    expect(monitor.entries()).toHaveLength(0)

    monitor.enable()
    expect(monitor.record('q', 'a', 1)).toBeDefined()
    expect(monitor.entries()).toHaveLength(1)
  })
})

describe('Monitor.filter gate', () => {
  it('rejects entries when a filter returns false', () => {
    const { monitor } = makeMonitor()
    monitor.filter((entry) => entry.key !== 'blocked')

    expect(monitor.record('q', 'blocked', 1)).toBeUndefined()
    expect(monitor.record('q', 'allowed', 1)).toBeDefined()
    expect(monitor.entries()).toHaveLength(1)
  })

  it('records only when every registered filter passes', () => {
    const { monitor } = makeMonitor()
    monitor.filter((entry) => (entry.value ?? 0) >= 10)
    monitor.filter((entry) => entry.type === 'q')

    expect(monitor.record('q', 'a', 5)).toBeUndefined() // fails first filter
    expect(monitor.record('other', 'a', 50)).toBeUndefined() // fails second filter
    expect(monitor.record('q', 'a', 50)).toBeDefined()
    expect(monitor.entries()).toHaveLength(1)
  })
})

describe('Monitor.prune (fixed clock)', () => {
  it('removes entries recorded strictly before the cutoff and returns the count', () => {
    const store = new ArrayMonitorStore()
    let clock = 100
    const monitor = new Monitor({ store, now: () => clock })

    monitor.record('q', 'a', 1) // timestamp 100
    clock = 200
    monitor.record('q', 'a', 2) // timestamp 200

    expect(monitor.prune(150)).toBe(1)
    expect(monitor.entries()).toHaveLength(1)
  })

  it('keeps entries recorded exactly at the cutoff', () => {
    const { monitor } = makeMonitor(500)
    monitor.record('q', 'a', 1)

    expect(monitor.prune(500)).toBe(0)
    expect(monitor.entries()).toHaveLength(1)
  })
})

describe('Monitor.clear', () => {
  it('discards buffered entries and empties the store', () => {
    const { monitor } = makeMonitor(1, true)
    monitor.record('q', 'a', 1) // buffered (lazy)
    monitor.clear()

    expect(monitor.pending()).toBe(0)
    expect(monitor.entries()).toHaveLength(0)
  })
})

describe('Monitor.entries filtering', () => {
  it('narrows by type and key', () => {
    const { monitor } = makeMonitor()
    monitor.record('q', 'a', 1)
    monitor.record('q', 'b', 2)
    monitor.record('r', 'a', 3)

    expect(monitor.entries({ type: 'q' })).toHaveLength(2)
    expect(monitor.entries({ type: 'q', key: 'a' })).toHaveLength(1)
  })

  it('narrows by tag and time window and honours limit (newest first)', () => {
    const store = new ArrayMonitorStore()
    let clock = 100
    const monitor = new Monitor({ store, now: () => clock })
    monitor.record('q', 'a', 1, ['x'])
    clock = 200
    monitor.record('q', 'b', 2, ['y'])
    clock = 300
    monitor.record('q', 'c', 3, ['x'])

    expect(monitor.entries({ tag: 'x' }).map((e) => e.key)).toEqual(['c', 'a'])
    expect(monitor.entries({ since: 200 }).map((e) => e.key)).toEqual(['c', 'b'])
    expect(monitor.entries({ limit: 1 })[0]?.key).toBe('c')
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
    // Default threshold is the Monitor 1s default.
    expect(slowQuery('select 1', DEFAULT_SLOW_THRESHOLD - 1)).toBeUndefined()
    expect(slowQuery('select 1', DEFAULT_SLOW_THRESHOLD)?.value).toBe(DEFAULT_SLOW_THRESHOLD)
  })

  it('slowRequest records only when over the threshold', () => {
    expect(slowRequest('GET /', 10, { threshold: 500 })).toBeUndefined()
    const drafted = slowRequest('GET /', 700, { threshold: 500 })
    expect(drafted).toEqual({ type: 'slow_request', key: 'GET /', value: 700 })
  })

  it('only over-threshold slow queries reach the store when ingested', () => {
    const { monitor } = makeMonitor()
    const below = slowQuery('select 1', 5, { threshold: 100 })
    const above = slowQuery('select 2', 250, { threshold: 100 })
    if (below) monitor.ingestDraft(below)
    if (above) monitor.ingestDraft(above)

    expect(monitor.entries({ type: MonitorType.SlowQuery })).toHaveLength(1)
    expect(monitor.entries({ type: MonitorType.SlowQuery })[0]?.key).toBe('select 2')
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

describe('ArrayMonitorStore', () => {
  it('records and returns entries most-recent-first', () => {
    const store = new ArrayMonitorStore()
    store.record([
      { type: 'q', key: 'a', value: 1, timestamp: 1 },
      { type: 'q', key: 'b', value: 2, timestamp: 2 },
    ])

    expect(store.entries().map((e) => e.key)).toEqual(['b', 'a'])
    expect(store.entries({ key: 'a' })).toHaveLength(1)
  })

  it('aggregates value-less entries with count but skips them in value folds', () => {
    const store = new ArrayMonitorStore()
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
    const store = new ArrayMonitorStore()
    store.record([{ type: 'q', key: 'a', value: 1, timestamp: 1 }])

    expect(store.prune(5)).toBe(1)
    store.record([{ type: 'q', key: 'a', value: 1, timestamp: 9 }])
    store.clear()
    expect(store.entries()).toHaveLength(0)
  })
})
