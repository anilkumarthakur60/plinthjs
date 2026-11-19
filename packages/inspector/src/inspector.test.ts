import { describe, expect, it } from 'vitest'

import { Inspector } from './inspector'
import { ArrayEntryStore } from './store'
import {
  cacheEntry,
  eventEntry,
  exceptionEntry,
  jobEntry,
  logEntry,
  mailEntry,
  queryEntry,
  registerWatcher,
  requestEntry,
} from './watchers'

import type { IdGenerator } from './inspector'
import type { Watcher } from './watchers'

/** A deterministic id seam yielding `e1`, `e2`, … so recorded ids are predictable in assertions. */
function sequentialIds(prefix = 'e'): IdGenerator {
  let n = 0
  return () => {
    n += 1
    return `${prefix}${n}`
  }
}

/** A {@link Inspector} wired to a fixed clock and deterministic ids, returning both for assertions. */
function makeInspector(at = 1000): { inspector: Inspector; store: ArrayEntryStore } {
  const store = new ArrayEntryStore()
  const inspector = new Inspector({ store, now: () => at, ids: sequentialIds() })
  return { inspector, store }
}

describe('Inspector.record + retrieval', () => {
  it('records an entry stamped with id, batch, type, content, tags, and clock instant', () => {
    const { inspector } = makeInspector(4242)
    const entry = inspector.record('cache', { key: 'a' }, ['x'])

    expect(entry).toMatchObject({
      id: 'e1',
      batchId: 'default',
      type: 'cache',
      content: { key: 'a' },
      createdAt: 4242,
    })
    expect(entry?.tags).toEqual(['x'])
  })

  it('defaults tags to an empty array and copies the supplied tags array', () => {
    const { inspector } = makeInspector()
    const tags = ['t']
    const withTags = inspector.record('log', { msg: 'hi' }, tags)
    const noTags = inspector.record('log', { msg: 'bye' })

    expect(noTags?.tags).toEqual([])
    // Mutating the caller's array must not affect the stored entry.
    tags.push('mutated')
    expect(withTags?.tags).toEqual(['t'])
  })

  it('retrieves entries by type', () => {
    const { inspector } = makeInspector()
    inspector.record('query', { sql: 'select 1' })
    inspector.record('cache', { key: 'k' })

    const queries = inspector.entries({ type: 'query' })
    expect(queries).toHaveLength(1)
    expect(queries[0]?.type).toBe('query')
  })

  it('retrieves entries by tag', () => {
    const { inspector } = makeInspector()
    inspector.record('event', { name: 'a' }, ['important'])
    inspector.record('event', { name: 'b' }, ['trivial'])

    const tagged = inspector.entries({ tag: 'important' })
    expect(tagged).toHaveLength(1)
    expect(tagged[0]?.content['name']).toBe('a')
  })

  it('retrieves entries by batchId', () => {
    const { inspector } = makeInspector()
    inspector.withBatch('batch-A', () => inspector.record('log', { n: 1 }))
    inspector.withBatch('batch-B', () => inspector.record('log', { n: 2 }))

    const inA = inspector.entries({ batchId: 'batch-A' })
    expect(inA).toHaveLength(1)
    expect(inA[0]?.content['n']).toBe(1)
  })

  it('returns entries most-recent-first and honours limit', () => {
    const { inspector } = makeInspector()
    inspector.record('log', { n: 1 })
    inspector.record('log', { n: 2 })
    inspector.record('log', { n: 3 })

    const limited = inspector.entries({ limit: 2 })
    expect(limited).toHaveLength(2)
    expect(limited.map((entry) => entry.content['n'])).toEqual([3, 2])
  })
})

