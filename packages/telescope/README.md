# @plinthjs/telescope

Plinth's debug recorder, the headless Laravel Telescope equivalent: the recorder, entry builders,
watcher hook and entry store, with no UI. Watchers and application code call a `Telescope` recorder
to capture requests, queries, exceptions, events, jobs, cache operations, mail and logs. Each
observation becomes a typed `Entry` persisted to an injectable `EntryStore`.

Wiring watchers to live framework signals is the application's job; this package supplies the entry
builders and a `registerWatcher` hook.

## Install

```sh
npm install @plinthjs/telescope
```

## Usage

```ts
import { Telescope } from '@plinthjs/telescope'

const telescope = new Telescope() // in-memory ArrayEntryStore, Date.now, counter ids

telescope.recordRequest({ method: 'GET', uri: '/users', status: 200, durationMs: 12 })
telescope.recordQuery('select * from users where id = ?', [1], 250) // tagged 'slow' (>= 100ms)
telescope.recordException(new TypeError('boom'))
telescope.recordEvent('user.registered', { id: 1 })
telescope.recordJob({ name: 'SendWelcomeEmail', queue: 'mail', status: 'processed' })
telescope.recordCache('hit', 'user:1')
telescope.recordMail({ to: 'ada@example.com', subject: 'Welcome' })
telescope.recordLog('error', 'Payment failed', { orderId: 7 })

// Or record any entry type directly.
telescope.record('schedule', { command: 'reports:send' }, ['nightly'])
```

Each `record*` call returns the stored `Entry` (`id`, `batchId`, `type`, `content`, `tags`,
`createdAt`), or `undefined` when recording is paused or a filter rejected it.

## Reading entries

```ts
telescope.entries() // newest first
telescope.entries({ type: 'query', tag: 'slow', limit: 10 })
telescope.entries({ batchId: 'req-42' })
telescope.find('entry-1')

telescope.prune(Date.now() - 24 * 60 * 60 * 1000) // telescope:prune, returns the removed count
telescope.clear() // telescope:clear
```

## Batches, tags and filters

```ts
// Group everything recorded during one unit of work under a batch id.
telescope.withBatch('req-42', () => {
  telescope.recordQuery('select 1', [], 3)
  telescope.recordLog('info', 'handled')
})
telescope.currentBatch() // 'default' outside any batch
const id = telescope.newBatch() // start a generated batch and make it current

// Global taggers and filters (Telescope::tag / Telescope::filter).
telescope.tag((entry) => (entry.type === 'request' ? ['web'] : []))
telescope.filter((entry) => entry.type !== 'cache')

// Pause capture.
telescope.stopRecording()
telescope.recording() // false
telescope.startRecording()
telescope.withoutRecording(() => runFrameworkInternals())
```

## Entry builders and watchers

The builders (`requestEntry`, `queryEntry`, `exceptionEntry`, `eventEntry`, `jobEntry`,
`cacheEntry`, `mailEntry`, `logEntry`) are pure functions returning an `EntryDraft`
(`type`, `content`, `tags`). A `Watcher` is any object with a `name` and a `register(context)` hook:

```ts
import { registerWatcher, type Watcher } from '@plinthjs/telescope'

const queryWatcher: Watcher<Database> = {
  name: 'queries',
  register: (db) => db.listen((q) => telescope.recordQuery(q.sql, q.bindings, q.time)),
}

registerWatcher(queryWatcher, db)
```

## Deterministic tests

Every seam is injectable: `store` (any `EntryStore`, `ArrayEntryStore` by default), `now`
(an epoch-millisecond clock), `ids` and `batchIds`.

```ts
import { ArrayEntryStore, Telescope } from '@plinthjs/telescope'

let n = 0
const telescope = new Telescope({
  store: new ArrayEntryStore(),
  now: () => 1_000,
  ids: () => `id-${++n}`,
})
```
