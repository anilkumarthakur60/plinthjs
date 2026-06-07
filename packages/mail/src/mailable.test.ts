import { describe, expect, it } from 'vitest'

import { Mailable } from './mailable'

import type { Address } from './mailable'

describe('Mailable', () => {
  describe('fluent build', () => {
    it('round-trips a string recipient into an Address', () => {
      const msg = new Mailable().to('a@b.com').toMessage()
      expect(msg.to).toEqual([{ email: 'a@b.com' }])
    })

    it('accepts an Address object with a display name', () => {
      const addr: Address = { email: 'taylor@laravel.com', name: 'Taylor' }
      const msg = new Mailable().to(addr).toMessage()
      expect(msg.to).toEqual([{ email: 'taylor@laravel.com', name: 'Taylor' }])
    })

    it('accepts a mixed list of strings and Address objects', () => {
      const msg = new Mailable().to(['a@b.com', { email: 'c@d.com', name: 'C' }]).toMessage()
      expect(msg.to).toEqual([{ email: 'a@b.com' }, { email: 'c@d.com', name: 'C' }])
    })

    it('appends across multiple to() calls rather than replacing', () => {
      const msg = new Mailable().to('a@b.com').to('c@d.com').toMessage()
      expect(msg.to).toEqual([{ email: 'a@b.com' }, { email: 'c@d.com' }])
    })

    it('sets cc, bcc and replyTo independently', () => {
      const msg = new Mailable().cc('cc@b.com').bcc('bcc@b.com').replyTo('reply@b.com').toMessage()
      expect(msg.cc).toEqual([{ email: 'cc@b.com' }])
      expect(msg.bcc).toEqual([{ email: 'bcc@b.com' }])
      expect(msg.replyTo).toEqual([{ email: 'reply@b.com' }])
    })

    it('sets the from address', () => {
      const msg = new Mailable().from({ email: 'no-reply@app.com', name: 'App' }).toMessage()
      expect(msg.from).toEqual({ email: 'no-reply@app.com', name: 'App' })
    })

    it('sets subject, text and html bodies', () => {
      const msg = new Mailable()
        .subject('Welcome')
        .text('plain body')
        .html('<p>html body</p>')
        .toMessage()
      expect(msg.subject).toBe('Welcome')
      expect(msg.text).toBe('plain body')
      expect(msg.html).toBe('<p>html body</p>')
    })

    it('returns this from every fluent setter for chaining', () => {
      const m = new Mailable()
      expect(m.to('a@b.com')).toBe(m)
      expect(m.cc('c@b.com')).toBe(m)
      expect(m.bcc('b@b.com')).toBe(m)
      expect(m.replyTo('r@b.com')).toBe(m)
      expect(m.from('f@b.com')).toBe(m)
      expect(m.subject('s')).toBe(m)
      expect(m.text('t')).toBe(m)
      expect(m.html('h')).toBe(m)
      expect(m.attach({ filename: 'x', content: 'y' })).toBe(m)
    })
  })

  describe('defaults', () => {
    it('produces empty lists and null scalars when nothing is set', () => {
      const msg = new Mailable().toMessage()
      expect(msg).toEqual({
        from: null,
        to: [],
        cc: [],
        bcc: [],
        replyTo: [],
        subject: null,
        text: null,
        html: null,
        attachments: [],
      })
    })
  })

  describe('toMessage snapshot independence', () => {
    it('returns fresh address objects that do not alias the mailable state', () => {
      const m = new Mailable().to('a@b.com')
      const first = m.toMessage()
      first.to[0]!.email = 'mutated@b.com'
      const second = m.toMessage()
      expect(second.to[0]!.email).toBe('a@b.com')
    })

    it('does not reflect later mutation of the source Address argument', () => {
      const addr = { email: 'a@b.com', name: 'A' }
      const m = new Mailable().to(addr)
      addr.email = 'changed@b.com'
      expect(m.toMessage().to[0]!.email).toBe('a@b.com')
    })

    it('copies attachments so the snapshot is stable', () => {
      const att = { filename: 'a.txt', content: 'hello' }
      const m = new Mailable().attach(att)
      att.content = 'changed'
      expect(m.toMessage().attachments[0]!.content).toBe('hello')
    })
  })

  describe('attachments', () => {
    it('captures filename, content and contentType', () => {
      const msg = new Mailable()
        .attach({ filename: 'invoice.pdf', content: 'PDFDATA', contentType: 'application/pdf' })
        .toMessage()
      expect(msg.attachments).toEqual([
        { filename: 'invoice.pdf', content: 'PDFDATA', contentType: 'application/pdf' },
      ])
    })

    it('accepts binary (Uint8Array) content', () => {
      const bytes = new Uint8Array([1, 2, 3])
      const msg = new Mailable().attach({ filename: 'blob.bin', content: bytes }).toMessage()
      expect(msg.attachments[0]!.content).toEqual(bytes)
    })

    it('appends multiple attachments in order', () => {
      const msg = new Mailable()
        .attach({ filename: 'a.txt', content: 'a' })
        .attach({ filename: 'b.txt', content: 'b' })
        .toMessage()
      expect(msg.attachments.map((a) => a.filename)).toEqual(['a.txt', 'b.txt'])
    })
  })

  describe('build() hook', () => {
    it('does nothing on the base class', () => {
      const m = new Mailable()
      m.build()
      expect(m.toMessage().subject).toBeNull()
    })

    it('lets a subclass configure itself via the fluent setters', () => {
      class WelcomeEmail extends Mailable {
        constructor(private readonly name: string) {
          super()
        }
        override build(): void {
          this.subject(`Welcome, ${this.name}`)
            .from({ email: 'no-reply@app.com', name: 'App' })
            .html(`<h1>Hi ${this.name}</h1>`)
        }
      }

      const m = new WelcomeEmail('Ada')
      m.build()
      const msg = m.toMessage()
      expect(msg.subject).toBe('Welcome, Ada')
      expect(msg.from).toEqual({ email: 'no-reply@app.com', name: 'App' })
      expect(msg.html).toBe('<h1>Hi Ada</h1>')
    })

    it('a subclass can be re-built idempotently by re-reading constructor props', () => {
      class Pinged extends Mailable {
        constructor(private readonly target: string) {
          super()
        }
        override build(): void {
          this.subject('Ping')
        }
        recipient(): string {
          return this.target
        }
      }
      const m = new Pinged('ops@app.com')
      m.build()
      expect(m.recipient()).toBe('ops@app.com')
      expect(m.toMessage().subject).toBe('Ping')
    })
  })
})
