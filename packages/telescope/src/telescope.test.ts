import { describe, expect, it } from 'vitest'

import { ArrayEntryStore } from './store'
import { Telescope } from './telescope'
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

import type { IdGenerator } from './telescope'
import type { Watcher } from './watchers'

/** A deterministic id seam yielding `e1`, `e2`, … so recorded ids are predictable in assertions. */
function sequentialIds(prefix = 'e'): IdGenerator {
  let n = 0
  return () => {
    n += 1
    return `${prefix}${n}`
  }
}

/** A {@link Telescope} wired to a fixed clock and deterministic ids, returning both for assertions. */
function makeTelescope(at = 1000): { telescope: Telescope; store: ArrayEntryStore } {
  const store = new ArrayEntryStore()
  const telescope = new Telescope({ store, now: () => at, ids: sequentialIds() })
  return { telescope, store }
}

describe('Telescope.record + retrieval', () => {
  it('records an entry stamped with id, batch, type, content, tags, and clock instant', () => {
    const { telescope } = makeTelescope(4242)
    const entry = telescope.record('cache', { key: 'a' }, ['x'])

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
    const { telescope } = makeTelescope()
    const tags = ['t']
    const withTags = telescope.record('log', { msg: 'hi' }, tags)
    const noTags = telescope.record('log', { msg: 'bye' })

    expect(noTags?.tags).toEqual([])
    // Mutating the caller's array must not affect the stored entry.
    tags.push('mutated')
    expect(withTags?.tags).toEqual(['t'])
  })

  it('retrieves entries by type', () => {
    const { telescope } = makeTelescope()
    telescope.record('query', { sql: 'select 1' })
    telescope.record('cache', { key: 'k' })

    const queries = telescope.entries({ type: 'query' })
    expect(queries).toHaveLength(1)
    expect(queries[0]?.type).toBe('query')
  })

  it('retrieves entries by tag', () => {
    const { telescope } = makeTelescope()
    telescope.record('event', { name: 'a' }, ['important'])
    telescope.record('event', { name: 'b' }, ['trivial'])

    const tagged = telescope.entries({ tag: 'important' })
    expect(tagged).toHaveLength(1)
    expect(tagged[0]?.content['name']).toBe('a')
  })

  it('retrieves entries by batchId', () => {
    const { telescope } = makeTelescope()
    telescope.withBatch('batch-A', () => telescope.record('log', { n: 1 }))
    telescope.withBatch('batch-B', () => telescope.record('log', { n: 2 }))

    const inA = telescope.entries({ batchId: 'batch-A' })
    expect(inA).toHaveLength(1)
    expect(inA[0]?.content['n']).toBe(1)
  })

  it('returns entries most-recent-first and honours limit', () => {
    const { telescope } = makeTelescope()
    telescope.record('log', { n: 1 })
    telescope.record('log', { n: 2 })
    telescope.record('log', { n: 3 })

    const limited = telescope.entries({ limit: 2 })
    expect(limited).toHaveLength(2)
    expect(limited.map((entry) => entry.content['n'])).toEqual([3, 2])
  })
})

describe('Telescope.withBatch', () => {
  it('groups every entry recorded inside the callback under one batch id', () => {
    const { telescope } = makeTelescope()
    telescope.withBatch('req-1', () => {
      telescope.record('request', { uri: '/' })
      telescope.record('query', { sql: 'select 1' })
    })

    const batch = telescope.entries({ batchId: 'req-1' })
    expect(batch).toHaveLength(2)
    expect(batch.every((entry) => entry.batchId === 'req-1')).toBe(true)
  })

  it('restores the previous batch after the callback and reports the current batch', () => {
    const { telescope } = makeTelescope()
    expect(telescope.currentBatch()).toBe('default')

    const inside = telescope.withBatch('inner', () => telescope.currentBatch())
    expect(inside).toBe('inner')
    expect(telescope.currentBatch()).toBe('default')
  })

  it('restores the previous batch even when the callback throws', () => {
    const { telescope } = makeTelescope()
    expect(() =>
      telescope.withBatch('boom', () => {
        throw new Error('fail')
      }),
    ).toThrow('fail')
    expect(telescope.currentBatch()).toBe('default')
  })

  it('newBatch starts and activates a fresh generated batch id', () => {
    const store = new ArrayEntryStore()
    const telescope = new Telescope({
      store,
      now: () => 0,
      ids: sequentialIds(),
      batchIds: sequentialIds('b'),
    })

    const id = telescope.newBatch()
    expect(id).toBe('b1')
    expect(telescope.currentBatch()).toBe('b1')
    expect(telescope.record('log', {})?.batchId).toBe('b1')
  })
})

describe('Telescope.tag', () => {
  it('merges a global tagger callback tags onto every entry', () => {
    const { telescope } = makeTelescope()
    telescope.tag((entry) => [`type:${entry.type}`])
    const entry = telescope.record('query', { sql: 'select 1' }, ['own'])

    expect(entry?.tags).toContain('own')
    expect(entry?.tags).toContain('type:query')
  })

  it('de-duplicates merged tags and stacks multiple taggers', () => {
    const { telescope } = makeTelescope()
    telescope.tag(() => ['shared'])
    telescope.tag(() => ['shared', 'extra'])
    const entry = telescope.record('log', {}, ['shared'])

    expect(entry?.tags).toEqual(['shared', 'extra'])
    expect(telescope.tag(() => [])).toBe(telescope)
  })
})

