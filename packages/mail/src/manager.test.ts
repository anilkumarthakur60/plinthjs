import { describe, expect, it } from 'vitest'

import { Mailable } from './mailable'
import { Mailer } from './mailer'
import { MailManager } from './manager'
import { ArrayTransport, LogTransport } from './transport'

describe('MailManager', () => {
  it('defaults to the array mailer and reports the default name', () => {
    const manager = new MailManager()
    expect(manager.getDefaultMailer()).toBe('array')
    expect(manager.mailer()).toBeInstanceOf(Mailer)
  })

  it('resolves each named mailer once and caches the instance', () => {
    const manager = new MailManager()
    expect(manager.mailer('array')).toBe(manager.mailer('array'))
    expect(manager.mailer()).toBe(manager.mailer('array'))
    expect(manager.mailer('log')).not.toBe(manager.mailer('array'))
  })

  it('honours a configured default mailer name', () => {
    const transport = new ArrayTransport()
    const manager = new MailManager({
      default: 'custom',
      mailers: { custom: () => new Mailer(transport) },
    })
    expect(manager.getDefaultMailer()).toBe('custom')
    expect(manager.mailer()).toBe(manager.mailer('custom'))
  })

  it('builds working built-in drivers: array captures, log writes to its sink', async () => {
    const lines: string[] = []
    const manager = new MailManager({
      mailers: { log: () => new Mailer(new LogTransport((line) => lines.push(line))) },
    })
    await manager.mailer('log').send(new Mailable().to('a@b.com').subject('Logged'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('Subject: Logged')
  })

  it('extend() registers a custom driver resolvable by name', async () => {
    const transport = new ArrayTransport()
    const manager = new MailManager()
    manager.extend('postmark', () => new Mailer(transport))

    await manager.mailer('postmark').send(new Mailable().to('a@b.com').subject('Via custom'))

    expect(transport.sent).toHaveLength(1)
    expect(transport.last()!.subject).toBe('Via custom')
  })

  it('extend() replaces an existing driver and drops the cached instance', () => {
    const manager = new MailManager()
    const before = manager.mailer('array')
    const replacement = new Mailer(new ArrayTransport())
    manager.extend('array', () => replacement)
    expect(manager.mailer('array')).toBe(replacement)
    expect(manager.mailer('array')).not.toBe(before)
  })

  it('driver() is an alias of mailer()', () => {
    const manager = new MailManager()
    expect(manager.driver('array')).toBe(manager.mailer('array'))
  })

  it('throws a descriptive error for an unknown mailer name', () => {
    expect(() => new MailManager().mailer('missing')).toThrow('Mailer [missing] is not defined.')
  })

  it('forwards the shared queue seam to the built-in drivers', async () => {
    const queued: Mailable[] = []
    const manager = new MailManager({
      queue: (job) => {
        queued.push(job.mailable)
      },
    })
    const mailable = new Mailable().to('a@b.com')
    await manager.mailer('array').queue(mailable)
    expect(queued).toEqual([mailable])
  })
})

describe('MailManager built-in transports', () => {
  it('exposes the messages sent through the array mailer', async () => {
    const manager = new MailManager()
    await manager
      .mailer()
      .send(new Mailable().from('a@x.com').to('b@x.com').subject('Hi').text('t'))

    expect(manager.sent()).toHaveLength(1)
    expect(manager.sent('array')[0]?.subject).toBe('Hi')
    expect(manager.transport()).toBeInstanceOf(ArrayTransport)
  })

  it('exposes the log transport and forwards messages to the configured sink', async () => {
    const lines: string[] = []
    const manager = new MailManager({ logSink: (line) => lines.push(line) })
    await manager.mailer('log').send(new Mailable().to('b@x.com').subject('Logged').text('t'))

    expect(manager.transport('log')).toBeInstanceOf(LogTransport)
    expect(lines[0]).toContain('Subject: Logged')
    expect(manager.sent('log')).toEqual([])
  })

  it('returns no transport for a custom mailer', () => {
    const manager = new MailManager({
      mailers: { custom: () => new Mailer(new ArrayTransport()) },
    })
    expect(manager.transport('custom')).toBeUndefined()
  })
})

describe('MailManager from option', () => {
  it('applies the configured sender to messages that set none', async () => {
    const manager = new MailManager({
      default: 'array',
      from: { address: 'hello@example.test', name: 'Plinth' },
    })
    await manager.mailer().send(new Mailable().to('a@example.test').subject('Hi').text('Hello'))
    expect(manager.sent()[0]?.from).toEqual({ email: 'hello@example.test', name: 'Plinth' })
  })
})

describe('config-driven mailers', () => {
  const sample = {
    from: { email: 'a@b.c' },
    to: [{ email: 'd@e.f' }],
    cc: [],
    bcc: [],
    replyTo: [],
    subject: 's',
    text: 't',
    html: null,
    attachments: [],
  }

  it('builds postmark, resend, mailgun and ses mailers from config and sends through them', async () => {
    const seen: string[] = []
    const fetch: typeof globalThis.fetch = async (url) => {
      seen.push(typeof url === 'string' ? url : (url as URL).href)
      return Response.json(
        { MessageID: 'x', id: 'x', MessageId: 'x' },
        {
          status: 200,
        },
      )
    }
    const mail = new MailManager({
      fetch,
      config: {
        pm: { transport: 'postmark', token: 't' },
        rs: { transport: 'resend', key: 'k' },
        mg: { transport: 'mailgun', domain: 'mg.example.com', secret: 's' },
        ses: { transport: 'ses', key: 'k', secret: 's', region: 'eu-west-1' },
      },
    })
    for (const name of ['pm', 'rs', 'mg', 'ses']) await mail.transport(name)?.send(sample)
    expect(seen).toEqual([
      'https://api.postmarkapp.com/email',
      'https://api.resend.com/emails',
      'https://api.mailgun.net/v3/mg.example.com/messages.mime',
      'https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails',
    ])
  })

  it('a failover mailer falls through its list, using the other mailers transports', async () => {
    const mail = new MailManager({
      from: { address: 'app@example.com' },
      fetch: async () => new Response('down', { status: 503 }),
      config: {
        broken: { transport: 'postmark', token: 't' },
        backup: { transport: 'array' },
        safe: { transport: 'failover', mailers: ['broken', 'backup'], retryAfter: 30 },
      },
    })
    await mail.mailer('safe').raw('hello', (m) => m.to('x@y.z').subject('s'))
    expect(mail.sent('backup')).toHaveLength(1)
  })

  it('round robin spreads over the listed mailers', async () => {
    const mail = new MailManager({
      from: { address: 'app@example.com' },
      config: {
        one: { transport: 'array' },
        two: { transport: 'array' },
        spread: { transport: 'roundrobin', mailers: ['one', 'two'] },
      },
    })
    for (let i = 0; i < 4; i += 1)
      await mail.mailer('spread').raw('hi', (m) => m.to('x@y.z').subject('s'))
    expect(mail.sent('one')).toHaveLength(2)
    expect(mail.sent('two')).toHaveLength(2)
  })

  it('custom transports registered with extendTransport receive their config', async () => {
    let received: unknown
    const mail = new MailManager({
      from: { address: 'app@example.com' },
      config: { mine: { transport: 'acme', apiKey: 'K' } },
    })
    mail.extendTransport('acme', (config) => {
      received = config
      return { send: async (message) => ({ id: 'acme-1', message }) }
    })
    await mail.mailer('mine').raw('hi', (m) => m.to('x@y.z').subject('s'))
    expect(received).toMatchObject({ transport: 'acme', apiKey: 'K' })
  })

  it('explains what is missing or wrong', () => {
    const mail = new MailManager({
      config: {
        a: { transport: 'postmark' },
        b: { transport: 'ses', key: 'k' },
        c: { transport: 'smtp' },
        d: { transport: 'nope' },
        e: { transport: 'failover' },
        f: { transport: 'failover', mailers: ['f'] },
        g: { transport: 'failover', mailers: ['ghost'] },
      },
      mailers: { custom: () => new Mailer(new ArrayTransport()) },
    })
    expect(() => mail.mailer('a')).toThrow(/token/)
    expect(() => mail.mailer('b')).toThrow(/secret/)
    expect(() => mail.mailer('c')).toThrow(/host/)
    expect(() => mail.mailer('d')).toThrow(/not supported/)
    expect(() => mail.mailer('e')).toThrow(/mailers/)
    expect(() => mail.mailer('f')).toThrow(/itself/)
    expect(() => mail.mailer('g')).toThrow(/not defined/)
    expect(() =>
      new MailManager({
        config: { h: { transport: 'failover', mailers: ['custom'] } },
        mailers: { custom: () => new Mailer(new ArrayTransport()) },
      }).mailer('h'),
    ).toThrow(/factory/)
  })

  it('treats null and empty config values (an unset env variable) as not given', () => {
    const mail = new MailManager({
      config: {
        a: { transport: 'postmark', token: null as unknown as string, key: '' },
        b: {
          transport: 'smtp',
          host: '127.0.0.1',
          username: null as unknown as string,
          password: '',
        },
      },
    })
    expect(() => mail.mailer('a')).toThrow(/token/)
    expect(mail.mailer('b')).toBeDefined() // no credentials passed, so no login is attempted
  })
})