describe('Inspector.withBatch', () => {
  it('groups every entry recorded inside the callback under one batch id', () => {
    const { inspector } = makeInspector()
    inspector.withBatch('req-1', () => {
      inspector.record('request', { uri: '/' })
      inspector.record('query', { sql: 'select 1' })
    })

    const batch = inspector.entries({ batchId: 'req-1' })
    expect(batch).toHaveLength(2)
    expect(batch.every((entry) => entry.batchId === 'req-1')).toBe(true)
  })

  it('restores the previous batch after the callback and reports the current batch', () => {
    const { inspector } = makeInspector()
    expect(inspector.currentBatch()).toBe('default')

    const inside = inspector.withBatch('inner', () => inspector.currentBatch())
    expect(inside).toBe('inner')
    expect(inspector.currentBatch()).toBe('default')
  })

  it('restores the previous batch even when the callback throws', () => {
    const { inspector } = makeInspector()
    expect(() =>
      inspector.withBatch('boom', () => {
        throw new Error('fail')
      }),
    ).toThrow('fail')
    expect(inspector.currentBatch()).toBe('default')
  })

  it('newBatch starts and activates a fresh generated batch id', () => {
    const store = new ArrayEntryStore()
    const inspector = new Inspector({
      store,
      now: () => 0,
      ids: sequentialIds(),
      batchIds: sequentialIds('b'),
    })

    const id = inspector.newBatch()
    expect(id).toBe('b1')
    expect(inspector.currentBatch()).toBe('b1')
    expect(inspector.record('log', {})?.batchId).toBe('b1')
  })
})

describe('Inspector.tag', () => {
  it('merges a global tagger callback tags onto every entry', () => {
    const { inspector } = makeInspector()
    inspector.tag((entry) => [`type:${entry.type}`])
    const entry = inspector.record('query', { sql: 'select 1' }, ['own'])

    expect(entry?.tags).toContain('own')
    expect(entry?.tags).toContain('type:query')
  })

  it('de-duplicates merged tags and stacks multiple taggers', () => {
    const { inspector } = makeInspector()
    inspector.tag(() => ['shared'])
    inspector.tag(() => ['shared', 'extra'])
    const entry = inspector.record('log', {}, ['shared'])

    expect(entry?.tags).toEqual(['shared', 'extra'])
    expect(inspector.tag(() => [])).toBe(inspector)
  })
})

describe('Inspector.filter', () => {
  it('prevents recording when a filter callback returns false', () => {
    const { inspector } = makeInspector()
    inspector.filter((entry) => entry.type !== 'query')

    expect(inspector.record('query', { sql: 'select 1' })).toBeUndefined()
    expect(inspector.entries({ type: 'query' })).toHaveLength(0)
  })

  it('records when every filter passes and sees the merged tags', () => {
    const { inspector } = makeInspector()
    inspector.tag(() => ['auto'])
    let seenTags: string[] = []
    inspector.filter((entry) => {
      seenTags = entry.tags
      return true
    })

    const entry = inspector.record('log', {}, ['own'])
    expect(entry).toBeDefined()
    expect(seenTags).toEqual(['own', 'auto'])
  })
})

describe('Inspector recording toggle', () => {
  it('stopRecording halts capture and recording() reflects the state', () => {
    const { inspector } = makeInspector()
    expect(inspector.recording()).toBe(true)

    inspector.stopRecording()
    expect(inspector.recording()).toBe(false)
    expect(inspector.record('log', {})).toBeUndefined()
    expect(inspector.entries()).toHaveLength(0)
  })

  it('startRecording resumes capture after a stop', () => {
    const { inspector } = makeInspector()
    inspector.stopRecording()
    inspector.record('log', { dropped: true })

    inspector.startRecording()
    const entry = inspector.record('log', { kept: true })
    expect(entry).toBeDefined()
    expect(inspector.entries()).toHaveLength(1)
  })

  it('withoutRecording suspends capture for the callback and restores the prior state', () => {
    const { inspector } = makeInspector()
    const result = inspector.withoutRecording(() => {
      inspector.record('log', { dropped: true })
      return 'value'
    })

    expect(result).toBe('value')
    expect(inspector.recording()).toBe(true)
    expect(inspector.entries()).toHaveLength(0)
  })
})

