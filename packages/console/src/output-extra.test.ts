import { describe, expect, it } from 'vitest'

import { BufferedOutput, ProgressBar } from './output'

describe('Output — newLine()', () => {
  it('writes a single blank line by default', () => {
    const out = new BufferedOutput()
    out.newLine()
    expect(out.lines).toEqual([''])
  })

  it('writes the requested number of blank lines', () => {
    const out = new BufferedOutput()
    out.newLine(3)
    expect(out.lines).toEqual(['', '', ''])
  })
})

describe('Output — table() alignment', () => {
  it('pads every column to its widest cell with a header rule', () => {
    const out = new BufferedOutput()
    out.table(
      ['Name', 'Role'],
      [
        ['Taylor', 'Author'],
        ['Bo', 'QA'],
      ],
    )
    expect(out.lines).toEqual([
      '+--------+--------+',
      '| Name   | Role   |',
      '+--------+--------+',
      '| Taylor | Author |',
      '| Bo     | QA     |',
      '+--------+--------+',
    ])
  })

  it('keeps each rendered row a uniform width', () => {
    const out = new BufferedOutput()
    out.table(['A', 'Long header'], [['x', 'y']])
    const widths = new Set(out.lines.map((line) => line.length))
    expect(widths.size).toBe(1)
    expect(out.lines).toHaveLength(5)
  })
})

describe('ProgressBar', () => {
  it('emits a line on start, each advance, and finish', () => {
    const out = new BufferedOutput()
    const bar = new ProgressBar(out, 4)
    bar.start()
    bar.advance()
    bar.advance()
    bar.finish()
    expect(out.lines).toEqual([
      '[                    ] 0/4 (  0%)',
      '[====>               ] 1/4 ( 25%)',
      '[=========>          ] 2/4 ( 50%)',
      '[====================] 4/4 (100%)',
    ])
  })

  it('clamps an over-advance to the total and reports completion', () => {
    const out = new BufferedOutput()
    const bar = new ProgressBar(out, 2)
    bar.advance(99)
    expect(bar.progress).toBe(2)
    expect(out.lines.at(-1)).toBe('[====================] 2/2 (100%)')
  })

  it('treats a zero-total bar as immediately complete', () => {
    const out = new BufferedOutput()
    const bar = new ProgressBar(out, 0)
    bar.start()
    expect(bar.max).toBe(0)
    expect(out.lines).toEqual(['[====================] 0/0 (100%)'])
  })

  it('setProgress() jumps to an explicit clamped step', () => {
    const out = new BufferedOutput()
    const bar = new ProgressBar(out, 10)
    bar.setProgress(5)
    expect(bar.progress).toBe(5)
    bar.setProgress(-3)
    expect(bar.progress).toBe(0)
  })
})

describe('Output — withProgressBar()', () => {
  it('runs the callback per item and returns the mapped results', () => {
    const out = new BufferedOutput()
    const seen: number[] = []
    const results = out.withProgressBar([1, 2, 3], (n) => {
      seen.push(n)
      return n * 2
    })
    expect(seen).toEqual([1, 2, 3])
    expect(results).toEqual([2, 4, 6])
  })

  it('emits a start, per-item, and finishing bar line', () => {
    const out = new BufferedOutput()
    out.withProgressBar(['a', 'b'], (s) => s)
    // start (0/2) + one line per advance (1/2, 2/2) + finish (2/2) = 4 lines.
    expect(out.lines).toHaveLength(4)
    expect(out.lines[0]).toBe('[                    ] 0/2 (  0%)')
    expect(out.lines.at(-1)).toBe('[====================] 2/2 (100%)')
  })

  it('createProgressBar() returns a bar bound to this output', () => {
    const out = new BufferedOutput()
    const bar = out.createProgressBar(5)
    expect(bar).toBeInstanceOf(ProgressBar)
    bar.start()
    expect(out.lines).toHaveLength(1)
  })
})
