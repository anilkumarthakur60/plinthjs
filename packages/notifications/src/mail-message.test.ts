import { describe, expect, it } from 'vitest'

import { MailMessage } from './mail-message'

describe('MailMessage', () => {
  it('renders an empty message with undefined fields and empty body', () => {
    const rendered = new MailMessage().render()
    expect(rendered).toStrictEqual({
      subject: undefined,
      greeting: undefined,
      lines: [],
      actionText: undefined,
      actionUrl: undefined,
      text: '',
    })
  })

  it('fluent builders return the same instance for chaining', () => {
    const message = new MailMessage()
    expect(message.subject('Hi')).toBe(message)
    expect(message.greeting('Hello!')).toBe(message)
    expect(message.line('Welcome.')).toBe(message)
    expect(message.action('Go', 'https://x.test')).toBe(message)
  })

  it('captures subject, greeting, ordered lines, and the action', () => {
    const rendered = new MailMessage()
      .subject('Welcome')
      .greeting('Hello!')
      .line('Thanks for joining.')
      .line('Let us get you started.')
      .action('Verify Email', 'https://x.test/verify')
      .render()

    expect(rendered.subject).toBe('Welcome')
    expect(rendered.greeting).toBe('Hello!')
    expect(rendered.lines).toStrictEqual(['Thanks for joining.', 'Let us get you started.'])
    expect(rendered.actionText).toBe('Verify Email')
    expect(rendered.actionUrl).toBe('https://x.test/verify')
  })

  it('action overwrites a previous action', () => {
    const rendered = new MailMessage()
      .action('First', 'https://x.test/first')
      .action('Second', 'https://x.test/second')
      .render()
    expect(rendered.actionText).toBe('Second')
    expect(rendered.actionUrl).toBe('https://x.test/second')
  })

  it('renders plain text as greeting, lines, then action joined by blank lines', () => {
    const rendered = new MailMessage()
      .greeting('Hello!')
      .line('Line one.')
      .line('Line two.')
      .action('Confirm', 'https://x.test/confirm')
      .render()

    expect(rendered.text).toBe(
      'Hello!\n\nLine one.\n\nLine two.\n\nConfirm: https://x.test/confirm',
    )
  })

  it('omits the greeting and action from text when not set', () => {
    const rendered = new MailMessage().line('Only a line.').render()
    expect(rendered.text).toBe('Only a line.')
  })

  it('renders a fresh copy of lines so later mutation does not leak', () => {
    const message = new MailMessage().line('one')
    const first = message.render()
    message.line('two')
    expect(first.lines).toStrictEqual(['one'])
  })
})
