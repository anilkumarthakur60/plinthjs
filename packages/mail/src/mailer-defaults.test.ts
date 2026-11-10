import { describe, expect, it } from 'vitest'

import { MessageSending, MessageSent } from './events'
import { Mailable } from './mailable'
import { Mailer } from './mailer'
import { ArrayTransport } from './transport'

describe('Mailer global defaults', () => {
  describe('alwaysFrom', () => {
    it('applies the global sender when the mailable sets none', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport).alwaysFrom('no-reply@app.com', 'App')
      await mailer.send(new Mailable().to('a@b.com'))
      expect(transport.last()!.from).toEqual({ email: 'no-reply@app.com', name: 'App' })
    })

    it('never overrides an explicit from on the mailable', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport).alwaysFrom('no-reply@app.com')
      await mailer.send(new Mailable().from('custom@app.com').to('a@b.com'))
      expect(transport.last()!.from).toEqual({ email: 'custom@app.com' })
    })
  })

  describe('alwaysReplyTo', () => {
    it('adds the global reply-to alongside the mailable’s own', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport).alwaysReplyTo('support@app.com', 'Support')
      await mailer.send(new Mailable().to('a@b.com').replyTo('sales@app.com'))
      expect(transport.last()!.replyTo).toEqual([
        { email: 'sales@app.com' },
        { email: 'support@app.com', name: 'Support' },
      ])
    })

    it('does not duplicate an already-present reply-to address', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport).alwaysReplyTo('support@app.com')
      await mailer.send(new Mailable().to('a@b.com').replyTo('support@app.com'))
      expect(transport.last()!.replyTo).toEqual([{ email: 'support@app.com' }])
    })
  })

  describe('alwaysReturnPath', () => {
    it('records the return path as a header', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport).alwaysReturnPath('bounces@app.com')
      await mailer.send(new Mailable().to('a@b.com'))
      expect(transport.last()!.headers?.['Return-Path']).toBe('<bounces@app.com>')
    })
  })

  describe('alwaysTo (test-mode trap)', () => {
    it('overrides all recipients and records the originals in X-To/X-Cc/X-Bcc headers', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport).alwaysTo('trap@test.local')
      await mailer.send(
        new Mailable()
          .to([{ email: 'taylor@example.com', name: 'Taylor' }, 'jess@example.com'])
          .cc('cc@app.com')
          .bcc('bcc@app.com')
          .subject('Hi'),
      )
      const sent = transport.last()!
      expect(sent.to).toEqual([{ email: 'trap@test.local' }])
      expect(sent.cc).toEqual([])
      expect(sent.bcc).toEqual([])
      expect(sent.headers?.['X-To']).toBe('Taylor <taylor@example.com>, jess@example.com')
      expect(sent.headers?.['X-Cc']).toBe('cc@app.com')
      expect(sent.headers?.['X-Bcc']).toBe('bcc@app.com')
    })

    it('omits the debug headers for recipient lists that were empty', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport).alwaysTo('trap@test.local')
      await mailer.send(new Mailable().to('user@app.com'))
      const sent = transport.last()!
      expect(sent.headers?.['X-To']).toBe('user@app.com')
      expect(sent.headers?.['X-Cc']).toBeUndefined()
      expect(sent.headers?.['X-Bcc']).toBeUndefined()
    })

    it('leaves messages untouched when no trap is set', async () => {
      const transport = new ArrayTransport()
      await new Mailer(transport).send(new Mailable().to('user@app.com'))
      const sent = transport.last()!
      expect(sent.to).toEqual([{ email: 'user@app.com' }])
      expect(sent.headers).toBeUndefined()
    })
  })
})

describe('Mailer events', () => {
  it('dispatches MessageSending before and MessageSent after the transport hand-off', async () => {
    const events: object[] = []
    const transport = new ArrayTransport()
    const mailer = new Mailer(transport, {
      events: {
        dispatch(event) {
          events.push(event)
        },
      },
    })

    const receipt = await mailer.send(new Mailable().to('a@b.com').subject('Hi'))

    expect(events).toHaveLength(2)
    expect(events[0]).toBeInstanceOf(MessageSending)
    expect(events[1]).toBeInstanceOf(MessageSent)
    const sending = events[0] as MessageSending
    const sent = events[1] as MessageSent
    expect(sending.message.subject).toBe('Hi')
    expect(sent.sent).toEqual(receipt)
  })

  it('MessageSending observes the resolved message, with globals already applied', async () => {
    const events: object[] = []
    const mailer = new Mailer(new ArrayTransport(), {
      events: {
        dispatch(event) {
          events.push(event)
        },
      },
    })
      .alwaysFrom('no-reply@app.com')
      .alwaysTo('trap@test.local')

    await mailer.send(new Mailable().to('real@user.com'))

    const sending = events[0] as MessageSending
    expect(sending.message.from).toEqual({ email: 'no-reply@app.com' })
    expect(sending.message.to).toEqual([{ email: 'trap@test.local' }])
    expect(sending.message.headers?.['X-To']).toBe('real@user.com')
  })

  it('dispatches nothing when no event seam was provided', async () => {
    const transport = new ArrayTransport()
    await expect(new Mailer(transport).send(new Mailable().to('a@b.com'))).resolves.toBeDefined()
  })
})
