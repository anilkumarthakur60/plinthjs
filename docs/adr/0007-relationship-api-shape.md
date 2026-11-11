# ADR 0007 - Relationship API shape: `static relations` registry + reserved loaded-data property

- **Status:** Accepted (validated by the `@plinthjs/orm` prototype)
- **Date:** 2026-06-04
- **Tier:** 2 (prototype, per [ADR-0003](0003-explicit-async-relationships.md))

## Context

[ADR-0003](0003-explicit-async-relationships.md) settled that relations are explicit and async
(`with` / `load` / `related`, and `user.posts` populated only after loading). Prototyping it
surfaced a concrete problem PHP doesn't have:

**The name collision.** In the reference framework, `$user->posts()` (method) is the query and `$user->posts`
(property) is the loaded collection - PHP distinguishes the two. In JavaScript a single key
`posts` can be _either_ a method or a data property, not both. So we must choose what the bare
name `posts` means and where the relation _definition_ lives.

## Decision

- **Relation definitions live in a `static relations` registry** - a map of name → factory:
  ```ts
  class User extends Model {
    static relations = { posts: (m) => m.hasMany(Post, 'user_id', 'id') }
  }
  ```
  This frees the bare instance name for data and gives the framework a list of relation names to
  work from.
- **The bare instance property is reserved for loaded data.** `user.posts` returns the loaded
  value, or **throws `RelationNotLoadedError`** if not yet loaded. It is installed once per model
  class as a prototype getter delegating to `getRelation(name)`.
- **The three async entry points** match ADR-0003: `Model.query().with('posts')` (eager),
  `await user.load('posts')` (lazy-eager), `await user.related('posts').where(...).get()`
  (relation query).
- **Eager loading is batched** - one query for the parents, then one `whereIn` query per relation
  level (nested `posts.comments` → one per level), then an in-memory match. This is the explicit
  API's answer to N+1, proven in the prototype (3 users + their posts = 2 queries, not 4).

## Consequences

- `user.posts` reads exactly like the reference loaded-property access, and unloaded access fails
  loudly instead of silently firing a query (honouring ADR-0003).
- Relation names are declared data, not methods - easy to enumerate for eager loading,
  serialization, and (later) tooling/codegen.
- Users can add typed `get posts(): Post[]` accessors that delegate to `getRelation` for
  ergonomics; the generated getter steps aside if one already exists.
- The query builder, relations, and model talk only to a `DataSource` seam, so the Tier-2
  TypeORM-backed builder slots in under this exact surface.

## Alternatives considered

- **`posts()` method returns a query; loaded data elsewhere.** Faithful to the reference method form
  but then `user.posts` can't be the loaded data (ADR-0003's headline ergonomic). Rejected.
- **Proxy per model intercepting `get`.** Could make `user.posts` lazily return a thenable, but
  that reintroduces hidden per-access queries and ambiguous "is it loaded?" semantics - exactly
  what ADR-0003 rejects. Also heavier and complicates `instanceof`/identity.
- **Decorators (`@hasMany`).** Viable and ergonomic, but ties relation definitions to decorator
  metadata/emit settings; the `static relations` registry is simpler and emit-independent. May
  revisit as sugar over the registry once the Nest runtime (decorator-heavy) lands.
