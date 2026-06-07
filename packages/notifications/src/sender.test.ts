import { describe, expect, it } from 'vitest'

import { ArrayChannel, DatabaseChannel, MailChannel } from './channels'
import { MailMessage } from './mail-message'
import { onDemand } from './notifiable'
import { Notification } from './notification'
import { NotificationSender } from './sender'

import type { DatabaseNotificationRecord, MailTransport, NotificationChannel } from './channels'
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

/** A notification delivered on array + mail, implementing both builders. */
class Welcome extends Notification {
  via(): string[] {
    return ['array', 'mail']
  }
  override toArray(): Record<string, unknown> {
    return { kind: 'welcome' }
  }
  override toMail(): MailMessage {
    return new MailMessage().subject('Welcome')
  }
}

describe('NotificationSender', () => {
  it('dispatches to each channel named by via()', async () => {
    const array = new ArrayChannel()
    const mailCalls: unknown[] = []
    const mail = new MailChannel({
      send: async (to) => {
        mailCalls.push(to)
      },
    })
    const sender = new NotificationSender({ array, mail })

    await sender.send(new User(1, 'a@b.c'), new Welcome())

    expect(array.sent).toHaveLength(1)
    expect(mailCalls).toStrictEqual(['a@b.c'])
  })

  it('routes per recipient when via() varies by notifiable', async () => {
    const array = new ArrayChannel()
    const mail = new ArrayChannel()
    class Preference extends Notification {
      via(notifiable: Notifiable): string[] {
        return notifiable.getKey() === 1 ? ['array'] : ['mail']
      }
      override toArray(): Record<string, unknown> {
        return {}
      }
    }
    const sender = new NotificationSender({ array, mail })

    await sender.send([new User(1, 'a@b.c'), new User(2, 'c@d.e')], new Preference())

    expect(array.sent).toHaveLength(1)
    expect(array.sent[0]!.notifiable.getKey()).toBe(1)
    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0]!.notifiable.getKey()).toBe(2)
  })

  it('accepts a single notifiable', async () => {
    const array = new ArrayChannel()
    const sender = new NotificationSender({ array })
    await sender.send(new User(1, 'a@b.c'), new Welcome2())
    expect(array.sent).toHaveLength(1)
  })

  it('accepts an array of notifiables and fans out to all', async () => {
    const array = new ArrayChannel()
    const sender = new NotificationSender({ array })
    await sender.send(
      [new User(1, 'a@b.c'), new User(2, 'c@d.e'), new User(3, 'e@f.g')],
      new Welcome2(),
    )
    expect(array.sent.map((r) => r.notifiable.getKey())).toStrictEqual([1, 2, 3])
  })

  it('preserves channel order within a single recipient', async () => {
    const order: string[] = []
    const make = (name: string): NotificationChannel => ({
      send: async () => {
        order.push(name)
      },
    })
    class Ordered extends Notification {
      via(): string[] {
        return ['first', 'second', 'third']
      }
    }
    const sender = new NotificationSender({
      first: make('first'),
      second: make('second'),
      third: make('third'),
    })

    await sender.send(new User(1, 'a@b.c'), new Ordered())
    expect(order).toStrictEqual(['first', 'second', 'third'])
  })

  it('throws a descriptive error for an unknown channel', async () => {
    class Bogus extends Notification {
      via(): string[] {
        return ['carrier-pigeon']
      }
    }
    const sender = new NotificationSender({ array: new ArrayChannel() })
    await expect(sender.send(new User(1, 'a@b.c'), new Bogus())).rejects.toThrow(
      /No notification channel registered for \[carrier-pigeon\].*Available channels: array/,
    )
  })

  it('reports (none) when the registry is empty', async () => {
    class Bogus extends Notification {
      via(): string[] {
        return ['mail']
      }
    }
    const sender = new NotificationSender({})
    await expect(sender.send(new User(1, 'a@b.c'), new Bogus())).rejects.toThrow(
      /Available channels: \(none\)/,
    )
  })

  describe('on-demand notifications', () => {
    it('delivers to a raw mail address with no model', async () => {
      const calls: { to: unknown; subject: string | undefined }[] = []
      const transport: MailTransport = {
        send: async (to, message) => {
          calls.push({ to, subject: message.render().subject })
        },
      }
      const sender = new NotificationSender({ mail: new MailChannel(transport) })

      class MailOnly extends Notification {
        via(): string[] {
          return ['mail']
        }
        override toMail(): MailMessage {
          return new MailMessage().subject('Hi there')
        }
      }

      await sender.send(onDemand({ mail: 'raw@addr.test' }), new MailOnly())

      expect(calls).toStrictEqual([{ to: 'raw@addr.test', subject: 'Hi there' }])
    })

    it('stamps the synthetic key when an on-demand recipient hits the database channel', async () => {
      const rows: DatabaseNotificationRecord[] = []
      const sender = new NotificationSender({
        database: new DatabaseChannel({
          insert: async (record) => {
            rows.push(record)
          },
        }),
      })
      class Stored extends Notification {
        via(): string[] {
          return ['database']
        }
        override toArray(): Record<string, unknown> {
          return { ok: true }
        }
      }

      await sender.send(onDemand({ database: true }), new Stored())
      expect(rows[0]!.notifiableKey).toBe('anonymous')
      expect(rows[0]!.data).toStrictEqual({ ok: true })
    })
  })

  it('a notification with no channels dispatches nothing', async () => {
    const array = new ArrayChannel()
    class Silent extends Notification {
      via(): string[] {
        return []
      }
    }
    const sender = new NotificationSender({ array })
    await sender.send(new User(1, 'a@b.c'), new Silent())
    expect(array.sent).toHaveLength(0)
  })
})

/** A second array-only notification used where mail routing is irrelevant. */
class Welcome2 extends Notification {
  via(): string[] {
    return ['array']
  }
  override toArray(): Record<string, unknown> {
    return { kind: 'welcome2' }
  }
}
