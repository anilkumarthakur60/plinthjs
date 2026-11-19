/**
 * The notification dispatcher, a `ChannelManager` equivalent. A {@link NotificationSender} holds a registry of named
 * {@link NotificationChannel}s and fans a notification out: for each recipient, it asks the
 * notification which channels apply (`via()`) and dispatches the payload down each one.
 *
 * {@link NotificationSender.send} accepts a single {@link Notifiable} or an array, so notifying many
 * recipients at once mirrors `Notification::send($users, ...)`. A channel name returned by `via()`
 * with no matching entry in the registry throws immediately - a misconfigured channel fails loudly
 * rather than dropping the delivery. Pair with {@link onDemand} to notify a raw address with no model.
 */

import { NotificationFailed, NotificationSending, NotificationSent } from './events'
import { FakeNotificationSender } from './fake'
import { delayOf, runInlineQueue, shouldQueue } from './queue'

import type { NotificationChannel } from './channels'
import type { NotificationEventDispatcher } from './events'
import type { Notifiable } from './notifiable'
import type { Notification } from './notification'
import type { NotificationQueue, QueuedNotificationJob } from './queue'

/**
 * Narrow a single recipient vs. a list - a typed wrapper over `Array.isArray`, whose built-in
 * signature widens the array branch to `any[]`. Keeping the guard local preserves the element type.
 *
 * @param value A single {@link Notifiable} or a readonly array of them.
 */
function isNotifiableArray(
  value: Notifiable | readonly Notifiable[],
): value is readonly Notifiable[] {
  return Array.isArray(value)
}

/**
 * Normalise a single recipient or a list into an array - the shared front of every dispatch path
 * ({@link NotificationSender.sendNow}/{@link NotificationSender.queue}). A single {@link Notifiable}
 * becomes a one-element array; an array passes through unchanged.
 *
 * @param notifiables A single {@link Notifiable} or a readonly array of them.
 */
function recipientsOf(notifiables: Notifiable | readonly Notifiable[]): readonly Notifiable[] {
  return isNotifiableArray(notifiables) ? notifiables : [notifiables]
}

/**
 * `NotificationSender` - dispatches notifications across channels.
 * Constructed with a `{ name: channel }`
 * registry; {@link NotificationSender.send} routes each recipient's notification to the channels its
 * `via()` names.
 */
export class NotificationSender {
  /** The seam queued notifications are deferred onto - see {@link NotificationSender.send}. */
  private queue: NotificationQueue
  /** The event seam, or `null` when no lifecycle events should fire. */
  private readonly events: NotificationEventDispatcher | null

  /**
   * @param channels A `{ channelName: NotificationChannel }` registry - the channels `via()` may
   *                 name (e.g. `{ mail: new MailChannel(...), database: new DatabaseChannel(...) }`).
   * @param queue    The {@link NotificationQueue} that queued notifications are deferred onto.
   *                 Defaults to {@link runInlineQueue}, which runs them immediately - so an
   *                 unconfigured sender treats queued notifications as ordinary synchronous sends
   * @param events   Where {@link NotificationSending}/{@link NotificationSent}/
   *                 {@link NotificationFailed} are dispatched. When omitted, no events fire.
   */
  constructor(
    private readonly channels: Readonly<Record<string, NotificationChannel>>,
    queue: NotificationQueue = runInlineQueue,
    events?: NotificationEventDispatcher,
  ) {
    this.queue = queue
    this.events = events ?? null
  }

  /**
   * Create a recording {@link FakeNotificationSender} in place of a real one. Swap the result in wherever a sender is used so a test can
   * assert what would have been sent without any channel running.
   */
  static fake(): FakeNotificationSender {
    return new FakeNotificationSender()
  }

  /**
   * Swap the {@link NotificationQueue} queued notifications are deferred onto. Returns `this` for chaining.
   *
   * @param queue The seam to defer queued notifications onto from now on.
   */
  setQueue(queue: NotificationQueue): this {
    this.queue = queue
    return this
  }

