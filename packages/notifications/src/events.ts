/**
 * Notification lifecycle events — the Laravel `Illuminate\Notifications\Events\*` equivalents
 * ({@link NotificationSending}, {@link NotificationSent}, {@link NotificationFailed}), plus the
 * structural dispatcher seam the `NotificationSender` fires them through.
 *
 * The seam is intentionally minimal — any `{ dispatch(event: object): void }` satisfies it, so a
 * real event bus, a logging shim, or a plain recording array all plug in without this package
 * depending on one. A sender constructed without the seam dispatches nothing.
 *
 * Per recipient and channel, the order is: {@link NotificationSending} before the channel runs,
 * then {@link NotificationSent} on success or {@link NotificationFailed} (with the thrown error)
 * on failure — after which the failure is rethrown, so observing never swallows it.
 */

import type { Notifiable } from './notifiable'
import type { Notification } from './notification'

/**
 * The dispatcher seam notification events are fired through — a structural slice of an event bus.
 * Provide any object with a synchronous `dispatch(event)`.
 */
export interface NotificationEventDispatcher {
  /** Receive one dispatched event object. */
  dispatch(event: object): void
}

/**
 * `NotificationSending` — fired immediately before a channel delivers, the Laravel
 * `Illuminate\Notifications\Events\NotificationSending` equivalent.
 */
export class NotificationSending {
  /**
   * @param notifiable   The recipient about to be delivered to.
   * @param notification The notification being delivered.
   * @param channel      The channel name about to carry it.
   */
  constructor(
    readonly notifiable: Notifiable,
    readonly notification: Notification,
    readonly channel: string,
  ) {}
}

/**
 * `NotificationSent` — fired after a channel delivered successfully, the Laravel
 * `Illuminate\Notifications\Events\NotificationSent` equivalent.
 */
export class NotificationSent {
  /**
   * @param notifiable   The recipient that was delivered to.
   * @param notification The notification that was delivered.
   * @param channel      The channel name that carried it.
   */
  constructor(
    readonly notifiable: Notifiable,
    readonly notification: Notification,
    readonly channel: string,
  ) {}
}

/**
 * `NotificationFailed` — fired when a channel throws, the Laravel
 * `Illuminate\Notifications\Events\NotificationFailed` equivalent. The sender rethrows the error
 * after dispatching, so this event observes failures without swallowing them.
 */
export class NotificationFailed {
  /**
   * @param notifiable   The recipient the delivery was for.
   * @param notification The notification that failed to deliver.
   * @param channel      The channel name that threw.
   * @param error        The thrown error, untouched.
   */
  constructor(
    readonly notifiable: Notifiable,
    readonly notification: Notification,
    readonly channel: string,
    readonly error: unknown,
  ) {}
}
