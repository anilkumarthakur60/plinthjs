/**
 * @mason/support — the foundation package.
 *
 * Collections, fluent string/array/number helpers, UUID/ULID generators, the Pipeline, the
 * trait-equivalent mixins, and the global helper functions that the rest of Mason (and user code)
 * builds on. This package depends on nothing; everything else depends on it.
 */

/** The Mason version this build of `support` ships with. */
export const VERSION = '0.1.0'

export { Arr } from './arr'
export { Collection, collect, LazyCollection, type LazySource } from './collection'
export {
  blank,
  dataGet,
  dataSet,
  filled,
  isPlainObject,
  type Thunkable,
  tap,
  uniqueId,
  value,
  whenBlank,
} from './helpers'
export { Conditionable, type Constructor, type Macro, Macroable, Tappable } from './mixins'
export { Num } from './number'
export { type Pipe, Pipeline, pipeline } from './pipeline'
export { Str, Stringable } from './str'
export { isUlid, isUuid, orderedUuid, ulid, uuid } from './unique-id'
