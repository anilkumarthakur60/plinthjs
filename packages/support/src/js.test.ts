import { describe, expect, it } from 'vitest'

import { Js } from './js'

/** A literal backslash (kept out of escape syntax so the expectations stay readable). */
const BS = String.fromCodePoint(92)

/**
 * Evaluate a produced JavaScript expression the way a browser would: single-quoted string
 * literals and `JSON.parse('...')` wrappers are decoded via JSON (their contents are
 * JSON-compatible by construction), bare scalars parse directly.
 */
function evaluate(expression: string): unknown {
  if (expression.startsWith("JSON.parse('")) {
    const inner = expression.slice("JSON.parse('".length, -2)
    return JSON.parse(JSON.parse(`"${inner}"`) as string)
  }
  if (expression.startsWith("'")) {
    return JSON.parse(`"${expression.slice(1, -1)}"`)
  }
  return JSON.parse(expression)
}

describe('Js', () => {
  it('renders strings as single-quoted literals with HTML-safe escapes', () => {
    const js = Js.from('<script>alert("xss")</script>')
    const html = js.toString()

    expect(html.startsWith("'")).toBe(true)
    expect(html.endsWith("'")).toBe(true)
    expect(html).not.toContain('<')
    expect(html).not.toContain('>')
    expect(html).not.toContain('"')
    expect(html).toContain(`${BS}u003C`)
    expect(html).toContain(`${BS}u003E`)
    expect(html).toContain(`${BS}u0022`)
    expect(evaluate(html)).toBe('<script>alert("xss")</script>')
  })

  it('escapes apostrophes and ampersands', () => {
    const html = Js.from("O'Brien & Sons").toString()

    expect(html).not.toContain('&')
    expect(html).toContain(`${BS}u0027`)
    expect(html).toContain(`${BS}u0026`)
    expect(evaluate(html)).toBe("O'Brien & Sons")
  })

  it('renders objects and arrays as JSON.parse expressions that round-trip', () => {
    const data = { name: "O'Brien", bio: '<b>Hi</b> & "bye"', tags: ['a', 'b'] }
    const html = Js.from(data).toString()

    expect(html.startsWith("JSON.parse('")).toBe(true)
    expect(html).not.toContain('<')
    expect(html).not.toContain('&')
    expect(evaluate(html)).toEqual(data)

    const list = Js.from([1, '<i>', 3]).toString()
    expect(evaluate(list)).toEqual([1, '<i>', 3])
  })

  it('keeps empty containers and scalars as bare expressions', () => {
    expect(Js.from({}).toString()).toBe('{}')
    expect(Js.from([]).toString()).toBe('[]')
    expect(Js.from(42).toString()).toBe('42')
    expect(Js.from(true).toString()).toBe('true')
    expect(Js.from(null).toString()).toBe('null')
  })

  it('encodes undefined as null, including nested values', () => {
    expect(Js.from().toString()).toBe('null')
    expect(evaluate(Js.from({ a: undefined, b: 1 }).toString())).toEqual({ a: null, b: 1 })
  })

  it('passes existing Js instances through unchanged', () => {
    const original = Js.from('<b>')
    expect(Js.from(original).toString()).toBe(original.toString())
  })

  it('exposes the expression via the html getter and toHtml()', () => {
    const js = Js.from('hello')

    expect(js.html).toBe("'hello'")
    expect(js.toHtml()).toBe(js.html)
    expect(js.html).toBe(js.toString())
  })

  it('escapes the JS line separators U+2028/U+2029', () => {
    const tricky = `a${String.fromCodePoint(8232)}b${String.fromCodePoint(8233)}c`
    const html = Js.from(tricky).toString()

    expect(html).toContain(`${BS}u2028`)
    expect(html).toContain(`${BS}u2029`)
    expect(evaluate(html)).toBe(tricky)
  })
})
