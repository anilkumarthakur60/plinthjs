/**
 * Transports — the Laravel `Symfony\Component\Mailer\Transport\TransportInterface` equivalent. A
 * {@link Transport} is the lowest layer of the mail stack: it accepts a resolved
 * {@link EmailMessage} and dispatches it, returning a {@link SentMessage} carrying the assigned id.
 *
 * No transport here touches the network. {@link ArrayTransport} captures messages in memory for
 * assertions (the `array` mailer equivalent), and {@link LogTransport} renders them to an injected
 * sink (the `log` mailer equivalent). Message ids come from an injected counter, so they are
 * deterministic in tests — nothing reads the wall clock or a global random source.
 */

import type { EmailMessage } from './mailable'

/** Format a single address as `Name <email>` or bare `email`. */
function formatAddress(a: { email: string; name?: string }): string {
  return a.name ? `${a.name} <${a.email}>` : a.email
}

/**
 * The receipt returned after a transport accepts a message — the Laravel
 * `Symfony\Component\Mailer\SentMessage` equivalent. `id` uniquely identifies the dispatch.
 */
export interface SentMessage {
  /** The transport-assigned message id, e.g. `array-1`. */
  id: string
  /** The message that was sent (a snapshot, as handed to the transport). */
  message: EmailMessage
}

/**
 * The transport contract — the Laravel `TransportInterface` equivalent. A single async
 * {@link Transport.send} accepts a resolved message and resolves to its {@link SentMessage}.
 */
export interface Transport {
  /** Dispatch a message, resolving to the receipt. */
  send(message: EmailMessage): Promise<SentMessage>
}

/** Options shared by the built-in transports — injects the id sequence so receipts are testable. */
export interface TransportOptions {
  /** A function returning the next sequence number. Defaults to a private incrementing counter. */
  sequence?: () => number
}

/** Build the default monotonic sequence used when none is injected. */
function defaultSequence(): () => number {
  let n = 0
  return () => {
    n += 1
    return n
  }
}

/**
 * `ArrayTransport` — the in-memory `Illuminate\Mail` array transport equivalent. Every sent
 * message is pushed onto the public {@link ArrayTransport.sent} array (and returned in the
 * receipt), so tests can assert on exactly what was dispatched without any I/O.
 */
export class ArrayTransport implements Transport {
  /** Every message handed to {@link ArrayTransport.send}, in send order. Inspect this in tests. */
  readonly sent: EmailMessage[] = []
  private readonly nextSeq: () => number

  /**
   * @param options Injects the id sequence; defaults to a private counter starting at `1` so each
   *                transport instance numbers its own messages deterministically.
   */
  constructor(options: TransportOptions = {}) {
    this.nextSeq = options.sequence ?? defaultSequence()
  }

  /** {@inheritDoc Transport.send} */
  async send(message: EmailMessage): Promise<SentMessage> {
    this.sent.push(message)
    return { id: `array-${this.nextSeq()}`, message }
  }

  /** The most recently sent message, or `null` when nothing has been sent yet. */
  last(): EmailMessage | null {
    return this.sent.length > 0 ? this.sent.at(-1)! : null
  }

  /** Discard every captured message. Handy between assertions. */
  flush(): void {
    this.sent.length = 0
  }
}

/** The destination {@link LogTransport} writes formatted messages to — receives one line. */
export type LogSink = (line: string) => void

/**
 * `LogTransport` — the `Illuminate\Mail` log transport equivalent. Rather than delivering, it
 * formats each message into a human-readable block and hands it to the injected {@link LogSink}
 * (`console.log` by default). Useful for local development and tests that assert on output.
 */
export class LogTransport implements Transport {
  private readonly sink: LogSink
  private readonly nextSeq: () => number

  /**
   * @param sink    Where formatted messages are written. Defaults to `console.log`; tests pass a
   *                capturing function.
   * @param options Injects the id sequence; defaults to a private counter.
   */
  constructor(
    sink: LogSink = (line) => {
      console.log(line)
    },
    options: TransportOptions = {},
  ) {
    this.sink = sink
    this.nextSeq = options.sequence ?? defaultSequence()
  }

  /** {@inheritDoc Transport.send} */
  async send(message: EmailMessage): Promise<SentMessage> {
    const id = `log-${this.nextSeq()}`
    this.sink(LogTransport.format(message, id))
    return { id, message }
  }

  /** Render a message into a stable, human-readable block. Pure — used by {@link LogTransport.send}. */
  static format(message: EmailMessage, id: string): string {
    const list = (addrs: readonly { email: string; name?: string }[]): string =>
      addrs.map((a) => formatAddress(a)).join(', ')

    const lines: string[] = [`Message-Id: ${id}`]
    if (message.from) lines.push(`From: ${formatAddress(message.from)}`)
    if (message.to.length > 0) lines.push(`To: ${list(message.to)}`)
    if (message.cc.length > 0) lines.push(`Cc: ${list(message.cc)}`)
    if (message.bcc.length > 0) lines.push(`Bcc: ${list(message.bcc)}`)
    if (message.replyTo.length > 0) lines.push(`Reply-To: ${list(message.replyTo)}`)
    if (message.subject !== null) lines.push(`Subject: ${message.subject}`)
    if (message.attachments.length > 0) {
      lines.push(`Attachments: ${message.attachments.map((a) => a.filename).join(', ')}`)
    }
    lines.push('', message.html ?? message.text ?? '')
    return lines.join('\n')
  }
}
