import { Application } from '@plinthjs/core'
import { describe, expect, it } from 'vitest'

import { Repl } from './repl'

describe('Repl.evaluate', () => {
  it('evaluates an expression and returns its value', () => {
    const repl = new Repl()
    expect(repl.evaluate('1 + 1')).toBe(2)
    expect(repl.evaluate('2 * 3')).toBe(6)
  })

  it('returns objects and arrays', () => {
    const repl = new Repl()
    expect(repl.evaluate('({ a: 1, b: 2 })')).toEqual({ a: 1, b: 2 })
    expect(repl.evaluate('[1, 2, 3].map((n) => n * 2)')).toEqual([2, 4, 6])
  })

  it('returns undefined for statement-only snippets', () => {
    const repl = new Repl()
    expect(repl.evaluate('const onlyStatement = 1')).toBeUndefined()
    // ...but the declaration still took effect.
    expect(repl.evaluate('onlyStatement')).toBe(1)
  })

  it('persists declarations across calls (shared REPL scope)', () => {
    const repl = new Repl()
    repl.evaluate('const x = 5')
    expect(repl.evaluate('x * 2')).toBe(10)
    repl.evaluate('function double(n) { return n * 2 }')
    expect(repl.evaluate('double(21)')).toBe(42)
  })

  it('exposes constructor bindings to evaluated code as bare identifiers', () => {
    const repl = new Repl({ context: { foo: 42, greet: (who: string) => `hi ${who}` } })
    expect(repl.evaluate('foo')).toBe(42)
    expect(repl.evaluate('greet("ada")')).toBe('hi ada')
  })

  it('throws on a syntax error without swallowing it', () => {
    const repl = new Repl()
    expect(() => repl.evaluate('const = ;')).toThrow()
    expect(() => repl.evaluate('function (')).toThrow(SyntaxError)
  })

  it('throws a runtime error preserving its message', () => {
    const repl = new Repl()
    expect(() => repl.evaluate('throw new Error("boom")')).toThrow('boom')
    expect(() => repl.evaluate('throw new Error("boom")')).toThrow(Error)
  })

  it('re-wraps a thrown non-Error value as an Error', () => {
    const repl = new Repl()
    expect(() => repl.evaluate('throw "just a string"')).toThrow(Error)
    expect(() => repl.evaluate('throw "just a string"')).toThrow('just a string')
  })

  it('throws host Error instances so caller-side instanceof works', () => {
    const repl = new Repl()
    expect(() => repl.evaluate('null.foo')).toThrow(TypeError)
    expect(() => repl.evaluate('undefinedIdentifier')).toThrow(ReferenceError)
  })

  it('exposes host standard globals to evaluated code', () => {
    const repl = new Repl()
    expect(repl.evaluate('JSON.stringify({ a: 1 })')).toBe('{"a":1}')
    expect(repl.evaluate('typeof console.log')).toBe('function')
  })

  it('evaluates a returned Promise that callers can await', async () => {
    const repl = new Repl()
    const result = repl.evaluate('Promise.resolve(7)')
    expect(result).toBeInstanceOf(Promise)
    await expect(result as Promise<number>).resolves.toBe(7)
  })
})

describe('Repl.register', () => {
  it('adds a binding visible to evaluated code', () => {
    const repl = new Repl()
    repl.register('foo', 42)
    expect(repl.evaluate('foo')).toBe(42)
    expect(repl.getVariable('foo')).toBe(42)
  })

  it('registers callable helpers and is chainable', () => {
    const repl = new Repl()
    const returned = repl.register('shout', (s: string) => s.toUpperCase())
    expect(returned).toBe(repl)
    expect(repl.evaluate('shout("hi")')).toBe('HI')
  })
})

describe('Repl.setVariable / getVariable', () => {
  it('sets a variable readable by getVariable and evaluated code', () => {
    const repl = new Repl()
    repl.setVariable('answer', 42)
    expect(repl.getVariable('answer')).toBe(42)
    expect(repl.evaluate('answer + 1')).toBe(43)
  })

  it('returns undefined for an unknown variable and overwrites on re-set', () => {
    const repl = new Repl()
    expect(repl.getVariable('missing')).toBeUndefined()
    repl.setVariable('count', 1).setVariable('count', 2)
    expect(repl.getVariable('count')).toBe(2)
  })

  it('reflects top-level declarations made inside evaluated code', () => {
    const repl = new Repl()
    repl.evaluate('var fromCode = 99')
    expect(repl.getVariable('fromCode')).toBe(99)
    expect(repl.evaluate('fromCode')).toBe(99)
  })
})

describe('Repl.context', () => {
  it('reflects bindings supplied at construction', () => {
    const repl = new Repl({ context: { foo: 1 } })
    expect(repl.context()['foo']).toBe(1)
    expect(Object.keys(repl.context())).toContain('foo')
  })

  it('reflects later register/setVariable calls', () => {
    const repl = new Repl()
    repl.register('a', 1)
    repl.setVariable('b', 2)
    expect(repl.context()['a']).toBe(1)
    expect(repl.context()['b']).toBe(2)
  })
})

describe('Repl app integration', () => {
  it('exposes a supplied Application as `app`', () => {
    const app = new Application()
    const repl = new Repl({ app })
    expect(repl.getVariable('app')).toBe(app)
    expect(repl.evaluate('app')).toBe(app)
  })

  it('lets evaluated code call methods on `app`', () => {
    const app = new Application({ config: { app: { env: 'testing' } } })
    const repl = new Repl({ app })
    expect(repl.evaluate('app.environment()')).toBe('testing')
    expect(repl.evaluate('app.isLocal()')).toBe(false)
  })

  it('omits `app` when no Application is supplied', () => {
    const repl = new Repl()
    expect(repl.getVariable('app')).toBeUndefined()
    expect(Object.keys(repl.context())).not.toContain('app')
  })

  it('lets explicit context override the default app binding', () => {
    const app = new Application()
    const repl = new Repl({ app, context: { app: 'overridden' } })
    expect(repl.evaluate('app')).toBe('overridden')
    expect(repl.getVariable('app')).toBe('overridden')
  })
})
