import { describe, expect, it } from 'vitest'

import { Context } from './context'
import { ArrayHandler, LineFormatter } from './handler'
import { Logger } from './logger'
import { LogManager } from './manager'

describe('Context — visible data', () => {
  it('add/get/has round-trips a single key', () => {
    const ctx = new Context()
    ctx.add('requestId', 'r-1')
    expect(ctx.get('requestId')).toBe('r-1')
    expect(ctx.has('requestId')).toBe(true)
    expect(ctx.missing('requestId')).toBe(false)
  })

  it('add accepts a record and merges with later keys winning', () => {
    const ctx = new Context()
    ctx.add({ a: 1, b: 2 }).add({ b: 3 })
    expect(ctx.all()).toEqual({ a: 1, b: 3 })
  })

  it('get returns undefined and has is false for an absent key', () => {
    const ctx = new Context()
    expect(ctx.get('nope')).toBeUndefined()
    expect(ctx.has('nope')).toBe(false)
    expect(ctx.missing('nope')).toBe(true)
  })

  it('all returns a snapshot copy, not the live bag', () => {
    const ctx = new Context().add('a', 1)
    const snapshot = ctx.all()
    snapshot['b'] = 2
    expect(ctx.has('b')).toBe(false)
  })

  it('only picks just the requested keys and omits absent ones', () => {
    const ctx = new Context().add({ a: 1, b: 2, c: 3 })
    expect(ctx.only(['a', 'c', 'missing'])).toEqual({ a: 1, c: 3 })
  })

  it('forget drops one key or a list of keys', () => {
    const ctx = new Context().add({ a: 1, b: 2, c: 3 })
    ctx.forget('a')
    expect(ctx.all()).toEqual({ b: 2, c: 3 })
    ctx.forget(['b', 'c'])
    expect(ctx.all()).toEqual({})
  })
})

describe('Context — hidden data', () => {
  it('hidden values live in their own compartment', () => {
    const ctx = new Context()
    ctx.addHidden('token', 'secret')
    expect(ctx.getHidden('token')).toBe('secret')
    expect(ctx.hasHidden('token')).toBe(true)
    expect(ctx.get('token')).toBeUndefined()
    expect(ctx.has('token')).toBe(false)
    expect(ctx.all()).toEqual({})
    expect(ctx.allHidden()).toEqual({ token: 'secret' })
  })

  it('addHidden accepts a record; onlyHidden and forgetHidden mirror the visible API', () => {
    const ctx = new Context().addHidden({ a: 1, b: 2, c: 3 })
    expect(ctx.onlyHidden(['a', 'missing'])).toEqual({ a: 1 })
    ctx.forgetHidden(['a', 'b'])
    expect(ctx.allHidden()).toEqual({ c: 3 })
  })
})

describe('Context — stacks, when, flush', () => {
  it('push creates a stack and appends across calls', () => {
    const ctx = new Context()
    ctx.push('breadcrumbs', 'first').push('breadcrumbs', 'second', 'third')
    expect(ctx.get('breadcrumbs')).toEqual(['first', 'second', 'third'])
  })

  it('push throws when the key holds a non-array value', () => {
    const ctx = new Context().add('scalar', 1)
    expect(() => ctx.push('scalar', 'x')).toThrowError(
      'Unable to push value onto context stack for key [scalar].',
    )
  })

  it('pushHidden stacks into the hidden compartment with the same guard', () => {
    const ctx = new Context()
    ctx.pushHidden('trace', 'a').pushHidden('trace', 'b')
    expect(ctx.getHidden('trace')).toEqual(['a', 'b'])
    ctx.addHidden('scalar', true)
    expect(() => ctx.pushHidden('scalar', 'x')).toThrowError(
      'Unable to push value onto hidden context stack for key [scalar].',
    )
  })

  it('when runs the callback only for a true condition and supports an otherwise branch', () => {
    const ctx = new Context()
    ctx.when(
      true,
      (c) => c.add('whenTrue', 1),
      (c) => c.add('whenTrueOtherwise', 1),
    )
    ctx.when(
      false,
      (c) => c.add('whenFalse', 1),
      (c) => c.add('whenFalseOtherwise', 1),
    )
    ctx.when(false, (c) => c.add('never', 1))
    expect(ctx.all()).toEqual({ whenTrue: 1, whenFalseOtherwise: 1 })
  })

  it('isEmpty reflects both compartments and flush clears them', () => {
    const ctx = new Context()
    expect(ctx.isEmpty()).toBe(true)
    ctx.addHidden('h', 1)
    expect(ctx.isEmpty()).toBe(false)
    ctx.flush()
    expect(ctx.isEmpty()).toBe(true)
    expect(ctx.all()).toEqual({})
    expect(ctx.allHidden()).toEqual({})
  })
})

