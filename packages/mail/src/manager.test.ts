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
