import { describe, expect, it } from 'vitest'

import { fake, FakeMailer } from './fake'
import { Mailable } from './mailable'
import { Content, Envelope } from './mailables'

class OrderShipped extends Mailable {
  constructor(public readonly orderId: number) {
    super()
  }
  override build(): void {
    this.subject(`Order #${String(this.orderId)} shipped`)
  }
}

class WelcomeEmail extends Mailable {
  override build(): void {
    this.subject('Welcome')
  }
}

describe('FakeMailer recording', () => {
  it('records mailables from send without delivering them, returning a fake receipt', async () => {
    const mailer = new FakeMailer()
    const mailable = new OrderShipped(1)
    const receipt = await mailer.send(mailable)
    expect(mailer.sent).toEqual([mailable])
    expect(receipt.id).toBe('fake-1')
  })

  it('numbers fake receipts monotonically and keeps queued separate from sent', async () => {
    const mailer = new FakeMailer()
    const first = await mailer.send(new OrderShipped(1))
    const second = await mailer.send(new OrderShipped(2))
    await mailer.queue(new WelcomeEmail())
    expect(first.id).toBe('fake-1')
    expect(second.id).toBe('fake-2')
    expect(mailer.sent).toHaveLength(2)
    expect(mailer.queued).toHaveLength(1)
  })

  it('records queue and later under queued, ignoring the later delay', async () => {
    const mailer = new FakeMailer()
    const a = new OrderShipped(1)
    const b = new OrderShipped(2)
    await mailer.queue(a)
    await mailer.later(60, b)
    expect(mailer.queued).toEqual([a, b])
    expect(mailer.sent).toEqual([])
  })

  it('records raw mailables as sent with the text body set', async () => {
    const mailer = new FakeMailer()
    await mailer.raw('Quick note', (m) => {
      m.to('ops@app.com')
    })
    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0]!.toMessage().text).toBe('Quick note')
  })

  it('starts with empty sent and queued recordings', () => {
    const mailer = new FakeMailer()
    expect(mailer.sent).toEqual([])
    expect(mailer.queued).toEqual([])
  })
})

describe('FakeMailer fluent to()', () => {
  it('records a sent mailable with the pending recipients layered on', async () => {
    const mailer = new FakeMailer()
    await mailer.to('taylor@example.com').cc('cc@app.com').send(new OrderShipped(7))
    expect(mailer.sent).toHaveLength(1)
    const msg = mailer.sent[0]!.toMessage()
    expect(msg.to).toEqual([{ email: 'taylor@example.com' }])
    expect(msg.cc).toEqual([{ email: 'cc@app.com' }])
  })

  it('records a queued mailable when the pending chain queues', async () => {
    const mailer = new FakeMailer()
    await mailer.to('user@app.com').queue(new WelcomeEmail())
    expect(mailer.queued).toHaveLength(1)
    expect(mailer.queued[0]!.toMessage().to).toEqual([{ email: 'user@app.com' }])
    expect(mailer.sent).toEqual([])
  })

  it('records a deferred mailable as queued via to(...).later(...)', async () => {
    const mailer = new FakeMailer()
    await mailer.to('user@app.com').later(120, new WelcomeEmail())
    expect(mailer.queued).toHaveLength(1)
    expect(mailer.sent).toEqual([])
  })
})

describe('FakeMailer.assertSent', () => {
  it('passes when a mailable of the class was sent', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new OrderShipped(1))
    expect(() => mailer.assertSent(OrderShipped)).not.toThrow()
  })

  it('throws naming the class when none was sent', () => {
    const mailer = new FakeMailer()
    expect(() => mailer.assertSent(OrderShipped)).toThrow(/\[OrderShipped\] to have been sent/)
  })

  it('matches only the requested class', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new WelcomeEmail())
    expect(() => mailer.assertSent(OrderShipped)).toThrow(/\[OrderShipped\]/)
    expect(() => mailer.assertSent(WelcomeEmail)).not.toThrow()
  })

  it('honours a predicate over the recorded mailable', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new OrderShipped(42))
    expect(() => mailer.assertSent(OrderShipped, (m) => m.orderId === 42)).not.toThrow()
    expect(() => mailer.assertSent(OrderShipped, (m) => m.orderId === 7)).toThrow(
      /matching the given predicate/,
    )
  })

  it('passes with no class argument when anything was sent', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new WelcomeEmail())
    expect(() => mailer.assertSent()).not.toThrow()
  })
})

describe('FakeMailer.assertNotSent', () => {
  it('passes when no mailable of the class was sent', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new WelcomeEmail())
    expect(() => mailer.assertNotSent(OrderShipped)).not.toThrow()
  })

  it('throws with the count when one was sent', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new OrderShipped(1))
    expect(() => mailer.assertNotSent(OrderShipped)).toThrow(
      /not to have been sent, but it was 1 time/,
    )
  })

  it('honours a predicate', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new OrderShipped(1))
    expect(() => mailer.assertNotSent(OrderShipped, (m) => m.orderId === 9)).not.toThrow()
    expect(() => mailer.assertNotSent(OrderShipped, (m) => m.orderId === 1)).toThrow(
      /matching the given predicate/,
    )
  })
})