describe('Telescope.filter', () => {
  it('prevents recording when a filter callback returns false', () => {
    const { telescope } = makeTelescope()
    telescope.filter((entry) => entry.type !== 'query')

    expect(telescope.record('query', { sql: 'select 1' })).toBeUndefined()
    expect(telescope.entries({ type: 'query' })).toHaveLength(0)
  })

  it('records when every filter passes and sees the merged tags', () => {
    const { telescope } = makeTelescope()
    telescope.tag(() => ['auto'])
    let seenTags: string[] = []
    telescope.filter((entry) => {
      seenTags = entry.tags
      return true
    })

    const entry = telescope.record('log', {}, ['own'])
    expect(entry).toBeDefined()
    expect(seenTags).toEqual(['own', 'auto'])
  })
})

describe('Telescope recording toggle', () => {
  it('stopRecording halts capture and recording() reflects the state', () => {
    const { telescope } = makeTelescope()
    expect(telescope.recording()).toBe(true)

    telescope.stopRecording()
    expect(telescope.recording()).toBe(false)
    expect(telescope.record('log', {})).toBeUndefined()
    expect(telescope.entries()).toHaveLength(0)
  })

  it('startRecording resumes capture after a stop', () => {
    const { telescope } = makeTelescope()
    telescope.stopRecording()
    telescope.record('log', { dropped: true })

    telescope.startRecording()
    const entry = telescope.record('log', { kept: true })
    expect(entry).toBeDefined()
    expect(telescope.entries()).toHaveLength(1)
  })

  it('withoutRecording suspends capture for the callback and restores the prior state', () => {
    const { telescope } = makeTelescope()
    const result = telescope.withoutRecording(() => {
      telescope.record('log', { dropped: true })
      return 'value'
    })

    expect(result).toBe('value')
    expect(telescope.recording()).toBe(true)
    expect(telescope.entries()).toHaveLength(0)
  })
})

describe('Telescope.prune (fixed clock)', () => {
  it('removes entries recorded strictly before the cutoff and returns the count', () => {
    const store = new ArrayEntryStore()
    let clock = 100
    const telescope = new Telescope({ store, now: () => clock, ids: sequentialIds() })

    telescope.record('log', { n: 1 }) // createdAt 100
    clock = 200
    telescope.record('log', { n: 2 }) // createdAt 200

    const removed = telescope.prune(150)
    expect(removed).toBe(1)
    expect(telescope.entries()).toHaveLength(1)
  })

  it('keeps entries recorded exactly at the cutoff', () => {
    const { telescope } = makeTelescope(500)
    telescope.record('log', {})

    expect(telescope.prune(500)).toBe(0)
    expect(telescope.entries()).toHaveLength(1)
  })
})

describe('Telescope.find', () => {
  it('finds a recorded entry by its id', () => {
    const { telescope } = makeTelescope()
    const recorded = telescope.record('cache', { key: 'a' })

    const found = telescope.find('e1')
    expect(found).toBeDefined()
    expect(found?.id).toBe(recorded?.id)
  })

  it('returns undefined for an unknown id', () => {
    const { telescope } = makeTelescope()
    telescope.record('cache', { key: 'a' })

    expect(telescope.find('missing')).toBeUndefined()
    expect(telescope.find('e1')).toBeDefined()
  })
})

describe('Telescope.clear', () => {
  it('removes every recorded entry', () => {
    const { telescope } = makeTelescope()
    telescope.record('log', {})
    telescope.record('log', {})

    telescope.clear()
    expect(telescope.entries()).toHaveLength(0)
    expect(telescope.find('e1')).toBeUndefined()
  })
})

describe('Telescope typed record helpers', () => {
  it('recordRequest builds a request entry and merges caller tags', () => {
    const { telescope } = makeTelescope()
    const entry = telescope.recordRequest({ method: 'GET', uri: '/users', status: 200 }, ['api'])

    expect(entry?.type).toBe('request')
    expect(entry?.tags).toEqual(['method:GET', 'status:200', 'api'])
  })

  it('recordQuery / recordException / recordEvent produce their entry types', () => {
    const { telescope } = makeTelescope()
    expect(telescope.recordQuery('select 1', [1], 5)?.type).toBe('query')
    expect(telescope.recordException(new Error('x'))?.type).toBe('exception')
    expect(telescope.recordEvent('user.created', { id: 1 })?.type).toBe('event')
  })

  it('recordJob / recordCache / recordMail / recordLog produce their entry types', () => {
    const { telescope } = makeTelescope()
    expect(telescope.recordJob({ name: 'SendMail' })?.type).toBe('job')
    expect(telescope.recordCache('hit', 'k')?.type).toBe('cache')
    expect(telescope.recordMail({ to: 'a@b.c' })?.type).toBe('mail')
    expect(telescope.recordLog('error', 'boom')?.type).toBe('log')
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
