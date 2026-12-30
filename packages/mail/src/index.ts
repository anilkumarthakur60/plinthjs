/**
 * @plinthjs/mail.
 *
 * Mailables (fluent, or subclass-and-override-`build()`) with a full envelope, attachments
 * (in-memory data or a path), and an in-house Markdown body renderer; a swappable
 * {@link Transport} contract; and the {@link Mailer} that drives the send lifecycle. Two test/dev
 * transports ship in the box: {@link ArrayTransport} captures full messages in memory for
 * assertions, and {@link LogTransport} renders them to an injected sink. No transport here touches
 * the network, and message ids come from an injected counter - so the whole stack is deterministic
 * in tests. {@link Mailer} also exposes a dependency-free queue seam ({@link Mailer.queue}/
 * {@link Mailer.later}), and {@link FakeMailer} records sent/queued mailables for assertions.
 */

/** The Plinth version this build of `mail` ships with. */
export const VERSION = '0.1.0'

export { mailCommands } from './commands'
export { type MailEventDispatcher, MessageSending, MessageSent } from './events'
export { type MailableClass, type MailablePredicate, FakeMailer, fake } from './fake'
export {
  type Address,
  type Attachable,
  Attachment,
  type AttachmentDisk,
  type AttachmentFactories,
  type AttachmentOptions,
  type EmailMessage,
  Mailable,
  type Metadata,
  type Priority,
  type Recipients,
  type ViewData,
} from './mailable'
export { Content, type ContentOptions, Envelope, type EnvelopeOptions } from './mailables'
export {
  type MailDispatcher,
  type MailerOptions,
  type MailMarkdownOptions,
  type MailQueueSeam,
  type MailViewRenderer,
  Mailer,
  PendingMail,
  type QueuedMail,
  type Sendable,
} from './mailer'
export {
  type MailerConfig,
  type MailerFactory,
  MailManager,
  type MailManagerOptions,
  type TransportFactory,
} from './manager'
export {
  type HttpTransportOptions,
  MailgunTransport,
  type MailgunOptions,
  MailHttpError,
  PostmarkTransport,
  type PostmarkOptions,
  ResendTransport,
  type ResendOptions,
  SesTransport,
  type SesOptions,
} from './http-transports'
export {
  AllTransportsFailedError,
  FailoverTransport,
  type MultiTransportOptions,
  RoundRobinTransport,
} from './multi-transport'
export { SendmailError, type SendmailOptions, SendmailTransport } from './sendmail'
export {
  defaultMarkdownTheme,
  escapeMarkdown,
  type MarkdownElement,
  type MarkdownOptions,
  type MarkdownTheme,
  renderMarkdown,
  type RenderedMarkdown,
} from './markdown'
export { oauthToken, type OAuthTokenOptions } from './oauth'
export { packMessage, unpackMessage } from './packing'
export { SmtpError, type SmtpEncryption, type SmtpOptions, SmtpTransport } from './smtp'
export {
  ArrayTransport,
  type LogSink,
  LogTransport,
  type SentMessage,
  type Transport,
  type TransportOptions,
} from './transport'