describe('Inspector.prune (fixed clock)', () => {
  it('removes entries recorded strictly before the cutoff and returns the count', () => {
    const store = new ArrayEntryStore()
    let clock = 100
    const inspector = new Inspector({ store, now: () => clock, ids: sequentialIds() })

    inspector.record('log', { n: 1 }) // createdAt 100
    clock = 200
    inspector.record('log', { n: 2 }) // createdAt 200

    const removed = inspector.prune(150)
    expect(removed).toBe(1)
    expect(inspector.entries()).toHaveLength(1)
  })

  it('keeps entries recorded exactly at the cutoff', () => {
    const { inspector } = makeInspector(500)
    inspector.record('log', {})

    expect(inspector.prune(500)).toBe(0)
    expect(inspector.entries()).toHaveLength(1)
  })
})

describe('Inspector.find', () => {
  it('finds a recorded entry by its id', () => {
    const { inspector } = makeInspector()
    const recorded = inspector.record('cache', { key: 'a' })

    const found = inspector.find('e1')
    expect(found).toBeDefined()
    expect(found?.id).toBe(recorded?.id)
  })

  it('returns undefined for an unknown id', () => {
    const { inspector } = makeInspector()
    inspector.record('cache', { key: 'a' })

    expect(inspector.find('missing')).toBeUndefined()
    expect(inspector.find('e1')).toBeDefined()
  })
})

describe('Inspector.clear', () => {
  it('removes every recorded entry', () => {
    const { inspector } = makeInspector()
    inspector.record('log', {})
    inspector.record('log', {})

    inspector.clear()
    expect(inspector.entries()).toHaveLength(0)
    expect(inspector.find('e1')).toBeUndefined()
  })
})

describe('Inspector typed record helpers', () => {
  it('recordRequest builds a request entry and merges caller tags', () => {
    const { inspector } = makeInspector()
    const entry = inspector.recordRequest({ method: 'GET', uri: '/users', status: 200 }, ['api'])

    expect(entry?.type).toBe('request')
    expect(entry?.tags).toEqual(['method:GET', 'status:200', 'api'])
  })

  it('recordQuery / recordException / recordEvent produce their entry types', () => {
    const { inspector } = makeInspector()
    expect(inspector.recordQuery('select 1', [1], 5)?.type).toBe('query')
    expect(inspector.recordException(new Error('x'))?.type).toBe('exception')
    expect(inspector.recordEvent('user.created', { id: 1 })?.type).toBe('event')
  })

  it('recordJob / recordCache / recordMail / recordLog produce their entry types', () => {
    const { inspector } = makeInspector()
    expect(inspector.recordJob({ name: 'SendMail' })?.type).toBe('job')
    expect(inspector.recordCache('hit', 'k')?.type).toBe('cache')
    expect(inspector.recordMail({ to: 'a@b.c' })?.type).toBe('mail')
    expect(inspector.recordLog('error', 'boom')?.type).toBe('log')
  })
})

describe('ArrayEntryStore', () => {
  it('stores and returns entries most-recent-first', () => {
    const store = new ArrayEntryStore()
    store.store([
      { id: '1', batchId: 'b', type: 'log', content: {}, tags: [], createdAt: 1 },
      { id: '2', batchId: 'b', type: 'log', content: {}, tags: [], createdAt: 2 },
    ])

    const all = store.get()
    expect(all.map((entry) => entry.id)).toEqual(['2', '1'])
    expect(store.find('1')?.createdAt).toBe(1)
  })

  it('clear empties the store and prune reports removals', () => {
    const store = new ArrayEntryStore()
    store.store([{ id: '1', batchId: 'b', type: 'log', content: {}, tags: [], createdAt: 1 }])

    expect(store.prune(5)).toBe(1)
    store.store([{ id: '2', batchId: 'b', type: 'log', content: {}, tags: [], createdAt: 9 }])
    store.clear()
    expect(store.get()).toHaveLength(0)
  })
})

