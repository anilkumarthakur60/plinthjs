/**
 * The mail message value object — the Laravel `Illuminate\Notifications\Messages\MailMessage`
 * equivalent. A {@link MailMessage} is the structured email a notification's `toMail()` returns:
 * a subject, an optional greeting, a body assembled from ordered {@link MailMessage.line}s, an
 * optional single call-to-action button ({@link MailMessage.action}), an optional closing
 * {@link MailMessage.salutation}, and a {@link MailMessage.level} that tints the action button.
 *
 * Every builder is fluent (returns `this`) so a `toMail` reads like Laravel's:
 * `new MailMessage().subject('Hi').greeting('Hello!').line('Welcome.').action('Go', url)`.
 * {@link MailMessage.render} flattens the accumulated state into a transport-agnostic shape — the
 * structured fields, a plain-text rendering, **and** a clean inline-styled HTML rendering (the
 * Laravel `notifications::email` Blade template equivalent, condensed) — so a {@link MailChannel}
 * transport can deliver whichever part it prefers.
 */

/** The severity of a {@link MailMessage} — the Laravel `$level` (`info`/`success`/`error`). */
export type MailMessageLevel = 'info' | 'success' | 'error'

/** The action-button background per {@link MailMessageLevel} — Laravel's button color classes. */
const BUTTON_COLORS: Record<MailMessageLevel, string> = {
  info: '#2d3748',
  success: '#48bb78',
  error: '#e3342f',
}

/** Escape the five characters that are significant in HTML so literals render verbatim. */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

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
  /** The closing salutation (e.g. `Regards, Plinth`), or `undefined` when none was set. */
  salutation: string | undefined
  /** The message level — `info` unless {@link MailMessage.level} (or `success`/`error`) was used. */
  level: MailMessageLevel
  /** A plain-text rendering of the whole message, ready to drop into a text/plain part. */
  text: string
  /** A clean, inline-styled HTML rendering of the whole message, ready for a text/html part. */
  html: string
}

/**
 * `MailMessage` — a fluent, transport-agnostic email body, the
 * `Illuminate\Notifications\Messages\MailMessage` equivalent. Accumulate a subject, greeting,
 * body lines, one action, a salutation, and a level via the chainable builders, then
 * {@link MailMessage.render} it for a {@link MailChannel} transport.
 */
export class MailMessage {
  /** The subject line, set via {@link MailMessage.subject}. */
  private subjectLine: string | undefined
  /** The opening greeting, set via {@link MailMessage.greeting}. */
  private greetingLine: string | undefined
  /** The body paragraphs, appended in order by {@link MailMessage.line}/{@link MailMessage.lines}. */
  private readonly bodyLines: string[] = []
  /** The call-to-action label, set via {@link MailMessage.action}. */
  private actionLabel: string | undefined
  /** The call-to-action URL, set via {@link MailMessage.action}. */
  private actionLink: string | undefined
  /** The closing salutation, set via {@link MailMessage.salutation}. */
  private salutationLine: string | undefined
  /** The message level, set via {@link MailMessage.level}/`success()`/`error()`. */
  private levelValue: MailMessageLevel = 'info'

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
   * Append several body paragraphs at once — the `MailMessage::lines` equivalent. Order is
   * preserved. Returns `this` for chaining.
   *
   * @param lines The paragraphs to append, in order.
   */
  lines(lines: readonly string[]): this {
    for (const line of lines) this.bodyLines.push(line)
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
   * Set the closing salutation (e.g. `Regards, Plinth`) — the `MailMessage::salutation` equivalent.
   * Returns `this` for chaining.
   *
   * @param salutation The salutation line.
   */
  salutation(salutation: string): this {
    this.salutationLine = salutation
    return this
  }

  /**
   * Set the message level — the `MailMessage::level` equivalent. The level tints the action
   * button in the HTML rendering (`info` slate, `success` green, `error` red). Returns `this`.
   *
   * @param level One of `info`, `success`, or `error`.
   */
  level(level: MailMessageLevel): this {
    this.levelValue = level
    return this
  }

  /** Mark the message as reporting a successful operation — the `MailMessage::success` equivalent. */
  success(): this {
    return this.level('success')
  }

  /** Mark the message as reporting an error — the `MailMessage::error` equivalent. */
  error(): this {
    return this.level('error')
  }

  /**
   * Flatten the accumulated state into a {@link RenderedMailMessage} — the structured fields plus
   * matching plain-text and HTML renderings — ready for a {@link MailChannel} transport. The
   * Laravel renderer produces HTML via a Blade template; here the HTML is assembled in-house with
   * inline styles (and every literal HTML-escaped), so it needs no template engine or stylesheet.
   */
  render(): RenderedMailMessage {
    return {
      subject: this.subjectLine,
      greeting: this.greetingLine,
      lines: [...this.bodyLines],
      actionText: this.actionLabel,
      actionUrl: this.actionLink,
      salutation: this.salutationLine,
      level: this.levelValue,
      text: this.toText(),
      html: this.toHtml(),
    }
  }

  /** Assemble the plain-text body: greeting, lines, the action as `label: url`, then salutation. */
  private toText(): string {
    const parts: string[] = []
    if (this.greetingLine !== undefined) parts.push(this.greetingLine)
    parts.push(...this.bodyLines)
    if (this.actionLabel !== undefined && this.actionLink !== undefined) {
      parts.push(`${this.actionLabel}: ${this.actionLink}`)
    }
    if (this.salutationLine !== undefined) parts.push(this.salutationLine)
    return parts.join('\n\n')
  }

  /** Assemble the inline-styled HTML body — greeting, lines, action button, salutation, in order. */
  private toHtml(): string {
    const parts: string[] = []
    if (this.greetingLine !== undefined) {
      parts.push(
        `<h1 style="margin: 0 0 16px; font-size: 18px; font-weight: bold; color: #3d4852;">${escapeHtml(this.greetingLine)}</h1>`,
      )
    }
    for (const line of this.bodyLines) {
      parts.push(`<p style="margin: 0 0 16px; font-size: 16px;">${escapeHtml(line)}</p>`)
    }
    if (this.actionLabel !== undefined && this.actionLink !== undefined) {
      parts.push(
        `<a href="${escapeHtml(this.actionLink)}" style="display: inline-block; margin: 0 0 16px; padding: 8px 18px; border-radius: 4px; background-color: ${BUTTON_COLORS[this.levelValue]}; color: #ffffff; font-size: 16px; text-decoration: none;">${escapeHtml(this.actionLabel)}</a>`,
      )
    }
    if (this.salutationLine !== undefined) {
      parts.push(`<p style="margin: 0; font-size: 16px;">${escapeHtml(this.salutationLine)}</p>`)
    }
    return `<div style="font-family: -apple-system, 'Segoe UI', sans-serif; color: #3d4852; line-height: 1.5;">${parts.join('')}</div>`
  }
}
