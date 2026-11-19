import { describe, expect, it } from 'vitest'

import { start, Repl, VERSION } from '.'

describe('@plinthjs/repl barrel', () => {
  it('exposes a VERSION string', () => {
    expect(typeof VERSION).toBe('string')
    expect(VERSION).toBe('0.1.0')
  })

  it('re-exports a usable Repl class', () => {
    const repl = new Repl()
    expect(repl).toBeInstanceOf(Repl)
    expect(repl.evaluate('1 + 1')).toBe(2)
  })

  it('re-exports start, which refuses to launch under the test runner', () => {
    // The guard keeps an interactive REPL from spawning in tests; assert it throws rather than
    // attaching to the process.
    expect(typeof start).toBe('function')
    expect(() => start()).toThrow(/test runner/i)
  })
})
