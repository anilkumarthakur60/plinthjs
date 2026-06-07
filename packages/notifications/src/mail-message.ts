/**
 * The mail message value object — the Laravel `Illuminate\Notifications\Messages\MailMessage`
 * equivalent. A {@link MailMessage} is the structured email a notification's `toMail()` returns:
 * a subject, an optional greeting, a body assembled from ordered {@link MailMessage.line}s, and an
 * optional single call-to-action button ({@link MailMessage.action}).
 *
 * Every builder is fluent (returns `this`) so a `toMail` reads like Laravel's:
 * `new MailMessage().subject('Hi').greeting('Hello!').line('Welcome.').action('Go', url)`.
 * {@link MailMessage.render} flattens the accumulated state into a transport-agnostic shape (a
 * structured object plus a plain-text rendering) that a {@link MailChannel} transport can deliver.
 */

/** The rendered shape of a {@link MailMessage} — what {@link MailMessage.render} returns. */
export interface RenderedMailMessage {
  /** The email subject line, or `undefined` when none was set. */
  subject: string | undefined
  /** The opening greeting (e.g. `Hello!`), or `undefined` when none was set. */
  greeting: string | undefined
  /** The body paragraphs in the order they were added via {@link MailMessage.line}. */
  lines: readonly string[]
  /** The call-to-action button label, or `undefined` when no action was set. */
  actionText: string | undefined
  /** The call-to-action button URL, or `undefined` when no action was set. */
  actionUrl: string | undefined
  /** A plain-text rendering of the whole message, ready to drop into a text/plain part. */
  text: string
}

/**
 * `MailMessage` — a fluent, transport-agnostic email body, the
 * `Illuminate\Notifications\Messages\MailMessage` equivalent. Accumulate a subject, greeting,
 * body lines, and one action via the chainable builders, then {@link MailMessage.render} it for a
 * {@link MailChannel} transport.
 */
export class MailMessage {
  /** The subject line, set via {@link MailMessage.subject}. */
  private subjectLine: string | undefined
  /** The opening greeting, set via {@link MailMessage.greeting}. */
  private greetingLine: string | undefined
  /** The body paragraphs, appended in order by {@link MailMessage.line}. */
  private readonly bodyLines: string[] = []
  /** The call-to-action label, set via {@link MailMessage.action}. */
  private actionLabel: string | undefined
  /** The call-to-action URL, set via {@link MailMessage.action}. */
  private actionLink: string | undefined

  /**
   * Set the email subject — the `MailMessage::subject` equivalent. Returns `this` for chaining.
   *
   * @param subject The subject line.
   */
  subject(subject: string): this {
    this.subjectLine = subject
    return this
  }

  /**
   * Set the opening greeting (e.g. `Hello!`) — the `MailMessage::greeting` equivalent. Returns
   * `this` for chaining.
   *
   * @param greeting The greeting line.
   */
  greeting(greeting: string): this {
    this.greetingLine = greeting
    return this
  }

  /**
   * Append a body paragraph — the `MailMessage::line` equivalent. Lines render in the order added.
   * Returns `this` for chaining.
   *
   * @param line A single paragraph of body text.
   */
  line(line: string): this {
    this.bodyLines.push(line)
    return this
  }

  /**
   * Set the single call-to-action button — the `MailMessage::action` equivalent. A message carries
   * at most one action; calling this again overwrites the previous one. Returns `this` for chaining.
   *
   * @param text The button label (e.g. `Verify Email`).
   * @param url  The URL the button points at.
   */
  action(text: string, url: string): this {
    this.actionLabel = text
    this.actionLink = url
    return this
  }

  /**
   * Flatten the accumulated state into a {@link RenderedMailMessage} — a structured object plus a
   * plain-text rendering — ready for a {@link MailChannel} transport. The Laravel renderer produces
   * HTML via a Blade template; here we emit transport-agnostic data so any transport can format it.
   */
  render(): RenderedMailMessage {
    return {
      subject: this.subjectLine,
      greeting: this.greetingLine,
      lines: [...this.bodyLines],
      actionText: this.actionLabel,
      actionUrl: this.actionLink,
      text: this.toText(),
    }
  }

  /** Assemble the plain-text body: greeting, then each line, then the action as `label: url`. */
  private toText(): string {
    const parts: string[] = []
    if (this.greetingLine !== undefined) parts.push(this.greetingLine)
    parts.push(...this.bodyLines)
    if (this.actionLabel !== undefined && this.actionLink !== undefined) {
      parts.push(`${this.actionLabel}: ${this.actionLink}`)
    }
    return parts.join('\n\n')
  }
}
