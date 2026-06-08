import { describe, expect, it } from 'vitest'

import { Num } from './number'

describe('Num.spell', () => {
  it('spells small numbers and special cases', () => {
    expect(Num.spell(0)).toBe('zero')
    expect(Num.spell(5)).toBe('five')
    expect(Num.spell(13)).toBe('thirteen')
    expect(Num.spell(20)).toBe('twenty')
    expect(Num.spell(21)).toBe('twenty-one')
  })

  it('spells hundreds, thousands, and millions', () => {
    expect(Num.spell(100)).toBe('one hundred')
    expect(Num.spell(123)).toBe('one hundred twenty-three')
    expect(Num.spell(1000)).toBe('one thousand')
    expect(Num.spell(1234)).toBe('one thousand two hundred thirty-four')
    expect(Num.spell(1_000_000)).toBe('one million')
  })

  it('spells negatives and truncates non-integers toward zero', () => {
    expect(Num.spell(-7)).toBe('negative seven')
    expect(Num.spell(-1234)).toBe('negative one thousand two hundred thirty-four')
    expect(Num.spell(12.9)).toBe('twelve')
    expect(Num.spell(-12.9)).toBe('negative twelve')
  })

  it('handles large values up to the quintillions', () => {
    expect(Num.spell(1_000_000_000)).toBe('one billion')
    expect(Num.spell(2_000_000_000_000)).toBe('two trillion')
  })

  it('returns numerals via after / until thresholds', () => {
    expect(Num.spell(10, { until: 10 })).toBe('10')
    expect(Num.spell(10, { after: 10 })).toBe('10')
    // after = "only spell above the threshold"; at/below → numerals, above → words
    expect(Num.spell(11, { after: 10 })).toBe('eleven')
    // until = "only spell below the threshold"; at/above → numerals, below → words
    expect(Num.spell(9, { until: 10 })).toBe('nine')
    // both set: either trigger returns the numeral form
    expect(Num.spell(10, { after: 10, until: 10 })).toBe('10')
  })
})

describe('Num.forHumans', () => {
  it('returns the plain number below one thousand', () => {
    expect(Num.forHumans(100)).toBe('100')
    expect(Num.forHumans(0)).toBe('0')
    expect(Num.forHumans(999)).toBe('999')
  })

  it('uses scale words for large numbers', () => {
    expect(Num.forHumans(1000)).toBe('1 thousand')
    expect(Num.forHumans(1_000_000)).toBe('1 million')
    expect(Num.forHumans(1_234_567, 2)).toContain('million')
    expect(Num.forHumans(1_230_000, 2)).toBe('1.23 million')
  })

  it('caps and trims fractional digits with maxPrecision', () => {
    expect(Num.forHumans(1_200_000, 0, 2)).toBe('1.2 million')
    expect(Num.forHumans(1_000_000, 0, 2)).toBe('1 million')
  })

  it('supports negatives', () => {
    expect(Num.forHumans(-1_000_000)).toBe('-1 million')
    expect(Num.forHumans(-500)).toBe('-500')
  })
})

describe('Num.pairs', () => {
  it('splits a range with the default offset of 1', () => {
    expect(Num.pairs(25, 10)).toEqual([
      [0, 10],
      [11, 21],
      [22, 25],
    ])
  })

  it('splits a range with a zero offset', () => {
    expect(Num.pairs(25, 10, 0)).toEqual([
      [0, 10],
      [10, 20],
      [20, 25],
    ])
  })

  it('clamps the final pair to the upper bound', () => {
    expect(Num.pairs(10, 10)).toEqual([[0, 10]])
    expect(Num.pairs(0, 10)).toEqual([])
  })
})

describe('Num.parseInt', () => {
  it('parses plain and grouped integers', () => {
    expect(Num.parseInt('1234')).toBe(1234)
    expect(Num.parseInt('1,234,567')).toBe(1_234_567)
  })

  it('strips currency symbols, spaces, and keeps the sign', () => {
    expect(Num.parseInt('$1,234')).toBe(1234)
    expect(Num.parseInt('  -42 ')).toBe(-42)
  })

  it('returns NaN for unparseable input', () => {
    expect(Number.isNaN(Num.parseInt('abc'))).toBe(true)
    expect(Number.isNaN(Num.parseInt(''))).toBe(true)
  })
})

describe('Num.parseFloat', () => {
  it('parses plain and grouped decimals', () => {
    expect(Num.parseFloat('12.5')).toBe(12.5)
    expect(Num.parseFloat('1,234.56')).toBe(1234.56)
  })

  it('strips currency symbols and keeps a single decimal point', () => {
    expect(Num.parseFloat('$1,234.50')).toBe(1234.5)
    expect(Num.parseFloat('1.2.3')).toBe(1.23)
    expect(Num.parseFloat('-0.5')).toBe(-0.5)
  })

  it('returns NaN for unparseable input', () => {
    expect(Number.isNaN(Num.parseFloat('abc'))).toBe(true)
    expect(Number.isNaN(Num.parseFloat(''))).toBe(true)
  })
})
