import { describe, expect, it } from 'vitest'

import { Mailable } from './mailable'
import { ArrayTransport, LogTransport } from './transport'

/** A fixed sequence so receipt ids are deterministic. */
function fixedSequence(start = 0): () => number {
  let n = start
  return () => {
    n += 1
    return n
  }
}

describe('ArrayTransport', () => {
  it('captures the sent message on the public sent array', async () => {
    const transport = new ArrayTransport()
    const message = new Mailable().to('a@b.com').subject('Hi').toMessage()
    await transport.send(message)
    expect(transport.sent).toHaveLength(1)
    expect(transport.sent[0]).toBe(message)
  })

  it('returns a receipt carrying a deterministic id and the message', async () => {
    const transport = new ArrayTransport({ sequence: fixedSequence() })
    const message = new Mailable().to('a@b.com').toMessage()
    const receipt = await transport.send(message)
    expect(receipt.id).toBe('array-1')
    expect(receipt.message).toBe(message)
  })

  it('numbers each message with an incrementing id', async () => {
    const transport = new ArrayTransport({ sequence: fixedSequence() })
    const first = await transport.send(new Mailable().toMessage())
    const second = await transport.send(new Mailable().toMessage())
    expect(first.id).toBe('array-1')
    expect(second.id).toBe('array-2')
  })

  it('isolates captured messages between separate transports', async () => {
    const a = new ArrayTransport()
    const b = new ArrayTransport()
    await a.send(new Mailable().toMessage())
    expect(a.sent).toHaveLength(1)
    expect(b.sent).toHaveLength(0)
  })

  it('last() returns the most recent message or null when empty', async () => {
    const transport = new ArrayTransport()
    expect(transport.last()).toBeNull()
    const m1 = new Mailable().subject('one').toMessage()
    const m2 = new Mailable().subject('two').toMessage()
    await transport.send(m1)
    await transport.send(m2)
    expect(transport.last()).toBe(m2)
  })

  it('flush() discards captured messages', async () => {
    const transport = new ArrayTransport()
    await transport.send(new Mailable().toMessage())
    transport.flush()
    expect(transport.sent).toHaveLength(0)
    expect(transport.last()).toBeNull()
  })
})

describe('LogTransport', () => {
  it('writes a formatted block to the injected sink', async () => {
    const lines: string[] = []
    const transport = new LogTransport((line) => lines.push(line), { sequence: fixedSequence() })
    const message = new Mailable()
      .from({ email: 'no-reply@app.com', name: 'App' })
      .to({ email: 'taylor@example.com', name: 'Taylor' })
      .subject('Welcome')
      .text('Hello there')
      .toMessage()
    const receipt = await transport.send(message)

    expect(receipt.id).toBe('log-1')
    expect(lines).toHaveLength(1)
    const output = lines[0]!
    expect(output).toContain('Message-Id: log-1')
    expect(output).toContain('From: App <no-reply@app.com>')
    expect(output).toContain('To: Taylor <taylor@example.com>')
    expect(output).toContain('Subject: Welcome')
    expect(output).toContain('Hello there')
  })

  it('formats addresses without a name as the bare email', () => {
    const message = new Mailable().to('a@b.com').toMessage()
    const output = LogTransport.format(message, 'log-9')
    expect(output).toContain('To: a@b.com')
  })

  it('prefers the text body, which is easier to read in a log', () => {
    const message = new Mailable().text('plain').html('<p>rich</p>').toMessage()
    const output = LogTransport.format(message, 'log-1')
    expect(output).toContain('plain')
    expect(output).not.toContain('<p>rich</p>')
  })

  it('omits headers that were never set', () => {
    const message = new Mailable().to('a@b.com').text('body').toMessage()
    const output = LogTransport.format(message, 'log-1')
    expect(output).not.toContain('From:')
    expect(output).not.toContain('Cc:')
    expect(output).not.toContain('Bcc:')
    expect(output).not.toContain('Reply-To:')
    expect(output).not.toContain('Subject:')
  })

  it('lists cc, bcc and reply-to recipients when present', () => {
    const message = new Mailable()
      .cc('cc@b.com')
      .bcc(['b1@b.com', 'b2@b.com'])
      .replyTo('reply@b.com')
      .toMessage()
    const output = LogTransport.format(message, 'log-1')
    expect(output).toContain('Cc: cc@b.com')
    expect(output).toContain('Bcc: b1@b.com, b2@b.com')
    expect(output).toContain('Reply-To: reply@b.com')
  })

  it('lists attachment filenames', () => {
    const message = new Mailable()
      .attach({ filename: 'a.pdf', content: 'x' })
      .attach({ filename: 'b.csv', content: 'y' })
      .toMessage()
    const output = LogTransport.format(message, 'log-1')
    expect(output).toContain('Attachments: a.pdf, b.csv')
  })

  it('numbers messages with an incrementing id', async () => {
    const transport = new LogTransport(() => {}, { sequence: fixedSequence() })
    const first = await transport.send(new Mailable().toMessage())
    const second = await transport.send(new Mailable().toMessage())
    expect(first.id).toBe('log-1')
    expect(second.id).toBe('log-2')
  })
})
