import { Dispatcher } from '@plinthjs/events'
import { describe, expect, it } from 'vitest'

import { ArrayTransport, Mailable, Mailer, MessageSending, MessageSent } from '.'

describe('Mailer with a real events Dispatcher', () => {
  it('accepts a Dispatcher directly as its event dispatcher', async () => {
    const dispatcher = new Dispatcher()
    const seen: string[] = []
    dispatcher.listen(MessageSending, () => seen.push('sending'))
    dispatcher.listen(MessageSent, () => seen.push('sent'))
    const mailer = new Mailer(new ArrayTransport(), { events: dispatcher })

    await mailer.send(new Mailable().from('a@x.com').to('b@x.com').subject('Hi').text('Hello'))
    await Promise.resolve()

    expect(seen).toEqual(['sending', 'sent'])
  })
})
