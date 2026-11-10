import { describe, expect, it } from 'vitest'

import * as mail from '.'

describe('@plinthjs/mail barrel', () => {
  it('exports the version string', () => {
    expect(mail.VERSION).toBe('0.1.0')
  })

  it('re-exports the public API surface', () => {
    expect(typeof mail.Mailable).toBe('function')
    expect(typeof mail.Mailer).toBe('function')
    expect(typeof mail.PendingMail).toBe('function')
    expect(typeof mail.ArrayTransport).toBe('function')
    expect(typeof mail.LogTransport).toBe('function')
    expect(typeof mail.renderMarkdown).toBe('function')
  })

  it('wires together end-to-end: a mailable sent via the array transport', async () => {
    const transport = new mail.ArrayTransport()
    const mailer = new mail.Mailer(transport)
    await mailer.to('a@b.com').send(new mail.Mailable().subject('Hi').text('Hello'))
    expect(transport.last()?.subject).toBe('Hi')
  })

  it('renders a markdown mailable with an attachment end-to-end', async () => {
    const transport = new mail.ArrayTransport()
    const mailer = new mail.Mailer(transport)
    await mailer
      .to('a@b.com')
      .send(
        new mail.Mailable()
          .subject('Welcome')
          .markdown(['# Hi', '', 'Glad you are **here**.'])
          .attachData('hello', 'note.txt', { mime: 'text/plain' }),
      )
    const sent = transport.last()!
    expect(sent.html).toContain('<h1>Hi</h1>')
    expect(sent.attachments[0]).toEqual({
      filename: 'note.txt',
      content: 'hello',
      contentType: 'text/plain',
    })
  })
})
