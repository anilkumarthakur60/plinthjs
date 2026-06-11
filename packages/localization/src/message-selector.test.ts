import { describe, expect, it } from 'vitest'

import { getPluralIndex } from './message-selector'
import { Translator } from './translator'

/** One expectation row: `count` in `locale` selects plural segment `index`. */
type Row = readonly [locale: string, count: number, index: number]

/** Rows whose actual plural index differs from the expectation — assert this is empty. */
function mismatches(rows: readonly Row[]): string[] {
  return rows
    .filter(([locale, count, index]) => getPluralIndex(locale, count) !== index)
    .map(
      ([locale, count, index]) =>
        `${locale}/${count}: expected ${index}, got ${getPluralIndex(locale, count)}`,
    )
}

/** A translator on `locale` with `line` registered under `key` in that locale. */
function withLine(locale: string, line: string): Translator {
  return new Translator({ locale, fallback: locale }).addMessages(locale, { key: line })
}

describe('getPluralIndex — locale plural rule families', () => {
  it('one-form languages always use index 0 (ja, ko, tr, zh, az, id, th, vi)', () => {
    expect(
      mismatches([
        ['ja', 0, 0],
        ['ja', 1, 0],
        ['ja', 42, 0],
        ['ko', 100, 0],
        ['tr', 2, 0],
        ['zh', 3, 0],
        ['az', 7, 0],
        ['id', 11, 0],
        ['th', 5, 0],
        ['vi', 0, 0],
      ]),
    ).toEqual([])
  })

  it('English-like two-form: only exactly one is singular (en, de, es, it, nl, pt, sv, he, is)', () => {
    expect(
      mismatches([
        ['en', 1, 0],
        ['en', 0, 1],
        ['en', 2, 1],
        ['en', 21, 1],
        ['de', 1, 0],
        ['de', 100, 1],
        ['es', 1, 0],
        ['es', 3, 1],
        ['it', 0, 1],
        ['nl', 2, 1],
        ['pt', 1, 0],
        ['sv', 5, 1],
        ['he', 2, 1],
        ['is', 1, 0],
        ['is', 11, 1],
      ]),
    ).toEqual([])
  })

  it('French-like two-form: zero and one are both singular (fr, hi, hy, am, fil)', () => {
    expect(
      mismatches([
        ['fr', 0, 0],
        ['fr', 1, 0],
        ['fr', 2, 1],
        ['fr', 100, 1],
        ['hi', 0, 0],
        ['hi', 5, 1],
        ['hy', 1, 0],
        ['am', 7, 1],
        ['fil', 0, 0],
        ['fil', 3, 1],
      ]),
    ).toEqual([])
  })

  it('Slavic three-form keyed on trailing digits (ru, uk, be, hr, sr, bs)', () => {
    expect(
      mismatches([
        ['ru', 1, 0],
        ['ru', 2, 1],
        ['ru', 5, 2],
        ['ru', 11, 2],
        ['ru', 21, 0],
        ['ru', 22, 1],
        ['ru', 25, 2],
        ['ru', 101, 0],
        ['ru', 111, 2],
        ['ru', 112, 2],
        ['uk', 3, 1],
        ['uk', 14, 2],
        ['be', 31, 0],
        ['hr', 12, 2],
        ['sr', 4, 1],
        ['bs', 0, 2],
      ]),
    ).toEqual([])
  })

  it('Czech/Slovak three-form: one, two-to-four, other (cs, sk)', () => {
    expect(
      mismatches([
        ['cs', 1, 0],
        ['cs', 2, 1],
        ['cs', 3, 1],
        ['cs', 4, 1],
        ['cs', 5, 2],
        ['cs', 0, 2],
        ['sk', 2, 1],
        ['sk', 10, 2],
      ]),
    ).toEqual([])
  })

  it('Irish three-form: one, two, other (ga)', () => {
    expect(
      mismatches([
        ['ga', 1, 0],
        ['ga', 2, 1],
        ['ga', 0, 2],
        ['ga', 3, 2],
        ['ga', 11, 2],
      ]),
    ).toEqual([])
  })

  it('Lithuanian three-form on the trailing digits (lt)', () => {
    expect(
      mismatches([
        ['lt', 1, 0],
        ['lt', 21, 0],
        ['lt', 2, 1],
        ['lt', 9, 1],
        ['lt', 22, 1],
        ['lt', 10, 2],
        ['lt', 11, 2],
        ['lt', 30, 2],
      ]),
    ).toEqual([])
  })

  it('Slovenian four-form keyed on n % 100 (sl)', () => {
    expect(
      mismatches([
        ['sl', 1, 0],
        ['sl', 101, 0],
        ['sl', 2, 1],
        ['sl', 102, 1],
        ['sl', 3, 2],
        ['sl', 4, 2],
        ['sl', 104, 2],
        ['sl', 5, 3],
        ['sl', 0, 3],
        ['sl', 100, 3],
      ]),
    ).toEqual([])
  })

  it('Macedonian two-form: every count ending in 1 is singular, including 11 (mk)', () => {
    expect(
      mismatches([
        ['mk', 1, 0],
        ['mk', 11, 0],
        ['mk', 21, 0],
        ['mk', 2, 1],
        ['mk', 10, 1],
      ]),
    ).toEqual([])
  })

  it('Maltese four-form (mt)', () => {
    expect(
      mismatches([
        ['mt', 1, 0],
        ['mt', 0, 1],
        ['mt', 2, 1],
        ['mt', 10, 1],
        ['mt', 102, 1],
        ['mt', 11, 2],
        ['mt', 19, 2],
        ['mt', 111, 2],
        ['mt', 20, 3],
        ['mt', 101, 3],
      ]),
    ).toEqual([])
  })

  it('Latvian three-form: zero, trailing-1 except 11, other (lv)', () => {
    expect(
      mismatches([
        ['lv', 0, 0],
        ['lv', 1, 1],
        ['lv', 21, 1],
        ['lv', 101, 1],
        ['lv', 11, 2],
        ['lv', 2, 2],
        ['lv', 111, 2],
      ]),
    ).toEqual([])
  })

  it('Polish three-form: one, trailing 2-4 outside 12-14, other (pl)', () => {
    expect(
      mismatches([
        ['pl', 1, 0],
        ['pl', 2, 1],
        ['pl', 3, 1],
        ['pl', 4, 1],
        ['pl', 22, 1],
        ['pl', 122, 1],
        ['pl', 5, 2],
        ['pl', 12, 2],
        ['pl', 13, 2],
        ['pl', 14, 2],
        ['pl', 112, 2],
        ['pl', 0, 2],
      ]),
    ).toEqual([])
  })

  it('Welsh four-form: one, two, eight or eleven, other (cy)', () => {
    expect(
      mismatches([
        ['cy', 1, 0],
        ['cy', 2, 1],
        ['cy', 8, 2],
        ['cy', 11, 2],
        ['cy', 3, 3],
        ['cy', 0, 3],
        ['cy', 20, 3],
      ]),
    ).toEqual([])
  })

  it('Romanian three-form: one, zero or 1-19 tail, other (ro)', () => {
    expect(
      mismatches([
        ['ro', 1, 0],
        ['ro', 0, 1],
        ['ro', 2, 1],
        ['ro', 19, 1],
        ['ro', 101, 1],
        ['ro', 119, 1],
        ['ro', 20, 2],
        ['ro', 100, 2],
        ['ro', 200, 2],
      ]),
    ).toEqual([])
  })

  it('Arabic six-form (ar)', () => {
    expect(
      mismatches([
        ['ar', 0, 0],
        ['ar', 1, 1],
        ['ar', 2, 2],
        ['ar', 3, 3],
        ['ar', 10, 3],
        ['ar', 103, 3],
        ['ar', 11, 4],
        ['ar', 99, 4],
        ['ar', 111, 4],
        ['ar', 100, 5],
        ['ar', 102, 5],
        ['ar', 200, 5],
      ]),
    ).toEqual([])
  })

  it('regional variants normalise to the base language rule', () => {
    expect(
      mismatches([
        ['ru_RU', 5, 2],
        ['ru_UA', 21, 0],
        ['pt_BR', 2, 1],
        ['zh_CN', 9, 0],
        ['ar_EG', 11, 4],
        ['fr_CA', 0, 0],
        ['cs_CZ', 3, 1],
      ]),
    ).toEqual([])
  })

  it('accepts BCP-47 hyphenated tags and mixed casing', () => {
    expect(
      mismatches([
        ['pt-BR', 1, 0],
        ['zh-TW', 4, 0],
        ['RU', 22, 1],
        ['Ar-SA', 2, 2],
      ]),
    ).toEqual([])
  })

  it('unknown locales fall back to index 0 (the Laravel default case)', () => {
    expect(
      mismatches([
        ['tlh', 0, 0],
        ['tlh', 5, 0],
        ['xx_YY', 3, 0],
      ]),
    ).toEqual([])
  })
})

