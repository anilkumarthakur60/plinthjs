import { describe, expect, it } from 'vitest'
import * as mail from './index'

describe('@mason/mail barrel', () => {
  it('exports the version string', () => {
    expect(mail.VERSION).toBe('0.1.0')
  })

  it('re-exports the public API surface', () => {
    expect(typeof mail.Mailable).toBe('function')
    expect(typeof mail.Mailer).toBe('function')
    expect(typeof mail.PendingMail).toBe('function')
    expect(typeof mail.ArrayTransport).toBe('function')
    expect(typeof mail.LogTransport).toBe('function')
  })

  it('wires together end-to-end: a mailable sent via the array transport', async () => {
    const transport = new mail.ArrayTransport()
    const mailer = new mail.Mailer(transport)
    await mailer.to('a@b.com').send(new mail.Mailable().subject('Hi').text('Hello'))
    expect(transport.last()?.subject).toBe('Hi')
  })
})
