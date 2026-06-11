/**
 * The notification base class — the Laravel `Illuminate\Notifications\Notification` equivalent. A
 * concrete notification subclasses {@link Notification} and declares which channels carry it via
 * {@link Notification.via}, then implements one payload builder per channel: {@link Notification.toArray}
 * for array/database-style channels, {@link Notification.toMail} for email, and (optionally)
 * {@link Notification.toDatabase} when the stored shape should differ from {@link Notification.toArray}.
 *
 * The base supplies sensible defaults and clear failures: {@link Notification.toDatabase} falls back
 * to {@link Notification.toArray}, and every builder that a subclass leaves unimplemented throws a
 * descriptive {@link Error} naming the missing method — so requesting a channel whose payload was
 * never written fails loudly rather than silently delivering nothing.
 */

import { BroadcastMessage } from './broadcast'

import type { MailMessage } from './mail-message'
import type { Notifiable } from './notifiable'

/**
 * `Notification` — the abstract base every notification extends, the
 * `Illuminate\Notifications\Notification` equivalent. Subclasses declare their channels in
 * {@link Notification.via} and implement the matching `to*` payload builders.
 */
export abstract class Notification {
  /**
   * The channels this notification should be delivered on for `notifiable` — the
   * `Notification::via($notifiable)` equivalent. Returns channel names (e.g. `['mail', 'database']`)
   * the {@link NotificationSender} then resolves against its channel registry.
   *
   * @param notifiable The recipient, so routing can vary per recipient (e.g. honour preferences).
   */
  abstract via(notifiable: Notifiable): string[]

  /**
   * Gate whether this notification should actually be delivered to `notifiable` on `channel` — the
   * `Notification::shouldSend($notifiable, $channel)` equivalent. Returning `false` skips that one
   * channel for that one recipient (the others still send). The base allows every channel; override
   * to honour per-recipient, per-channel preferences. Consulted by {@link NotificationSender} after
   * {@link Notification.via} but before the channel runs.
   *
   * @param _notifiable The recipient being delivered to.
   * @param _channel    The channel name `via()` returned that is about to run.
   */
  shouldSend(_notifiable: Notifiable, _channel: string): boolean {
    return true
  }

  /**
   * The notification's array representation — the `Notification::toArray` equivalent, and the
   * default source for {@link Notification.toDatabase}. Override in subclasses that use array- or
   * database-backed channels; the base throws to flag the missing implementation.
   *
   * @param _notifiable The recipient (unused by the base; subclasses may read it).
   */
  toArray(_notifiable: Notifiable): Record<string, unknown> {
    throw this.unimplemented('toArray')
  }

  /**
   * The notification's mail representation — the `Notification::toMail` equivalent. Override in
   * subclasses delivered on the `mail` channel to return a built {@link MailMessage}; the base
   * throws to flag the missing implementation.
   *
   * @param _notifiable The recipient (unused by the base; subclasses may read it).
   */
  toMail(_notifiable: Notifiable): MailMessage {
    throw this.unimplemented('toMail')
  }

  /**
   * The notification's database representation — the `Notification::toDatabase` / `toArray`
   * equivalent. Defaults to {@link Notification.toArray} so a single payload serves both, exactly as
   * Laravel does; override only when the stored shape should differ from the array shape.
   *
   * @param notifiable The recipient, forwarded to {@link Notification.toArray}.
   */
  toDatabase(notifiable: Notifiable): Record<string, unknown> {
    return this.toArray(notifiable)
  }

  /**
   * The notification's broadcast representation — the `Notification::toBroadcast` equivalent.
   * Defaults to wrapping {@link Notification.toArray} in a {@link BroadcastMessage}, exactly as
   * Laravel's `BroadcastChannel` falls back when no `toBroadcast` is written; override when the
   * broadcast payload should differ from the array shape.
   *
   * @param notifiable The recipient, forwarded to {@link Notification.toArray} by the default.
   */
  toBroadcast(notifiable: Notifiable): BroadcastMessage {
    return new BroadcastMessage(this.toArray(notifiable))
  }

  /**
   * Build the {@link Error} thrown when a payload builder is requested but the subclass never
   * implemented it. The message names both the concrete notification class and the missing method,
   * so a misconfigured `via()`/builder pairing is obvious at the throw site.
   *
   * @param method The unimplemented builder's name (e.g. `toMail`).
   */
  private unimplemented(method: string): Error {
    return new Error(
      `Notification [${this.constructor.name}] does not implement [${method}()]. ` +
        `Implement it, or remove its channel from via().`,
    )
  }
}
