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

  describe('attach by path', () => {
    it('stores the path as content and flags it', () => {
      const msg = new Mailable().attach('/var/files/invoice.pdf').toMessage()
      expect(msg.attachments).toEqual([
        { filename: 'invoice.pdf', content: '/var/files/invoice.pdf', path: true },
      ])
    })

    it('derives the filename from a backslash path too', () => {
      const msg = new Mailable().attach(String.raw`C:\docs\report.csv`).toMessage()
      expect(msg.attachments[0]!.filename).toBe('report.csv')
    })

    it('uses the bare path when it has no directory segment', () => {
      const msg = new Mailable().attach('note.txt').toMessage()
      expect(msg.attachments[0]!.filename).toBe('note.txt')
    })

    it('honours the as and mime options', () => {
      const msg = new Mailable()
        .attach('/tmp/x.bin', { as: 'invoice.pdf', mime: 'application/pdf' })
        .toMessage()
      expect(msg.attachments[0]).toEqual({
        filename: 'invoice.pdf',
        content: '/tmp/x.bin',
        path: true,
        contentType: 'application/pdf',
      })
    })

    it('omits contentType when no mime is given', () => {
      const msg = new Mailable().attach('/tmp/x.bin').toMessage()
      expect(msg.attachments[0]).not.toHaveProperty('contentType')
    })

    it('still accepts an explicit Attachment object (no path flag)', () => {
      const msg = new Mailable().attach({ filename: 'a.txt', content: 'hi' }).toMessage()
      expect(msg.attachments[0]).toEqual({ filename: 'a.txt', content: 'hi' })
      expect(msg.attachments[0]).not.toHaveProperty('path')
    })
  })

  describe('attachData', () => {
    it('stores in-memory data under the given name', () => {
      const msg = new Mailable().attachData('id,name\n1,a', 'export.csv').toMessage()
      expect(msg.attachments).toEqual([{ filename: 'export.csv', content: 'id,name\n1,a' }])
    })

    it('accepts binary data and a mime type', () => {
      const bytes = new Uint8Array([1, 2, 3])
      const msg = new Mailable()
        .attachData(bytes, 'blob.bin', { mime: 'application/octet-stream' })
        .toMessage()
      expect(msg.attachments[0]).toEqual({
        filename: 'blob.bin',
        content: bytes,
        contentType: 'application/octet-stream',
      })
    })

    it('lets the as option override the presented name', () => {
      const msg = new Mailable().attachData('x', 'original.txt', { as: 'renamed.txt' }).toMessage()
      expect(msg.attachments[0]!.filename).toBe('renamed.txt')
    })

    it('never flags attached data as a path', () => {
      const msg = new Mailable().attachData('x', 'a.txt').toMessage()
      expect(msg.attachments[0]).not.toHaveProperty('path')
    })

    it('returns this for chaining', () => {
      const m = new Mailable()
      expect(m.attachData('x', 'a.txt')).toBe(m)
      expect(m.attach('/p/q.txt')).toBe(m)
    })
  })

  describe('markdown body', () => {
    it('sets both the html and text bodies from the rendered markdown', () => {
      const msg = new Mailable().markdown(['# Hi', '', 'Welcome **aboard**.']).toMessage()
      expect(msg.html).toBe('<h1>Hi</h1>\n<p>Welcome <strong>aboard</strong>.</p>')
      expect(msg.text).toBe('Hi\n\nWelcome aboard.')
    })

    it('returns this for chaining', () => {
      const m = new Mailable()
      expect(m.markdown(['hi'])).toBe(m)
    })

    it('composes with the rest of the fluent envelope', () => {
      const msg = new Mailable()
        .to('a@b.com')
        .subject('Welcome')
        .markdown(['- one', '- two'])
        .toMessage()
      expect(msg.subject).toBe('Welcome')
      expect(msg.html).toBe('<ul><li>one</li><li>two</li></ul>')
    })
  })

  describe('render', () => {
    it('runs build() then returns the composed message', () => {
      class WelcomeEmail extends Mailable {
        override build(): void {
          this.subject('Welcome').markdown(['# Hello'])
        }
      }
      const msg = new WelcomeEmail().render()
      expect(msg.subject).toBe('Welcome')
      expect(msg.html).toBe('<h1>Hello</h1>')
    })

    it('returns the same shape as toMessage for a fluent mailable', () => {
      const m = new Mailable().to('a@b.com').subject('Hi')
      expect(m.render()).toEqual(m.toMessage())
    })

    it('produces a snapshot independent of later mutation', () => {
      const m = new Mailable().to('a@b.com')
      const rendered = m.render()
      rendered.to[0]!.email = 'mutated@b.com'
      expect(m.toMessage().to[0]!.email).toBe('a@b.com')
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