describe('Context — dehydrate / hydrate', () => {
  it('round-trips visible and hidden data through a snapshot', () => {
    const source = new Context()
    source.add({ requestId: 'r-1', user: 7 })
    source.addHidden('token', 'secret')
    source.push('crumbs', 'a', 'b')

    const worker = new Context().hydrate(source.dehydrate())
    expect(worker.all()).toEqual({ requestId: 'r-1', user: 7, crumbs: ['a', 'b'] })
    expect(worker.allHidden()).toEqual({ token: 'secret' })
  })

  it('dehydrate returns null for an empty repository', () => {
    expect(new Context().dehydrate()).toBeNull()
  })

  it('hydrate(null) just flushes the repository', () => {
    const ctx = new Context().add('a', 1).addHidden('b', 2)
    ctx.hydrate(null)
    expect(ctx.isEmpty()).toBe(true)
  })

  it('the snapshot is decoupled from later mutations on either side', () => {
    const source = new Context().push('crumbs', 'a')
    const state = source.dehydrate()
    source.push('crumbs', 'late')

    const worker = new Context().hydrate(state)
    worker.push('crumbs', 'worker-only')
    expect(source.get('crumbs')).toEqual(['a', 'late'])
    expect(worker.get('crumbs')).toEqual(['a', 'worker-only'])
    // The snapshot itself is untouched by both sides.
    expect(state).toEqual({ data: { crumbs: ['a'] }, hidden: {} })
  })

  it('hydrate replaces pre-existing state rather than merging', () => {
    const ctx = new Context().add('stale', true)
    ctx.hydrate({ data: { fresh: 1 }, hidden: { h: 2 } })
    expect(ctx.all()).toEqual({ fresh: 1 })
    expect(ctx.allHidden()).toEqual({ h: 2 })
  })
})

describe('Context — Logger integration', () => {
  it('merges visible data into every record when attached via attachContext', () => {
    const handler = new ArrayHandler()
    const logger = new Logger('app', [handler])
    const ctx = new Context().add('requestId', 'r-9')
    logger.attachContext(ctx)
    logger.info('hello')
    expect(handler.records[0]!.context).toEqual({ requestId: 'r-9' })
  })

  it('merges visible data when passed as a constructor option', () => {
    const handler = new ArrayHandler()
    const ctx = new Context().add('env', 'test')
    const logger = new Logger('app', [handler], { contextRepository: ctx })
    logger.warning('careful')
    expect(handler.records[0]!.context).toEqual({ env: 'test' })
  })

  it('excludes hidden values from records (and thus from formatted lines)', () => {
    const handler = new ArrayHandler()
    const ctx = new Context().add('visible', 'yes').addHidden('token', 'secret')
    const logger = new Logger('app', [handler], { contextRepository: ctx, now: () => 0 })
    logger.info('line')
    const record = handler.records[0]!
    expect(record.context).toEqual({ visible: 'yes' })
    const formatted = new LineFormatter().format(record)
    expect(formatted).toContain('"visible":"yes"')
    expect(formatted).not.toContain('secret')
  })

  it('observes live repository changes made after attachment', () => {
    const handler = new ArrayHandler()
    const ctx = new Context()
    const logger = new Logger('app', [handler], { contextRepository: ctx })
    logger.info('before')
    ctx.add('late', true)
    logger.info('after')
    expect(handler.records[0]!.context).toEqual({})
    expect(handler.records[1]!.context).toEqual({ late: true })
  })

  it('lets shared and per-call context win over repository data on collision', () => {
    const handler = new ArrayHandler()
    const ctx = new Context().add({ a: 'repo', b: 'repo', c: 'repo' })
    const logger = new Logger('app', [handler], { contextRepository: ctx })
    logger.shareContext({ b: 'shared' })
    logger.info('msg', { c: 'call' })
    expect(handler.records[0]!.context).toEqual({ a: 'repo', b: 'shared', c: 'call' })
  })

  it('withContext clones keep the attached repository', () => {
    const handler = new ArrayHandler()
    const ctx = new Context().add('repo', 1)
    const logger = new Logger('app', [handler], { contextRepository: ctx })
    logger.withContext({ scoped: true }).info('cloned')
    expect(handler.records[0]!.context).toEqual({ repo: 1, scoped: true })
  })
})

describe('Context — LogManager integration', () => {
  it('forwards the repository to resolved channels, builds, and stacks', () => {
    const a = new ArrayHandler()
    const b = new ArrayHandler()
    const built = new ArrayHandler()
    const ctx = new Context().add('trace', 't-1')
    const manager = new LogManager({
      contextRepository: ctx,
      channels: { alpha: () => [a], beta: () => [b] },
    })
    manager.channel('alpha').info('one')
    manager.stack(['alpha', 'beta'], 'combo').info('two')
    manager.build('adhoc', [built]).info('three')
    expect(a.records[0]!.context).toEqual({ trace: 't-1' })
    expect(a.records[1]!.context).toEqual({ trace: 't-1' })
    expect(b.records[0]!.context).toEqual({ trace: 't-1' })
    expect(built.records[0]!.context).toEqual({ trace: 't-1' })
  })
})
