/**
 * Mail lifecycle events — the Laravel `Illuminate\Mail\Events\MessageSending` /
 * `Illuminate\Mail\Events\MessageSent` equivalents, plus the structural dispatcher seam the
 * {@link Mailer} fires them through.
 *
 * The seam is intentionally minimal — any `{ dispatch(event: object): void }` satisfies it, so a
 * real event bus (`@plinthjs/events`), a logging shim, or a plain recording array all plug in without
 * this package depending on one. A mailer constructed without the seam dispatches nothing.
 */

import type { EmailMessage } from './mailable'
import type { SentMessage } from './transport'

/**
 * The dispatcher seam mail events are fired through — a structural slice of an event bus. Provide
 * any object with a synchronous `dispatch(event)`; the {@link Mailer} fires {@link MessageSending}
 * and {@link MessageSent} instances into it.
 */
export interface MailEventDispatcher {
  /** Receive one dispatched event object. */
  dispatch(event: object): void
}

/**
 * `MessageSending` — fired immediately before a message is handed to the transport, the Laravel
 * `Illuminate\Mail\Events\MessageSending` equivalent. Carries the fully resolved message (global
 * "from"/"to" overrides already applied), so a listener observes exactly what will be dispatched.
 */
export class MessageSending {
  /**
   * @param message The resolved message about to be handed to the transport.
   */
  constructor(readonly message: EmailMessage) {}
}

/**
 * `MessageSent` — fired after the transport accepted a message, the Laravel
 * `Illuminate\Mail\Events\MessageSent` equivalent. Carries the transport receipt, which includes
 * both the assigned id and the message that was sent.
 */
export class MessageSent {
  /**
   * @param sent The transport receipt for the dispatched message.
   */
  constructor(readonly sent: SentMessage) {}
}
