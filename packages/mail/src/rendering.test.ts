import { describe, expect, it } from 'vitest'

import { MessageSending, MessageSent } from './events'
import { fake } from './fake'
import { MailgunTransport, PostmarkTransport, ResendTransport } from './http-transports'
import { Attachment, Mailable } from './mailable'
import { Content, Envelope } from './mailables'
import { Mailer } from './mailer'
import { MailManager } from './manager'
import { buildMime } from './mime'
import { packMessage, unpackMessage } from './packing'
import { ArrayTransport } from './transport'

import type { Attachable, EmailMessage } from './mailable'
import type { QueuedMail } from './mailer'

const views = (name: string, data: Record<string, unknown>): string =>
  `${name}:${JSON.stringify(data)}`

const mail = (): Mailable =>
  new Mailable().from('app@x.test').to('ada@x.test').subject('Hi').text('hello')

const disk = {
  readStream: async (path: string): Promise<AsyncIterable<Uint8Array>> => {
    if (path !== 'invoices/7.pdf') throw new Error(`missing ${path}`)
    return (async function* () {
      yield new Uint8Array([0xff, 0x00])
      yield new Uint8Array([0x80])
    })()
  },
}

const raw = async (message: EmailMessage): Promise<string> => {
  let n = 0
  const built = await buildMime(message, {
    now: new Date(0),
    messageId: 'id',
    boundary: () => `b${String((n += 1))}`,
    readFile: async (path) => Buffer.from(`file ${path}`),
  })
  return built.raw
}

describe('views', () => {
  it('renders the HTML and text views with the data, subject and language', async () => {
    class Shipped extends Mailable {
      override envelope(): Envelope {
        return new Envelope({ subject: 'Shipped' })
      }
      override content(): Content {
        return new Content({ view: 'shipped', textView: 'shipped-text', with: { id: 7 } })
      }
    }
    const transport = new ArrayTransport()
    await new Mailer(transport, { views }).to('a@x.test').locale('ne').send(new Shipped())
    const data = JSON.stringify({ id: 7, subject: 'Shipped', locale: 'ne' })
    expect(transport.last()).toMatchObject({
      html: `shipped:${data}`,
      text: `shipped-text:${data}`,
    })
  })

  it('refuses to send a view it cannot render', async () => {
    const transport = new ArrayTransport()
    await expect(new Mailer(transport).send(mail().view('shipped'))).rejects.toThrow(
      /Cannot render the view \[shipped\]/,
    )
    expect(transport.sent).toHaveLength(0)
  })

  it('uses the body that was set last', () => {
    const mailer = new Mailer(new ArrayTransport(), { views })
    expect(mailer.render(mail().view('a').html('<b>x</b>')).html).toBe('<b>x</b>')
    expect(mailer.render(mail().markdown('# x').view('a')).html).toMatch(/^a:/)
    expect(mailer.render(mail().textView('a').text('plain')).text).toBe('plain')
  })

  it('points assertions on a view to the mailer', () => {
    expect(() => mail().view('a').assertSeeInHtml('x')).toThrow(/mailer\.render/)
  })
})

describe('Markdown theme and layout', () => {
  it('styles the elements and wraps them in the layout', () => {
    const mailer = new Mailer(new ArrayTransport(), {
      views: (name, data) => `<${name} ${String(data['subject'])}>${String(data['content'])}`,
      markdown: { theme: { p: 'color:red' }, layout: 'frame' },
    })
    const { html, text } = mailer.render(mail().markdown('Hello **you**'))
    expect(html).toBe(
      '<frame Hi><p style="margin:0 0 16px;color:red">Hello <strong>you</strong></p>',
    )
    expect(text).toBe('Hello you')
  })
})

describe('inline images', () => {
  const logo = Attachment.fromData(new Uint8Array([1]), 'logo.png')

  it('puts them next to the HTML, and other files outside it', async () => {
    const message = mail()
      .html('<img src="cid:logo">')
      .embed(logo, 'logo')
      .attach('/tmp/a.csv')
      .toMessage()
    const source = await raw(message)
    const order = [
      'multipart/mixed',
      'multipart/alternative',
      'text/plain',
      'multipart/related',
      'text/html',
      'Content-ID: <logo>',
      'Content-Disposition: inline; filename="logo.png"',
      'Content-Disposition: attachment; filename="a.csv"',
    ].map((part) => source.indexOf(part))
    expect(order).not.toContain(-1)
    expect(order.every((at, i) => i === 0 || at > order[i - 1]!)).toBe(true)
    expect(source).toContain('Content-Type: image/png; name="logo.png"')
  })

  it('attaches them normally when there is no HTML', async () => {
    const source = await raw(mail().embed(logo, 'logo').toMessage())
    expect(source).toContain('Content-Disposition: attachment; filename="logo.png"')
  })

  it('refuses a content id that breaks the header', async () => {
    const message = mail().html('x').embed(logo, 'a>\r\nBcc: evil@x.test').toMessage()
    await expect(raw(message)).rejects.toThrow(/Invalid content id/)
  })

  it('passes the content id to hosted services', async () => {
    const bodies: unknown[] = []
    const options = {
      fetch: async (_url: unknown, init?: RequestInit) => {
        bodies.push(JSON.parse(init?.body as string))
        return new Response('{}')
      },
    }
    const message = mail().html('x').embed(logo, 'logo').toMessage()
    await new PostmarkTransport({ ...options, token: 't' }).send(message)
    await new ResendTransport({ ...options, key: 'k' }).send(message)
    expect(bodies[0]).toMatchObject({
      Attachments: [{ ContentID: 'cid:logo', ContentType: 'image/png' }],
    })
    expect(bodies[1]).toMatchObject({ attachments: [{ content_id: 'logo' }] })
  })
})

