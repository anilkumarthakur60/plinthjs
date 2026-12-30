import { describe, expect, it } from 'vitest'

import { defaultMarkdownTheme, escapeMarkdown, renderMarkdown } from './markdown'

describe('renderMarkdown', () => {
  describe('headings', () => {
    it('renders ATX headings at the right level', () => {
      const { html } = renderMarkdown(['# Title'])
      expect(html).toBe('<h1>Title</h1>')
    })

    it('supports levels 1 through 6', () => {
      for (let level = 1; level <= 6; level += 1) {
        const { html } = renderMarkdown([`${'#'.repeat(level)} Heading`])
        expect(html).toBe(`<h${level}>Heading</h${level}>`)
      }
    })

    it('does not treat seven or more hashes as a heading', () => {
      const { html } = renderMarkdown(['####### too deep'])
      expect(html).toBe('<p>####### too deep</p>')
    })

    it('strips the markers in the text body', () => {
      const { text } = renderMarkdown(['## Welcome'])
      expect(text).toBe('Welcome')
    })
  })

  describe('paragraphs', () => {
    it('wraps a single line in a paragraph', () => {
      const { html } = renderMarkdown(['Hello there'])
      expect(html).toBe('<p>Hello there</p>')
    })

    it('joins consecutive non-blank lines with a line break', () => {
      const { html } = renderMarkdown(['line one', 'line two'])
      expect(html).toBe('<p>line one<br>line two</p>')
    })

    it('separates paragraphs across a blank line', () => {
      const { html } = renderMarkdown(['first', '', 'second'])
      expect(html).toBe('<p>first</p>\n<p>second</p>')
    })

    it('joins text-body paragraphs with a blank line', () => {
      const { text } = renderMarkdown(['first', '', 'second'])
      expect(text).toBe('first\n\nsecond')
    })

    it('ignores leading and trailing blank lines', () => {
      const { html } = renderMarkdown(['', 'body', ''])
      expect(html).toBe('<p>body</p>')
    })
  })

  describe('lists', () => {
    it('folds consecutive dash items into one ul', () => {
      const { html } = renderMarkdown(['- one', '- two'])
      expect(html).toBe('<ul><li>one</li><li>two</li></ul>')
    })

    it('accepts asterisk bullets too', () => {
      const { html } = renderMarkdown(['* a', '* b'])
      expect(html).toBe('<ul><li>a</li><li>b</li></ul>')
    })

    it('renders list items as dash-prefixed lines in the text body', () => {
      const { text } = renderMarkdown(['- one', '- two'])
      expect(text).toBe('- one\n- two')
    })

    it('closes a list when a paragraph follows', () => {
      const { html } = renderMarkdown(['- item', 'paragraph'])
      expect(html).toBe('<ul><li>item</li></ul>\n<p>paragraph</p>')
    })

    it('starts a list after a paragraph without a blank separator', () => {
      const { html } = renderMarkdown(['intro', '- item'])
      expect(html).toBe('<p>intro</p>\n<ul><li>item</li></ul>')
    })
  })

  describe('block quotes', () => {
    it('renders a quote line as a blockquote', () => {
      const { html } = renderMarkdown(['> quoted'])
      expect(html).toBe('<blockquote>quoted</blockquote>')
    })

    it('prefixes the quote in the text body', () => {
      const { text } = renderMarkdown(['> quoted'])
      expect(text).toBe('> quoted')
    })
  })

  describe('inline formatting', () => {
    it('renders bold', () => {
      const { html } = renderMarkdown(['a **b** c'])
      expect(html).toBe('<p>a <strong>b</strong> c</p>')
    })

    it('renders italics with asterisks and underscores', () => {
      expect(renderMarkdown(['*x*']).html).toBe('<p><em>x</em></p>')
      expect(renderMarkdown(['_y_']).html).toBe('<p><em>y</em></p>')
    })

    it('renders inline code', () => {
      const { html } = renderMarkdown(['use `npm` here'])
      expect(html).toBe('<p>use <code>npm</code> here</p>')
    })

    it('leaves emphasis markers inside code spans untouched', () => {
      const { html } = renderMarkdown(['`a *b* c`'])
      expect(html).toBe('<p><code>a *b* c</code></p>')
    })

    it('strips inline markers from the text body', () => {
      const { text } = renderMarkdown(['a **b** and `c` and *d*'])
      expect(text).toBe('a b and c and d')
    })

    it('applies inline formatting inside headings and list items', () => {
      expect(renderMarkdown(['# **bold** title']).html).toBe('<h1><strong>bold</strong> title</h1>')
      expect(renderMarkdown(['- an *italic* item']).html).toBe(
        '<ul><li>an <em>italic</em> item</li></ul>',
      )
    })
  })

  describe('html escaping', () => {
    it('escapes angle brackets, ampersands and quotes in literals', () => {
      const { html } = renderMarkdown(['<script>"a" & \'b\''])
      expect(html).toBe('<p>&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;</p>')
    })

    it('escapes content before applying inline formatting so markup cannot be injected', () => {
      const { html } = renderMarkdown(['**<b>**'])
      expect(html).toBe('<p><strong>&lt;b&gt;</strong></p>')
    })

    it('leaves the text body unescaped', () => {
      const { text } = renderMarkdown(['a < b & c'])
      expect(text).toBe('a < b & c')
    })
  })

  describe('mixed documents', () => {
    it('composes headings, paragraphs, lists and quotes in order', () => {
      const { html } = renderMarkdown([
        '# Welcome',
        '',
        'Thanks for **joining**.',
        '',
        '- first',
        '- second',
        '',
        '> see you soon',
      ])
      expect(html).toBe(
        [
          '<h1>Welcome</h1>',
          '<p>Thanks for <strong>joining</strong>.</p>',
          '<ul><li>first</li><li>second</li></ul>',
          '<blockquote>see you soon</blockquote>',
        ].join('\n'),
      )
    })

    it('returns empty bodies for empty input', () => {
      expect(renderMarkdown([])).toEqual({ html: '', text: '' })
    })
  })
})

