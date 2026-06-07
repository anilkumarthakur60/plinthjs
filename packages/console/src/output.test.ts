import { describe, expect, it } from 'vitest'

import { BufferedOutput, Output } from './output'

describe('Output', () => {
  it('writes a plain line through the injected sink', () => {
    const lines: string[] = []
    const out = new Output({ sink: (l) => lines.push(l) })
    out.line('hello')
    expect(lines).toEqual(['hello'])
  })

  it('writes an empty line when line() is called without an argument', () => {
    const lines: string[] = []
    const out = new Output({ sink: (l) => lines.push(l) })
    out.line()
    expect(lines).toEqual([''])
  })

  it('routes info/comment/warn/error through the sink', () => {
    const lines: string[] = []
    const out = new Output({ sink: (l) => lines.push(l) })
    out.info('i')
    out.comment('c')
    out.warn('w')
    out.error('e')
    expect(lines).toEqual(['i', 'c', 'w', 'e'])
  })

  it('preserves write order across mixed styles', () => {
    const lines: string[] = []
    const out = new Output({ sink: (l) => lines.push(l) })
    out.line('1')
    out.error('2')
    out.info('3')
    expect(lines).toEqual(['1', '2', '3'])
  })
})

describe('BufferedOutput', () => {
  it('captures lines into lines[] instead of printing', () => {
    const out = new BufferedOutput()
    out.line('a')
    out.info('b')
    expect(out.lines).toEqual(['a', 'b'])
  })

  it('joins captured lines with newlines via toString()', () => {
    const out = new BufferedOutput()
    out.line('a')
    out.line('b')
    expect(out.toString()).toBe('a\nb')
  })

  it('clear() discards captured lines', () => {
    const out = new BufferedOutput()
    out.line('a')
    out.clear()
    expect(out.lines).toEqual([])
  })

  it('keeps separate buffers isolated between instances', () => {
    const a = new BufferedOutput()
    const b = new BufferedOutput()
    a.line('in-a')
    expect(b.lines).toEqual([])
  })

  it('captures every style of output', () => {
    const out = new BufferedOutput()
    out.error('boom')
    out.warn('careful')
    out.comment('aside')
    expect(out.lines).toEqual(['boom', 'careful', 'aside'])
  })
})