  /**
   * Send `notification` to one or many recipients - the `Notification::send` equivalent. Honours
   * queueing: a notification marked {@link ShouldQueue} (via `queueable(...)`) is handed to the
   * configured {@link NotificationQueue} per recipient via {@link NotificationSender.queue} rather
   * than delivered inline; every other notification is delivered immediately through
   * {@link NotificationSender.sendNow}. Use {@link NotificationSender.sendNow} directly to bypass the
   * queue regardless of the marker.
   *
   * @param notifiables A single recipient or an array of them.
   * @param notification The notification to deliver.
   * @throws If `via()` names a channel absent from the registry passed to the constructor.
   */
  async send(
    notifiables: Notifiable | readonly Notifiable[],
    notification: Notification,
  ): Promise<void> {
    if (shouldQueue(notification)) {
      await this.queue_(notifiables, notification)
      return
    }
    await this.sendNow(notifiables, notification)
  }

  /**
   * Deliver `notification` to one or many recipients immediately, bypassing the queue - the
   * `Notification::sendNow` equivalent. For each {@link Notifiable}, resolves the channels via
   * {@link Notification.via}, skips any the notification's {@link Notification.shouldSend} gate
   * rejects, and dispatches down the rest. Recipients are processed in order, and channels per
   * recipient in the order `via()` returns them. Called by {@link NotificationSender.send} for
   * non-queued notifications and by the queue seam when a queued one runs.
   *
   * @param notifiables A single recipient or an array of them.
   * @param notification The notification to deliver.
   * @throws If `via()` names a channel absent from the registry passed to the constructor; a
   *   {@link NotificationFailed} event is dispatched for it first.
   */
  async sendNow(
    notifiables: Notifiable | readonly Notifiable[],
    notification: Notification,
  ): Promise<void> {
    for (const notifiable of recipientsOf(notifiables)) {
      for (const channelName of notification.via(notifiable)) {
        if (!notification.shouldSend(notifiable, channelName)) continue
        let channel: NotificationChannel
        try {
          channel = this.channelFor(channelName)
        } catch (error) {
          // An unregistered channel is a delivery failure like any other: observers hear about it
          // through NotificationFailed, then the error propagates (the remaining channels are not tried).
          this.events?.dispatch(
            new NotificationFailed(notifiable, notification, channelName, error),
          )
          throw error
        }
        this.events?.dispatch(new NotificationSending(notifiable, notification, channelName))
        try {
          await channel.send(notifiable, notification)
        } catch (error) {
          this.events?.dispatch(
            new NotificationFailed(notifiable, notification, channelName, error),
          )
          throw error
        }
        this.events?.dispatch(new NotificationSent(notifiable, notification, channelName))
      }
    }
  }

  /**
   * Defer `notification` for one or many recipients onto the configured {@link NotificationQueue}
   * instead of delivering it now - the `Notification::queue` path. Each recipient gets its own
   * {@link QueuedNotificationJob} (so a multi-recipient send fans out into one job apiece), whose
   * {@link QueuedNotificationJob.handle} runs {@link NotificationSender.sendNow} for that recipient.
   * The default {@link runInlineQueue} runs each job immediately; a real seam defers it, honouring the
   * job's `delay`. Underscore-suffixed because `queue` is also the private field name.
   *
   * @param notifiables A single recipient or an array of them.
   * @param notification The notification to defer.
   */
  private async queue_(
    notifiables: Notifiable | readonly Notifiable[],
    notification: Notification,
  ): Promise<void> {
    const delay = delayOf(notification)
    for (const notifiable of recipientsOf(notifiables)) {
      const job: QueuedNotificationJob = {
        notification: notification.constructor.name,
        delay,
        handle: () => this.sendNow(notifiable, notification),
      }
      await this.queue.push(job)
    }
  }

  /**
   * Resolve a channel name to its registered {@link NotificationChannel} - the `ChannelManager`
   * `driver($name)` equivalent. Throws a descriptive {@link Error} when no channel is registered
   * under `name`, naming the unknown channel and the ones that are available.
   *
   * @param name The channel name returned by a notification's `via()`.
   */
  private channelFor(name: string): NotificationChannel {
    const channel = Object.hasOwn(this.channels, name) ? this.channels[name] : undefined
    if (channel === undefined) {
      const available = Object.keys(this.channels).join(', ') || '(none)'
      throw new Error(
        `No notification channel registered for [${name}]. Available channels: ${available}.`,
      )
    }
    return channel
  }
}
