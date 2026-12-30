import { describe, expect, it } from 'vitest'

import { Mailable } from './mailable'
import { Mailer } from './mailer'
import { ArrayTransport } from './transport'

import type { QueuedMail } from './mailer'

describe('Mailable.with', () => {
  it('binds a single view prop under the given key', () => {
    const msg = new Mailable().with('name', 'Ada').toMessage()
    expect(msg.viewData).toEqual({ name: 'Ada' })
  })

  it('merges a bag of props and accumulates across calls', () => {
    const msg = new Mailable().with({ a: 1 }).with('b', 2).toMessage()
    expect(msg.viewData).toEqual({ a: 1, b: 2 })
  })

  it('returns this for chaining', () => {
    const m = new Mailable()
    expect(m.with('k', 'v')).toBe(m)
    expect(m.with({ x: 1 })).toBe(m)
  })

  it('omits viewData entirely when no props were set', () => {
    expect(new Mailable().toMessage()).not.toHaveProperty('viewData')
  })
})

describe('Mailable.view', () => {
  it('records the template name and leaves the html body to the mailer', () => {
    const msg = new Mailable().view('<h1>Hi</h1>').toMessage()
    expect(msg.view).toBe('<h1>Hi</h1>')
    expect(msg.html).toBeNull()
  })

  it('merges any data argument into the view props', () => {
    const msg = new Mailable().view('tpl', { name: 'Ada' }).with('extra', true).toMessage()
    expect(msg.view).toBe('tpl')
    expect(msg.viewData).toEqual({ name: 'Ada', extra: true })
  })

  it('omits view when none was set, and returns this', () => {
    const m = new Mailable()
    expect(m.toMessage()).not.toHaveProperty('view')
    expect(m.view('tpl')).toBe(m)
  })
})

describe('Mailable.tag', () => {
  it('accumulates tags in order', () => {
    const msg = new Mailable().tag('welcome').tag('onboarding').toMessage()
    expect(msg.tags).toEqual(['welcome', 'onboarding'])
  })

  it('omits tags when none were added, and returns this', () => {
    const m = new Mailable()
    expect(m.toMessage()).not.toHaveProperty('tags')
    expect(m.tag('x')).toBe(m)
  })
})

describe('Mailable.metadata', () => {
  it('sets metadata pairs', () => {
    const msg = new Mailable().metadata('order_id', 42).metadata('source', 'web').toMessage()
    expect(msg.metadata).toEqual({ order_id: 42, source: 'web' })
  })

  it('omits metadata when none was set, and returns this', () => {
    const m = new Mailable()
    expect(m.toMessage()).not.toHaveProperty('metadata')
    expect(m.metadata('k', 'v')).toBe(m)
  })
})

describe('Mailable.priority', () => {
  it('sets the importance level', () => {
    const msg = new Mailable().priority('high').toMessage()
    expect(msg.priority).toBe('high')
  })

  it('omits priority when none was set, and returns this', () => {
    const m = new Mailable()
    expect(m.toMessage()).not.toHaveProperty('priority')
    expect(m.priority('low')).toBe(m)
  })
})

describe('Mailable snapshot independence of new fields', () => {
  it('copies viewData, tags and metadata so the snapshot is stable', () => {
    const m = new Mailable().with('a', 1).tag('t').metadata('k', 'v')
    const first = m.toMessage()
    first.viewData!['a'] = 999
    first.tags!.push('mutated')
    first.metadata!['k'] = 'changed'
    const second = m.toMessage()
    expect(second.viewData).toEqual({ a: 1 })
    expect(second.tags).toEqual(['t'])
    expect(second.metadata).toEqual({ k: 'v' })
  })

  it('keeps the original nine-key shape when no new field is set', () => {
    const keys = new Set(Object.keys(new Mailable().to('a@b.com').toMessage()))
    expect(keys).toEqual(
      new Set(['attachments', 'bcc', 'cc', 'from', 'html', 'replyTo', 'subject', 'text', 'to']),
    )
  })

  it('composes the new builders with the existing envelope', () => {
    const msg = new Mailable()
      .to('a@b.com')
      .subject('Hi')
      .tag('promo')
      .metadata('campaign', 'spring')
      .priority('high')
      .with('name', 'Ada')
      .toMessage()
    expect(msg.subject).toBe('Hi')
    expect(msg.tags).toEqual(['promo'])
    expect(msg.priority).toBe('high')
    expect(msg.viewData).toEqual({ name: 'Ada' })
  })
})

