import { createServer } from 'node:http'

import { describe, expect, it } from 'vitest'

import { Attachment, Mailable } from './mailable'
import { Content, Envelope } from './mailables'
import { Mailer } from './mailer'
import { ArrayTransport } from './transport'

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

describe('Envelope', () => {
  it('normalizes every addressing field and snapshots tags/metadata', () => {
    const envelope = new Envelope({
      from: 'no-reply@app.com',
      to: ['taylor@example.com', { email: 'jess@example.com', name: 'Jess' }],
      cc: 'cc@app.com',
      bcc: { email: 'bcc@app.com' },
      replyTo: 'support@app.com',
      subject: 'Order Shipped',
      tags: ['shipment'],
      metadata: { order_id: 7 },
    })

    expect(envelope.from).toEqual({ email: 'no-reply@app.com' })
    expect(envelope.to).toEqual([
      { email: 'taylor@example.com' },
      { email: 'jess@example.com', name: 'Jess' },
    ])
    expect(envelope.cc).toEqual([{ email: 'cc@app.com' }])
    expect(envelope.bcc).toEqual([{ email: 'bcc@app.com' }])
    expect(envelope.replyTo).toEqual([{ email: 'support@app.com' }])
    expect(envelope.subject).toBe('Order Shipped')
    expect(envelope.tags).toEqual(['shipment'])
    expect(envelope.metadata).toEqual({ order_id: 7 })
  })

  it('defaults every field when constructed empty', () => {
    const envelope = new Envelope()
    expect(envelope.from).toBeNull()
    expect(envelope.to).toEqual([])
    expect(envelope.subject).toBeNull()
    expect(envelope.tags).toEqual([])
    expect(envelope.metadata).toEqual({})
  })
})

describe('Content', () => {
  it('captures every field and snapshots markdown/with', () => {
    const content = new Content({
      view: 'emails.orders.shipped',
      html: '<p>Hi</p>',
      text: 'Hi',
      markdown: ['# Hi'],
      with: { name: 'Taylor' },
    })
    expect(content.view).toBe('emails.orders.shipped')
    expect(content.html).toBe('<p>Hi</p>')
    expect(content.text).toBe('Hi')
    expect(content.markdown).toEqual(['# Hi'])
    expect(content.with).toEqual({ name: 'Taylor' })
  })

  it('defaults every field to null/empty when constructed empty', () => {
    const content = new Content()
    expect(content.view).toBeNull()
    expect(content.html).toBeNull()
    expect(content.text).toBeNull()
    expect(content.markdown).toBeNull()
    expect(content.with).toEqual({})
  })
})

