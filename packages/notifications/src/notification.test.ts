import { describe, expect, it } from 'vitest'

import { MailMessage } from './mail-message'
import { Notification } from './notification'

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

const user = new User(1, 'a@b.c')

describe('Notification base', () => {
  it('toDatabase defaults to toArray', () => {
    class WithArray extends Notification {
      via(): string[] {
        return ['database']
      }
      override toArray(): Record<string, unknown> {
        return { kind: 'array' }
      }
    }
    expect(new WithArray().toDatabase(user)).toStrictEqual({ kind: 'array' })
  })

  it('toDatabase can diverge from toArray when overridden', () => {
    class Divergent extends Notification {
      via(): string[] {
        return ['database']
      }
      override toArray(_notifiable: Notifiable): Record<string, unknown> {
        return { shape: 'array' }
      }
      override toDatabase(_notifiable: Notifiable): Record<string, unknown> {
        return { shape: 'database' }
      }
    }
    const n = new Divergent()
    expect(n.toArray(user)).toStrictEqual({ shape: 'array' })
    expect(n.toDatabase(user)).toStrictEqual({ shape: 'database' })
  })

  it('toMail returns the built MailMessage', () => {
    class Mailable extends Notification {
      via(): string[] {
        return ['mail']
      }
      override toMail(_notifiable: Notifiable): MailMessage {
        return new MailMessage().subject('Hi')
      }
    }
    expect(new Mailable().toMail(user).render().subject).toBe('Hi')
  })

  it('throws a descriptive error when toArray is not implemented', () => {
    class NoArray extends Notification {
      via(): string[] {
        return ['database']
      }
    }
    expect(() => new NoArray().toArray(user)).toThrow(
      /\[NoArray\] does not implement \[toArray\(\)\]/,
    )
  })

  it('throws a descriptive error when toMail is not implemented', () => {
    class NoMail extends Notification {
      via(): string[] {
        return ['mail']
      }
    }
    expect(() => new NoMail().toMail(user)).toThrow(/\[NoMail\] does not implement \[toMail\(\)\]/)
  })

  it('unimplemented toDatabase surfaces the missing toArray', () => {
    class NoArray extends Notification {
      via(): string[] {
        return ['database']
      }
    }
    expect(() => new NoArray().toDatabase(user)).toThrow(/does not implement \[toArray\(\)\]/)
  })
})
