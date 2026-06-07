import { describe, expect, it } from 'vitest'

import { ArrayChannel, DatabaseChannel, MailChannel } from './channels'
import { MailMessage } from './mail-message'
import { Notification } from './notification'

import type { DatabaseNotificationRecord, MailTransport } from './channels'
import type { Notifiable } from './notifiable'

/** A minimal recipient fixture routing only the `mail` channel. */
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

/** A notification implementing every builder used across the channel tests. */
class Welcome extends Notification {
  via(): string[] {
    return ['array', 'database', 'mail']
  }
  override toArray(): Record<string, unknown> {
    return { greeting: 'hi' }
  }
  override toDatabase(): Record<string, unknown> {
    return { stored: true }
  }
  override toMail(): MailMessage {
    return new MailMessage().subject('Welcome').line('Glad you are here.')
  }
}

const user = new User(7, 'a@b.c')

describe('ArrayChannel', () => {
  it('records the notifiable, notification, and array payload', async () => {
    const channel = new ArrayChannel()
    const notification = new Welcome()
    await channel.send(user, notification)

    expect(channel.sent).toHaveLength(1)
    const record = channel.sent[0]!
    expect(record.notifiable).toBe(user)
    expect(record.notification).toBe(notification)
    expect(record.payload).toStrictEqual({ greeting: 'hi' })
  })

  it('accumulates sends in order', async () => {
    const channel = new ArrayChannel()
    await channel.send(user, new Welcome())
    await channel.send(new User(8, 'c@d.e'), new Welcome())
    expect(channel.sent).toHaveLength(2)
    expect(channel.sent[1]!.notifiable.getKey()).toBe(8)
  })
})

describe('DatabaseChannel', () => {
  it('inserts a row built from toDatabase with the recipient key and type', async () => {
    const rows: DatabaseNotificationRecord[] = []
    const channel = new DatabaseChannel({
      insert: async (record) => {
        rows.push(record)
      },
    })

    await channel.send(user, new Welcome())

    expect(rows).toStrictEqual([{ notifiableKey: 7, type: 'Welcome', data: { stored: true } }])
  })

  it('falls back to toArray when toDatabase is not overridden', async () => {
    class ArrayOnly extends Notification {
      via(): string[] {
        return ['database']
      }
      override toArray(): Record<string, unknown> {
        return { fromArray: true }
      }
    }
    const rows: DatabaseNotificationRecord[] = []
    const channel = new DatabaseChannel({
      insert: async (record) => {
        rows.push(record)
      },
    })

    await channel.send(user, new ArrayOnly())
    expect(rows[0]!.data).toStrictEqual({ fromArray: true })
  })
})

describe('MailChannel', () => {
  it('renders toMail and hands the route + message to the transport', async () => {
    const calls: { to: unknown; message: MailMessage }[] = []
    const transport: MailTransport = {
      send: async (to, message) => {
        calls.push({ to, message })
      },
    }
    const channel = new MailChannel(transport)

    await channel.send(user, new Welcome())

    expect(calls).toHaveLength(1)
    expect(calls[0]!.to).toBe('a@b.c')
    expect(calls[0]!.message.render().subject).toBe('Welcome')
  })

  it('passes undefined as the route when the recipient has no mail route', async () => {
    class SmsOnlyUser implements Notifiable {
      routeNotificationFor(): unknown {
        return undefined
      }
      getKey(): string | number {
        return 1
      }
    }
    let received: unknown = 'unset'
    const channel = new MailChannel({
      send: async (to) => {
        received = to
      },
    })

    await channel.send(new SmsOnlyUser(), new Welcome())
    expect(received).toBeUndefined()
  })
})
