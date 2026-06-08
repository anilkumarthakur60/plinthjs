import { describe, expect, it } from 'vitest'

import { fake, FakeNotificationSender } from './fake'
import { MailMessage } from './mail-message'
import { Notification } from './notification'
import { NotificationSender } from './sender'

import type { Notifiable } from './notifiable'

/** A minimal recipient fixture. */
class User implements Notifiable {
  constructor(
    private readonly id: number,
    private readonly email: string,
  ) {}

  routeNotificationFor(channel: string): unknown {
    return channel === 'mail' ? this.email : undefined
  }

  getKey(): string | number {
    return this.id
  }
}

/** A notification on array + mail, carrying a discriminating field for predicate tests. */
class Welcome extends Notification {
  constructor(readonly tier = 'free') {
    super()
  }
  via(): string[] {
    return ['array', 'mail']
  }
  override toArray(): Record<string, unknown> {
    return { tier: this.tier }
  }
  override toMail(): MailMessage {
    return new MailMessage().subject('Welcome')
  }
}

/** A second, unrelated notification used to prove class filtering. */
class Invoice extends Notification {
  via(): string[] {
    return ['mail']
  }
  override toMail(): MailMessage {
    return new MailMessage().subject('Invoice')
  }
}

describe('FakeNotificationSender', () => {
  it('fake() and NotificationSender.fake() both build a FakeNotificationSender', () => {
    expect(fake()).toBeInstanceOf(FakeNotificationSender)
    expect(NotificationSender.fake()).toBeInstanceOf(FakeNotificationSender)
  })

  describe('assertSentTo', () => {
    it('passes when the notification was sent to the recipient', async () => {
      const sender = fake()
      const user = new User(1, 'a@b.c')
      await sender.send(user, new Welcome())

      expect(() => sender.assertSentTo(user, Welcome)).not.toThrow()
      expect(sender.sent).toHaveLength(1)
    })

    it('matches the recipient by getKey() across instances', async () => {
      const sender = fake()
      await sender.send(new User(7, 'a@b.c'), new Welcome())

      // a different instance with the same key still matches
      expect(() => sender.assertSentTo(new User(7, 'other@b.c'), Welcome)).not.toThrow()
      expect(() => sender.assertSentTo(new User(8, 'a@b.c'), Welcome)).toThrow(
        /was not sent to the given notifiable/,
      )
    })

    it('throws when the recipient was never notified', async () => {
      const sender = fake()
      await sender.send(new User(1, 'a@b.c'), new Welcome())

      expect(() => sender.assertSentTo(new User(2, 'c@d.e'), Welcome)).toThrow(
        /\[Welcome\] notification was not sent/,
      )
    })

    it('throws when a different class was sent', async () => {
      const sender = fake()
      const user = new User(1, 'a@b.c')
      await sender.send(user, new Welcome())

      expect(() => sender.assertSentTo(user, Invoice)).toThrow(/\[Invoice\]/)
    })

    it('honours a predicate over the notification', async () => {
      const sender = fake()
      const user = new User(1, 'a@b.c')
      await sender.send(user, new Welcome('pro'))

      expect(() =>
        sender.assertSentTo(user, Welcome, (notification) => notification.tier === 'pro'),
      ).not.toThrow()
      expect(() =>
        sender.assertSentTo(user, Welcome, (notification) => notification.tier === 'free'),
      ).toThrow(/matching the given predicate/)
    })

    it('exposes channels and notifiable to the predicate', async () => {
      const sender = fake()
      const user = new User(1, 'a@b.c')
      await sender.send(user, new Welcome())

      expect(() =>
        sender.assertSentTo(
          user,
          Welcome,
          (_n, channels, recipient) => channels.includes('mail') && recipient.getKey() === 1,
        ),
      ).not.toThrow()
    })
  })

  describe('assertNotSentTo', () => {
    it('passes when the recipient got nothing of that class', async () => {
      const sender = fake()
      const user = new User(1, 'a@b.c')
      await sender.send(user, new Welcome())

      expect(() => sender.assertNotSentTo(user, Invoice)).not.toThrow()
    })

    it('throws when the recipient did get that class', async () => {
      const sender = fake()
      const user = new User(1, 'a@b.c')
      await sender.send(user, new Welcome())

      expect(() => sender.assertNotSentTo(user, Welcome)).toThrow(/Unexpected \[Welcome\]/)
    })

    it('with no class asserts the recipient got nothing at all', async () => {
      const sender = fake()
      const notified = new User(1, 'a@b.c')
      const quiet = new User(2, 'c@d.e')
      await sender.send(notified, new Welcome())

      expect(() => sender.assertNotSentTo(quiet)).not.toThrow()
      expect(() => sender.assertNotSentTo(notified)).toThrow(/Unexpected Notifications/)
    })

    it('honours a predicate', async () => {
      const sender = fake()
      const user = new User(1, 'a@b.c')
      await sender.send(user, new Welcome('pro'))

      // there is no 'free' Welcome, so asserting none-matching passes
      expect(() =>
        sender.assertNotSentTo(user, Welcome, (notification) => notification.tier === 'free'),
      ).not.toThrow()
    })
  })

  describe('assertNothingSent', () => {
    it('passes on a fresh fake', () => {
      const sender = fake()
      expect(() => sender.assertNothingSent()).not.toThrow()
    })

    it('throws once anything has been sent, naming the class', async () => {
      const sender = fake()
      await sender.send(new User(1, 'a@b.c'), new Welcome())

      expect(() => sender.assertNothingSent()).toThrow(/Welcome/)
    })
  })

  describe('assertSentTimes / assertCount', () => {
    it('counts sends per class across recipients', async () => {
      const sender = fake()
      await sender.send([new User(1, 'a@b.c'), new User(2, 'c@d.e')], new Welcome())
      await sender.send(new User(3, 'e@f.g'), new Invoice())

      expect(() => sender.assertSentTimes(Welcome, 2)).not.toThrow()
      expect(() => sender.assertSentTimes(Invoice, 1)).not.toThrow()
    })

    it('throws when the per-class count differs', async () => {
      const sender = fake()
      await sender.send(new User(1, 'a@b.c'), new Welcome())

      expect(() => sender.assertSentTimes(Welcome, 2)).toThrow(/1 time\(s\)/)
    })

    it('assertCount totals every send across classes', async () => {
      const sender = fake()
      await sender.send([new User(1, 'a@b.c'), new User(2, 'c@d.e')], new Welcome())
      await sender.send(new User(3, 'e@f.g'), new Invoice())

      expect(() => sender.assertCount(3)).not.toThrow()
      expect(() => sender.assertCount(2)).toThrow(/Expected 2 notification\(s\)/)
    })
  })

  describe('assertSentOnChannel', () => {
    it('passes for a channel the notification was sent on', async () => {
      const sender = fake()
      const user = new User(1, 'a@b.c')
      await sender.send(user, new Welcome())

      expect(() => sender.assertSentOnChannel('mail', Welcome)).not.toThrow()
      expect(() => sender.assertSentOnChannel('array', Welcome, user)).not.toThrow()
    })

    it('throws for a channel the notification never used', async () => {
      const sender = fake()
      await sender.send(new User(1, 'a@b.c'), new Invoice())

      expect(() => sender.assertSentOnChannel('array', Invoice)).toThrow(
        /not sent on channel \[array\]/,
      )
    })

    it('respects the shouldSend gate when recording channels', async () => {
      class Gated extends Notification {
        via(): string[] {
          return ['array', 'mail']
        }
        override shouldSend(_notifiable: Notifiable, channel: string): boolean {
          return channel !== 'mail'
        }
        override toArray(): Record<string, unknown> {
          return {}
        }
      }
      const sender = fake()
      await sender.send(new User(1, 'a@b.c'), new Gated())

      expect(sender.sent[0]!.channels).toStrictEqual(['array'])
      expect(() => sender.assertSentOnChannel('array', Gated)).not.toThrow()
      expect(() => sender.assertSentOnChannel('mail', Gated)).toThrow(
        /not sent on channel \[mail\]/,
      )
    })
  })

  describe('sentNotifications introspection', () => {
    it('returns matching records, narrowed by predicate', async () => {
      const sender = fake()
      await sender.send(new User(1, 'a@b.c'), new Welcome('pro'))
      await sender.send(new User(2, 'c@d.e'), new Welcome('free'))

      expect(sender.sentNotifications(Welcome)).toHaveLength(2)
      expect(
        sender.sentNotifications(Welcome, (notification) => notification.tier === 'pro'),
      ).toHaveLength(1)
    })

    it('returns [] when nothing of the class was sent', async () => {
      const sender = fake()
      await sender.send(new User(1, 'a@b.c'), new Welcome())

      expect(sender.sentNotifications(Invoice)).toStrictEqual([])
    })
  })

  it('setQueue is an inert drop-in returning this', () => {
    const sender = fake()
    const pushed: unknown[] = []
    const seam = {
      push: (job: unknown): void => {
        pushed.push(job)
      },
    }
    expect(sender.setQueue(seam)).toBe(sender)
  })
})
