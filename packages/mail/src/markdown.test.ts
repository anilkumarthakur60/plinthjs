import { describe, expect, it } from 'vitest'

import { renderMarkdown } from './markdown'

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
      expect(text).toBe('- one\n\n- two')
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