describe('email Markdown', () => {
  it('renders links, and leaves out unsafe ones', () => {
    expect(renderMarkdown('See [the *docs*](https://x.test/a?b=1&c=2).')).toEqual({
      html: '<p>See <a href="https://x.test/a?b=1&amp;c=2">the <em>docs</em></a>.</p>',
      text: 'See the docs (https://x.test/a?b=1&c=2).',
    })
    expect(renderMarkdown('[a](javascript:alert) ![b](data:x)')).toEqual({
      html: '<p>a b</p>',
      text: 'a b',
    })
    expect(renderMarkdown('[mail](mailto:a@x.test)').text).toBe('mail (a@x.test)')
  })

  it('keeps underscores in links and words', () => {
    expect(renderMarkdown('[a](https://x.test/a_b_c) snake_case_name').html).toBe(
      '<p><a href="https://x.test/a_b_c">a</a> snake_case_name</p>',
    )
  })

  it('renders images from the web or the message', () => {
    expect(renderMarkdown('![Our "logo"](cid:logo)')).toEqual({
      html: '<p><img src="cid:logo" alt="Our &quot;logo&quot;"></p>',
      text: 'Our "logo"',
    })
  })

  it('renders buttons in the colour of their class', () => {
    const { html, text } = renderMarkdown('[Delete](https://x.test){.button .danger}', {
      theme: { button: 'color:white', buttonDanger: 'background:red' },
    })
    expect(html).toBe(
      '<p><a href="https://x.test" style="color:white;background:red">Delete</a></p>',
    )
    expect(text).toBe('Delete: https://x.test')
    expect(renderMarkdown('[x](javascript:y){.button}').html).toBe('<p>x</p>')
  })

  it('renders panels, rules, numbered lists and code', () => {
    const { html, text } = renderMarkdown(`
      1. one
      2. two

      ::: panel
      **Note**
      :::
      ---
      \`\`\`
      a < b
        # not a heading
      \`\`\`
    `)
    expect(html).toBe(
      [
        '<ol><li>one</li><li>two</li></ol>',
        '<div>\n<p><strong>Note</strong></p>\n</div>',
        '<hr>',
        '<pre><code>a &lt; b\n  # not a heading</code></pre>',
      ].join('\n'),
    )
    expect(text).toBe('1. one\n2. two\n\nNote\n\n---\n\na < b\n  # not a heading')
  })

  it('renders tables with alignment', () => {
    const { html, text } = renderMarkdown([
      '| Item | Price |',
      '| --- | ---: |',
      String.raw`| a\|b | 5 |`,
    ])
    expect(html).toBe(
      '<table><thead><tr><th>Item</th><th style="text-align:right">Price</th></tr></thead><tbody><tr><td>a|b</td><td style="text-align:right">5</td></tr></tbody></table>',
    )
    expect(text).toBe('Item | Price\na|b | 5')
  })

  it('ends an unclosed panel or code block at the end', () => {
    expect(renderMarkdown('::: panel\nx').text).toBe('x')
    expect(renderMarkdown('```\nx').text).toBe('x')
  })

  it.each([
    '[Click](https://evil.test)',
    '**bold** _it_ `code` ![i](https://x)',
    '# title',
    '- item\n\n::: panel',
    String.raw`back\slash \[x](https://y)`,
    '| a |',
    '1. one',
    '[x](https://y){.button}',
  ])('prints %j from a user as it is', (value) => {
    const flat = value.replaceAll(/\n+/g, ' ')
    const { html, text } = renderMarkdown(escapeMarkdown(value))
    expect(text).toBe(flat)
    expect(html).toMatch(/^<p>[^<]*<\/p>$/)
  })

  // With 200,000 repetitions, anything that scans the line again for each one takes minutes.
  it.each(['[', '![', '*', '_', '**a', String.raw`\[`, '[a](', '[a](b', '`', '| '])(
    'takes time in proportion to a line of %j',
    (part) => {
      const started = performance.now()
      renderMarkdown(part.repeat(200_000))
      expect(performance.now() - started).toBeLessThan(3000)
    },
  )

  it('has a default theme that escapes into attributes safely', () => {
    expect(renderMarkdown('x', { theme: defaultMarkdownTheme }).html).toBe(
      '<p style="margin:0 0 16px">x</p>',
    )
  })
})
