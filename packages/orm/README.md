# @plinthjs/orm

The Plinth ORM, Plinth's **Tier-2 flagship**. Depends on
[`@plinthjs/support`](../support).

> **Current scope: the async relationship-layer prototype.** Per
> [ADR-0003](../../docs/adr/0003-explicit-async-relationships.md), the relationship API is
> settled _before_ the rest of the ORM is built. This package validates that API and the
> batched eager-loading algorithm over a pluggable [`DataSource`](src/data-source.ts) - the
> Tier-2 build replaces the in-memory source with the TypeORM-backed query builder under this
> exact surface. See [ADR-0007](../../docs/adr/0007-relationship-api-shape.md) for the API shape.

## The four access patterns (no transparent lazy loading)

```ts
import { Model, ArrayDataSource } from '@plinthjs/orm'

class User extends Model {
  static table = 'users'
  static relations = {
    posts: (m) => m.hasMany(Post, 'user_id', 'id'),
    profile: (m) => m.hasOne(Profile, 'user_id', 'id'),
  }
}
class Post extends Model {
  static table = 'posts'
  static relations = { author: (m) => m.belongsTo(User, 'user_id', 'id') }
}

// 1. Eager - one query for users, one for posts (no N+1):
const users = await User.query().with('posts').get()
users[0].getRelation('posts') // Post[]

// 2. Lazy-eager - load onto an existing model:
const user = await User.query().first()
await user.load('posts', 'profile')

// 3. Relation query - constrained and chainable:
const published = await user.related('posts').where('published', true).get()

// 4. Access - populated only after loading; throws RelationNotLoadedError otherwise:
user.getRelation('posts')
```

Relations supported in the prototype: **`hasMany`**, **`belongsTo`**, **`hasOne`**, with **nested
eager loading** (`with('posts.comments')`). `belongsToMany` (pivot) and the morph relations land
in the Tier-2 build.

## Connecting to a database

The ORM reads and writes through `@plinthjs/database`. Bind a connection once at startup:

```ts
import { sqliteConnection } from '@plinthjs/database'
import { Model } from '@plinthjs/orm'

const db = sqliteConnection({ filename: 'app.db' })

Model.connection = db // Model.where(...), create(), save(), delete(), query(), with(), load(), related()
```

Relationships read through `Model.dataSource`; when you do not set it, a `ConnectionDataSource`
over `Model.connection` is used. Set it only to override that (for example the in-memory
`ArrayDataSource` in tests). With neither set, `User.query()` throws an error naming `Model.connection`
and `Model.dataSource`. The ORM has no dependency on Plinth's HTTP layer or container, so it works
unchanged inside other frameworks (for example as a NestJS provider).

## What the prototype proves

- The explicit `with`/`load`/`related` triad is ergonomic and type-safe.
- **Batched eager loading avoids N+1** - verified by the `ArrayDataSource` query log: loading
  posts for _N_ users issues 2 queries, and `posts.comments` issues 3 (one per level), regardless
  of row counts.
- `user.posts` as a loaded-data property (throwing when unloaded) is achievable in JS via a
  generated prototype getter, with relation _definitions_ in `static relations`.

## Architecture

```
Model ──query()──▶ QueryBuilder ──select()──▶ DataSource (ArrayDataSource | TypeORM in Tier 2)
  │                     │
  │ related()/load()    └─ eagerLoad(): one whereIn query per relation level, then match()
  ▼
Relation (HasMany | HasOne | BelongsTo): toQuery / eagerQuery / match / getResults
```
