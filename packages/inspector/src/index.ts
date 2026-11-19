/**
 * @plinthjs/inspector - the debug recorder, watchers, and entry store.
 *
 * Watchers and application code call a {@link Inspector} recorder to capture observations - requests,
 * queries, exceptions, events, jobs, cache hits, mail, logs - each normalised into a typed
 * {@link Entry} and persisted to an injectable {@link EntryStore} (the in-memory
 * {@link ArrayEntryStore} ships here). The recorder supports batching ({@link Inspector.withBatch}),
 * global taggers ({@link Inspector.tag}) and filters ({@link Inspector.filter}), and a recording
 * toggle. Wiring watchers to live framework signals is the application's job; this package supplies
 * the entry builders and a {@link registerWatcher} hook. Depends only on `@plinthjs/support`.
 */

/** The Plinth version this build of `inspector` ships with. */
export const VERSION = '0.1.0'

export type { Entry, EntryFilter, EntryType } from './entry'
export { ArrayEntryStore, type EntryStore } from './store'
export {
  type Clock,
  type EntryFilterCallback,
  type IdGenerator,
  type Tagger,
  type TaggableEntry,
  Inspector,
  type InspectorOptions,
} from './inspector'
export {
  cacheEntry,
  type EntryDraft,
  eventEntry,
  exceptionEntry,
  jobEntry,
  type JobInput,
  logEntry,
  mailEntry,
  type MailInput,
  queryEntry,
  type RequestInput,
  requestEntry,
  registerWatcher,
  type Watcher,
} from './watchers'
