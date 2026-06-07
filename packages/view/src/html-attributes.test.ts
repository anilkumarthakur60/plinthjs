import { describe, expect, it } from 'vitest'

import { booleanAttribute, classString, compile, styleString } from './compiler'

const render = (template: string, data: Record<string, unknown> = {}): string =>
  compile(template)(data)

describe('classString', () => {
  it('keeps plain strings and truthy conditional classes in order', () => {
    expect(classString(['a', { b: true, c: false }, 'd'])).toBe('a b d')
  })

  it('drops empty strings and renders nothing when all are falsy', () => {
    expect(classString(['', { a: false }])).toBe('')
  })

  it('HTML-escapes the resulting class string', () => {
    expect(classString(['a"b'])).toBe('a&quot;b')
  })
})

describe('styleString', () => {
  it('appends a trailing semicolon to each declaration and joins them', () => {
    expect(styleString(['color: red', { 'font-weight: bold': true }])).toBe(
      'color: red; font-weight: bold;',
    )
  })

  it('does not double a semicolon that is already present', () => {
    expect(styleString(['margin: 0;'])).toBe('margin: 0;')
  })

  it('drops falsy conditional styles', () => {
    expect(styleString([{ 'display: none': false }])).toBe('')
  })
})

describe('booleanAttribute', () => {
  it('emits the attribute name when truthy, nothing otherwise', () => {
    expect(booleanAttribute('checked', true)).toBe('checked')
    expect(booleanAttribute('checked', 1)).toBe('checked')
    expect(booleanAttribute('checked', false)).toBe('')
    expect(booleanAttribute('checked', null)).toBe('')
  })
})

describe('@class', () => {
  it('merges conditional classes into an attribute', () => {
    expect(
      render('<div class="@class([base, { on: active }])"></div>', { base: 'btn', active: true }),
    ).toBe('<div class="btn on"></div>')
  })

  it('omits classes whose condition is falsy', () => {
    expect(render('<div class="@class([{ a: x, b: y }])"></div>', { x: false, y: true })).toBe(
      '<div class="b"></div>',
    )
  })
})

describe('@style', () => {
  it('builds a style attribute from conditional declarations', () => {
    expect(
      render('<p style="@style(["color: red", { "font-weight: bold": strong }])"></p>', {
        strong: true,
      }),
    ).toBe('<p style="color: red; font-weight: bold;"></p>')
  })
})

describe('boolean attribute directives', () => {
  it('@checked', () => {
    expect(render('<input @checked(on)>', { on: true })).toBe('<input checked>')
    expect(render('<input @checked(on)>', { on: false })).toBe('<input >')
  })

  it('@selected', () => {
    expect(render('<option @selected(s)>', { s: 1 })).toBe('<option selected>')
  })

  it('@disabled', () => {
    expect(render('<button @disabled(d)>', { d: true })).toBe('<button disabled>')
  })

  it('@readonly', () => {
    expect(render('<input @readonly(r)>', { r: true })).toBe('<input readonly>')
  })

  it('@required', () => {
    expect(render('<input @required(req)>', { req: 'yes' })).toBe('<input required>')
    expect(render('<input @required(req)>', { req: '' })).toBe('<input >')
  })
})
