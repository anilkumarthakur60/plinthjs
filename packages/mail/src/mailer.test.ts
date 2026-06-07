import { describe, expect, it } from 'vitest'

import { Mailable } from './mailable'
import { Mailer } from './mailer'
import { ArrayTransport } from './transport'

/** A fixed sequence so receipt ids are deterministic. */
function fixedSequence(): () => number {
  let n = 0
  return () => {
    n += 1
    return n
  }
}

describe('Mailer', () => {
  describe('send', () => {
    it('dispatches a fluent mailable through the transport and captures its fields', async () => {
      const transport = new ArrayTransport({ sequence: fixedSequence() })
      const mailer = new Mailer(transport)
      const mailable = new Mailable()
        .from('no-reply@app.com')
        .to('taylor@laravel.com')
        .subject('Welcome')
        .text('Hello')

      const receipt = await mailer.send(mailable)

      expect(receipt.id).toBe('array-1')
      expect(transport.sent).toHaveLength(1)
      const sent = transport.sent[0]!
      expect(sent.from).toEqual({ email: 'no-reply@app.com' })
      expect(sent.to).toEqual([{ email: 'taylor@laravel.com' }])
      expect(sent.subject).toBe('Welcome')
      expect(sent.text).toBe('Hello')
    })

    it('invokes the mailable build() hook before sending', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport)

      class OrderShipped extends Mailable {
        constructor(private readonly orderId: number) {
          super()
        }
        override build(): void {
          this.subject(`Order #${this.orderId} shipped`).html('<p>On its way</p>')
        }
      }

      await mailer.send(new OrderShipped(42))
      const sent = transport.sent[0]!
      expect(sent.subject).toBe('Order #42 shipped')
      expect(sent.html).toBe('<p>On its way</p>')
    })

    it('returns the transport receipt id from the build/send lifecycle', async () => {
      const transport = new ArrayTransport({ sequence: fixedSequence() })
      const mailer = new Mailer(transport)
      const first = await mailer.send(new Mailable().to('a@b.com'))
      const second = await mailer.send(new Mailable().to('c@d.com'))
      expect(first.id).toBe('array-1')
      expect(second.id).toBe('array-2')
    })

    it('carries attachments through to the transport', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport)
      await mailer.send(
        new Mailable()
          .to('a@b.com')
          .attach({ filename: 'invoice.pdf', content: 'PDF', contentType: 'application/pdf' }),
      )
      expect(transport.sent[0]!.attachments).toEqual([
        { filename: 'invoice.pdf', content: 'PDF', contentType: 'application/pdf' },
      ])
    })

    it('carries data and path attachments plus a markdown body through to the transport', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport)
      await mailer.send(
        new Mailable()
          .to('a@b.com')
          .markdown(['# Receipt', '', 'Thanks for your **order**.'])
          .attachData('id,total\n1,9', 'order.csv', { mime: 'text/csv' })
          .attach('/var/files/receipt.pdf'),
      )
      const sent = transport.sent[0]!
      expect(sent.html).toBe('<h1>Receipt</h1>\n<p>Thanks for your <strong>order</strong>.</p>')
      expect(sent.text).toBe('Receipt\n\nThanks for your order.')
      expect(sent.attachments).toEqual([
        { filename: 'order.csv', content: 'id,total\n1,9', contentType: 'text/csv' },
        { filename: 'receipt.pdf', content: '/var/files/receipt.pdf', path: true },
      ])
    })
  })

  describe('to().send()', () => {
    it('layers the recipients onto the mailable before dispatch', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport)
      await mailer.to('taylor@laravel.com').send(new Mailable().subject('Hi'))
      const sent = transport.sent[0]!
      expect(sent.to).toEqual([{ email: 'taylor@laravel.com' }])
      expect(sent.subject).toBe('Hi')
    })

    it('accepts a list of recipients', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport)
      await mailer.to(['a@b.com', { email: 'c@d.com', name: 'C' }]).send(new Mailable())
      expect(transport.sent[0]!.to).toEqual([{ email: 'a@b.com' }, { email: 'c@d.com', name: 'C' }])
    })

    it('combines pending recipients with those set inside build()', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport)

      class Digest extends Mailable {
        override build(): void {
          this.cc('manager@app.com').subject('Digest')
        }
      }

      await mailer.to('user@app.com').send(new Digest())
      const sent = transport.sent[0]!
      expect(sent.to).toEqual([{ email: 'user@app.com' }])
      expect(sent.cc).toEqual([{ email: 'manager@app.com' }])
      expect(sent.subject).toBe('Digest')
    })

    it('supports cc() and bcc() on the pending mail', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport)
      await mailer
        .to('user@app.com')
        .cc('cc@app.com')
        .bcc('bcc@app.com')
        .send(new Mailable().subject('Notice'))
      const sent = transport.sent[0]!
      expect(sent.to).toEqual([{ email: 'user@app.com' }])
      expect(sent.cc).toEqual([{ email: 'cc@app.com' }])
      expect(sent.bcc).toEqual([{ email: 'bcc@app.com' }])
    })

    it('returns the transport receipt', async () => {
      const transport = new ArrayTransport({ sequence: fixedSequence() })
      const mailer = new Mailer(transport)
      const receipt = await mailer.to('a@b.com').send(new Mailable())
      expect(receipt.id).toBe('array-1')
    })
  })

  describe('raw', () => {
    it('sends a plain-text body configured via the callback', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport)
      await mailer.raw('Quick note', (m) => {
        m.to('ops@app.com').subject('Heads up')
      })
      const sent = transport.sent[0]!
      expect(sent.text).toBe('Quick note')
      expect(sent.to).toEqual([{ email: 'ops@app.com' }])
      expect(sent.subject).toBe('Heads up')
      expect(sent.html).toBeNull()
    })

    it('returns the transport receipt', async () => {
      const transport = new ArrayTransport({ sequence: fixedSequence() })
      const mailer = new Mailer(transport)
      const receipt = await mailer.raw('body', (m) => m.to('a@b.com'))
      expect(receipt.id).toBe('array-1')
    })

    it('works without any extra configuration in the callback', async () => {
      const transport = new ArrayTransport()
      const mailer = new Mailer(transport)
      await mailer.raw('just text', () => {})
      expect(transport.sent[0]!.text).toBe('just text')
    })
  })
})
