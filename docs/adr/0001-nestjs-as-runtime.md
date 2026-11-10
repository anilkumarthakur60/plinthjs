# ADR 0001 — Build on NestJS as the runtime

- **Status:** Accepted, **runtime amended 2026-06-04** (own lean HTTP layer over `node:http`
  instead of NestJS — see the amendment at the end; the original NestJS-as-runtime decision is
  superseded)
- **Date:** 2026-06-04
- **Tier:** 0–1 (foundational; affects every tier)

## Context

Laravel's developer experience rests on a mature service container (DI), service providers,
a request lifecycle, middleware, and an HTTP layer. Recreating all of that from scratch in
JavaScript is enormous, undifferentiated work — and getting the container semantics right
(contextual binding, tagging, scoped lifetimes) is genuinely hard.

NestJS already provides a battle-tested DI container, a module system that maps closely to
Laravel's service providers, plus middleware, guards, pipes, interceptors, and an HTTP layer.
Its main drawback is verbosity: where Laravel is terse, Nest asks for decorators, modules,
and explicit wiring.

## Decision

Use **NestJS as the underlying runtime**. Plinth is a convention layer, a package layer, and a
CLI on top of Nest:

- Nest's DI container backs Plinth's service container (extended — see [ADR-0005](0005-ship-both-facades-and-di.md)).
- Nest modules back Plinth's **service providers** (a convention layer).
- Nest middleware/guards/pipes back Plinth's middleware, auth, and validation layers.
- A core job of the **`plinth` CLI is to generate** the Nest boilerplate so users write
  Laravel-terse code and never hand-author modules/decorators.

## Consequences

- **Faster to a real framework**: container, lifecycle, and HTTP come for free and are
  production-proven.
- **The CLI becomes load-bearing early.** Hiding Nest's verbosity is now a core feature, not a
  nicety — `make:` generators must exist by Tier 4 and stay first-class.
- We inherit Nest's conventions and constraints; some Laravel idioms will need adapters.
- A leak of Nest concepts into user space is a DX failure we must actively guard against.

## Alternatives considered

- **Bespoke runtime on Fastify/Hono with our own container.** Maximal purity and terseness,
  but a massive amount of undifferentiated foundation work and a large surface for subtle
  container bugs. Recorded as a **possible v3+ rewrite for purity** once conventions are
  proven — not the starting point.
- **Express/Fastify with an off-the-shelf DI lib.** Lighter than Nest but we would rebuild the
  module/provider/guard ecosystem ourselves, reinventing most of what Nest gives us.

## Implementation note — phased container (2026-06-04, Tier 1)

`@plinthjs/core` ships the **container _surface_** (the Laravel-shaped `bind`/`singleton`/`make`/
contextual-binding/tagging API) as a small standalone IoC implementation **first**, before the
Nest runtime is wired in. Rationale:

- The HTTP layer (where Nest earns its keep — routing, guards, pipes, lifecycle) does not land
  until Tier 3. Pulling all of Nest into `core` purely for its container, with no HTTP yet, would
  be premature and couple the foundation to Nest before we need it.
- **What matters for fidelity is the API surface, not the engine.** Laravel users care that
  `app.bind(...)` / `app.make(...)` / contextual binding / tagging behave correctly. The backing
  implementation is swappable.
- At the Tier-3 kernel/HTTP integration point we either (a) delegate Plinth's container to Nest's
  DI, or (b) bridge the two so Nest-managed providers and Plinth bindings resolve through one
  graph. That decision gets its own ADR when we have the HTTP layer in hand.

This does **not** reverse the bet: Nest remains the runtime. It sequences _when_ Nest is adopted
so the foundation stays usable and testable on its own.

## Amendment — own lean HTTP layer (2026-06-04, Tier 3)

**Superseding the runtime choice above:** `@plinthjs/http` builds its own HTTP layer — Router,
Request/Response wrappers, and a middleware pipeline over Node's built-in `node:http` — wired to
the existing `@plinthjs/core` container, rather than adopting NestJS. Decided at the Tier-3 gate,
consistent with the [ADR-0002 amendment](0002-eloquent-on-typeorm.md) (own query builder over
TypeORM) and the user's standing preference to _build_ the framework rather than wrap a foreign
one.

Why the change:

- **Consistency + fidelity.** The whole framework is now built from scratch on small seams
  (`Driver` for DB, `DataSource` for the ORM, `Handler`/`Transport`/`Store` elsewhere). A bespoke
  router + request/response is the faithful Laravel-shaped surface and matches that grain; Nest's
  decorator/module idioms are the opposite of the active-record/terse feel we port and would leak
  into user space (the very risk this ADR's original Consequences flagged).
- **The container is already ours.** `@plinthjs/core`'s container/providers/facades exist and are
  tested. The HTTP layer resolves controllers and middleware from that container directly — no
  bridge to a second DI graph is needed.
- **Lean + testable.** `node:http` has zero dependencies; the kernel is testable by calling
  `handle(request)` with a synthetic request (no socket), exactly like the rest of the suite.

What stays: NestJS remains a _possible_ alternative runtime adapter behind the same kernel
interface if a team wants it, and the original "don't reinvent the container" instinct is honoured
— we did not; we reuse `@plinthjs/core`. We build the **HTTP layer**, not a DI framework.
