/**
 * @plinthjs/notifications.
 *
 * A channel-agnostic notification system. Subclass {@link Notification}, declare its channels in
 * `via()`, and implement the matching payload builders (`toArray`/`toMail`/`toDatabase`). A
 * {@link NotificationSender} fans the notification out across its registered channels -
 * {@link ArrayChannel} (records for tests), {@link DatabaseChannel} (persists via an injected store),
 * and {@link MailChannel} (renders a {@link MailMessage} to an injected transport) - for one
 * {@link Notifiable} or many. {@link onDemand} notifies a raw address with no model behind it.
 *
 * Fully dependency-free: every backend (database store, mail transport) is injected, so nothing here
 * is bound to a concrete I/O implementation.
 */

/** The Plinth version this build of `notifications` ships with. */
export const VERSION = '0.1.0'

export {
  type Broadcaster,
  BroadcastChannel,
  type BroadcastChannelOptions,
  BroadcastMessage,
  type ChannelObjectBroadcaster,
  type NamedChannel,
} from './broadcast'
export {
  ArrayChannel,
  DatabaseChannel,
  type DatabaseNotificationRecord,
  type DatabaseNotificationStore,
  MailChannel,
  type MailTransport,
  type NotificationChannel,
  type RecordedNotification,
} from './channels'
export {
  DatabaseNotificationCollection,
  type DatabaseNotificationCollectionOptions,
  type DatabaseNotificationRow,
  InMemoryNotificationStore,
  type InMemoryNotificationStoreOptions,
  type ReadableNotificationStore,
} from './database'
export {
  type NotificationEventDispatcher,
  NotificationFailed,
  NotificationSending,
  NotificationSent,
} from './events'
export {
  fake,
  FakeNotificationSender,
  type NotificationClass,
  type SentNotification,
  type SentPredicate,
} from './fake'
export { MailMessage, type MailMessageLevel, type RenderedMailMessage } from './mail-message'
export { AnonymousNotifiable, type Notifiable, onDemand } from './notifiable'
export { Notification } from './notification'
export {
  delayOf,
  type NotificationQueue,
  QUEUE_DELAY,
  type QueuedNotificationJob,
  queueable,
  runInlineQueue,
  SHOULD_QUEUE,
  shouldQueue,
  type ShouldQueue,
} from './queue'
export { NotificationSender } from './sender'