describe('choice — locale-aware plural selection', () => {
  it('picks the Russian few/many forms by trailing digits (1/2/5 -> 0/1/2)', () => {
    const t = withLine('ru', ':count яблоко|:count яблока|:count яблок')
    expect(t.choice('key', 1)).toBe('1 яблоко')
    expect(t.choice('key', 2)).toBe('2 яблока')
    expect(t.choice('key', 5)).toBe('5 яблок')
    expect(t.choice('key', 21)).toBe('21 яблоко')
    expect(t.choice('key', 11)).toBe('11 яблок')
  })

  it('picks among the six Arabic forms', () => {
    const t = withLine('ar', 'zero|one|two|few|many|other')
    expect(t.choice('key', 0)).toBe('zero')
    expect(t.choice('key', 1)).toBe('one')
    expect(t.choice('key', 2)).toBe('two')
    expect(t.choice('key', 3)).toBe('few')
    expect(t.choice('key', 11)).toBe('many')
    expect(t.choice('key', 100)).toBe('other')
  })

  it('treats zero as singular for French but plural for English', () => {
    const fr = withLine('fr', 'pomme|pommes')
    expect(fr.choice('key', 0)).toBe('pomme')
    expect(fr.choice('key', 2)).toBe('pommes')
    const en = withLine('en', 'apple|apples')
    expect(en.choice('key', 0)).toBe('apples')
  })

  it('honours the explicit locale argument for plural selection', () => {
    const t = new Translator({ locale: 'en', fallback: 'en' })
    t.addMessages('pl', { key: 'jabłko|jabłka|jabłek' })
    expect(t.choice('key', 1, {}, 'pl')).toBe('jabłko')
    expect(t.choice('key', 3, {}, 'pl')).toBe('jabłka')
    expect(t.choice('key', 5, {}, 'pl')).toBe('jabłek')
    expect(t.choice('key', 13, {}, 'pl')).toBe('jabłek')
  })

  it('uses one-form rules so Japanese always picks the first segment', () => {
    const t = withLine('ja', 'りんご|複数')
    expect(t.choice('key', 1)).toBe('りんご')
    expect(t.choice('key', 5)).toBe('りんご')
  })

  it('falls back to the first segment when the line declares fewer forms than the rule needs', () => {
    const t = withLine('ru', 'один|много')
    // ru index for 5 is 2, but only two segments exist -> Laravel returns segments[0].
    expect(t.choice('key', 5)).toBe('один')
    expect(t.choice('key', 2)).toBe('много')
  })

  it('still lets explicit intervals win before any locale rule applies', () => {
    const t = withLine('ru', '{0} нет яблок|[1,*] есть яблоки')
    expect(t.choice('key', 0)).toBe('нет яблок')
    expect(t.choice('key', 7)).toBe('есть яблоки')
  })
})