describe('attachments from elsewhere', () => {
  it('reads bytes from a storage disk when sending', async () => {
    const transport = new ArrayTransport()
    await new Mailer(transport).send(mail().attach(Attachment.fromStorage(disk, 'invoices/7.pdf')))
    expect(transport.last()?.attachments).toEqual([
      { filename: '7.pdf', content: new Uint8Array([0xff, 0x00, 0x80]) },
    ])
  })

  it('fails when the file is missing', async () => {
    const mailer = new Mailer(new ArrayTransport())
    await expect(
      mailer.send(mail().attach(Attachment.fromStorage(disk, 'gone.pdf'))),
    ).rejects.toThrow('missing gone.pdf')
  })

  it('attaches anything with toMailAttachment()', () => {
    const invoice: Attachable = { toMailAttachment: () => Attachment.fromData('x', 'invoice.pdf') }
    class Paid extends Mailable {
      override attachments(): Attachable[] {
        return [invoice]
      }
    }
    new Paid().assertHasAttachment('invoice.pdf')
    expect(mail().embed(invoice, 'i').toMessage().attachments[0]).toMatchObject({ cid: 'i' })
  })
})

describe('headers, tags and metadata', () => {
  it('sends them over SMTP', async () => {
    class Campaign extends Mailable {
      override envelope(): Envelope {
        return new Envelope({
          headers: { 'X-Campaign': 'spring', References: '<1@x.test>' },
          tags: ['promo'],
          metadata: { 'order id': 7 },
        })
      }
    }
    const message = new Campaign()
      .from('a@x.test')
      .to('b@x.test')
      .header('X-Campaign', 'autumn')
      .text('x')
      .render()
    const source = await raw(message)
    expect(source).toContain('X-Campaign: autumn')
    expect(source).toContain('References: <1@x.test>')
    expect(source).toContain('X-Tag: promo')
    expect(source).toContain('X-Metadata-order-id: 7')
    await expect(raw(mail().header('X-A', 'b\r\nBcc: evil@x.test').toMessage())).rejects.toThrow()
  })

  it('does not repeat tags as headers for a service that takes them separately', async () => {
    let form: FormData | undefined
    const transport = new MailgunTransport({
      domain: 'x.test',
      secret: 's',
      fetch: async (_url, init) => {
        form = init?.body as FormData
        return new Response('{}')
      },
    })
    await transport.send(mail().tag('promo').toMessage())
    expect(form?.get('o:tag')).toBe('promo')
    expect(await (form?.get('message') as Blob).text()).not.toContain('X-Tag')
  })
})

describe('language', () => {
  class Welcome extends Mailable {
    override build(): void {
      this.subject(this.language === 'ne' ? 'Swagat' : 'Welcome')
    }
  }

  it('comes from the recipient, and locale() overrides it', async () => {
    const transport = new ArrayTransport()
    const mailer = new Mailer(transport)
    const user = { email: 'a@x.test', locale: 'ne' }
    await mailer.to(user).send(new Welcome())
    expect(transport.last()).toMatchObject({
      subject: 'Swagat',
      locale: 'ne',
      to: [{ email: 'a@x.test' }],
    })
    expect(transport.last()?.to[0]).not.toHaveProperty('locale')
    await mailer.to(user).locale('en').send(new Welcome())
    expect(transport.last()?.subject).toBe('Welcome')
  })
})

describe('customize', () => {
  it('changes the finished message, before alwaysTo redirects it', () => {
    class Custom extends Mailable {
      override customize(message: EmailMessage): void {
        message.subject = `[test] ${String(message.subject)}`
        message.to.push({ email: 'extra@x.test' })
      }
    }
    const mailer = new Mailer(new ArrayTransport()).alwaysTo('dev@x.test')
    const message = mailer.render(new Custom().to('a@x.test').subject('Hi'))
    expect(message.subject).toBe('[test] Hi')
    expect(message.to).toEqual([{ email: 'dev@x.test' }])
  })
})

