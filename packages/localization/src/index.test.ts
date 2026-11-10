import { describe, expect, it } from 'vitest'

import { Translator, VERSION } from '.'

import type { StringBag } from '.'

describe('@plinthjs/localization barrel', () => {
  it('exports the package version', () => {
    expect(VERSION).toBe('0.1.0')
  })

  it('re-exports the Translator class', () => {
    const t = new Translator({ locale: 'en', fallback: 'en' })
    expect(t).toBeInstanceOf(Translator)
  })

  it('exports the StringBag type for JSON-string maps', () => {
    const strings: StringBag = { 'Some sentence': 'Une phrase' }
    const t = new Translator({ locale: 'fr', fallback: 'en' })
    t.addStrings('fr', strings)
    expect(t.get('Some sentence')).toBe('Une phrase')
  })
})
