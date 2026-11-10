/**
 * @plinthjs/telescope — the debug recorder, watchers, and entry store. The headless Laravel
 * `Laravel\Telescope` equivalent (the recorder/watchers/store; no UI).
 *
 * Watchers and application code call a {@link Telescope} recorder to capture observations — requests,
 * queries, exceptions, events, jobs, cache hits, mail, logs — each normalised into a typed
 * {@link Entry} and persisted to an injectable {@link EntryStore} (the in-memory
 * {@link ArrayEntryStore} ships here). The recorder supports batching ({@link Telescope.withBatch}),
 * global taggers ({@link Telescope.tag}) and filters ({@link Telescope.filter}), and a recording
 * toggle. Wiring watchers to live framework signals is the application's job; this package supplies
 * the entry builders and a {@link registerWatcher} hook. Depends only on `@plinthjs/support`.
 */

/** The Plinth version this build of `telescope` ships with. */
export const VERSION = '0.1.0'

export type { Entry, EntryFilter, EntryType } from './entry'
export { ArrayEntryStore, type EntryStore } from './store'
export {
  type Clock,
  type EntryFilterCallback,
  type IdGenerator,
  type Tagger,
  type TaggableEntry,
  Telescope,
  type TelescopeOptions,
} from './telescope'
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
