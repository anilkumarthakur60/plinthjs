import { describe, expect, it } from 'vitest'

import { createTranslationHelpers } from './helpers'
import { Translator } from './translator'

/** A translator with a small bag plus the bound helper trio under test. */
function makeHelpers(): ReturnType<typeof createTranslationHelpers> & { translator: Translator } {
  const translator = new Translator({ locale: 'en', fallback: 'en' })
  translator.addMessages('en', {
    greeting: 'Hello :name',
    apples: 'one apple|:count apples',
  })
  translator.addMessages('es', { greeting: 'Hola :name' })
  return { ...createTranslationHelpers(translator), translator }
}

describe('createTranslationHelpers', () => {
  it('__ resolves a key with replacements like Translator.get', () => {
    const { __ } = makeHelpers()
    expect(__('greeting', { name: 'Sam' })).toBe('Hello Sam')
  })

  it('__ returns the key itself when missing', () => {
    const { __ } = makeHelpers()
    expect(__('missing.key')).toBe('missing.key')
  })

  it('trans is the same behaviour as __', () => {
    const { __, trans } = makeHelpers()
    expect(trans('greeting', { name: 'Ada' })).toBe(__('greeting', { name: 'Ada' }))
  })

  it('__ and trans accept an explicit locale', () => {
    const { __, trans } = makeHelpers()
    expect(__('greeting', { name: 'Sam' }, 'es')).toBe('Hola Sam')
    expect(trans('greeting', { name: 'Sam' }, 'es')).toBe('Hola Sam')
  })

  it('trans_choice pluralizes and injects :count like Translator.choice', () => {
    const { trans_choice } = makeHelpers()
    expect(trans_choice('apples', 1)).toBe('one apple')
    expect(trans_choice('apples', 4)).toBe('4 apples')
  })

  it('trans_choice accepts replacements and an explicit locale', () => {
    const { translator, trans_choice } = makeHelpers()
    translator.addMessages('ru', { items: ':count штука|:count штуки|:count штук' })
    expect(trans_choice('items', 2, {}, 'ru')).toBe('2 штуки')
    expect(trans_choice('items', 5, {}, 'ru')).toBe('5 штук')
  })

  it('helpers stay bound when destructured and observe later translator changes', () => {
    const { translator, __ } = makeHelpers()
    const detached = __
    translator.setLocale('es')
    expect(detached('greeting', { name: 'Sam' })).toBe('Hola Sam')
    translator.addMessages('es', { fresh: 'nuevo' })
    expect(detached('fresh')).toBe('nuevo')
  })
})
