# ADR 0005 - Ship both facades and DI

- **Status:** Accepted
- **Date:** 2026-06-04
- **Tier:** 1 (facade layer lives in `core`)

## Context

The reference `Cache::get()` / `Route::get()` facade syntax leans on PHP statics plus the service
container: a static call is proxied to a container-resolved instance. It is one of the most
recognizable parts of the reference code, and porting those snippets literally requires it.

In JavaScript the idiomatic, more testable path is dependency injection - inject the
dependency and call it directly. But a `Proxy` _can_ faithfully reproduce the static-call
syntax by resolving the target from the container under the hood.

A complete port offers both; the question is which is idiomatic and which is for fidelity.

## Decision

Ship **both**:

- **Dependency injection is the idiomatic, documented-first path.** Injected dependencies are
  clearer and more testable, and they fit the Nest runtime ([ADR-0001](0001-nestjs-as-runtime.md)).
- **A `Proxy`-based facade layer** lives in `@plinthjs/core` so that literal reference code
  (`Cache.get(...)`, `Route.get(...)`) translates directly. Each facade resolves its target
  from the container on access.

Documentation presents DI as the recommended approach and facades as the fidelity/ergonomics
option, with the testing trade-offs spelled out.

## Consequences

- Maximum fidelity: reference snippets port with minimal change, easing adoption and migration.
- Two ways to do the same thing - a documentation and consistency burden; the docs must be
  opinionated about when to use which.
- Facades need a testing story (swap/fake the underlying binding) to avoid the global-state
  testability problems facades are known for.

## Alternatives considered

- **DI only.** Cleaner and more testable, but breaks literal fidelity - a core goal of
  this project. Rejected.
- **Facades only.** Maximum familiarity but pushes JS users away from the more testable,
  idiomatic pattern and fights the Nest runtime. Rejected.
