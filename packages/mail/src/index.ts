/**
 * @mason/mail — the Laravel `Illuminate\Mail` equivalent.
 *
 * Mailables (fluent, or subclass-and-override-`build()`), a swappable {@link Transport} contract,
 * and the {@link Mailer} that drives the send lifecycle. Two test/dev transports ship in the box:
 * {@link ArrayTransport} captures messages in memory for assertions, and {@link LogTransport}
 * renders them to an injected sink. No transport here touches the network, and message ids come
 * from an injected counter — so the whole stack is deterministic in tests.
 */

/** The Mason version this build of `mail` ships with. */
export const VERSION = '0.1.0'

export {
  type Address,
  type Attachment,
  type EmailMessage,
  Mailable,
  type Recipients,
} from './mailable'
export { Mailer, PendingMail, type Sendable } from './mailer'
export {
  ArrayTransport,
  type LogSink,
  LogTransport,
  type SentMessage,
  type Transport,
  type TransportOptions,
} from './transport'
