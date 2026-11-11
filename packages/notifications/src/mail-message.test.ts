import { describe, expect, it } from 'vitest'

import { MailMessage } from './mail-message'

/** Render an action mail at the given level - hoisted for the level-tinting assertions. */
const renderAtLevel = (level: 'info' | 'success' | 'error'): string =>
  new MailMessage().level(level).action('Go', 'https://x.test').render().html

describe('MailMessage', () => {
  it('renders an empty message with undefined fields and empty body', () => {
    const rendered = new MailMessage().render()
    expect(rendered).toStrictEqual({
      subject: undefined,
      greeting: undefined,
      lines: [],
      actionText: undefined,
      actionUrl: undefined,
      salutation: undefined,
      level: 'info',
      text: '',
      html: expect.stringContaining('<div'),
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

  describe('lines / salutation / level', () => {
    it('lines() appends several paragraphs in order, mixing with line()', () => {
      const rendered = new MailMessage()
        .line('first')
        .lines(['second', 'third'])
        .line('fourth')
        .render()
      expect(rendered.lines).toStrictEqual(['first', 'second', 'third', 'fourth'])
    })

    it('captures the salutation and appends it to the plain text', () => {
      const rendered = new MailMessage()
        .greeting('Hello!')
        .line('Body.')
        .salutation('Regards, Plinth')
        .render()
      expect(rendered.salutation).toBe('Regards, Plinth')
      expect(rendered.text).toBe('Hello!\n\nBody.\n\nRegards, Plinth')
    })

    it('defaults to the info level and honours level()/success()/error()', () => {
      expect(new MailMessage().render().level).toBe('info')
      expect(new MailMessage().level('success').render().level).toBe('success')
      expect(new MailMessage().success().render().level).toBe('success')
      expect(new MailMessage().error().render().level).toBe('error')
    })

    it('fluent builders return the same instance for chaining', () => {
      const message = new MailMessage()
      expect(message.lines(['a'])).toBe(message)
      expect(message.salutation('Bye')).toBe(message)
      expect(message.level('error')).toBe(message)
      expect(message.success()).toBe(message)
      expect(message.error()).toBe(message)
    })
  })

  describe('html rendering', () => {
    it('renders the greeting, lines, action button, and salutation in order', () => {
      const html = new MailMessage()
        .greeting('Hello!')
        .line('Thanks for joining.')
        .action('Verify Email', 'https://x.test/verify')
        .salutation('Regards, Plinth')
        .render().html

      expect(html).toContain('<h1')
      expect(html).toContain('Hello!')
      expect(html).toContain('<p')
      expect(html).toContain('Thanks for joining.')
      expect(html).toContain('href="https://x.test/verify"')
      expect(html).toContain('>Verify Email</a>')
      expect(html).toContain('Regards, Plinth')
      expect(html.indexOf('Hello!')).toBeLessThan(html.indexOf('Thanks for joining.'))
      expect(html.indexOf('Thanks for joining.')).toBeLessThan(html.indexOf('Verify Email'))
      expect(html.indexOf('Verify Email')).toBeLessThan(html.indexOf('Regards, Plinth'))
    })

    it('tints the action button by level', () => {
      expect(renderAtLevel('info')).toContain('background-color: #2d3748')
      expect(renderAtLevel('success')).toContain('background-color: #48bb78')
      expect(renderAtLevel('error')).toContain('background-color: #e3342f')
    })

    it('escapes HTML in every literal so content cannot inject markup', () => {
      const html = new MailMessage()
        .greeting('<b>Hi</b>')
        .line('a & b <script>')
        .action('"Click"', 'https://x.test/?a=1&b=2')
        .salutation("O'Brien")
        .render().html
      expect(html).not.toContain('<b>Hi</b>')
      expect(html).not.toContain('<script>')
      expect(html).toContain('&lt;b&gt;Hi&lt;/b&gt;')
      expect(html).toContain('a &amp; b &lt;script&gt;')
      expect(html).toContain('href="https://x.test/?a=1&amp;b=2"')
      expect(html).toContain('O&#39;Brien')
    })

    it('omits the action anchor when no action was set', () => {
      expect(new MailMessage().line('text only').render().html).not.toContain('<a ')
    })
  })
})
