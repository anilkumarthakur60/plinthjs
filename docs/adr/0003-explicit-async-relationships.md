# ADR 0003 - Relationships are explicit and async

- **Status:** Accepted
- **Date:** 2026-06-04
- **Tier:** 2 (prototype before the ORM - highest-leverage early experiment)

## Context

In the reference framework, `$user->posts` can transparently hit the database mid-expression: PHP blocks on
I/O, so property access can lazily fire a query and return rows synchronously. This is the
single most pervasive idiom in active-record ORMs.

**Node cannot do this.** I/O is asynchronous; a property getter cannot transparently run a
query and return resolved rows. Any attempt to fake synchronous lazy loading (sync-over-async,
deasync, blocking the loop) is a trap. This constraint shapes the entire ORM API, so it must be
settled **before** the ORM is built.

## Decision

Relationships are **explicit and async**. There is no transparent lazy loading. The API:

- **Eager load:** `User.query().with('posts')` - load relations alongside the parent query.
- **Lazy-eager load:** `await user.load('posts')` - load relations onto an existing model.
- **Relation query:** `await user.related('posts').where(...).get()` - query the relation
  directly with constraints.
- **Access:** `user.posts` is populated **only after** loading; accessing an unloaded relation
  is a clear, documented condition (not a silent query).

This is **non-negotiable** and is the foundation everything else sits on.

## Consequences

- The most-copied reference snippets will not translate literally; docs and the porting guide
  must teach `with` / `load` / `related` up front.
- Accessing an unloaded relation needs a deliberate, helpful behavior (throw or a typed empty
  state) rather than an accidental query - decide and document it during the prototype.
- Mass operations and serialization must respect "loaded vs not loaded" state.
- **Action:** prototype `hasMany` + `belongsTo` + eager loading on the existing builder and
  wire it into the dogfooding ERP **before** committing the ORM design (Part VIII, step 3).

## Alternatives considered

- **Sync-over-async / `deasync`.** Reproduces the syntax but blocks the event loop and breaks
  under concurrency. Rejected outright.
- **Proxy that returns a thenable on access** (`await user.posts`). Cleaner-looking, but makes
  every relation access a potential query with hidden N+1 costs and ambiguous "is it loaded?"
  semantics. The explicit `with`/`load`/`related` triad is clearer and safer.