describe('Mailer queue seam', () => {
  it('hands queue() off to the injected seam without sending', async () => {
    const transport = new ArrayTransport()
    const jobs: QueuedMail[] = []
    const mailer = new Mailer(transport, {
      queue: (job) => {
        jobs.push(job)
      },
    })
    const mailable = new Mailable().to('a@b.com').subject('Hi')
    await mailer.queue(mailable)
    expect(jobs).toHaveLength(1)
    expect(jobs[0]!.mailable).toBe(mailable)
    expect(jobs[0]).not.toHaveProperty('delay')
    expect(transport.sent).toEqual([])
  })

  it('passes the delay through later() to the seam', async () => {
    const transport = new ArrayTransport()
    const jobs: QueuedMail[] = []
    const mailer = new Mailer(transport, {
      queue: (job) => {
        jobs.push(job)
      },
    })
    await mailer.later(90, new Mailable().to('a@b.com'))
    expect(jobs[0]!.delay).toBe(90)
    expect(transport.sent).toEqual([])
  })

  it('sends immediately when no queue seam is configured (sync fallback)', async () => {
    const transport = new ArrayTransport()
    const mailer = new Mailer(transport)
    await mailer.queue(new Mailable().to('a@b.com').subject('Sync'))
    expect(transport.sent).toHaveLength(1)
    expect(transport.sent[0]!.subject).toBe('Sync')
  })

  it('runs build() before the sync fallback send', async () => {
    const transport = new ArrayTransport()
    const mailer = new Mailer(transport)

    class Ping extends Mailable {
      override build(): void {
        this.subject('Ping')
      }
    }

    await mailer.later(5, new Ping())
    expect(transport.sent[0]!.subject).toBe('Ping')
  })

  it('awaits an async queue seam', async () => {
    const transport = new ArrayTransport()
    const jobs: QueuedMail[] = []
    const mailer = new Mailer(transport, {
      queue: async (job) => {
        await Promise.resolve()
        jobs.push(job)
      },
    })
    await mailer.queue(new Mailable().to('a@b.com'))
    expect(jobs).toHaveLength(1)
  })
})

describe('PendingMail queue chain', () => {
  it('layers recipients then queues through the seam', async () => {
    const transport = new ArrayTransport()
    const jobs: QueuedMail[] = []
    const mailer = new Mailer(transport, {
      queue: (job) => {
        jobs.push(job)
      },
    })
    await mailer.to('user@app.com').cc('cc@app.com').queue(new Mailable().subject('Notice'))
    expect(jobs).toHaveLength(1)
    const msg = jobs[0]!.mailable.toMessage()
    expect(msg.to).toEqual([{ email: 'user@app.com' }])
    expect(msg.cc).toEqual([{ email: 'cc@app.com' }])
    expect(msg.subject).toBe('Notice')
  })

  it('layers recipients then defers through later()', async () => {
    const transport = new ArrayTransport()
    const jobs: QueuedMail[] = []
    const mailer = new Mailer(transport, {
      queue: (job) => {
        jobs.push(job)
      },
    })
    await mailer.to('user@app.com').later(45, new Mailable())
    expect(jobs[0]!.delay).toBe(45)
    expect(jobs[0]!.mailable.toMessage().to).toEqual([{ email: 'user@app.com' }])
  })
})