describe('queueing', () => {
  it('hands over a finished message that survives being stored', async () => {
    const jobs: QueuedMail[] = []
    const manager = new MailManager({
      default: 'log',
      from: { address: 'app@x.test' },
      views,
      queue: (job) => {
        jobs.push(job)
      },
    })
    await manager
      .mailer('array')
      .later(
        60,
        new Mailable()
          .to('a@x.test')
          .view('shipped', { when: 1n.toString() })
          .attach(Attachment.fromStorage(disk, 'invoices/7.pdf'))
          .attach('/tmp/a.csv'),
      )
    const [job] = jobs
    expect(job).toMatchObject({ mailer: 'array', delay: 60 })
    const message = unpackMessage(packMessage(job!.message))
    expect(message).not.toHaveProperty('viewData')
    await manager.mailer(job!.mailer).deliver(message)
    expect(manager.sent('array')[0]).toMatchObject({
      from: { email: 'app@x.test' },
      html: expect.stringMatching(/^shipped:/) as string,
      attachments: [
        { filename: '7.pdf', content: new Uint8Array([0xff, 0x00, 0x80]) },
        { filename: 'a.csv', path: true },
      ],
    })
  })

  it('names the queue chosen for the message, or in its class', async () => {
    const names: (string | undefined)[] = []
    const mailer = new Mailer(new ArrayTransport(), {
      queue: (job) => {
        names.push(job.queue)
      },
    })
    class Newsletter extends Mailable {
      override build(): void {
        this.from('app@x.test').text('News').onQueue('bulk')
      }
    }
    await mailer.to('a@x.test').queue(new Mailable().from('app@x.test').text('Hi'))
    await mailer
      .to('a@x.test')
      .onQueue('emails')
      .queue(new Mailable().from('app@x.test').text('Hi'))
    await mailer.to('a@x.test').later(5, new Newsletter())
    expect(names).toEqual([undefined, 'emails', 'bulk'])
  })
})

describe('events', () => {
  it('waits for a listener that changes the message, and stops when one throws', async () => {
    const transport = new ArrayTransport()
    let stop = false
    const mailer = new Mailer(transport, {
      events: {
        dispatch: async (event) => {
          await Promise.resolve()
          if (!(event instanceof MessageSending)) return
          if (stop) throw new Error('stopped')
          event.message.subject = 'Changed'
        },
      },
    })
    await mailer.send(mail())
    expect(transport.last()?.subject).toBe('Changed')
    stop = true
    await expect(mailer.send(mail())).rejects.toThrow('stopped')
    expect(transport.sent).toHaveLength(1)
  })

  it('does not report a sent message as failed when a listener throws', async () => {
    const warned = new Promise<Error>((resolve) => {
      process.once('warning', resolve)
    })
    const mailer = new Mailer(new ArrayTransport(), {
      events: {
        dispatch: (event) => {
          if (event instanceof MessageSent) throw new Error('listener broke')
        },
      },
    })
    await expect(mailer.send(mail())).resolves.toMatchObject({ id: expect.any(String) as string })
    const warning = await warned
    expect(warning.message).toContain('listener broke')
  })
})

describe('assertions', () => {
  it('pass for what the message has', () => {
    const message = mail()
      .replyTo('help@x.test')
      .attachData('x', 'a.txt')
      .tag('t')
      .metadata('k', 1)
      .header('X-A', '1')
      .html('<p>yes</p>')
    const checked = message
      .assertFrom('app@x.test')
      .assertHasReplyTo('help@x.test')
      .assertHasAttachment('a.txt')
      .assertHasTag('t')
      .assertHasMetadata('k', 1)
      .assertHasHeader('x-a', '1')
      .assertDontSeeInHtml('no')
      .assertDontSeeInText('no')
    expect(checked).toBe(message)
  })

  it.each<[string, (m: Mailable) => void]>([
    ['"from"', (m) => m.assertFrom('other@x.test')],
    ['"replyTo"', (m) => m.assertHasReplyTo('a@x.test')],
    ['an attachment', (m) => m.assertHasAttachment('a.txt')],
    ['the tag', (m) => m.assertHasTag('t')],
    ['the metadata', (m) => m.assertHasMetadata('k', 1)],
    ['the header', (m) => m.assertHasHeader('X-A')],
    ['not to contain', (m) => m.assertDontSeeInText('hello')],
  ])('explain what is wrong with %s', (words, check) => {
    expect(() => {
      check(mail())
    }).toThrow(words)
  })

  it('count sent and queued mail on the fake', async () => {
    const mailer = fake()
    mailer.assertNothingOutgoing()
    await mailer.send(mail())
    await mailer.queue(mail())
    mailer.assertQueuedCount(1)
    mailer.assertOutgoingCount(2)
    expect(() => {
      mailer.assertQueuedCount(2)
    }).toThrow('Expected 2')
    expect(() => {
      mailer.assertOutgoingCount(1)
    }).toThrow('but 2 were')
    expect(() => {
      mailer.assertNothingOutgoing()
    }).toThrow()
  })
})
