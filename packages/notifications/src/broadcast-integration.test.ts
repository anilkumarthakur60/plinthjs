import { BroadcastManager } from '@plinthjs/broadcasting'
import { describe, expect, it } from 'vitest'

import { BroadcastChannel } from './broadcast'
import { NotificationFailed } from './events'
import { Notification } from './notification'
import { NotificationSender } from './sender'

import type { Broadcaster } from './broadcast'
import type { ArrayBroadcaster } from '@plinthjs/broadcasting'

class User {
  getKey(): number {
    return 3
  }
  routeNotificationFor(channel: string): unknown {
    return channel === 'broadcast' ? ['private-users.3', 'presence-room'] : undefined
  }
}

class InvoicePaid extends Notification {
  via(): string[] {
    return ['broadcast']
  }
  override toArray(): Record<string, unknown> {
    return { invoice: 9 }
  }
}

describe('BroadcastChannel with the real broadcasting manager', () => {
  it('accepts a broadcasting driver directly and hands it channel objects', async () => {
    const manager = new BroadcastManager({ default: 'array' })
    const driver = manager.driver() as ArrayBroadcaster
    const sender = new NotificationSender({
      broadcast: new BroadcastChannel(driver, { channelObjects: true }),
    })

    await sender.send(new User(), new InvoicePaid())

    expect(driver.broadcasts()).toEqual([
      {
        channels: ['private-users.3', 'presence-room'],
        event: 'InvoicePaid',
        payload: { invoice: 9, type: 'InvoicePaid' },
      },
    ])
  })

  it('still passes plain name strings to a name-based broadcaster', async () => {
    const seen: string[][] = []
    const byName: Broadcaster = { broadcast: (channels) => void seen.push(channels) }
    const sender = new NotificationSender({ broadcast: new BroadcastChannel(byName) })
    await sender.send(new User(), new InvoicePaid())
    expect(seen).toEqual([['private-users.3', 'presence-room']])
  })
})

describe('unregistered channels', () => {
  it('dispatches NotificationFailed for the unknown channel before throwing', async () => {
    class Bogus extends Notification {
      via(): string[] {
        return ['carrier-pigeon']
      }
    }
    const events: object[] = []
    const sender = new NotificationSender({}, undefined, { dispatch: (e) => void events.push(e) })

    await expect(sender.send(new User(), new Bogus())).rejects.toThrow(/carrier-pigeon/)

    expect(events).toHaveLength(1)
    expect(events[0]).toBeInstanceOf(NotificationFailed)
    expect((events[0] as NotificationFailed).channel).toBe('carrier-pigeon')
  })
})
