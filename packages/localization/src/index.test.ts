import { describe, expect, it } from 'vitest'
import { Translator, VERSION } from './index'

describe('@mason/localization barrel', () => {
  it('exports the package version', () => {
    expect(VERSION).toBe('0.1.0')
  })

  it('re-exports the Translator class', () => {
    const t = new Translator({ locale: 'en', fallback: 'en' })
    expect(t).toBeInstanceOf(Translator)
  })
})
