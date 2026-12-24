# Cache

## Introduction

Some work is expensive: a slow query, a call to a remote API, a report that takes seconds to build. The cache package lets you do that work once and reuse the result. It gives you a small, uniform API (`get`, `put`, `remember` and friends) on top of a swappable storage backend, plus atomic counters, tags, and locks that let several workers agree on who does a piece of work.

```bash
pnpm add @plinthjs/cache
```

The package ships these stores, and you can add your own:

| Driver      | Class            | Good for                                                      |
| ----------- | ---------------- | ------------------------------------------------------------- |
| `array`     | `ArrayStore`     | tests, per-process memoisation                                |
| `file`      | `FileStore`      | one machine, survives restarts                                |
| `null`      | `NullStore`      | switching caching off                                         |
| `redis`     | `RedisStore`     | production; shared between servers; atomic counters and locks |
| `database`  | `DatabaseStore`  | any SQL database you already run; shared between servers      |
| `memcached` | `MemcachedStore` | a Memcached server or pool                                    |
| `dynamodb`  | `DynamoDbStore`  | AWS; no `flush`                                               |
| `mongodb`   | `MongoDbStore`   | a MongoDB collection                                          |
| `failover`  | `FailoverStore`  | falls through a list of stores when one is down               |

None of them needs a client library: Redis, Memcached and DynamoDB are spoken to directly, and the database and MongoDB stores take any object with the few methods they use (a Plinth database connection, the official `mongodb` driver's collection).

## Basic usage

The quickest way to get a working cache is `arrayCache()`, which returns a `Repository` over an in-memory store. A repository is the object you call in application code.

```ts
import { arrayCache } from '@plinthjs/cache'

const cache = arrayCache()

await cache.put('answer', 42, 60) // store for 60 seconds
await cache.get('answer') // => 42
await cache.has('answer') // => true
await cache.missing('answer') // => false
```

Every method is asynchronous, because a store may talk to a disk or a network. `get` resolves to `null` when the key is missing or expired. A `null` you stored also reads back as `null`, but `has(key)` is `true` for it, so use `has` to tell a stored `null` from a miss.

TTLs (time to live) are always expressed in **seconds**. If you omit the TTL on `put`, the value is stored without an expiry. A zero or negative TTL stores nothing (and removes an existing value).

### A default for a miss

Give `get` a second argument to use when the key is missing: a value, or a function that makes one (it may be async and only runs on a miss).

```ts
await cache.get('theme', 'light')
await cache.get('settings', () => loadSettings())
```

### Remembering reads within a request

`cache.memo()` returns a copy of the cache that keeps what it reads in memory for as long as you hold it. Use one per request or job when the same key is read many times. Writes through it drop the remembered value and go to the real store. It does not see writes made by someone else, so keep it short-lived.

```ts
const cache = caches.memo('redis')
await cache.get('user:1') // reads Redis
await cache.get('user:1') // answered from memory
```

### Storing several values

`putMany` writes a record of keys with one shared TTL, and `many` (or its alias `getMany`) reads several keys at once. Missing keys come back as `null`.

```ts
await cache.putMany({ p: 1, q: 2 }, 60)
await cache.many(['p', 'q', 'z']) // => { p: 1, q: 2, z: null }
```

### Storing only when absent

`add` writes a value only if the key does not exist (or has expired). It resolves to `true` when it wrote the value and `false` when it declined. This is the atomic building block that locks are made from.

```ts
await cache.add('lock:import', 1, 30) // => true
await cache.add('lock:import', 2, 30) // => false
await cache.get('lock:import') // => 1
```

### Storing forever, forgetting, flushing

```ts
await cache.forever('settings', { theme: 'dark' }) // never expires
await cache.forget('settings') // => true when the key existed
await cache.flush() // remove everything in this store
```

::: warning
`flush` clears the whole store, not just keys your code wrote. If other code shares the store, forget individual keys or use [tags](#tags) instead.
:::

From a terminal, `npx plinth cache:clear` empties the default store and `npx plinth cache:forget <key>` deletes one key.

### Fetching and removing

`pull` reads a key and removes it in one step. Pass a second argument for a default when the key is missing.

```ts
await cache.put('flash', 'Saved!')
await cache.pull('flash') // => 'Saved!'
await cache.pull('flash', 'nothing') // => 'nothing'
```

## Computing values once with remember

`remember` is the method you will use most. It returns the cached value when there is one; otherwise it runs your callback, stores the result for the given number of seconds, and returns it. The callback may be sync or async.

```ts
let calls = 0

const first = await cache.remember('user:1', 300, async () => ++calls) // => 1
const second = await cache.remember('user:1', 300, async () => ++calls) // => 1
// calls => 1
```

For values that should never expire on their own, use `rememberForever` (also available as `sear`):

```ts
const config = await cache.rememberForever('config', async () => loadConfig())
```

::: info
A callback that returns `null` is cached like any other value: the next call is a hit and the callback does not run again. (Internally the repository stores a sentinel in place of `null`; reads decode it back.)
:::

### Stale-while-revalidate with flexible

`flexible` takes a pair of lifetimes, `[fresh, stale]`, in seconds. While the value is younger than `fresh`, it is returned as is. Once it is older than `fresh` but younger than `stale`, the old value is returned immediately and a refresh is started in the background, so no caller waits for the recomputation. After `stale` seconds the value has expired and the next call recomputes it synchronously.

```ts
let now = 0
const cache = arrayCache({ now: () => now })

let counter = 0
const load = () => cache.flexible('report', [10, 60], async () => ++counter)

await load() // => 1 (miss, computed)
now = 5_000
await load() // => 1 (fresh)
now = 20_000
await load() // => 1 (stale: returned now, refresh starts in the background)
await load() // => 2 (the refresh finished)
```

Only one caller refreshes at a time (the refresh takes a lock), and a refresh that throws is swallowed: the stale value was already served and the next stale read tries again.

## Reading typed values

When you know what a key should hold, the typed getters check it for you and throw a `TypeError` instead of handing back something unexpected. Each accepts a default used when the key is missing.

```ts
await cache.put('count', '42')

await cache.integer('count') // => 42 (numeric strings are accepted)
await cache.float('count') // => 42
await cache.string('title', 'untitled') // => 'untitled'
await cache.boolean('enabled', false) // => false
await cache.array<number>('ids', []) // => []

await cache.string('missing') // throws TypeError: Cache value for key [missing] must be a string, null given.
```

## Counters

`increment` and `decrement` adjust a numeric key atomically. A missing key starts at zero. Both return the new value.

```ts
await cache.increment('hits') // => 1
await cache.increment('hits', 5) // => 6
await cache.decrement('hits', 2) // => 4
```

## Extending an expiry

`touch` pushes out the expiry of a live key without rewriting its value. It resolves to `false` when the key does not exist. Omit the seconds to make the key permanent.

```ts
await cache.put('session:abc', 'data', 10)
await cache.touch('session:abc', 100) // => true
await cache.touch('missing') // => false
```

## Tags

Tags let you invalidate a group of related keys together. Call `tags()` with one or more names; the returned cache reads and writes within that group.

```ts
const people = cache.tags(['people'])
const artists = cache.tags(['people', 'artists'])

await artists.put('John', 'john-record', 600)
await people.put('Anne', 'anne-record', 600)

await artists.get('John') // => 'john-record'
await cache.get('John') // => null (the untagged cache cannot see tagged keys)

await cache.tags(['people']).flush() // invalidates both entries above
await artists.get('John') // => null
await people.get('Anne') // => null
```

Keys written with a set of tags are visible only through the same set of tags (in the same order). Flushing any one of the tags invalidates every entry that was written under it. `flush()` on a tagged cache only affects that tag, never the rest of the store.

## Atomic locks

A lock makes sure only one process runs a critical section at a time. Locks are built on `add`, so they are as atomic as the store behind them. Create one with `cache.lock(name, seconds)`; the optional `seconds` is how long the lock lives before it auto-expires if the holder crashes.

```ts
const lock = cache.lock('reports', 10)

const result = await lock.get(async () => generateReport())
if (result === false) {
  // someone else holds the lock
}
```

`get` returns `false` straight away when the lock is taken. When it succeeds, it runs your callback and always releases the lock afterwards, even if the callback throws. Without a callback, `get` just acquires the lock and returns `true`.

To wait for a busy lock instead of giving up, use `block`. It retries until the lock is free or the given number of seconds elapses, and then throws a `LockTimeoutError`.

```ts
import { LockTimeoutError } from '@plinthjs/cache'

try {
  await cache.lock('reports', 10).block(5, async () => generateReport())
} catch (error) {
  if (error instanceof LockTimeoutError) {
    // waited 5 seconds without getting the lock
  }
}
```

You can also manage a lock by hand with `acquire()` and `release()`:

```ts
const lock = cache.lock('import', 30)

if (await lock.acquire()) {
  try {
    await runImport()
  } finally {
    await lock.release()
  }
}
```

By default `block` polls every 250 milliseconds. Pass `retryAfterMs` to `arrayCache()` (or to a `Repository`) to change that.

### Releasing a lock from another process

Each lock has an owner token (`lock.owner()`). `release()` only releases while this instance still owns the lock and resolves `true` when it did; if the lock expired and another holder took it, `release()` does nothing, so you never free someone else's lock. `forceRelease()` deletes the key regardless of owner (for a stuck lock).

To hand a lock to a queued job, pass the token along and rebuild the lock there with `restoreLock`:

```ts
const lock = cache.lock('processing', 120)
if (await lock.get()) {
  await dispatch(new ProcessPodcast(podcast.id, lock.owner()))
}

// in the job
await cache.restoreLock('processing', this.owner).release()
```

The Redis, database, Memcached, DynamoDB and MongoDB stores release with a single atomic compare-and-delete. The in-memory and file stores check then delete, which is exact inside one process.

### Running a section one caller at a time

`withoutOverlapping` takes the lock, waits for it, runs the callback and releases. It waits up to `waitFor` seconds (default 10) and holds the lock for at most `lockFor` seconds (default: until the callback ends).

```ts
await cache.withoutOverlapping('reports', () => buildReport(), { lockFor: 120, waitFor: 5 })
```

It throws `LockTimeoutError` when the lock is not free in time.

### Limiting parallelism with funnel

`funnel` lets at most `limit` callers into a section at once. Slots are cache locks, so the limit holds across servers when the store is shared.

```ts
await cache
  .funnel('imports')
  .limit(3)
  .releaseAfter(60) // a slot frees itself after 60 seconds if its holder dies
  .block(10) // wait up to 10 seconds for a slot
  .run(
    () => runImport(),
    () => 'too busy', // optional: without it, a timeout throws LimiterTimeoutError
  )
```

The method is `run` rather than `then` because an object with a `then` method is mistaken for a promise by `await`.

## Choosing a store

### The in-memory store

`arrayCache()` keeps values in the current process only. They vanish when the process exits and are not shared between workers. It is the right choice for tests and for cheap per-process memoisation.

### The file store

`fileCache()` writes each entry to its own JSON file under a directory, so the cache survives restarts.

```ts
import { fileCache } from '@plinthjs/cache'

const cache = fileCache({ directory: 'storage/framework/cache/data' })

await cache.put('k', { a: 1 }, 30)
await cache.get('k') // => { a: 1 }
```

Values must be JSON-serialisable.

### The Redis store

`RedisStore` works with a `@plinthjs/redis` connection (or any client with the same commands).

```ts
import { RedisManager } from '@plinthjs/redis'
import { CacheManager, RedisStore, Repository } from '@plinthjs/cache'

const cache = new Repository(new RedisStore(redis.connection('cache'), { prefix: 'myapp_cache_' }))
```

Counters are atomic (`INCRBY`), `add` and locks use `SET NX`, and `flush()` removes only keys under the store's prefix by scanning for them: it never runs `FLUSHDB`, so a shared Redis database is safe. A store with an empty prefix refuses to flush. Values are JSON.

### The database store

`DatabaseStore` uses a table and portable SQL, so it behaves the same on SQLite, MySQL and PostgreSQL. Create the table with a migration (new apps get this one already):

```ts
await schema.create('cache', (table) => {
  table.string('cache_key').primary()
  table.longText('value')
  table.bigInteger('expires_at').nullable() // epoch milliseconds
})
```

```ts
import { DatabaseStore } from '@plinthjs/cache'

const cache = new Repository(new DatabaseStore(db.connection(), { table: 'cache', prefix: 'app_' }))
```

The primary key arbitrates `add` and locks, counters use compare-and-set so concurrent increments are not lost, and expired rows are removed when they are read. Run `store.pruneExpired()` from a scheduled task to clear the rest. `flush()` empties the table (or only the rows under the prefix, when you set one), so give the cache its own table.

::: warning Experimental
The Memcached, DynamoDB and MongoDB stores are tested against stand-ins, not yet against the real services. Try them with your own server before relying on them.
:::

### The Memcached store

`MemcachedStore` speaks the Memcached text protocol itself. List several servers to spread keys across them (weighted).

```ts
new MemcachedStore({ servers: [{ host: '10.0.0.5', port: 11211, weight: 100 }], prefix: 'app_' })
```

Memcached rules apply: `decrement` stops at zero, `flush()` clears the whole server (not just your prefix), and the server may evict entries, including ones stored `forever`, when it runs out of memory.

### The DynamoDB store

Create a table with a string partition key (`key`) and, if you want DynamoDB to delete expired items, turn on TTL for the `expires_at` attribute. Then:

```ts
import { DynamoDbHttpClient, DynamoDbStore } from '@plinthjs/cache'

const client = new DynamoDbHttpClient({
  key: process.env.AWS_ACCESS_KEY_ID!,
  secret: process.env.AWS_SECRET_ACCESS_KEY!,
  region: 'us-east-1',
  // endpoint: 'http://localhost:8000', // DynamoDB Local
})
const cache = new Repository(new DynamoDbStore(client, { table: 'cache' }))
```

The client signs requests with AWS Signature V4 using `fetch`. To use the official AWS SDK instead, give `DynamoDbStore` any object with `send(operation, body)` that returns the decoded JSON reply. `flush()` is not supported by this store.

### The MongoDB store

```ts
import { MongoDbStore } from '@plinthjs/cache'

const collection = client.db('app').collection('cache')
await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }) // lets MongoDB purge expired documents
const cache = new Repository(new MongoDbStore(collection))
```

It works with the official `mongodb` driver, version 6 or later.

### The null store

`NullStore` keeps nothing, so `remember` always runs its callback. Handy for turning caching off while debugging. Locks on it never exclude anyone.

### The failover store

`FailoverStore` tries stores in order and uses the first that does not throw, so a Redis outage degrades to the next store instead of failing requests. Writes land only in the store that answered. Configured through the manager (below) it also announces a `CacheFailedOver` event each time it skips a store.

### Building a repository yourself

`arrayCache` and `fileCache` are shortcuts. You can construct a repository from any store:

```ts
import { ArrayStore, Repository } from '@plinthjs/cache'

const cache = new Repository(new ArrayStore())
```

## Using several stores with the manager

`CacheManager` holds named stores and hands out a `Repository` for each. The built-in names are `array` and `file`. The `file` store needs a `fileDirectory` option; asking for it without one throws.

```ts
import { CacheManager } from '@plinthjs/cache'

const caches = new CacheManager({
  default: 'file',
  fileDirectory: 'storage/framework/cache/data',
})

await caches.store().put('a', 1) // the default store
await caches.store('array').put('b', 2) // a named store
caches.getDefaultStore() // => 'file'

caches.store('nope') // throws Error: Cache store [nope] is not defined.
```

A repository is created once per name and reused, so `caches.store('array')` always returns the same object. `caches.memo('redis')` is shorthand for `caches.store('redis').memo()`.

### Building stores from config

Give the manager the `stores` map from `config/cache.ts` and it builds each store from its `driver`. `redis`, `database` and `mongodb` stores need a connection, which you supply with resolvers so the cache package never depends on those packages:

```ts
const caches = new CacheManager({
  default: env('CACHE_STORE', 'file'),
  fileDirectory: 'storage/framework/cache/data',
  events: dispatcher,
  config: {
    file: { driver: 'file', path: 'storage/framework/cache/data' },
    redis: { driver: 'redis', connection: 'cache', prefix: 'app_cache_' },
    database: { driver: 'database', table: 'cache' },
    session: { driver: 'memcached', servers: [{ host: '127.0.0.1' }] },
    safe: { driver: 'failover', stores: ['redis', 'file'] },
    quiet: { driver: 'array', events: false }, // no cache events for this store
  },
  connections: {
    redis: (name) => redis.connection(name),
    database: (name) => db.connection(name),
    // mongodb: (name, collection) => mongo.db().collection(collection),
    // dynamodb: (config) => myDynamoClient, // otherwise built from key/secret/region/endpoint
  },
})
```

Then `CACHE_STORE=redis` is all it takes to switch the application to Redis. A store configured with `events: false` announces nothing. A factory registered with `extend` or the `stores` option wins over a config entry of the same name, and a config entry wins over the built-in `array` and `file` stores of the same name.

A generated app does this in its `CacheServiceProvider`, which binds the manager under the `CACHE` token (`app.make(CACHE)`). It supplies the `database` connection and a `redis` connection read from `config/redis.ts`, so `CACHE_STORE=redis` works once `REDIS_HOST`, `REDIS_PORT` and (if needed) `REDIS_PASSWORD` are set. The cache uses Redis database `REDIS_CACHE_DB` (default 1), separate from `REDIS_DB`.

## Adding your own store

A store is any object that implements the `Store` interface: `get`, `put`, `add`, `forever`, `forget`, `flush`, `has`, `increment` and `decrement` (all async), and optionally `touch` and `releaseLock(key, owner)` (an atomic compare-and-delete that makes lock release exact on a shared store). Register it by name with `extend`, or pass it up front through the `stores` option.

```ts
import { ArrayStore, CacheManager } from '@plinthjs/cache'
import type { Store } from '@plinthjs/cache'

class AuditedStore extends ArrayStore implements Store {
  override async put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    console.log('writing', key)
    return super.put(key, value, ttlSeconds)
  }
}

const caches = new CacheManager()
caches.extend('audited', () => new AuditedStore())

await caches.store('audited').put('z', 1) // logs "writing z"
```

The factory is called lazily, the first time the store is requested, and receives the store's config entry when it is used as a `driver` in the `config` map (`config: { mine: { driver: 'audited', region: 'eu' } }`). Calling `extend` again with the same name replaces the store and drops any repository already resolved for it.

## Cache events

Pass an `events` object with a `dispatch(event)` method to the manager (or to a `Repository`) and it will announce what the cache does. The cache passes a single event object, so a [Dispatcher](/digging-deeper/events) can be passed directly: `new CacheManager({ events: dispatcher })`, then `dispatcher.listen(CacheHit, ...)`.

| Event                | When it fires                                               |
| -------------------- | ----------------------------------------------------------- |
| `RetrievingKey`      | just before `get` reads a key                               |
| `RetrievingManyKeys` | just before `many` reads several keys (`keys`)              |
| `CacheHit`           | a read found a value (`value` is on the event)              |
| `CacheMissed`        | a read found nothing                                        |
| `WritingKey`         | just before a `put`, `add` or `forever` writes              |
| `WritingManyKeys`    | just before `putMany` writes (`keys`, `values`)             |
| `KeyWritten`         | a `put`, `forever` or successful `add` wrote a value        |
| `KeyWriteFailed`     | a `put` or `forever` reported that it could not write       |
| `ForgettingKey`      | just before `forget` removes a key                          |
| `KeyForgotten`       | `forget` removed an existing key                            |
| `KeyForgetFailed`    | `forget` found nothing to remove                            |
| `CacheFlushing`      | just before `flush`                                         |
| `CacheFlushed`       | `flush` cleared the store                                   |
| `CacheFailedOver`    | a `failover` store skipped a store that threw (`exception`) |

Each key event carries `storeName` and `key`; the "many" events carry `keys`; the flush and failover events carry only `storeName` (and `exception`). The write events also carry the `value` and the `seconds` TTL. A store configured with `events: false` announces none of them.

```ts
import { CacheHit, CacheManager } from '@plinthjs/cache'

const caches = new CacheManager({
  events: {
    dispatch(event) {
      if (event instanceof CacheHit) console.log('hit', event.key)
    },
  },
})

await caches.store().put('a', 1)
await caches.store().get('a') // logs "hit a"
```

Events are dispatched for repositories created by the manager, and `storeName` is the name you asked for. A repository you build by hand gets events only if you pass `events` in its options.

## Testing

The cache has no separate fake: the in-memory store is the fake. Use `arrayCache()` in your tests and inject a clock so expiry is deterministic instead of depending on real time.

```ts
let now = 0
const cache = arrayCache({ now: () => now })

await cache.put('k', 1, 60) // expires at now + 60_000 ms
now = 60_001
await cache.get('k') // => null
```

For lock timeouts, also inject `sleep` so waiting advances your fake clock instead of really waiting:

```ts
let now = 0
const cache = arrayCache({
  now: () => now,
  sleep: async (ms) => {
    now += ms
  },
  retryAfterMs: 100,
})

await cache.lock('k', 100).acquire()
await cache.lock('k').block(1, () => 1) // throws LockTimeoutError, instantly
```

To assert on what your code does to the cache, pass an `events` collector and inspect the events it receives, as in the previous section.
