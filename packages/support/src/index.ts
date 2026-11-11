/**
 * @plinthjs/support - the foundation package.
 *
 * Collections, fluent string/array/number helpers, UUID/ULID generators, the Pipeline, the
 * trait-equivalent mixins, and the global helper functions that the rest of Plinth (and user code)
 * builds on. This package depends on nothing; everything else depends on it.
 */

/** The Plinth version this build of `support` ships with. */
export const VERSION = '0.1.0'

export { Arr } from './arr'
export { Benchmark, type Benchmarkable } from './benchmark'
export { Collection, collect, LazyCollection, type LazySource } from './collection'
export { Fluent } from './fluent'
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
export { Js } from './js'
export { Lottery, type LotteryCallback, type LotteryResultFactory } from './lottery'
export { MessageBag, type MessageBagInput } from './message-bag'
export { Conditionable, type Constructor, type Macro, Macroable, Tappable } from './mixins'
export { Num } from './number'
export { type Pipe, Pipeline, pipeline } from './pipeline'
export { Sleep, type SleepTimer } from './sleep'
export { Str, Stringable } from './str'
export { Timebox } from './timebox'
export { isUlid, isUuid, orderedUuid, ulid, uuid } from './unique-id'
export { Uri, UriQueryString, type UriQueryValue } from './uri'
export { ValidatedInput } from './validated-input'
export { ViewErrorBag } from './view-error-bag'
