import { describe, expect, it } from 'vitest'

import { compile, escapeHtml, HtmlString } from './compiler'

const render = (template: string, data: Record<string, unknown> = {}): string =>
  compile(template)(data)

describe('escapeHtml', () => {
  it('escapes the five significant characters', () => {
    expect(escapeHtml(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;')
  })
  it('renders nullish as empty and numbers verbatim', () => {
    expect(escapeHtml(null)).toBe('')
    expect(escapeHtml()).toBe('')
    expect(escapeHtml(42)).toBe('42')
  })
  it('passes an HtmlString through unescaped', () => {
    expect(escapeHtml(new HtmlString('<b>x</b>'))).toBe('<b>x</b>')
  })
})

describe('compiler — interpolation', () => {
  it('escapes {{ }} output', () => {
    expect(render('<p>{{ name }}</p>', { name: '<b>Ann</b>' })).toBe(
      '<p>&lt;b&gt;Ann&lt;/b&gt;</p>',
    )
  })

  it('does not escape {!! !!}', () => {
    expect(render('{!! html !!}', { html: '<b>x</b>' })).toBe('<b>x</b>')
  })

  it('strips {{-- comments --}}', () => {
    expect(render('a{{-- hidden --}}b')).toBe('ab')
  })

  it('renders a missing value as empty', () => {
    expect(render('[{{ missing }}]', {})).toBe('[]')
  })

  it('evaluates expressions', () => {
    expect(render('{{ a + b }}', { a: 2, b: 3 })).toBe('5')
  })
})

describe('compiler — control flow', () => {
  it('@if / @elseif / @else', () => {
    const template = '@if (n > 0)pos@elseif (n < 0)neg@else zero@endif'
    expect(render(template, { n: 1 })).toBe('pos')
    expect(render(template, { n: -1 })).toBe('neg')
    expect(render(template, { n: 0 })).toBe(' zero')
  })

  it('@unless', () => {
    expect(render('@unless (admin)denied@endunless', { admin: false })).toBe('denied')
    expect(render('@unless (admin)denied@endunless', { admin: true })).toBe('')
  })

  it('@foreach over an array', () => {
    expect(render('@foreach (items as i){{ i }},@endforeach', { items: [1, 2, 3] })).toBe('1,2,3,')
  })

  it('@foreach over entries (key => value)', () => {
    expect(
      render('@foreach (obj as k => v){{ k }}={{ v }};@endforeach', { obj: { a: 1, b: 2 } }),
    ).toBe('a=1;b=2;')
  })

  it('@for', () => {
    expect(render('@for (let i = 0; i < 3; i = i + 1){{ i }}@endfor')).toBe('012')
  })

  it('@while compiles and runs', () => {
    expect(render('@while (false)x@endwhile')).toBe('')
  })

  it('nests directives and interpolation', () => {
    const template =
      '<ul>@foreach (users as u)@if (u.active)<li>{{ u.name }}</li>@endif@endforeach</ul>'
    const out = render(template, {
      users: [
        { name: 'Ada', active: true },
        { name: 'Bob', active: false },
        { name: 'Cyd', active: true },
      ],
    })
    expect(out).toBe('<ul><li>Ada</li><li>Cyd</li></ul>')
  })

  it('leaves an unknown directive in the output verbatim', () => {
    expect(render('@bogus')).toBe('@bogus')
  })
})

describe('compiler — @-literal passthrough and escaping', () => {
  it('leaves a literal email address untouched (regression)', () => {
    expect(render('Contact test@example.com today')).toBe('Contact test@example.com today')
  })

  it('keeps unknown directives with arguments verbatim (e.g. CSS at-rules)', () => {
    const css = '@media (max-width: 600px) { body { color: red; } }'
    expect(render(css)).toBe(css)
  })

  it('keeps client-side framework attributes like @click verbatim', () => {
    expect(render('<button @click="open = true">x</button>')).toBe(
      '<button @click="open = true">x</button>',
    )
  })

  it('@@ compiles to a literal directive', () => {
    expect(render('@@if')).toBe('@if')
    expect(render('@@if(x)hidden@@endif', { x: true })).toBe('@if(x)hidden@endif')
    expect(render('@@json(payload)')).toBe('@json(payload)')
  })

  it('@{{ }} and @{!! !!} emit the braces literally', () => {
    expect(render('@{{ name }}', { name: 'NO' })).toBe('{{ name }}')
    expect(render('@{!! html !!}', { html: 'NO' })).toBe('{!! html !!}')
  })

  it('still compiles real directives next to literal @ text', () => {
    expect(render('@if (ok)a@b c@endif', { ok: true })).toBe('a@b c')
  })
})
