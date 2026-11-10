import { Application } from '@plinthjs/core'
import { describe, expect, it } from 'vitest'

import { Tinker } from './tinker'

describe('Tinker.evaluate', () => {
  it('evaluates an expression and returns its value', () => {
    const tinker = new Tinker()
    expect(tinker.evaluate('1 + 1')).toBe(2)
    expect(tinker.evaluate('2 * 3')).toBe(6)
  })

  it('returns objects and arrays', () => {
    const tinker = new Tinker()
    expect(tinker.evaluate('({ a: 1, b: 2 })')).toEqual({ a: 1, b: 2 })
    expect(tinker.evaluate('[1, 2, 3].map((n) => n * 2)')).toEqual([2, 4, 6])
  })

  it('returns undefined for statement-only snippets', () => {
    const tinker = new Tinker()
    expect(tinker.evaluate('const onlyStatement = 1')).toBeUndefined()
    // ...but the declaration still took effect.
    expect(tinker.evaluate('onlyStatement')).toBe(1)
  })

  it('persists declarations across calls (shared REPL scope)', () => {
    const tinker = new Tinker()
    tinker.evaluate('const x = 5')
    expect(tinker.evaluate('x * 2')).toBe(10)
    tinker.evaluate('function double(n) { return n * 2 }')
    expect(tinker.evaluate('double(21)')).toBe(42)
  })

  it('exposes constructor bindings to evaluated code as bare identifiers', () => {
    const tinker = new Tinker({ context: { foo: 42, greet: (who: string) => `hi ${who}` } })
    expect(tinker.evaluate('foo')).toBe(42)
    expect(tinker.evaluate('greet("ada")')).toBe('hi ada')
  })

  it('throws on a syntax error without swallowing it', () => {
    const tinker = new Tinker()
    expect(() => tinker.evaluate('const = ;')).toThrow()
    expect(() => tinker.evaluate('function (')).toThrow(SyntaxError)
  })

  it('throws a runtime error preserving its message', () => {
    const tinker = new Tinker()
    expect(() => tinker.evaluate('throw new Error("boom")')).toThrow('boom')
    expect(() => tinker.evaluate('throw new Error("boom")')).toThrow(Error)
  })

  it('re-wraps a thrown non-Error value as an Error', () => {
    const tinker = new Tinker()
    expect(() => tinker.evaluate('throw "just a string"')).toThrow(Error)
    expect(() => tinker.evaluate('throw "just a string"')).toThrow('just a string')
  })

  it('throws host Error instances so caller-side instanceof works', () => {
    const tinker = new Tinker()
    expect(() => tinker.evaluate('null.foo')).toThrow(TypeError)
    expect(() => tinker.evaluate('undefinedIdentifier')).toThrow(ReferenceError)
  })

  it('exposes host standard globals to evaluated code', () => {
    const tinker = new Tinker()
    expect(tinker.evaluate('JSON.stringify({ a: 1 })')).toBe('{"a":1}')
    expect(tinker.evaluate('typeof console.log')).toBe('function')
  })

  it('evaluates a returned Promise that callers can await', async () => {
    const tinker = new Tinker()
    const result = tinker.evaluate('Promise.resolve(7)')
    expect(result).toBeInstanceOf(Promise)
    await expect(result as Promise<number>).resolves.toBe(7)
  })
})

describe('Tinker.register', () => {
  it('adds a binding visible to evaluated code', () => {
    const tinker = new Tinker()
    tinker.register('foo', 42)
    expect(tinker.evaluate('foo')).toBe(42)
    expect(tinker.getVariable('foo')).toBe(42)
  })

  it('registers callable helpers and is chainable', () => {
    const tinker = new Tinker()
    const returned = tinker.register('shout', (s: string) => s.toUpperCase())
    expect(returned).toBe(tinker)
    expect(tinker.evaluate('shout("hi")')).toBe('HI')
  })
})

describe('Tinker.setVariable / getVariable', () => {
  it('sets a variable readable by getVariable and evaluated code', () => {
    const tinker = new Tinker()
    tinker.setVariable('answer', 42)
    expect(tinker.getVariable('answer')).toBe(42)
    expect(tinker.evaluate('answer + 1')).toBe(43)
  })

  it('returns undefined for an unknown variable and overwrites on re-set', () => {
    const tinker = new Tinker()
    expect(tinker.getVariable('missing')).toBeUndefined()
    tinker.setVariable('count', 1).setVariable('count', 2)
    expect(tinker.getVariable('count')).toBe(2)
  })

  it('reflects top-level declarations made inside evaluated code', () => {
    const tinker = new Tinker()
    tinker.evaluate('var fromCode = 99')
    expect(tinker.getVariable('fromCode')).toBe(99)
    expect(tinker.evaluate('fromCode')).toBe(99)
  })
})

describe('Tinker.context', () => {
  it('reflects bindings supplied at construction', () => {
    const tinker = new Tinker({ context: { foo: 1 } })
    expect(tinker.context()['foo']).toBe(1)
    expect(Object.keys(tinker.context())).toContain('foo')
  })

  it('reflects later register/setVariable calls', () => {
    const tinker = new Tinker()
    tinker.register('a', 1)
    tinker.setVariable('b', 2)
    expect(tinker.context()['a']).toBe(1)
    expect(tinker.context()['b']).toBe(2)
  })
})

describe('Tinker app integration', () => {
  it('exposes a supplied Application as `app`', () => {
    const app = new Application()
    const tinker = new Tinker({ app })
    expect(tinker.getVariable('app')).toBe(app)
    expect(tinker.evaluate('app')).toBe(app)
  })

  it('lets evaluated code call methods on `app`', () => {
    const app = new Application({ config: { app: { env: 'testing' } } })
    const tinker = new Tinker({ app })
    expect(tinker.evaluate('app.environment()')).toBe('testing')
    expect(tinker.evaluate('app.isLocal()')).toBe(false)
  })

  it('omits `app` when no Application is supplied', () => {
    const tinker = new Tinker()
    expect(tinker.getVariable('app')).toBeUndefined()
    expect(Object.keys(tinker.context())).not.toContain('app')
  })

  it('lets explicit context override the default app binding', () => {
    const app = new Application()
    const tinker = new Tinker({ app, context: { app: 'overridden' } })
    expect(tinker.evaluate('app')).toBe('overridden')
    expect(tinker.getVariable('app')).toBe('overridden')
  })
})
