/**
 * @plinthjs/localization — the Laravel `Illuminate\Translation` equivalent.
 *
 * A {@link Translator} that holds per-locale message bags plus literal JSON-string maps
 * (`__('Some sentence')`), resolves keys against a fallback locale chain, interpolates `:name` and
 * `{name}` placeholders (honouring `:Name`/`:NAME` casing), and selects plural forms for a `count`
 * — both the pipe form (`'singular|plural'`) and explicit interval forms
 * (`'{0} none|[1,19] some|[20,*] many'`).
 *
 * Messages may be supplied in memory (`addMessages`/`addLines`/`addStrings`) or loaded from disk
 * through a {@link Loader}: a {@link FileLoader} reads grouped files (`<dir>/<locale>/<group>.json`),
 * vendor namespaces (`namespace::group.key`), and flat JSON string-key files
 * (`<dir>/<locale>.json`), consulted lazily on a cache-miss.
 */

/** The Plinth version this build of `localization` ships with. */
export const VERSION = '0.1.0'

export {
  createTranslationHelpers,
  type TransChoiceFunction,
  type TransFunction,
  type TranslationHelpers,
} from './helpers'
export { FileLoader, type FileLoaderOptions, JSON_GROUP, type Loader } from './loader'
export { getPluralIndex, type PluralRule } from './message-selector'
export {
  type MessageBag,
  type Replacements,
  type StringBag,
  Translator,
  type TranslatorOptions,
} from './translator'