describe('envelope()/content()/attachments() authoring', () => {
  class OrderShipped extends Mailable {
    override envelope(): Envelope {
      return new Envelope({
        from: 'shipping@app.com',
        to: 'taylor@example.com',
        cc: 'ops@app.com',
        bcc: 'audit@app.com',
        replyTo: 'support@app.com',
        subject: 'Order Shipped',
        tags: ['shipment', 'order'],
        metadata: { order_id: 42 },
      })
    }

    override content(): Content {
      return new Content({ html: '<p>On its way</p>', text: 'On its way', with: { order: 42 } })
    }

    override attachments(): Attachment[] {
      return [Attachment.fromData('PDF', 'invoice.pdf', { mime: 'application/pdf' })]
    }
  }

  it('feeds the envelope hook into the produced message', async () => {
    const transport = new ArrayTransport()
    await new Mailer(transport).send(new OrderShipped())
    const sent = transport.last()!
    expect(sent.from).toEqual({ email: 'shipping@app.com' })
    expect(sent.to).toEqual([{ email: 'taylor@example.com' }])
    expect(sent.cc).toEqual([{ email: 'ops@app.com' }])
    expect(sent.bcc).toEqual([{ email: 'audit@app.com' }])
    expect(sent.replyTo).toEqual([{ email: 'support@app.com' }])
    expect(sent.subject).toBe('Order Shipped')
    expect(sent.tags).toEqual(['shipment', 'order'])
    expect(sent.metadata).toEqual({ order_id: 42 })
  })

  it('feeds the content and attachments hooks into the produced message', async () => {
    const transport = new ArrayTransport()
    await new Mailer(transport).send(new OrderShipped())
    const sent = transport.last()!
    expect(sent.html).toBe('<p>On its way</p>')
    expect(sent.text).toBe('On its way')
    expect(sent.viewData).toEqual({ order: 42 })
    expect(sent.attachments).toEqual([
      { filename: 'invoice.pdf', content: 'PDF', contentType: 'application/pdf' },
    ])
  })

  it('renders a markdown content hook into both bodies', () => {
    class Digest extends Mailable {
      override content(): Content {
        return new Content({ markdown: ['# Hello', '', 'From **markdown**.'] })
      }
    }
    const message = new Digest().render()
    expect(message.html).toBe('<h1>Hello</h1>\n<p>From <strong>markdown</strong>.</p>')
    expect(message.text).toBe('Hello\n\nFrom markdown.')
  })

  it('records a content view on the message, view template doubling as the html body', () => {
    class Viewed extends Mailable {
      override content(): Content {
        return new Content({ view: 'emails.welcome', with: { name: 'Taylor' } })
      }
    }
    const message = new Viewed().render()
    expect(message.view).toBe('emails.welcome')
    expect(message.html).toBe('emails.welcome')
    expect(message.viewData).toEqual({ name: 'Taylor' })
  })

  it('gives explicit fluent calls precedence over hook scalars, while lists merge', async () => {
    class Promo extends Mailable {
      override build(): void {
        this.subject('Fluent Subject').to('extra@app.com').metadata('order_id', 1)
      }
      override envelope(): Envelope {
        return new Envelope({
          subject: 'Envelope Subject',
          to: 'hook@app.com',
          metadata: { order_id: 99, source: 'hook' },
        })
      }
      override content(): Content {
        return new Content({ text: 'hook text' })
      }
    }

    const transport = new ArrayTransport()
    const mailable = new Promo().text('fluent text')
    await new Mailer(transport).send(mailable)
    const sent = transport.last()!
    expect(sent.subject).toBe('Fluent Subject')
    expect(sent.text).toBe('fluent text')
    expect(sent.to).toEqual([{ email: 'extra@app.com' }, { email: 'hook@app.com' }])
    expect(sent.metadata).toEqual({ order_id: 1, source: 'hook' })
  })

  it('keeps the classic build() style fully working alongside the hooks', async () => {
    class Mixed extends Mailable {
      override build(): void {
        this.cc('manager@app.com')
      }
      override envelope(): Envelope {
        return new Envelope({ to: 'user@app.com', subject: 'Mixed' })
      }
    }
    const transport = new ArrayTransport()
    await new Mailer(transport).send(new Mixed())
    const sent = transport.last()!
    expect(sent.to).toEqual([{ email: 'user@app.com' }])
    expect(sent.cc).toEqual([{ email: 'manager@app.com' }])
    expect(sent.subject).toBe('Mixed')
  })

  it('prepares exactly once: sending the same instance twice never duplicates hook output', async () => {
    const transport = new ArrayTransport()
    const mailer = new Mailer(transport)
    const mailable = new OrderShipped()
    await mailer.send(mailable)
    await mailer.send(mailable)
    const second = transport.sent[1]!
    expect(second.to).toEqual([{ email: 'taylor@example.com' }])
    expect(second.tags).toEqual(['shipment', 'order'])
    expect(second.attachments).toHaveLength(1)
  })
})

describe('attachMany', () => {
  it('appends a list of attachments, copying each', () => {
    const list = [
      Attachment.fromData('a', 'a.txt'),
      Attachment.fromPath('/var/files/report.pdf', { mime: 'application/pdf' }),
    ]
    const message = new Mailable().attachMany(list).toMessage()
    list[0]!.filename = 'mutated.txt'
    expect(message.attachments).toEqual([
      { filename: 'a.txt', content: 'a' },
      {
        filename: 'report.pdf',
        content: '/var/files/report.pdf',
        path: true,
        contentType: 'application/pdf',
      },
    ])
  })
})