describe('watcher entry builders', () => {
  it('requestEntry produces a request type with method/status content and tags', () => {
    const draft = requestEntry({ method: 'POST', uri: '/login', status: 302, durationMs: 12 })

    expect(draft.type).toBe('request')
    expect(draft.content).toMatchObject({ method: 'POST', uri: '/login', status: 302 })
    expect(draft.tags).toEqual(['method:POST', 'status:302'])
  })

  it('queryEntry tags slow queries past the threshold and records timing', () => {
    const fast = queryEntry('select 1', [], 5)
    const slow = queryEntry('select 1', [], 250)

    expect(fast.tags).toEqual([])
    expect(fast.content).toMatchObject({ sql: 'select 1', timeMs: 5, slow: false })
    expect(slow.tags).toEqual(['slow'])
    expect(slow.content['slow']).toBe(true)
  })

  it('exceptionEntry captures class/message/stack and tags by class', () => {
    const error = new TypeError('bad value')
    const draft = exceptionEntry(error)

    expect(draft.type).toBe('exception')
    expect(draft.content).toMatchObject({ class: 'TypeError', message: 'bad value' })
    expect(draft.tags).toEqual(['TypeError'])
  })

  it('eventEntry / cacheEntry / jobEntry / mailEntry / logEntry shape content and tags', () => {
    expect(eventEntry('order.placed', { id: 7 }).tags).toEqual(['order.placed'])
    expect(cacheEntry('hit', 'user:1').tags).toEqual(['action:hit', 'key:user:1'])
    expect(jobEntry({ name: 'SendMail', status: 'processed', queue: 'mail' }).tags).toEqual([
      'SendMail',
      'status:processed',
      'queue:mail',
    ])
    expect(mailEntry({ to: ['a@b.c', 'd@e.f'] }).tags).toEqual(['to:a@b.c', 'to:d@e.f'])
    expect(logEntry('warning', 'careful').tags).toEqual(['level:warning'])
  })
})

describe('registerWatcher', () => {
  it('invokes the watcher register hook with the given context and returns the watcher', () => {
    let received: string | undefined
    const watcher: Watcher<string> = {
      name: 'demo',
      register(context) {
        received = context
      },
    }

    const returned = registerWatcher(watcher, 'ctx')
    expect(received).toBe('ctx')
    expect(returned).toBe(watcher)
  })
})

describe('async batches and ids', () => {
  it('withBatch follows async work past the first await and isolates concurrent batches', async () => {
    const store = new ArrayEntryStore()
    const inspector = new Inspector({ store })
    const run = (batch: string, delay: number): Promise<void> =>
      inspector.withBatch(batch, async () => {
        inspector.record('log', { batch, at: 'before' })
        await new Promise((resolve) => setTimeout(resolve, delay))
        inspector.record('log', { batch, at: 'after' })
      })
    await Promise.all([run('a', 5), run('b', 1)])
    for (const entry of store.get()) {
      expect(entry.batchId).toBe(entry.content['batch'])
    }
    expect(store.get()).toHaveLength(4)
    expect(inspector.currentBatch()).toBe('default')
  })

  it('newBatch can be ended', () => {
    const inspector = new Inspector({ batchIds: () => 'b-1' })
    expect(inspector.newBatch()).toBe('b-1')
    expect(inspector.currentBatch()).toBe('b-1')
    inspector.endBatch()
    expect(inspector.currentBatch()).toBe('default')
  })

  it('default ids are unique and not a per-process counter', () => {
    const a = new Inspector().record('log', {})!
    const b = new Inspector().record('log', {})!
    expect(a.id).not.toBe(b.id)
    expect(a.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('batch ids do not reuse the entry id generator state when only ids is given', () => {
    let n = 0
    const inspector = new Inspector({ ids: () => `e${String(++n)}` })
    const batch = inspector.newBatch()
    inspector.record('log', {})
    expect(n).toBe(1)
    expect(batch).not.toMatch(/^e\d+$/)
  })
})

describe('recordQuery slow threshold', () => {
  it('uses the per-call slowMs, then the constructor default, then 100', () => {
    const inspector = new Inspector({ slowQueryMs: 500 })
    expect(inspector.recordQuery('select 1', [], 200)?.tags).toEqual([])
    expect(inspector.recordQuery('select 1', [], 200, undefined, 50)?.tags).toEqual(['slow'])
    expect(new Inspector().recordQuery('select 1', [], 100)?.tags).toEqual(['slow'])
  })
})