describe('FakeMailer.assertNothingSent', () => {
  it('passes when nothing was sent', () => {
    expect(() => new FakeMailer().assertNothingSent()).not.toThrow()
  })

  it('throws listing the sent mailables', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new OrderShipped(1))
    await mailer.send(new WelcomeEmail())
    expect(() => mailer.assertNothingSent()).toThrow(
      /2 mailable\(s\) were: \[OrderShipped, WelcomeEmail\]/,
    )
  })

  it('is unaffected by queued mailables', async () => {
    const mailer = new FakeMailer()
    await mailer.queue(new OrderShipped(1))
    expect(() => mailer.assertNothingSent()).not.toThrow()
  })
})

describe('FakeMailer.assertSentCount', () => {
  it('passes when the total count matches', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new OrderShipped(1))
    await mailer.send(new WelcomeEmail())
    expect(() => mailer.assertSentCount(2)).not.toThrow()
  })

  it('counts only the requested class when one is given', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new OrderShipped(1))
    await mailer.send(new WelcomeEmail())
    expect(() => mailer.assertSentCount(1, OrderShipped)).not.toThrow()
  })

  it('throws when the count differs', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new OrderShipped(1))
    expect(() => mailer.assertSentCount(2)).toThrow(/sent 2 time\(s\), but it was 1 time/)
  })

  it('asserts zero when nothing was sent', () => {
    expect(() => new FakeMailer().assertSentCount(0)).not.toThrow()
  })
})

describe('FakeMailer.assertQueued', () => {
  it('passes when a mailable of the class was queued', async () => {
    const mailer = new FakeMailer()
    await mailer.queue(new OrderShipped(1))
    expect(() => mailer.assertQueued(OrderShipped)).not.toThrow()
  })

  it('throws naming the class when none was queued', () => {
    const mailer = new FakeMailer()
    expect(() => mailer.assertQueued(OrderShipped)).toThrow(/\[OrderShipped\] to have been queued/)
  })

  it('honours a predicate over the recorded mailable', async () => {
    const mailer = new FakeMailer()
    await mailer.later(30, new OrderShipped(5))
    expect(() => mailer.assertQueued(OrderShipped, (m) => m.orderId === 5)).not.toThrow()
    expect(() => mailer.assertQueued(OrderShipped, (m) => m.orderId === 6)).toThrow(
      /matching the given predicate/,
    )
  })

  it('does not see sent mailables', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new OrderShipped(1))
    expect(() => mailer.assertQueued(OrderShipped)).toThrow(/to have been queued/)
  })
})

describe('FakeMailer.assertNotQueued', () => {
  it('passes when no mailable of the class was queued', async () => {
    const mailer = new FakeMailer()
    await mailer.queue(new WelcomeEmail())
    expect(() => mailer.assertNotQueued(OrderShipped)).not.toThrow()
  })

  it('throws with the count when one was queued', async () => {
    const mailer = new FakeMailer()
    await mailer.queue(new OrderShipped(1))
    expect(() => mailer.assertNotQueued(OrderShipped)).toThrow(
      /not to have been queued, but it was 1 time/,
    )
  })

  it('honours a predicate', async () => {
    const mailer = new FakeMailer()
    await mailer.queue(new OrderShipped(1))
    expect(() => mailer.assertNotQueued(OrderShipped, (m) => m.orderId === 9)).not.toThrow()
    expect(() => mailer.assertNotQueued(OrderShipped, (m) => m.orderId === 1)).toThrow(
      /matching the given predicate/,
    )
  })
})

describe('FakeMailer.assertNothingQueued', () => {
  it('passes when nothing was queued', () => {
    expect(() => new FakeMailer().assertNothingQueued()).not.toThrow()
  })

  it('throws listing the queued mailables', async () => {
    const mailer = new FakeMailer()
    await mailer.queue(new OrderShipped(1))
    await mailer.later(10, new WelcomeEmail())
    expect(() => mailer.assertNothingQueued()).toThrow(
      /2 mailable\(s\) were: \[OrderShipped, WelcomeEmail\]/,
    )
  })

  it('is unaffected by sent mailables', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new OrderShipped(1))
    expect(() => mailer.assertNothingQueued()).not.toThrow()
  })
})

describe('fake()', () => {
  it('returns a usable FakeMailer', () => {
    expect(fake()).toBeInstanceOf(FakeMailer)
  })

  it('returns a fresh instance each call', () => {
    expect(fake()).not.toBe(fake())
  })
})

describe('FakeMailer prepares mailables before recording', () => {
  class Declarative extends Mailable {
    override envelope(): Envelope {
      return new Envelope({ to: 'taylor@example.com', subject: 'Declared' })
    }
    override content(): Content {
      return new Content({ text: 'Body' })
    }
  }

  it('populates the message for envelope()/content() mailables without render()', async () => {
    const mailer = new FakeMailer()
    const receipt = await mailer.send(new Declarative())

    const message = mailer.sent[0]!.toMessage()
    expect(message.subject).toBe('Declared')
    expect(message.to).toEqual([{ email: 'taylor@example.com' }])
    expect(message.text).toBe('Body')
    expect(receipt.message.subject).toBe('Declared')
  })

  it('populates the message for build() mailables, sent or queued', async () => {
    const mailer = new FakeMailer()
    await mailer.send(new OrderShipped(5))
    await mailer.queue(new OrderShipped(6))
    expect(mailer.sent[0]!.toMessage().subject).toBe('Order #5 shipped')
    expect(mailer.queued[0]!.toMessage().subject).toBe('Order #6 shipped')
  })
})