describe('Attachment factories', () => {
  it('fromPath stores the path for later resolution, honouring as/mime', () => {
    expect(Attachment.fromPath('/tmp/files/invoice.pdf')).toEqual({
      filename: 'invoice.pdf',
      content: '/tmp/files/invoice.pdf',
      path: true,
    })
    expect(
      Attachment.fromPath('/tmp/x.bin', { as: 'data.bin', mime: 'application/octet-stream' }),
    ).toEqual({
      filename: 'data.bin',
      content: '/tmp/x.bin',
      path: true,
      contentType: 'application/octet-stream',
    })
  })

  it('fromData wraps in-memory content', () => {
    expect(Attachment.fromData('csv,data', 'rows.csv', { mime: 'text/csv' })).toEqual({
      filename: 'rows.csv',
      content: 'csv,data',
      contentType: 'text/csv',
    })
  })

  it('fromUrl records the URL with a url marker and derives the filename from the path', () => {
    expect(Attachment.fromUrl('https://files.test/reports/q3.pdf')).toEqual({
      filename: 'q3.pdf',
      content: 'https://files.test/reports/q3.pdf',
      url: true,
    })
    expect(Attachment.fromUrl('https://files.test/', { as: 'home.html' }).filename).toBe(
      'home.html',
    )
  })
})

/** Spin up a local HTTP server, run `body`, and always close the server. */
async function withServer(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
  body: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = createServer(handler)
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address() as AddressInfo
  try {
    await body(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
}

describe('Attachment.fromUrl resolution at send time', () => {
  it('fetches the URL via the global fetch and attaches the downloaded bytes', async () => {
    await withServer(
      (_request, response) => {
        response.writeHead(200, { 'content-type': 'application/pdf' })
        response.end('PDF-BYTES')
      },
      async (baseUrl) => {
        const transport = new ArrayTransport()
        const mailer = new Mailer(transport)
        await mailer.send(
          new Mailable().to('a@b.com').attach(Attachment.fromUrl(`${baseUrl}/invoice.pdf`)),
        )
        const attachment = transport.last()!.attachments[0]!
        expect(attachment.filename).toBe('invoice.pdf')
        expect(attachment.url).toBeUndefined()
        expect(attachment.contentType).toBe('application/pdf')
        expect(attachment.content).toBeInstanceOf(Uint8Array)
        expect(new TextDecoder().decode(attachment.content as Uint8Array)).toBe('PDF-BYTES')
      },
    )
  })

  it('keeps an explicitly set mime type over the response content-type', async () => {
    await withServer(
      (_request, response) => {
        response.writeHead(200, { 'content-type': 'application/octet-stream' })
        response.end('data')
      },
      async (baseUrl) => {
        const transport = new ArrayTransport()
        await new Mailer(transport).send(
          new Mailable()
            .to('a@b.com')
            .attach(Attachment.fromUrl(`${baseUrl}/report.csv`, { mime: 'text/csv' })),
        )
        expect(transport.last()!.attachments[0]!.contentType).toBe('text/csv')
      },
    )
  })

  it('fails the send loudly on a non-2xx response', async () => {
    await withServer(
      (_request, response) => {
        response.writeHead(404)
        response.end('missing')
      },
      async (baseUrl) => {
        const mailer = new Mailer(new ArrayTransport())
        await expect(
          mailer.send(new Mailable().to('a@b.com').attach(Attachment.fromUrl(`${baseUrl}/nope`))),
        ).rejects.toThrow(/Failed to fetch attachment .*HTTP 404/)
      },
    )
  })

  it('leaves path and data attachments untouched while resolving URL ones', async () => {
    await withServer(
      (_request, response) => {
        response.end('fetched')
      },
      async (baseUrl) => {
        const transport = new ArrayTransport()
        await new Mailer(transport).send(
          new Mailable()
            .to('a@b.com')
            .attachData('inline', 'note.txt')
            .attach('/var/files/receipt.pdf')
            .attach(Attachment.fromUrl(`${baseUrl}/remote.bin`)),
        )
        const [data, path, url] = transport.last()!.attachments
        expect(data).toEqual({ filename: 'note.txt', content: 'inline' })
        expect(path).toEqual({
          filename: 'receipt.pdf',
          content: '/var/files/receipt.pdf',
          path: true,
        })
        expect(url!.content).toBeInstanceOf(Uint8Array)
      },
    )
  })
})
