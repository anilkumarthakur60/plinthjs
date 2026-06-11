/**
 * Helper factories — the global `__()` / `trans()` / `trans_choice()` ergonomics of Laravel's
 * `Illuminate\Foundation\helpers.php`, without globals. `createTranslationHelpers(translator)`
 * returns the three functions pre-bound to that translator, so application code can destructure
 * them once (`const { __, trans_choice } = createTranslationHelpers(translator)`) and call them
 * anywhere a string is needed.
 */

import type { Replacements, Translator } from './translator'

/** A `__()` / `trans()` helper bound to one translator — resolves a key with replacements. */
export type TransFunction = (key: string, replacements?: Replacements, locale?: string) => string

/** A `trans_choice()` helper bound to one translator — picks the plural form for a count. */
export type TransChoiceFunction = (
  key: string,
  count: number,
  replacements?: Replacements,
  locale?: string,
) => string

/** The bound helper trio returned by {@link createTranslationHelpers}. */
export interface TranslationHelpers {
  /** The `__()` helper — an alias of {@link TranslationHelpers.trans}. */
  __: TransFunction
  /** The `trans()` helper — {@link Translator.get} bound to the factory's translator. */
  trans: TransFunction
  /** The `trans_choice()` helper — {@link Translator.choice} bound to the factory's translator. */
  trans_choice: TransChoiceFunction
}

/**
 * Build `{ __, trans, trans_choice }` bound to `translator` — the Laravel global helpers as plain
 * functions. The helpers close over the translator instance (no `this` involved), so they can be
 * passed around, destructured, or re-exported freely; later `setLocale`/`addMessages` calls on
 * the translator are observed by every helper.
 */
export function createTranslationHelpers(translator: Translator): TranslationHelpers {
  const trans: TransFunction = (key, replacements = {}, locale) =>
    translator.get(key, replacements, locale)
  const trans_choice: TransChoiceFunction = (key, count, replacements = {}, locale) =>
    translator.choice(key, count, replacements, locale)
  return { __: trans, trans, trans_choice }
}
