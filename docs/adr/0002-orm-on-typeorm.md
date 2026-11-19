# ADR 0002 - The ORM on TypeORM (active-record mode)

- **Status:** Accepted, **engine amended 2026-06-04** (own builder + driver seam - see the
  amendment at the end; the original TypeORM-as-engine decision is superseded)
- **Date:** 2026-06-04
- **Tier:** 2 (the flagship)

## Context

The ORM is the centerpiece of a full-stack framework and the single biggest reason people reach for
it. Plinth needs a full ORM surface: models, mass assignment, scopes,
casts, events/observers, relationships, eager loading, factories, serialization, and API
resources.

Building a SQL engine and a cross-dialect query builder from scratch is a multi-year effort on
its own. TypeORM already provides connection management, a cross-dialect QueryBuilder, schema
and migration primitives, and an active-record mode whose shape is close to the familiar active-record shape.

## Decision

Build **the ORM on top of TypeORM in active-record mode**. TypeORM's QueryBuilder is the
engine; Plinth exposes the full ORM surface on top of it (`@plinthjs/orm` over
`@plinthjs/database`).

**Always keep a raw-TypeORM / raw-SQL escape hatch.** Whenever the ORM abstraction would
trap a user, they must be able to drop down to the underlying QueryBuilder or raw SQL.

## Consequences

- We get connections, dialects, migrations, and a query engine without building them.
- The hardest design work moves to the **relationship and eager-loading layer**, which must be
  explicit and async - see [ADR-0003](0003-explicit-async-relationships.md).
- We are coupled to TypeORM's capabilities and bugs; the escape hatch is the pressure valve.
- Performance of the ORM must be benchmarked continuously (a Part-V budget), since we sit on
  top of another abstraction.

## Alternatives considered

- **Build the query builder + ORM from scratch.** Maximal fidelity and control, but enormous
  and duplicative; defers the flagship by years.
- **Drizzle / Kysely / Prisma as the engine.** Excellent tools, but their data-mapper /
  typed-query philosophies are further from active-record ergonomics, making a
  full active-record surface a worse fit. TypeORM's active-record mode is the closest match.

## Amendment - own builder + driver seam (2026-06-04, Tier 2)

**Superseding the engine choice above:** `@plinthjs/database` builds the query builder, grammar
(SQL compiler), and connection layer **from scratch over a thin driver seam**, rather than
wrapping TypeORM's QueryBuilder. The first driver targets Node's built-in `node:sqlite`
(zero native dependencies; fast in-memory tests). Decided after weighing the options against the
relationship prototype's `DataSource` seam.

Why the change:

- **It mirrors the reference architecture.** The ORM sits on a `Connection` + per-dialect
  `Grammar` + a fluent builder that the reference framework built itself. Porting that structure is more faithful
  than wrapping a foreign QueryBuilder, and the scope contract already marks the query
  builder / schema / migrations as **"Build"**.
- **TypeORM's shape fights ours.** It is decorator/entity (data-mapper) centric - the opposite of
  the active-record feel we port - and wrapping its verbose QueryBuilder leaks its opinions into
  our surface. Most of its drivers are native modules; `node:sqlite` needs none.
- **The seam keeps it reversible.** The builder talks to a `Driver` interface; a TypeORM-backed
  `Connection`/driver can still be added later for teams that want its migrations / broad dialect
  support. The orm `DataSource` (ADR-0003 prototype) is reimplemented on top of `Connection`.

What stays from the original decision: we do **not** hand-roll a storage engine or SQL parser -
execution goes through a real SQL database via the driver. We build the _builder and grammar_,
not the database.
