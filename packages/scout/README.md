# @plinthjs/scout

Plinth's full-text search abstraction, the Laravel Scout equivalent. A `Builder` describes a
search, an `Engine` executes it, and a `ScoutManager` resolves named engines. The package ships a
dependency-free, in-memory `CollectionEngine` as the default `collection` driver.

## Install

```sh
npm install @plinthjs/scout
```

## Usage

```ts
import { ScoutManager, makeSearchable, search } from '@plinthjs/scout'

const scout = new ScoutManager() // default engine: 'collection'

// Wrap plain records so the engine knows their index, key and document.
const posts = [
  { id: 1, title: 'Hello World', status: 'published', views: 30 },
  { id: 2, title: 'Goodbye World', status: 'draft', views: 10 },
  { id: 3, title: 'Hello Again', status: 'published', views: 20 },
].map((post) => makeSearchable(post, { index: 'posts' }))

// The `scout:import` equivalent. `undefined` targets the default engine.
scout.import(undefined, posts)

// The `Post::search('hello')` equivalent.
const results = search(scout.engine(), 'posts', 'hello')
  .where('status', 'published')
  .orderBy('views', 'desc')
  .take(10)
  .get() // matched documents, in result order

search(scout.engine(), 'posts', 'world').keys() // [1, 2]
```

## Searchable records

`makeSearchable(record, options)` returns a `Searchable` (`searchableAs()`, `getScoutKey()`,
`toSearchableArray()`). The key field defaults to `'id'`, and the document defaults to a shallow copy
of the record:

```ts
const doc = makeSearchable(
  { uuid: 'abc', title: 'Hidden', secret: 'no' },
  { index: 'docs', key: 'uuid', toDocument: (r) => ({ title: r['title'] }) },
)
```

Any object implementing those three methods can be imported directly. `getScoutKey()` throws when
the key field is missing.

## The builder

`search(engine, index, phrase?)` starts a `Builder`. An empty phrase matches every document.
Matching is token based: a document matches when it contains every query token, then hits are ranked
by relevance with ties broken by key.

```ts
const builder = search(engine, 'posts', 'widgets')
  .where('status', 'published') // loose equality, so 1 matches '1'
  .whereIn('category', ['news', 'blog'])
  .orderBy('title') // 'asc' by default
  .query((docs) => docs.filter((d) => Number(d['views']) > 5)) // raw refinement

builder.raw() // { hits: [{ key, document, score }], total }
builder.keys() // ScoutKey[]
builder.get() // SearchableDocument[]

const page = builder.paginate(15, 2)
// { data, total, perPage: 15, currentPage: 2, lastPage }
```

## Engines and the manager

```ts
import { CollectionEngine, ScoutManager, type Engine } from '@plinthjs/scout'

const scout = new ScoutManager({
  default: 'memory',
  engines: { memory: () => new CollectionEngine() },
})

// Register a custom driver (the `Scout::extend` equivalent).
scout.extend('remote', (): Engine => new MyRemoteEngine())

scout.engine() // the default engine, built once and cached
scout.engine('remote')
scout.flush('remote', 'posts') // the `scout:flush` equivalent
```

An `Engine` implements `update(index, documents)`, `delete(index, keys)`, `search(index, query)`,
`paginate(index, query, perPage, page)` and `flush(index)`. Resolving an unregistered engine name
throws.
