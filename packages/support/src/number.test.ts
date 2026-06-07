import { describe, expect, it } from 'vitest'

import { Num } from './number'

describe('Num', () => {
  it('format', () => {
    expect(Num.format(1_234_567)).toBe('1,234,567')
  })

  it('currency', () => {
    expect(Num.currency(12.5)).toBe('$12.50')
  })

  it('percentage', () => {
    expect(Num.percentage(25)).toBe('25%')
    expect(Num.percentage(33.333, 1)).toBe('33.3%')
  })

  it('ordinal', () => {
    expect(Num.ordinal(1)).toBe('1st')
    expect(Num.ordinal(2)).toBe('2nd')
    expect(Num.ordinal(3)).toBe('3rd')
    expect(Num.ordinal(11)).toBe('11th')
    expect(Num.ordinal(21)).toBe('21st')
    expect(Num.ordinal(113)).toBe('113th')
  })

  it('fileSize', () => {
    expect(Num.fileSize(0)).toBe('0 B')
    expect(Num.fileSize(1024)).toBe('1 KB')
    expect(Num.fileSize(1536, 1)).toBe('1.5 KB')
    expect(Num.fileSize(1_048_576)).toBe('1 MB')
  })

  it('abbreviate', () => {
    expect(Num.abbreviate(999)).toBe('999')
    expect(Num.abbreviate(1200)).toBe('1.2K')
    expect(Num.abbreviate(1_000_000)).toBe('1M')
  })

  it('clamp', () => {
    expect(Num.clamp(5, 0, 10)).toBe(5)
    expect(Num.clamp(-1, 0, 10)).toBe(0)
    expect(Num.clamp(99, 0, 10)).toBe(10)
  })
})
