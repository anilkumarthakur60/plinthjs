/**
 * @mason/localization — the Laravel `Illuminate\Translation` equivalent.
 *
 * A {@link Translator} that holds per-locale message bags plus literal JSON-string maps
 * (`__('Some sentence')`), resolves keys against a fallback locale chain, interpolates `:name` and
 * `{name}` placeholders (honouring `:Name`/`:NAME` casing), and selects plural forms for a `count`
 * — both the pipe form (`'singular|plural'`) and explicit interval forms
 * (`'{0} none|[1,19] some|[20,*] many'`). Pure in-memory and deterministic: no clock, no I/O.
 */

/** The Mason version this build of `localization` ships with. */
export const VERSION = '0.1.0'

export {
  type MessageBag,
  type Replacements,
  type StringBag,
  Translator,
  type TranslatorOptions,
} from './translator'
