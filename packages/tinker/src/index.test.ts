import { describe, expect, it } from 'vitest'

import { start, Tinker, VERSION } from '.'

describe('@plinthjs/tinker barrel', () => {
  it('exposes a VERSION string', () => {
    expect(typeof VERSION).toBe('string')
    expect(VERSION).toBe('0.1.0')
  })

  it('re-exports a usable Tinker class', () => {
    const tinker = new Tinker()
    expect(tinker).toBeInstanceOf(Tinker)
    expect(tinker.evaluate('1 + 1')).toBe(2)
  })

  it('re-exports start, which refuses to launch under the test runner', () => {
    // The guard keeps an interactive REPL from spawning in tests; assert it throws rather than
    // attaching to the process.
    expect(typeof start).toBe('function')
    expect(() => start()).toThrow(/test runner/i)
  })
})
