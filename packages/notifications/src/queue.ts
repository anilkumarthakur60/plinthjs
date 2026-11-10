/**
 * The queued-notification seam — the Laravel `Illuminate\Notifications\Notification implements
 * ShouldQueue` / `SendQueuedNotifications` equivalent. A notification can opt in to being *queued*
 * (handed to a background worker) rather than sent inline. Because Plinth notifications are plain
 * classes rather than container-resolved jobs, the opt-in is expressed as a branded {@link SHOULD_QUEUE}
 * flag the {@link NotificationSender} reads, mirroring how `@plinthjs/events` marks queued listeners.
 *
 * When a notification is queued, the sender wraps the deferred send in a {@link QueuedNotificationJob}
 * and pushes it onto an injectable {@link NotificationQueue}. The default ({@link runInlineQueue})
 * runs each job the moment it is pushed, so an unconfigured sender treats queued notifications exactly
 * like synchronous ones — Laravel's `sync` connection behaviour. Everything here is dependency-free:
 * inject any `{ push(job) }` (a real queue driver, an in-memory array, a test spy) to defer for real.
 */

/**
 * A unit of deferred delivery as seen by a {@link NotificationQueue} — the Laravel
 * `SendQueuedNotifications` envelope equivalent. The sender wraps a queued notification's would-be
 * delivery in one of these and pushes it onto the configured seam; calling {@link QueuedNotificationJob.handle}
 * performs the deferred {@link NotificationSender.sendNow}.
 */
export interface QueuedNotificationJob {
  /** The notification's class name, for inspection/logging by a seam (Laravel's stored `type`). */
  readonly notification: string
  /**
   * The delay, in milliseconds, the notification asked to be held for before delivery, or `undefined`
   * when none was requested — the Laravel `$notification->delay` equivalent. The default inline seam
   * ignores it (runs immediately); a real queue driver honours it.
   */
  readonly delay: number | undefined
  /** Perform the deferred delivery — runs the underlying {@link NotificationSender.sendNow}. */
  handle(): Promise<void>
}

/**
 * The seam a {@link NotificationSender} hands queued notifications to instead of delivering them
 * inline — the Laravel `Illuminate\Contracts\Queue\Queue` connection notifications are dispatched
 * onto. Intentionally a single method so an in-memory array, a real queue driver, or a test spy all
 * satisfy it. The default ({@link runInlineQueue}) runs each job immediately.
 */
export interface NotificationQueue {
  /** Accept a job for later (or immediate) execution. The Laravel `Queue::push`/`later` equivalent. */
  push(job: QueuedNotificationJob): void | Promise<void>
}

/**
 * Property key marking a notification as queueable — the Laravel `implements ShouldQueue` equivalent,
 * expressed as a branded flag because a queued send is decided per instance. Set it to `true` (most
 * simply by extending the marker convention via {@link queueable}) to defer a notification onto the
 * {@link NotificationQueue} when sent through {@link NotificationSender.send}.
 */
export const SHOULD_QUEUE: unique symbol = Symbol('plinth.notifications.shouldQueue')

/**
 * Property key carrying a queued notification's delay, in milliseconds — the Laravel
 * `$notification->delay` equivalent. Optional; read by {@link delayOf} and surfaced on the
 * {@link QueuedNotificationJob} so a real queue driver can hold the job before running it.
 */
export const QUEUE_DELAY: unique symbol = Symbol('plinth.notifications.delay')

/**
 * A notification that opts in to being queued — the Laravel `ShouldQueue` marker equivalent. Carries
 * the branded {@link SHOULD_QUEUE} flag (and an optional {@link QUEUE_DELAY}); the
 * {@link NotificationSender} reads it to decide between an inline send and a deferred one. A structural
 * brand, not a base class, so it composes with the existing {@link Notification} hierarchy.
 */
export interface ShouldQueue {
  /** When `true`, {@link NotificationSender.send} defers this notification onto its queue seam. */
  readonly [SHOULD_QUEUE]: true
  /** Optional delay in milliseconds the seam should hold the job for before delivery. */
  readonly [QUEUE_DELAY]?: number
}

/** Whether `notification` is marked {@link SHOULD_QUEUE} and should be deferred onto the queue seam. */
export function shouldQueue(notification: object): notification is ShouldQueue {
  return (notification as Partial<ShouldQueue>)[SHOULD_QUEUE] === true
}

/** The {@link QUEUE_DELAY} (ms) set on `notification`, or `undefined` when none was requested. */
export function delayOf(notification: object): number | undefined {
  return (notification as Partial<ShouldQueue>)[QUEUE_DELAY]
}

/**
 * Mark `notification` as queued so {@link NotificationSender.send} defers it onto its
 * {@link NotificationQueue} instead of delivering inline — the Laravel `implements ShouldQueue`
 * equivalent applied to an instance. Optionally hold the job for `delay` milliseconds (the
 * `->delay(...)` equivalent). Mutates and returns `notification` so it reads fluently at the call
 * site: `sender.send(user, queueable(new Welcome(), 5000))`.
 *
 * @param notification The notification instance to mark for queueing.
 * @param delay        Optional delay in milliseconds before the job should run.
 */
export function queueable<T extends object>(notification: T, delay?: number): T & ShouldQueue {
  const marked = notification as T & { [SHOULD_QUEUE]: true; [QUEUE_DELAY]?: number }
  marked[SHOULD_QUEUE] = true
  if (delay !== undefined) marked[QUEUE_DELAY] = delay
  return marked
}

/**
 * The default {@link NotificationQueue}: runs every job inline the moment it is pushed, so a sender
 * with no configured queue behaves exactly as if its queued notifications were sent synchronously.
 * Mirrors Laravel's `sync` queue connection — the delay is ignored (no real worker to hold the job).
 */
export const runInlineQueue: NotificationQueue = {
  async push(job: QueuedNotificationJob): Promise<void> {
    await job.handle()
  },
}
