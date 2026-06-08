import { describe, expect, it } from 'vitest'

import { ArrayChannel } from './channels'
import { Notification } from './notification'
import { delayOf, queueable } from './queue'
import { NotificationSender } from './sender'

import type { Notifiable } from './notifiable'
import type { NotificationQueue, QueuedNotificationJob } from './queue'

/** A minimal recipient fixture. */
class User implements Notifiable {
  constructor(private readonly id: number) {}
  routeNotificationFor(): unknown {
    return undefined
  }
  getKey(): string | number {
    return this.id
  }
}

/** An array-only notification used throughout. */
class Ping extends Notification {
  via(): string[] {
    return ['array']
  }
  override toArray(): Record<string, unknown> {
    return { kind: 'ping' }
  }
}

/** A recording queue seam that captures jobs without running them. */
class RecordingQueue implements NotificationQueue {
  readonly jobs: QueuedNotificationJob[] = []
  push(job: QueuedNotificationJob): void {
    this.jobs.push(job)
  }
}

describe('queued notifications', () => {
  it('routes a queued notification through the seam instead of sending inline', async () => {
    const array = new ArrayChannel()
    const queue = new RecordingQueue()
    const sender = new NotificationSender({ array }, queue)

    await sender.send(new User(1), queueable(new Ping()))

    // Nothing delivered yet — it sits on the queue.
    expect(array.sent).toHaveLength(0)
    expect(queue.jobs).toHaveLength(1)
    expect(queue.jobs[0]!.notification).toBe('Ping')

    // Running the job performs the deferred delivery.
    await queue.jobs[0]!.handle()
    expect(array.sent).toHaveLength(1)
  })

  it('fans a multi-recipient queued send into one job per recipient', async () => {
    const array = new ArrayChannel()
    const queue = new RecordingQueue()
    const sender = new NotificationSender({ array }, queue)

    await sender.send([new User(1), new User(2), new User(3)], queueable(new Ping()))

    expect(queue.jobs).toHaveLength(3)
    expect(array.sent).toHaveLength(0)
    for (const job of queue.jobs) await job.handle()
    expect(array.sent.map((r) => r.notifiable.getKey())).toStrictEqual([1, 2, 3])
  })

  it('carries the requested delay onto the job', async () => {
    const queue = new RecordingQueue()
    const sender = new NotificationSender({ array: new ArrayChannel() }, queue)

    await sender.send(new User(1), queueable(new Ping(), 5000))

    expect(queue.jobs[0]!.delay).toBe(5000)
  })

  it('uses an undefined delay when none was requested', async () => {
    const queue = new RecordingQueue()
    const sender = new NotificationSender({ array: new ArrayChannel() }, queue)

    await sender.send(new User(1), queueable(new Ping()))

    expect(queue.jobs[0]!.delay).toBeUndefined()
  })

  it('the default inline queue runs queued notifications immediately', async () => {
    const array = new ArrayChannel()
    const sender = new NotificationSender({ array }) // no seam => runInlineQueue

    await sender.send(new User(1), queueable(new Ping()))

    expect(array.sent).toHaveLength(1)
  })

  it('sendNow bypasses the queue even for a queued notification', async () => {
    const array = new ArrayChannel()
    const queue = new RecordingQueue()
    const sender = new NotificationSender({ array }, queue)

    await sender.sendNow(new User(1), queueable(new Ping()))

    expect(queue.jobs).toHaveLength(0)
    expect(array.sent).toHaveLength(1)
  })

  it('send delivers a non-queued notification inline, ignoring the seam', async () => {
    const array = new ArrayChannel()
    const queue = new RecordingQueue()
    const sender = new NotificationSender({ array }, queue)

    await sender.send(new User(1), new Ping())

    expect(queue.jobs).toHaveLength(0)
    expect(array.sent).toHaveLength(1)
  })

  it('setQueue swaps the seam used for subsequent queued sends', async () => {
    const array = new ArrayChannel()
    const first = new RecordingQueue()
    const second = new RecordingQueue()
    const sender = new NotificationSender({ array }, first).setQueue(second)

    await sender.send(new User(1), queueable(new Ping()))

    expect(first.jobs).toHaveLength(0)
    expect(second.jobs).toHaveLength(1)
  })

  describe('queueable / delayOf markers', () => {
    it('marks the instance so the sender queues it, and reads back the delay', () => {
      const notification = queueable(new Ping(), 1200)
      expect(delayOf(notification)).toBe(1200)
    })

    it('a plain notification has no delay and is not queued', async () => {
      const array = new ArrayChannel()
      const queue = new RecordingQueue()
      const sender = new NotificationSender({ array }, queue)

      expect(delayOf(new Ping())).toBeUndefined()
      await sender.send(new User(1), new Ping())
      expect(queue.jobs).toHaveLength(0)
    })
  })

  describe('shouldSend gate on the real sender', () => {
    it('skips a channel the notification rejects, but delivers the rest', async () => {
      const yes = new ArrayChannel()
      const no = new ArrayChannel()
      class Gated extends Notification {
        via(): string[] {
          return ['yes', 'no']
        }
        override shouldSend(_notifiable: Notifiable, channel: string): boolean {
          return channel === 'yes'
        }
        override toArray(): Record<string, unknown> {
          return {}
        }
      }
      const sender = new NotificationSender({ yes, no })

      await sender.sendNow(new User(1), new Gated())

      expect(yes.sent).toHaveLength(1)
      expect(no.sent).toHaveLength(0)
    })

    it('the base shouldSend allows every channel', async () => {
      const array = new ArrayChannel()
      const sender = new NotificationSender({ array })

      await sender.sendNow(new User(1), new Ping())

      expect(array.sent).toHaveLength(1)
    })
  })
})
