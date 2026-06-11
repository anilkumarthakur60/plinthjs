/**
 * Locale plural rules — the Laravel `Illuminate\Translation\MessageSelector::getPluralIndex`
 * equivalent (whose rules derive from the Zend Framework, new BSD license). Each locale family
 * maps a count to the index of the pipe-separated plural segment to use: one-form languages
 * (Japanese, Turkish, …) always use index 0, English-like languages have singular/plural,
 * French-like ones treat 0 as singular, the Slavic family has three forms keyed on the last
 * digits, Arabic has six, and a handful of languages (Welsh, Maltese, Slovenian, …) have their
 * own ladders.
 *
 * The implementation is data-driven: a rule function per family plus a base-locale → rule map.
 * Regional variants (`pt_BR`, `zh-TW`, …) normalise to their base language, which reproduces
 * every case of Laravel's switch, since each listed variant shares its base language's rule.
 */

/** Maps a count to the plural-segment index for one locale family. */
export type PluralRule = (count: number) => number

/** One plural form regardless of count — ja, ko, tr, zh, … */
const single: PluralRule = () => 0

/** Singular only for exactly one — en, de, es, it, nl, … */
const onePlural: PluralRule = (count) => (count === 1 ? 0 : 1)

/** Singular for zero or one — fr, hi, hy, fil, … */
const zeroOnePlural: PluralRule = (count) => (count === 0 || count === 1 ? 0 : 1)

/** Slavic three-form (1/few/many on the trailing digits) — ru, uk, be, hr, sr, bs. */
const slavic: PluralRule = (count) => {
  const n = Math.trunc(count)
  if (n % 10 === 1 && n % 100 !== 11) return 0
  if (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20)) return 1
  return 2
}

/** Czech/Slovak three-form — one, two-to-four, other. */
const czechSlovak: PluralRule = (count) => (count === 1 ? 0 : count >= 2 && count <= 4 ? 1 : 2)

/** Irish three-form — one, two, other. */
const irish: PluralRule = (count) => (count === 1 ? 0 : count === 2 ? 1 : 2)

/** Lithuanian three-form — trailing-1 (not 11), trailing 2-9 outside the teens, other. */
const lithuanian: PluralRule = (count) => {
  const n = Math.trunc(count)
  if (n % 10 === 1 && n % 100 !== 11) return 0
  if (n % 10 >= 2 && (n % 100 < 10 || n % 100 >= 20)) return 1
  return 2
}

/** Slovenian four-form keyed on `n % 100` — 1, 2, 3-4, other. */
const slovenian: PluralRule = (count) => {
  const n = Math.trunc(count) % 100
  if (n === 1) return 0
  if (n === 2) return 1
  return n === 3 || n === 4 ? 2 : 3
}

/** Macedonian two-form — every count ending in 1 (including 11) is singular. */
const macedonian: PluralRule = (count) => (Math.trunc(count) % 10 === 1 ? 0 : 1)

/** Maltese four-form — one, zero/2-10 tail, 11-19 tail, other. */
const maltese: PluralRule = (count) => {
  if (count === 1) return 0
  const n = Math.trunc(count) % 100
  if (count === 0 || (n > 1 && n < 11)) return 1
  return n > 10 && n < 20 ? 2 : 3
}

/** Latvian three-form — zero, trailing-1 (not 11), other. */
const latvian: PluralRule = (count) => {
  if (count === 0) return 0
  const n = Math.trunc(count)
  return n % 10 === 1 && n % 100 !== 11 ? 1 : 2
}

/** Polish three-form — one, trailing 2-4 outside 12-14, other. */
const polish: PluralRule = (count) => {
  if (count === 1) return 0
  const n = Math.trunc(count)
  return n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 1 : 2
}

/** Welsh four-form — one, two, eight/eleven, other. */
const welsh: PluralRule = (count) => {
  if (count === 1) return 0
  if (count === 2) return 1
  return count === 8 || count === 11 ? 2 : 3
}

/** Romanian three-form — one, zero or 1-19 tail, other. */
const romanian: PluralRule = (count) => {
  if (count === 1) return 0
  const n = Math.trunc(count) % 100
  return count === 0 || (n > 0 && n < 20) ? 1 : 2
}

/** Arabic six-form — zero, one, two, 3-10 tail, 11-99 tail, other. */
const arabic: PluralRule = (count) => {
  if (count === 0) return 0
  if (count === 1) return 1
  if (count === 2) return 2
  const n = Math.trunc(count) % 100
  if (n >= 3 && n <= 10) return 3
  return n >= 11 && n <= 99 ? 4 : 5
}

/** Each rule family with the base language codes Laravel assigns to it. */
const RULE_FAMILIES: readonly (readonly [PluralRule, readonly string[]])[] = [
  [
    single,
    ['az', 'bo', 'dz', 'id', 'ja', 'jv', 'ka', 'km', 'kn', 'ko', 'ms', 'th', 'tr', 'vi', 'zh'],
  ],
  [
    onePlural,
    // prettier-ignore
    [
      'af', 'bn', 'bg', 'ca', 'da', 'de', 'el', 'en', 'eo', 'es', 'et', 'eu', 'fa', 'fi', 'fo',
      'fur', 'fy', 'gl', 'gu', 'ha', 'he', 'hu', 'is', 'it', 'ku', 'lb', 'ml', 'mn', 'mr', 'nah',
      'nb', 'ne', 'nl', 'nn', 'no', 'om', 'or', 'pa', 'pap', 'ps', 'pt', 'so', 'sq', 'sv', 'sw',
      'ta', 'te', 'tk', 'ur', 'zu',
    ],
  ],
  [
    zeroOnePlural,
    // prettier-ignore
    [
      'am', 'bh', 'fil', 'fr', 'gun', 'hi', 'hy', 'ln', 'mg', 'nso', 'ti', 'wa', 'xbr',
    ],
  ],
  [slavic, ['be', 'bs', 'hr', 'ru', 'sr', 'uk']],
  [czechSlovak, ['cs', 'sk']],
  [irish, ['ga']],
  [lithuanian, ['lt']],
  [slovenian, ['sl']],
  [macedonian, ['mk']],
  [maltese, ['mt']],
  [latvian, ['lv']],
  [polish, ['pl']],
  [welsh, ['cy']],
  [romanian, ['ro']],
  [arabic, ['ar']],
]

/** The flattened base-locale → rule lookup built once from {@link RULE_FAMILIES}. */
const PLURAL_RULES: ReadonlyMap<string, PluralRule> = new Map(
  RULE_FAMILIES.flatMap(([rule, locales]) =>
    locales.map((locale): [string, PluralRule] => [locale, rule]),
  ),
)

/** Reduce a locale tag to its base language: lower-cased, region stripped (`pt_BR`/`pt-BR` → `pt`). */
function baseLocale(locale: string): string {
  const normalised = locale.toLowerCase().replaceAll('-', '_')
  const separator = normalised.indexOf('_')
  return separator === -1 ? normalised : normalised.slice(0, separator)
}

/**
 * The index of the plural segment to use for `count` in `locale` — the Laravel
 * `MessageSelector::getPluralIndex` equivalent. Unknown locales use index 0 (Laravel's
 * `default` case), so a single-segment line always resolves.
 */
export function getPluralIndex(locale: string, count: number): number {
  const rule = PLURAL_RULES.get(baseLocale(locale))
  return rule === undefined ? 0 : rule(count)
}
